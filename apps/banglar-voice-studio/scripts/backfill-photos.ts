import 'dotenv/config';
import { acquireAndVerifyVisual } from '../server/visualForensics.ts';
import { mirrorMediaFileToObjectStorage } from '../server/objectStorage.ts';
import { DEFAULT_DB_TENANT_ID } from '../server/db.ts';

interface ArticleRow {
  id: string;
  tenant_id?: string | null;
  slug: string;
  category?: string | null;
  headline_bn: string;
  deck_bn?: string | null;
  image_url?: string | null;
  image_width?: number | null;
  image_height?: number | null;
  photo_credit?: string | null;
  caption_bn?: string | null;
  source_url?: string | null;
  created_at_utc?: string | null;
}

const BROKEN_IMAGE_PATTERN =
  /(^$|^\/api\/media\/sample_dhaka\.jpg$|^\/assets\/|tier7|picsum\.photos|\.pdf(\?|$)|favicon|placeholder|logo|icon)/i;

function parseArgs(argv: string[]) {
  const dryRun = argv.includes('--dry-run');
  const forceAll = argv.includes('--all');
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Math.max(1, Math.min(200, Number(limitArg.split('=')[1]) || 25)) : 25;
  const tenantArg = argv.find((a) => a.startsWith('--tenant='));
  const tenantId = tenantArg ? tenantArg.split('=')[1]?.trim() || DEFAULT_DB_TENANT_ID : DEFAULT_DB_TENANT_ID;
  return { dryRun, forceAll, limit, tenantId };
}

function needsPhotoBackfill(row: ArticleRow, forceAll: boolean): boolean {
  if (forceAll) return true;
  const url = String(row.image_url ?? '').trim();
  if (!url) return true;
  if (BROKEN_IMAGE_PATTERN.test(url)) return true;
  if (url.startsWith('/api/media/') && !url.endsWith('.jpg') && !url.endsWith('.png') && !url.endsWith('.webp')) {
    return true;
  }
  return false;
}

function buildSearchKeywords(row: ArticleRow): string {
  const slugWords = String(row.slug ?? '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b(bvai|news|article|report|\d+)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (slugWords.length >= 4) return slugWords.slice(0, 70);
  const category = String(row.category ?? 'world').trim();
  return `${category} editorial newsroom`;
}

async function fetchCandidatesViaRest(baseUrl: string, serviceKey: string, tenantId: string, limit: number): Promise<ArticleRow[]> {
  const endpoint =
    `${baseUrl.replace(/\/+$/, '')}/rest/v1/articles` +
    `?select=id,tenant_id,slug,category,headline_bn,deck_bn,image_url,image_width,image_height,photo_credit,caption_bn,source_url,created_at_utc` +
    `&tenant_id=eq.${encodeURIComponent(tenantId)}` +
    `&order=created_at_utc.desc&limit=${limit}`;
  const res = await fetch(endpoint, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Supabase REST GET failed: HTTP ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as ArticleRow[];
}

async function patchArticleViaRest(
  baseUrl: string,
  serviceKey: string,
  row: ArticleRow,
  patch: {
    image_url: string;
    image_width: number;
    image_height: number;
    photo_credit: string;
    caption_bn: string;
  },
): Promise<void> {
  const endpoint =
    `${baseUrl.replace(/\/+$/, '')}/rest/v1/articles` +
    `?id=eq.${encodeURIComponent(row.id)}&tenant_id=eq.${encodeURIComponent(row.tenant_id || DEFAULT_DB_TENANT_ID)}`;
  const res = await fetch(endpoint, {
    method: 'PATCH',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Supabase REST PATCH failed for ${row.slug}: HTTP ${res.status} ${await res.text()}`);
  }
}

async function main() {
  const { dryRun, forceAll, limit, tenantId } = parseArgs(process.argv.slice(2));
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceKey) {
    console.error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Export them before running npm run backfill:photos.',
    );
    process.exit(1);
  }

  console.log(
    `[backfill:photos] Scanning up to ${limit} articles (tenant=${tenantId}, dryRun=${dryRun}, forceAll=${forceAll})...`,
  );

  const rows = await fetchCandidatesViaRest(supabaseUrl, serviceKey, tenantId, limit);
  const targets = rows.filter((row) => needsPhotoBackfill(row, forceAll));
  console.log(`[backfill:photos] Found ${targets.length}/${rows.length} articles needing clean 16:9 photos.`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of targets) {
    const query = buildSearchKeywords(row);
    try {
      const visual = await acquireAndVerifyVisual({
        packageId: `backfill_${row.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`,
        searchQuery: query,
        headlineBn: row.headline_bn,
        accentColor: '#D4AF37',
        tenantId,
        sourceArticleUrl: row.source_url ?? undefined,
      });

      if (visual.visualType === 'graphics_card' || visual.fallbackTier >= 7) {
        console.log(`[skip] ${row.slug} — no verified external 16:9 photo matched ("${query}")`);
        skipped += 1;
        continue;
      }

      const mirrored = await mirrorMediaFileToObjectStorage({
        localFilePath: visual.localImagePath,
        objectKey: `media/${tenantId}/backfill_${row.slug}.jpg`,
      });
      const finalImageUrl = mirrored.publicUrl || visual.sourceUrl;
      const captionBn = visual.mandatoryScreenLabelBn
        ? `${visual.mandatoryScreenLabelBn} · ${visual.sourcePlatform}`
        : `যাচাইকৃত সংবাদ চিত্র · ${visual.sourcePlatform}`;

      if (dryRun) {
        console.log(
          `[dry-run] ${row.slug} -> ${visual.sourcePlatform} (${visual.width ?? 1280}x${visual.height ?? 720}) ${finalImageUrl}`,
        );
      } else {
        // Strictly update ONLY image fields — NEVER touch slug, id, or created_at_utc.
        await patchArticleViaRest(supabaseUrl, serviceKey, row, {
          image_url: finalImageUrl,
          image_width: visual.width ?? 1280,
          image_height: visual.height ?? 720,
          photo_credit: visual.taslCredit,
          caption_bn: captionBn,
        });
        console.log(
          `[updated] ${row.slug} -> ${visual.sourcePlatform} (${visual.width ?? 1280}x${visual.height ?? 720})`,
        );
      }
      updated += 1;
    } catch (err) {
      failed += 1;
      console.error(
        `[error] ${row.slug}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  console.log(
    `[backfill:photos] Complete: updated=${updated}, skipped=${skipped}, failed=${failed}, dryRun=${dryRun}`,
  );
}

main().catch((err) => {
  console.error('[backfill:photos] Fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
