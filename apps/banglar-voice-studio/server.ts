import {
  fetchChannelVideosFromYouTube,
  fetchLiveStreamInfo,
  fetchYouTubeVideoLiveDetails,
  type YouTubeLiveStreamInfo,
} from './server/youtubeUploader.ts';
import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  AI_FAILOVER_CHAIN,
  executeAiWithFailover,
  getConfiguredAiProviders,
  getRecentAiProviderDiagnostics,
  hasAnyConfiguredAiProvider,
} from './server/aiRouter.ts';
import {
  checkAssistantRateLimit,
  extractBearerOrStaffToken,
  hashStaffPasscode,
  isValidAdminRole,
  issueStaffSessionToken,
  timingSafeTokenEqual,
  verifyStaffPasscode,
  verifyStaffSessionToken,
} from './server/auth.ts';
import { claimVideoSlotInCloud, getCloudBridgeStatus } from './server/db.ts';
import { createAttemptLimiter } from './server/loginRateLimit.ts';
import { getVideoPipelineCapabilities } from './server/mediaRenderer.ts';
import {
  appendComplianceAuditLog,
  BANGLADESH_PEAK_SLOTS_BDT,
  bootstrapDatabaseBridge,
  checkVideoDailyQuota,
  compileDailyEpaperEdition,
  createSignedVideoUploadUrl,
  deleteSemanticEntity,
  getAiAgentConfig,
  getClaimedStaffPasscode,
  getDecryptedAiProviderKey,
  getKillSwitchMap,
  getPublicArticleBySlug,
  getSchedulerStatus,
  getYouTubeLiveState,
  listAiProviderKeyMetadata,
  listAutopilotEnabledTenants,
  listBroadcastPackages,
  listChannelCircuitBreakers,
  listComplianceAuditLogs,
  listEpaperEditions,
  listEpisodicMemory,
  listFieldSubmissions,
  listKillSwitches,
  listLocalAgentRuns,
  listNewsletterSubscribers,
  listPublicArticles,
  listPublicArticleTimestamps,
  listRbacRoles,
  listSemanticEntities,
  listSocialPublishLogs,
  listVisualPhashMemory,
  listYouTubeVideos,
  MEDIA_DIR,
  mirrorFieldSubmissionToCanonicalSupabase,
  publishApprovedSubmissionToPublicArticles,
  recordLocalAgentRun,
  recordSocialPublishLog,
  resetChannelCircuitBreaker,
  saveArticleEnglishTranslation,
  saveAiProviderKey,
  setAiAgentConfig,
  syncArticlesFromCloud,
  syncYouTubeLiveBroadcastToCloud,
  saveClaimedStaffPasscode,
  saveFieldSubmission,
  setAutopilotEnabled,
  setFieldSubmissionReviewStatus,
  setKillSwitchState,
  tryClaimVideoSlotLocal,
  updateSchedulerRun,
  uploadReporterImageToPublicStorage,
  upsertNewsletterSubscriber,
  upsertSemanticEntity,
  upsertYouTubeVideo,
} from './server/memory.ts';
import { computeWordBudget, normalizeBanglaBroadcastScript } from './server/normalizer.ts';
import { runAutonomousNewsPipeline } from './server/pipeline.ts';
import { checkRolePermission, evaluateEditorialPolicyGate } from './server/policyGate.ts';
import { evaluateBroadcastQcGate } from './server/qcGate.ts';
import { fetchLightweightWireContext, isAutoPublishPermittedSource, isSensitiveStoryText, isSimilarWireStory } from './server/retriever.ts';
import {
  generateBengaliSocialPhotoCard,
  runStudioFullE2ECheck,
} from './server/studioHealthCheck.ts';
import type {
  AdminRoleName,
  AgentAutonomyTier,
  CadenceType,
  CircuitBreakerChannel,
  KillSwitchKey,
  MandatoryScreenLabelBn,
  PublicArticleRecord,
  RbacRoleRecord,
  StrictNewsContract,
  TvPlayoutItem,
  VisualType,
} from './server/types.ts';
import {
  buildAndroidAssetLinksPayload,
  DEFAULT_TENANT_ID,
  getSaaSReadinessReport,
  resolveTenantContext,
} from './server/tenantContext.ts';
import { inspectReporterMediaBuffer } from './server/visualForensics.ts';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function injectArticleSeoMeta(html: string, article: PublicArticleRecord, publishedIso?: string): string {
  const rawAppOrigin = process.env.APP_URL?.trim().replace(/\/+$/, '');
  const siteOrigin =
    rawAppOrigin && rawAppOrigin.startsWith('https://')
      ? rawAppOrigin
      : 'https://banglar-voice-studio.vercel.app';
  const canonicalUrl = `${siteOrigin}/news/${encodeURIComponent(article.slug)}`;
  const fullTitle = `${article.headline} — বাংলার ভয়েস (Banglar Voice)`;
  const safeTitle = escapeHtmlAttr(fullTitle);
  const safeDesc = escapeHtmlAttr(article.deck.slice(0, 180));
  const safeCanonical = escapeHtmlAttr(canonicalUrl);
  const imageUrl = article.imageUrl.startsWith('http')
    ? article.imageUrl
    : `${siteOrigin}${article.imageUrl}`;
  const safeImage = escapeHtmlAttr(imageUrl);

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.headline,
    description: article.deck,
    articleSection: article.category,
    inLanguage: 'bn',
    isAccessibleForFree: true,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
    ...(publishedIso ? { datePublished: publishedIso, dateModified: publishedIso } : {}),
    url: canonicalUrl,
    image: [imageUrl],
    publisher: {
      '@type': 'NewsMediaOrganization',
      name: 'বাংলার ভয়েস (Banglar Voice 24News)',
      url: siteOrigin,
    },
    author: {
      '@type': 'Organization',
      name: article.sourceName || 'বাংলার ভয়েস ডেস্ক',
    },
  }).replace(/</g, '\\u003c');

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name=["']description["'][^>]*>/i,
      `<meta name="description" content="${safeDesc}" />`,
    )
    .replace(
      /<meta\s+property=["']og:title["'][^>]*>/i,
      `<meta property="og:title" content="${safeTitle}" />`,
    )
    .replace(
      /<meta\s+property=["']og:description["'][^>]*>/i,
      `<meta property="og:description" content="${safeDesc}" />`,
    );

  const extraHead = [
    `<link rel="canonical" href="${safeCanonical}" />`,
    `<meta property="og:type" content="article" />`,
    `<meta property="og:url" content="${safeCanonical}" />`,
    `<meta property="og:image" content="${safeImage}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    `<meta name="twitter:image" content="${safeImage}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].join('\n    ');

  return out.replace('</head>', `    ${extraHead}\n  </head>`);
}

const PORT = Number(process.env.PORT || 3000);
const AUTOPILOT_TOPICS = [
  'Bangladesh economy trade infrastructure port latest news',
  'Dhaka metro rail energy solar power Bangladesh latest update',
  'Bangladesh agriculture rice export climate news',
  'Global economy South Asia technology trade summit latest news',
];

const activePipelineTenants = new Set<string>();

interface AuthenticatedRequest extends Request {
  staffRole?: AdminRoleName;
  staffAuthMethod?: 'env_token' | 'session_jwt';
  tenantId?: string;
}

function getRequestTenantId(req: Request): string {
  return resolveTenantContext(req.headers).tenantId;
}

function resolveAuthenticatedStaff(
  req: Request,
  tenantId: string,
): {
  authenticated: boolean;
  role: AdminRoleName | null;
  method: 'env_token' | 'session_jwt' | null;
} {
  const token = extractBearerOrStaffToken({
    authorization: req.headers.authorization,
    'x-bvai-staff-token': req.headers['x-bvai-staff-token'],
  });
  if (!token) {
    return { authenticated: false, role: null, method: null };
  }

  const envStaffToken = process.env.BVAI_STAFF_TOKEN?.trim();
  if (envStaffToken && timingSafeTokenEqual(token, envStaffToken)) {
    const requestedRole = String(
      req.headers['x-bvai-role'] ?? req.body?.actorRole ?? 'Editor-in-Chief',
    );
    const role: AdminRoleName = isValidAdminRole(requestedRole)
      ? requestedRole
      : 'Editor-in-Chief';
    return { authenticated: true, role, method: 'env_token' };
  }

  const session = verifyStaffSessionToken(token, tenantId);
  if (session) {
    let effectiveRole: AdminRoleName = session.role;
    const requestedRole = req.body?.actorRole ?? req.headers['x-bvai-role'];
    // Only Editor-in-Chief session may test-scope down to a narrower role; lower roles cannot escalate
    if (
      session.role === 'Editor-in-Chief' &&
      typeof requestedRole === 'string' &&
      isValidAdminRole(requestedRole)
    ) {
      effectiveRole = requestedRole;
    }
    return { authenticated: true, role: effectiveRole, method: 'session_jwt' };
  }

  return { authenticated: false, role: null, method: null };
}

function requireStaffAuth(
  requiredPermission?: keyof Pick<
    RbacRoleRecord,
    | 'canSubmitField'
    | 'canVerifyForensics'
    | 'canProduceStudio'
    | 'canAirTv'
    | 'canToggleKillSwitch'
  >,
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const tenantId = getRequestTenantId(req);
    const auth = resolveAuthenticatedStaff(req, tenantId);
    if (!auth.authenticated || !auth.role) {
      return res.status(401).json({
        error: 'Unauthorized: Valid BVAI_STAFF_TOKEN or Staff session required under /editorial-desk.',
      });
    }

    if (requiredPermission) {
      const roles = listRbacRoles(tenantId);
      const check = checkRolePermission(roles, auth.role, requiredPermission);
      if (!check.allowed) {
        appendComplianceAuditLog({
          actorRole: auth.role,
          surface: 'admin',
          action: `RBAC:${requiredPermission}`,
          outcome: 'BLOCKED',
          detail: check.reason,
        }, tenantId);
        return res.status(403).json({ error: check.reason });
      }
    }

    req.staffRole = auth.role;
    req.staffAuthMethod = auth.method ?? undefined;
    req.tenantId = tenantId;
    next();
  };
}

async function startServer() {
  const dbMode = await bootstrapDatabaseBridge(process.env.DEFAULT_TENANT_ID?.trim().toLowerCase() || DEFAULT_TENANT_ID);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  // Baseline security headers for the API (the Vercel frontend sets its own via vercel.json).
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    next();
  });

  // Brute-force protection for staff sign-in: 10 attempts per 15 minutes per client IP.
  // A successful sign-in clears the counter.
  const authLimiter = createAttemptLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 });
  const authKey = (req: Request) => `staff-auth:${req.ip ?? 'unknown'}`;

  // Explicit CORS allowlist for split deployments (Vercel frontsite + local dev -> Render API).
  // Never reflects arbitrary origins or uses wildcard '*'.
  const allowedOrigins = new Set<string>([
    'https://banglar-voice-studio.vercel.app',
    'http://localhost',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  const rawAllowed = process.env.ALLOWED_ORIGINS?.trim();
  if (rawAllowed) {
    for (const item of rawAllowed.split(',')) {
      const cleaned = item.trim().replace(/\/+$/, '');
      if (cleaned && cleaned !== '*') allowedOrigins.add(cleaned);
    }
  }
  const appUrlOrigin = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (appUrlOrigin && appUrlOrigin !== '*') allowedOrigins.add(appUrlOrigin);
  if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
  }

  const VERCEL_PREVIEW_ORIGIN_RE = /^https:\/\/banglar-voice-studio-[a-z0-9-]+\.vercel\.app$/i;

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin?.trim().replace(/\/+$/, '');
    const isPublicRoute = req.path.startsWith('/api/public/');
    const isExactAllowed = Boolean(origin && allowedOrigins.has(origin));
    const isScopedPreviewAllowed = Boolean(
      isPublicRoute && origin && VERCEL_PREVIEW_ORIGIN_RE.test(origin),
    );
    if (origin && (isExactAllowed || isScopedPreviewAllowed)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (!isPublicRoute && isExactAllowed) {
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      }
      res.setHeader(
        'Access-Control-Allow-Methods',
        isPublicRoute ? 'GET,OPTIONS' : 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-BVAI-Staff-Token,X-BVAI-Role,X-BVAI-Tenant-Id',
      );
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    } else if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      return res.status(204).end();
    }
    next();
  });

  // Ensure flagship sample images exist in MEDIA_DIR for safe cross-app Portal/TV/Field rendering
  const sampleMap: Record<string, string> = {
    'sample_port.jpg': 'chittagong_port_dawn_1797377646183.jpg',
    'sample_dhaka.jpg': 'dhaka_skyline_economy_1797377645183.jpg',
    'sample_summit.jpg': 'global_diplomacy_summit_1797377643813.jpg',
    'sample_ai_lab.jpg': 'semiconductor_ai_lab_1797377646859.jpg',
  };
  for (const [destName, srcName] of Object.entries(sampleMap)) {
    const srcPath = path.resolve(process.cwd(), 'src/assets/images', srcName);
    const destPath = path.join(MEDIA_DIR, destName);
    if (fs.existsSync(srcPath) && !fs.existsSync(destPath)) {
      fs.copyFileSync(srcPath, destPath);
    }
  }

  // ============================================================================
  // PUBLIC ENDPOINTS (Reader Portal `/`, Media, Health, Newsletter, Capped AI)
  // Zero Staff Secrets or Control-Room Mutations Exposed
  // ============================================================================

  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json(buildAndroidAssetLinksPayload());
  });

  app.get('/api/health', (req, res) => {
    const tenant = resolveTenantContext(req.headers);
    const tenantId = tenant.tenantId;
    const bridge = getCloudBridgeStatus();
    const switches = getKillSwitchMap(tenantId);
    const configuredAiProviders = getConfiguredAiProviders(process.env, tenantId);
    const videoCapabilities = getVideoPipelineCapabilities();
    const saasReadiness = getSaaSReadinessReport();
    const schedulerStatus = getSchedulerStatus(tenantId);
    const latestArticleRun = schedulerStatus.logs.find(
      (run) => run.cadence_type === '14_min_article',
    );
    const holdReasons = latestArticleRun?.detail.match(/hold_reasons=([a-z_,]+)/)?.[1] ?? null;
    res.json({
      ok: true,
      service: 'banglar-voice-production-server',
      tenantId,
      dbBackend: bridge.mode,
      cloudConfigured: bridge.cloudConfigured,
      cloudReady: bridge.cloudReady,
      cloudMirror: {
        mode: bridge.mode,
        cloudConfigured: bridge.cloudConfigured,
        cloudReady: bridge.cloudReady,
        mirroredWritesCount: bridge.mirroredWritesCount,
        lastMirroredAtUtc: bridge.lastMirroredAtUtc,
        recentErrorsCount: bridge.recentErrors.length,
        lastError: bridge.lastError,
      },
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY?.trim() || getDecryptedAiProviderKey('gemini', tenantId),
      ),
      configuredAiProviders,
      failoverChain: AI_FAILOVER_CHAIN,
      aiDiagnosticsCount: getRecentAiProviderDiagnostics(20).length,
      videoCapabilities,
      staffTokenConfigured: saasReadiness.staffTokenConfigured,
      saasReadiness,
      scheduler: {
        autopilotEnabled: schedulerStatus.autopilotEnabled,
        lastArticleRunAtUtc: schedulerStatus.lastArticleRunUtc
          ? new Date(schedulerStatus.lastArticleRunUtc).toISOString()
          : null,
        lastArticleRunStatus: latestArticleRun?.status ?? null,
        lastArticleRunHoldReasons: holdReasons,
      },
      killSwitches: switches,
    });
  });

  const lastYoutubeRefreshByTenant = new Map<string, number>();
  const activeYoutubeRefreshTenants = new Set<string>();
  const liveStreamCacheByTenant = new Map<string, YouTubeLiveStreamInfo>();
  const YOUTUBE_REFRESH_TTL_MS = 10 * 60 * 1000;

  async function syncChannelVideosToStore(tenantId: string): Promise<{ fetched: number; synced: number }> {
    const channelVideos = await fetchChannelVideosFromYouTube(12, tenantId);
    let synced = 0;
    for (let i = 0; i < channelVideos.length; i += 1) {
      const v = channelVideos[i];
      try {
        upsertYouTubeVideo(
          {
            id: v.id || `yt-${v.youtubeVideoId}`,
            youtubeVideoId: v.youtubeVideoId,
            titleBn: v.title || 'বাংলার ভয়েস সংবাদ বুলেটিন',
            category: 'বাংলাদেশ',
            durationLabel: 'YouTube',
            screenLabelBn: 'আর্কাইভ ফুটেজ',
            taslCredit: 'বাংলার ভয়েস ইউটিউব চ্যানেল',
            publishedAtLabel: v.publishedAt || new Date().toISOString(),
            sortOrder: i,
            isFeatured: i === 0,
          },
          tenantId,
        );
        synced += 1;
      } catch {
        // Skip invalid or duplicate channel entries cleanly
      }
    }
    return { fetched: channelVideos.length, synced };
  }

  function getCachedLiveStreamInfo(tenantId: string): YouTubeLiveStreamInfo {
    const cached = liveStreamCacheByTenant.get(tenantId);
    if (cached) return cached;
    const channelId = (
      process.env.YOUTUBE_CHANNEL_ID ||
      process.env.NEXT_PUBLIC_YOUTUBE_CHANNEL_ID ||
      ''
    ).trim() || null;
    const channelUrl = (
      process.env.YOUTUBE_CHANNEL_URL || 'https://www.youtube.com/@banglarvoice-d6d6g'
    ).trim();
    return {
      isLive: false,
      channelId,
      liveVideoId: null,
      title: null,
      embedUrl: null,
      channelUrl,
      checkedAtUtc: new Date().toISOString(),
    };
  }

  function triggerBackgroundYoutubeRefresh(tenantId: string): void {
    const now = Date.now();
    const lastRun = lastYoutubeRefreshByTenant.get(tenantId) ?? 0;
    if (activeYoutubeRefreshTenants.has(tenantId) || now - lastRun < YOUTUBE_REFRESH_TTL_MS) {
      return;
    }
    activeYoutubeRefreshTenants.add(tenantId);
    lastYoutubeRefreshByTenant.set(tenantId, now);
    void Promise.all([
      syncChannelVideosToStore(tenantId).catch(() => null),
      fetchLiveStreamInfo(tenantId)
        .then((info) => {
          liveStreamCacheByTenant.set(tenantId, info);
        })
        .catch(() => null),
    ]).finally(() => {
      activeYoutubeRefreshTenants.delete(tenantId);
    });
  }

  app.get('/api/public/feed', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const switches = getKillSwitchMap(tenantId);
    const bridge = getCloudBridgeStatus();
    // Never block public feed responses on external network calls (prevents HTTP 522 timeouts).
    triggerBackgroundYoutubeRefresh(tenantId);
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300');
    res.json({
      tenantId,
      articles: listPublicArticles(30, tenantId, 0, true),
      videos: listYouTubeVideos(12, tenantId),
      epaperEditions: listEpaperEditions(6, tenantId),
      liveStream: getCachedLiveStreamInfo(tenantId),
      killSwitches: {
        tv_breaking_banner_override: switches.tv_breaking_banner_override,
        emergency_broadcast_freeze: switches.emergency_broadcast_freeze,
      },
      dbBackend: bridge.mode,
    });
  });

  // Secured scheduled YouTube channel sync hook (called by GitHub Actions watchdog)
  app.post('/api/cron/youtube-sync', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET?.trim();
    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET not configured on server.' });
    }
    const provided = String(req.headers['x-cron-secret'] ?? '').trim();
    if (!provided || !timingSafeTokenEqual(provided, cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized cron trigger.' });
    }
    const tenantId = getRequestTenantId(req);
    try {
      const result = await syncChannelVideosToStore(tenantId);
      lastYoutubeRefreshByTenant.set(tenantId, Date.now());
      return res.json({ ok: true, ...result });
    } catch {
      return res.status(502).json({ error: 'Failed to sync YouTube channel videos.' });
    }
  });

  const getPublicOrigin = () => {
    const raw = process.env.APP_URL?.trim().replace(/\/+$/, '');
    return raw && raw.startsWith('https://') ? raw : 'https://banglar-voice-studio.vercel.app';
  };
  const xmlEsc = (v: string) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  app.get('/robots.txt', (_req, res) => {
    const base = getPublicOrigin();
    res.type('text/plain; charset=utf-8').send([
      'User-agent: *',
      'Allow: /',
      'Allow: /news/',
      'Disallow: /editorial-desk',
      'Disallow: /api/admin/',
      'Disallow: /api/reporter/',
      '',
      'User-agent: Googlebot-News',
      'Allow: /news/',
      '',
      'User-agent: Bingbot',
      'Allow: /',
      '',
      'User-agent: OAI-SearchBot',
      'Allow: /',
      'User-agent: GPTBot',
      'Allow: /',
      'User-agent: ClaudeBot',
      'Allow: /',
      'User-agent: PerplexityBot',
      'Allow: /',
      'User-agent: Google-Extended',
      'Allow: /',
      '',
      `Sitemap: ${base}/sitemap.xml`,
      `Sitemap: ${base}/news-sitemap.xml`,
    ].join('\n'));
  });

  app.get('/sitemap.xml', (req, res) => {
    const base = getPublicOrigin();
    const tenantId = getRequestTenantId(req);
    const articles = listPublicArticles(100, tenantId, 0, true);
    const tsMap = listPublicArticleTimestamps(100, tenantId, 0, true);
    const urls = [
      `<url><loc>${xmlEsc(base)}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`,
      ...articles.map((a) => {
        const lastmod = tsMap[a.slug] ? `<lastmod>${tsMap[a.slug]}</lastmod>` : '';
        return `<url><loc>${xmlEsc(`${base}/news/${encodeURIComponent(a.slug)}`)}</loc>${lastmod}<changefreq>daily</changefreq><priority>0.8</priority></url>`;
      }),
    ].join('\n  ');
    res.type('application/xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls}\n</urlset>`,
    );
  });

  app.get('/news-sitemap.xml', (req, res) => {
    const base = getPublicOrigin();
    const tenantId = getRequestTenantId(req);
    const articles = listPublicArticles(100, tenantId, 0, true);
    const tsMap = listPublicArticleTimestamps(100, tenantId, 0, true);
    const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
    const entries = articles
      .filter((a) => {
        const iso = tsMap[a.slug];
        return iso && Date.parse(iso) >= cutoffMs;
      })
      .map((a) =>
        `<url><loc>${xmlEsc(`${base}/news/${encodeURIComponent(a.slug)}`)}</loc><news:news><news:publication><news:name>বাংলার ভয়েস</news:name><news:language>bn</news:language></news:publication><news:publication_date>${tsMap[a.slug]}</news:publication_date><news:title>${xmlEsc(a.headline)}</news:title></news:news></url>`,
      )
      .join('\n  ');
    res.type('application/xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n  ${entries}\n</urlset>`,
    );
  });

  app.get('/rss.xml', (req, res) => {
    const base = getPublicOrigin();
    const tenantId = getRequestTenantId(req);
    const articles = listPublicArticles(30, tenantId, 0, true);
    const tsMap = listPublicArticleTimestamps(30, tenantId, 0, true);
    const items = articles.map((a) => {
      const link = `${base}/news/${encodeURIComponent(a.slug)}`;
      const pubDate = tsMap[a.slug] ? `<pubDate>${new Date(tsMap[a.slug]).toUTCString()}</pubDate>` : '';
      return `<item><title>${xmlEsc(a.headline)}</title><link>${xmlEsc(link)}</link><guid isPermaLink="true">${xmlEsc(link)}</guid>${pubDate}<category>${xmlEsc(a.category)}</category><description>${xmlEsc(a.deck)}</description></item>`;
    }).join('\n    ');
    res.type('application/rss+xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>বাংলার ভয়েস (Banglar Voice 24News)</title><link>${xmlEsc(base)}</link><description>Verified Bangladeshi Bengali news and broadcast bulletins.</description><language>bn</language>\n    ${items}\n  </channel></rss>`,
    );
  });

  app.get('/llms.txt', (req, res) => {
    const base = getPublicOrigin();
    const articles = listPublicArticles(20, getRequestTenantId(req), 0, true);
    const lines = [
      '# বাংলার ভয়েস (Banglar Voice 24News)',
      '',
      '> Verified Bangladeshi Bengali digital newsroom publishing structured articles, broadcast bulletins, and daily e-paper editions.',
      '',
      '## Feeds & Discovery',
      `- [Sitemap](${base}/sitemap.xml)`,
      `- [Google News Sitemap](${base}/news-sitemap.xml)`,
      `- [RSS 2.0 Feed](${base}/rss.xml)`,
      `- [JSON Feed 1.1](${base}/api/public/feed.json)`,
      '',
      '## Recent Verified Headlines',
      ...articles.map((a) => `- [${a.headline}](${base}/news/${encodeURIComponent(a.slug)}) — ${a.category}: ${a.deck}`),
      '',
      '## Citation Policy',
      'Attribute quotes and summaries to বাংলার ভয়েস (Banglar Voice 24News) with a direct link to the canonical /news/ URL.',
    ];
    res.type('text/plain; charset=utf-8').send(lines.join('\n'));
  });

  app.get('/api/public/feed.json', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 30);
    const rawOffset = Number.parseInt(String(req.query?.offset ?? '0'), 10);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const articles = listPublicArticles(limit, tenantId, offset, true);
    const tsMap = listPublicArticleTimestamps(limit, tenantId, offset, true);
    const base = getPublicOrigin();
    const items = articles.map((a) => {
      const compactText = a.bodyParagraphs
        .join('\n\n')
        .replace(/(?:data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+)/gi, '[base64 payload removed]')
        .slice(0, 4000);
      return {
        id: a.id,
        url: `${base}/news/${a.slug}`,
        title: a.headline,
        summary: a.deck.slice(0, 500),
        content_text: compactText,
        image:
          a.imageUrl && a.imageUrl.startsWith('/')
            ? `https://banglar-voice-api.onrender.com${a.imageUrl}`
            : a.imageUrl,
        ...(tsMap[a.slug] ? { date_published: tsMap[a.slug] } : {}),
        ...(a.publishedLabel ? { _published_label: a.publishedLabel } : {}),
        ...(a.headlineEn
          ? {
              _en: {
                headline: a.headlineEn,
                ...(a.deckEn ? { deck: a.deckEn } : {}),
                ...(a.bodyParagraphsEn?.length ? { bodyParagraphs: a.bodyParagraphsEn } : {}),
              },
            }
          : {}),
        authors: [{ name: a.sourceName }],
      };
    });
    const liveState = getYouTubeLiveState(tenantId);
    const switches = getKillSwitchMap(tenantId);
    const payload = {
      version: 'https://jsonfeed.org/version/1.1',
      title: 'বাংলার ভয়েস (Banglar Voice 24News)',
      home_page_url: base,
      feed_url: `${base}/api/public/feed.json?limit=${limit}&offset=${offset}`,
      articles_uncapped: true,
      live: liveState
        ? {
            youtube_live_video_id: liveState.youtubeLiveVideoId,
            youtube_broadcast_status: liveState.youtubeBroadcastStatus,
            is_live_now: Boolean(liveState.isLiveNow && !switches.emergency_broadcast_freeze),
            vod_url: liveState.vodUrl,
          }
        : null,
      items,
      pagination: { limit, offset, count: items.length, has_more: items.length === limit },
    };
    const etag = `"${crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex')}"`;
    if (req.headers['if-none-match'] === etag) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
      res.setHeader('ETag', etag);
      res.status(304).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    res.setHeader('ETag', etag);
    res.type('application/feed+json; charset=utf-8').json(payload);
  });

  app.get('/api/public/videos.json', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 30);
    const videos = listYouTubeVideos(limit, tenantId).filter((v) =>
      /^[A-Za-z0-9_-]{11}$/.test(String(v.youtubeVideoId ?? '').trim()),
    );
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    res.json({
      ok: true,
      tenantId,
      items: videos,
      videos,
    });
  });

  app.get('/api/public/live.json', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const switches = getKillSwitchMap(tenantId);
    const articles = listPublicArticles(10, tenantId, 0, true);
    const breaking = articles.filter((a) => a.isBreaking);
    const items = (breaking.length > 0 ? breaking : articles.slice(0, 5)).map((a) => ({
      id: a.id,
      slug: a.slug,
      headline: a.headline,
      summary: a.deck,
      category: a.category,
      publishedLabel: a.publishedLabel,
    }));
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=120');
    res.json({
      ok: true,
      tenantId,
      bannerOverride: switches.tv_breaking_banner_override,
      emergencyFreeze: switches.emergency_broadcast_freeze,
      items,
    });
  });

  app.get('/api/ai/status', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const configured = getConfiguredAiProviders(process.env, tenantId);
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=60');
    res.json({
      ok: true,
      tenantId,
      chain: AI_FAILOVER_CHAIN,
      configuredProviders: configured,
      llmReady: hasAnyConfiguredAiProvider(process.env, tenantId),
      fallbackMode: 'extractive-bangla-dek',
      recentDiagnostics: getRecentAiProviderDiagnostics(5),
    });
  });

  app.get('/api/public/summarize/:slug', async (req, res) => {
    const tenantId = getRequestTenantId(req);
    const slug = String(req.params.slug ?? '').trim();
    const article = getPublicArticleBySlug(slug, tenantId);
    if (!article) {
      res.status(404).json({ ok: false, error: 'Article not found' });
      return;
    }

    const fallbackSummary = article.deck || article.deck?.slice(0, 320) || article.headline;
    if (!hasAnyConfiguredAiProvider(process.env, tenantId)) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
      res.json({
        ok: true,
        slug: article.slug,
        headline: article.headline,
        summary: fallbackSummary,
        engine: 'extractive-fallback',
      });
      return;
    }

    try {
      const result = await executeAiWithFailover({
        task: 'text',
        tenantId,
        timeoutMs: 4_000,
        systemInstruction: 'You are a concise Bangla news editor. Summarize the article in 2-3 clear Bengali sentences without fabricating facts.',
        prompt: `শিরোনাম: ${article.headline}\nবিবরণ: ${article.deck}\nমূল সংবাদ: ${(article.deck || '').slice(0, 2500)}`,
      });
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
      res.json({
        ok: true,
        slug: article.slug,
        headline: article.headline,
        summary: result.text?.trim() || fallbackSummary,
        engine: result.providerUsed,
        model: result.modelUsed,
      });
    } catch {
      res.json({
        ok: true,
        slug: article.slug,
        headline: article.headline,
        summary: fallbackSummary,
        engine: 'extractive-fallback',
      });
    }
  });

  app.post('/api/public/chat', async (req, res) => {
    const tenantId = getRequestTenantId(req);
    const message = String(req.body?.message ?? req.body?.prompt ?? '').trim();
    if (!message) {
      res.status(400).json({ ok: false, error: 'Message is required' });
      return;
    }

    const latest = listPublicArticles(5, tenantId, 0, true);
    const headlinesContext = latest.map((a, i) => `${i + 1}. ${a.headline} (${a.category})`).join('\n');

    if (!hasAnyConfiguredAiProvider(process.env, tenantId)) {
      res.json({
        ok: true,
        reply: latest.length > 0
          ? `বাংলার ভয়েস এআই সহকারী: সর্বশেষ প্রকাশিত প্রধান সংবাদগুলো হলো—\n${headlinesContext}`
          : 'বাংলার ভয়েস এআই সহকারী সক্রিয় রয়েছে। সর্বশেষ সংবাদের জন্য মূল পাতা দেখুন।',
        engine: 'extractive-fallback',
      });
      return;
    }

    try {
      const result = await executeAiWithFailover({
        task: 'text',
        tenantId,
        timeoutMs: 4_500,
        systemInstruction: 'You are Banglar Voice AI News Assistant (বাংলার ভয়েস এআই সহকারী). Answer reader questions politely in clear Bengali using verified news context.',
        prompt: `সাম্প্রতিক সংবাদ তালিকা:\n${headlinesContext}\n\nপাঠকের প্রশ্ন: ${message.slice(0, 800)}`,
      });
      res.json({
        ok: true,
        reply: result.text?.trim() || `সর্বশেষ সংবাদ:\n${headlinesContext}`,
        engine: result.providerUsed,
        model: result.modelUsed,
      });
    } catch {
      res.json({
        ok: true,
        reply: `বাংলার ভয়েস সর্বশেষ সংবাদ:\n${headlinesContext}`,
        engine: 'extractive-fallback',
      });
    }
  });

  // Bounded edge-cached EN translation endpoint (powers genuine BN <-> EN article reading)
  const translationCache = new Map<
    string,
    {
      headline: string;
      deck: string;
      bodyParagraphs: string[];
      provider: string;
      cachedAtMs: number;
    }
  >();
  const TRANSLATION_CACHE_MAX = 250;
  const TRANSLATION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  app.get('/api/public/articles/:slug/translate', async (req, res) => {
    const tenantId = getRequestTenantId(req);
    const slug = decodeURIComponent(String(req.params.slug || '')).trim();
    const targetLang = String(req.query.lang || 'en').toLowerCase();
    if (targetLang !== 'en') {
      return res.status(400).json({ error: 'Only lang=en translation is supported.' });
    }
    const article = getPublicArticleBySlug(slug, tenantId);
    if (!article) {
      return res.status(404).json({ error: 'Article not found' });
    }

    if (article.headlineEn && article.headlineEn !== article.headline) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      return res.json({
        ok: true,
        cached: true,
        lang: 'en',
        headline: article.headlineEn,
        deck: article.deckEn || '',
        bodyParagraphs:
          article.bodyParagraphsEn && article.bodyParagraphsEn.length > 0
            ? article.bodyParagraphsEn
            : article.bodyParagraphs,
        provider: 'stored_bilingual',
      });
    }

    const cacheKey = `${tenantId}:${article.id}:en`;
    const cached = translationCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAtMs < TRANSLATION_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      return res.json({
        ok: true,
        cached: true,
        lang: 'en',
        headline: cached.headline,
        deck: cached.deck,
        bodyParagraphs: cached.bodyParagraphs,
        provider: cached.provider,
      });
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const quota = checkAssistantRateLimit(
      `${tenantId}:translate:${clientIp}`,
      20,
      15 * 60 * 1000,
    );
    if (!quota.allowed) {
      return res.status(429).json({
        ok: false,
        error: 'Translation rate limit reached. Showing original Bengali.',
      });
    }

    if (!hasAnyConfiguredAiProvider(process.env, tenantId)) {
      return res.status(503).json({
        ok: false,
        error: 'Translation service is not configured on this server.',
      });
    }

    try {
      const payload = JSON.stringify({
        headline: article.headline,
        deck: article.deck,
        bodyParagraphs: (article.bodyParagraphs || []).slice(0, 8),
      });
      const result = await executeAiWithFailover({
        task: 'text',
        tenantId,
        timeoutMs: 20_000,
        systemInstruction:
          'You are a senior bilingual BBC/NYT newsroom editor. Translate the Bengali news JSON accurately into clear, neutral, publication-grade English. Preserve facts, names, dates, and quotes. Return ONLY valid JSON with keys "headline" (string), "deck" (string), and "bodyParagraphs" (array of strings). No markdown fences.',
        prompt: payload,
      });

      const raw = (result.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
      const parsed = JSON.parse(raw) as {
        headline?: unknown;
        deck?: unknown;
        bodyParagraphs?: unknown;
      };
      const headline = typeof parsed.headline === 'string' && parsed.headline.trim() ? parsed.headline.trim() : '';
      const deck = typeof parsed.deck === 'string' ? parsed.deck.trim() : '';
      const bodyParagraphs = Array.isArray(parsed.bodyParagraphs)
        ? parsed.bodyParagraphs.map((p) => String(p || '').trim()).filter(Boolean)
        : [];
      if (!headline) {
        return res.status(502).json({ ok: false, error: 'Incomplete translation output.' });
      }

      if (translationCache.size >= TRANSLATION_CACHE_MAX) {
        const oldestKey = translationCache.keys().next().value;
        if (oldestKey) translationCache.delete(oldestKey);
      }
      const finalBodyParagraphs =
        bodyParagraphs.length > 0 ? bodyParagraphs : article.bodyParagraphs;
      translationCache.set(cacheKey, {
        headline,
        deck,
        bodyParagraphs: finalBodyParagraphs,
        provider: result.providerUsed,
        cachedAtMs: Date.now(),
      });
      try {
        saveArticleEnglishTranslation(article.id, headline, deck, finalBodyParagraphs, tenantId);
      } catch {
        // Non-fatal: cache still serves the translated payload
      }

      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      return res.json({
        ok: true,
        cached: false,
        lang: 'en',
        headline,
        deck,
        bodyParagraphs: finalBodyParagraphs,
        provider: result.providerUsed,
      });
    } catch {
      return res.status(502).json({ ok: false, error: 'Translation failed. Showing original Bengali.' });
    }
  });

  // Real neural TTS MP3 audio bulletin endpoint (edge-tts in Docker /opt/venv, cached in /tmp)
  const execFileAsync = promisify(execFile);
  const AUDIO_CACHE_DIR = path.join(os.tmpdir(), 'bv-audio-cache');
  const AUDIO_CACHE_MAX_FILES = 80;
  const inFlightAudio = new Map<string, Promise<boolean>>();

  app.get('/api/public/articles/:slug/audio', async (req, res) => {
    const tenantId = getRequestTenantId(req);
    const slug = decodeURIComponent(String(req.params.slug || '')).trim();
    const langParam = String(req.query.lang || 'bn').toLowerCase() === 'en' ? 'en' : 'bn';
    const article = getPublicArticleBySlug(slug, tenantId);
    if (!article) {
      return res.status(404).json({ ok: false, error: 'Article not found' });
    }

    const spokenText =
      langParam === 'en' && article.headlineEn
        ? [article.headlineEn, article.deckEn || '']
            .filter(Boolean)
            .join('. ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 750)
        : [article.headline, article.deck]
            .filter(Boolean)
            .join('। ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 750);

    if (!spokenText) {
      return res.status(422).json({ ok: false, error: 'No narration text available for this article.' });
    }

    const voice =
      langParam === 'en'
        ? process.env.EDGE_TTS_VOICE_EN?.trim() || 'en-US-AndrewNeural'
        : process.env.EDGE_TTS_VOICE?.trim() || 'bn-BD-NabanitaNeural';
    const cacheHash = crypto
      .createHash('sha256')
      .update(`${article.id}:${langParam}:${voice}:${spokenText}`)
      .digest('hex')
      .slice(0, 24);
    const mp3Path = path.join(AUDIO_CACHE_DIR, `${cacheHash}.mp3`);

    if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 1024) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      return res.sendFile(mp3Path);
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const quota = checkAssistantRateLimit(`${tenantId}:audio:${clientIp}`, 20, 15 * 60 * 1000);
    if (!quota.allowed) {
      return res.status(429).json({ ok: false, error: 'Audio synthesis rate limit reached. Try again shortly.' });
    }

    fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
    let pending = inFlightAudio.get(cacheHash);
    if (!pending) {
      const edgeTtsBin = fs.existsSync('/opt/venv/bin/edge-tts') ? '/opt/venv/bin/edge-tts' : 'edge-tts';
      const tmpTxt = path.join(AUDIO_CACHE_DIR, `${cacheHash}.${process.pid}.${Date.now()}.txt`);
      const tmpMp3 = path.join(AUDIO_CACHE_DIR, `${cacheHash}.${process.pid}.${Date.now()}.mp3`);
      pending = (async () => {
        try {
          fs.writeFileSync(tmpTxt, spokenText, 'utf-8');
          await execFileAsync(
            edgeTtsBin,
            ['--voice', voice, '--rate=+4%', '--file', tmpTxt, '--write-media', tmpMp3],
            { timeout: 45_000 },
          );
          if (!fs.existsSync(tmpMp3) || fs.statSync(tmpMp3).size <= 1024) {
            return false;
          }
          fs.renameSync(tmpMp3, mp3Path);
          try {
            const files = fs
              .readdirSync(AUDIO_CACHE_DIR)
              .filter((f) => f.endsWith('.mp3'))
              .map((f) => ({ f, m: fs.statSync(path.join(AUDIO_CACHE_DIR, f)).mtimeMs }))
              .sort((a, b) => a.m - b.m);
            while (files.length > AUDIO_CACHE_MAX_FILES) {
              const oldest = files.shift();
              if (oldest) fs.unlinkSync(path.join(AUDIO_CACHE_DIR, oldest.f));
            }
          } catch {
            // Non-fatal cleanup error
          }
          return true;
        } catch (err) {
          console.warn(
            `[audio-tts] synthesis failed for ${article.slug} (${langParam}):`,
            err instanceof Error ? err.message : err,
          );
          return false;
        } finally {
          try { if (fs.existsSync(tmpTxt)) fs.unlinkSync(tmpTxt); } catch { /* ignore */ }
          try { if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3); } catch { /* ignore */ }
          inFlightAudio.delete(cacheHash);
        }
      })();
      inFlightAudio.set(cacheHash, pending);
    }

    const ok = await pending;
    if (!ok || !fs.existsSync(mp3Path)) {
      return res.status(503).json({ ok: false, error: 'Neural audio stream temporarily unavailable.' });
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.setHeader('Accept-Ranges', 'bytes');
    return res.sendFile(mp3Path);
  });

  app.get('/api/public/articles/:slug', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const slug = decodeURIComponent(String(req.params.slug || '')).trim();
    const article = getPublicArticleBySlug(slug, tenantId);
    if (!article) {
      return res.status(404).json({ error: 'Article not found' });
    }
    const related = listPublicArticles(8, tenantId, 0, true)
      .filter((a) => a.id !== article.id)
      .slice(0, 4);
    return res.json({ article, related });
  });

  app.post('/api/public/newsletter', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const preferredEdition = String(req.body?.preferredEdition ?? 'daily_morning_bn').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা প্রদান করুন।' });
    }
    const subscriber = upsertNewsletterSubscriber(email, preferredEdition, tenantId);
    return res.status(201).json({
      ok: true,
      subscriber: {
        id: subscriber.id,
        status: subscriber.status,
        preferredEdition: subscriber.preferredEdition,
        subscribedAtUtc: subscriber.subscribedAtUtc,
      },
    });
  });

  app.post('/api/public/assistant', async (req, res) => {
    const tenantId = getRequestTenantId(req);
    const question = String(req.body?.question ?? '').trim();
    if (!question || question.length < 3 || question.length > 300) {
      return res.status(400).json({
        error: 'অনুগ্রহ করে ৩ থেকে ৩০০ অক্ষরের মধ্যে একটি প্রশ্ন লিখুন।',
      });
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const quota = checkAssistantRateLimit(
      `${tenantId}:public_ai:${clientIp}`,
      5,
      15 * 60 * 1000,
    );
    if (!quota.allowed) {
      return res.status(429).json({
        error: `দৈনিক/সেশন সীমা পূর্ণ হয়েছে (৫টি প্রশ্ন/১৫ মিনিট)। অনুগ্রহ করে ${quota.resetInSec} সেকেন্ড পর আবার চেষ্টা করুন।`,
        remaining: 0,
        resetInSec: quota.resetInSec,
      });
    }

    const published = listPublicArticles(8, tenantId, 0, true);
    const contextDigest = published
      .map(
        (a, idx) =>
          `[${idx + 1}] (${a.category}) ${a.headline}\nসারাংশ: ${a.deck}\nতথ্য: ${a.bodyParagraphs.slice(0, 2).join(' ')}\nসূত্র: ${a.sourceName}`,
      )
      .join('\n\n');

    if (hasAnyConfiguredAiProvider(process.env, tenantId)) {
      try {
        const aiResult = await executeAiWithFailover({
          task: 'text',
          tenantId,
          systemInstruction:
            'You are the Banglar Voice verified reader assistant. Answer briefly (2-4 sentences) in standard Bangladeshi Bengali (প্রমিত বাংলা) strictly using ONLY the verified published articles supplied. Never invent facts, never mention internal systems, and cite the source name.',
          prompt: `Verified Articles:\n${contextDigest}\n\nReader Question: ${question}`,
        });
        const answerText = aiResult.text?.trim();
        if (answerText) {
          return res.json({
            answerBn: answerText,
            citations: published.slice(0, 2).map((a) => ({
              title: a.headline,
              sourceName: a.sourceName,
            })),
            providerUsed: aiResult.providerUsed,
            remaining: quota.remaining,
            limit: 5,
          });
        }
      } catch (err) {
        console.warn(
          '[public/assistant] Multi-AI failover exhausted, falling back to verified article digest:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const tokens = question
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 1);
    const matched =
      published.find((a) =>
        tokens.some((tok) =>
          `${a.headline} ${a.deck} ${a.category} ${a.bodyParagraphs.join(' ')}`
            .toLowerCase()
            .includes(tok),
        ),
      ) ?? published[0];

    const fallbackAnswer = matched
      ? `${matched.headline} — ${matched.deck} (যাচাইকৃত সূত্র: ${matched.sourceName})`
      : 'এই মুহূর্তে কোনো যাচাইকৃত প্রতিবেদন পাওয়া যায়নি।';

    return res.json({
      answerBn: fallbackAnswer,
      citations: matched
        ? [{ title: matched.headline, sourceName: matched.sourceName }]
        : [],
      remaining: quota.remaining,
      limit: 5,
    });
  });

  // Safe confined static media serving for generated PNG cards, WAV audio, and MP4 videos
  app.get('/api/media/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename || '');
    if (!safeName || !/^[a-zA-Z0-9_.-]+$/.test(safeName)) {
      return res.status(400).json({ error: 'Invalid media filename' });
    }
    const resolvedPath = path.resolve(MEDIA_DIR, safeName);
    if (!resolvedPath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'Media asset not found' });
    }
    return res.sendFile(resolvedPath);
  });

  // ============================================================================
  // EDITORIAL DESK AUTHENTICATION ROUTES (BVAI_STAFF_TOKEN / Claimed Passcode)
  // ============================================================================

  app.get('/api/editorial/auth/status', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const envConfigured = Boolean(process.env.BVAI_STAFF_TOKEN?.trim());
    const claimed = getClaimedStaffPasscode(tenantId);
    const auth = resolveAuthenticatedStaff(req, tenantId);
    const mode = envConfigured
      ? 'env_token'
      : claimed
        ? 'claimed_passcode'
        : 'setup_required';
    res.json({
      tenantId,
      mode,
      authenticated: auth.authenticated,
      role: auth.role,
    });
  });

  app.post('/api/editorial/auth/claim', (req, res) => {
    const attempt = authLimiter.consume(authKey(req));
    if (!attempt.allowed) {
      res.setHeader('Retry-After', String(attempt.retryAfterSec));
      return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    }
    const tenantId = getRequestTenantId(req);
    if (process.env.BVAI_STAFF_TOKEN?.trim()) {
      return res.status(409).json({
        error: 'BVAI_STAFF_TOKEN is configured in server environment. Sign in using BVAI_STAFF_TOKEN.',
      });
    }
    if (getClaimedStaffPasscode(tenantId)) {
      return res.status(409).json({
        error: 'Staff passcode has already been claimed. Sign in with existing credentials.',
      });
    }
    const passcode = String(req.body?.passcode ?? '').trim();
    const requestedRole = String(req.body?.role ?? 'Editor-in-Chief');
    const role: AdminRoleName = isValidAdminRole(requestedRole)
      ? requestedRole
      : 'Editor-in-Chief';

    if (passcode.length < 8) {
      return res.status(400).json({
        error: 'Staff passcode must be at least 8 characters.',
      });
    }

    const { hashHex, saltHex } = hashStaffPasscode(passcode);
    const saved = saveClaimedStaffPasscode({
      passcodeHash: hashHex,
      passcodeSalt: saltHex,
      claimedByRole: role,
    }, tenantId);
    if (!saved) {
      return res.status(409).json({ error: 'Staff passcode already claimed.' });
    }

    const sessionToken = issueStaffSessionToken(role, 8 * 60 * 60 * 1000, tenantId);
    appendComplianceAuditLog({
      actorRole: role,
      surface: 'admin',
      action: 'STAFF_PASSCODE_CLAIMED',
      outcome: 'ALLOWED',
      detail: `Initial /editorial-desk staff credentials claimed by ${role} [${tenantId}].`,
    }, tenantId);

    return res.status(201).json({ token: sessionToken, role, tenantId });
  });

  app.post('/api/editorial/auth/login', (req, res) => {
    const attempt = authLimiter.consume(authKey(req));
    if (!attempt.allowed) {
      res.setHeader('Retry-After', String(attempt.retryAfterSec));
      return res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
    }
    const tenantId = getRequestTenantId(req);
    const passcode = String(req.body?.token ?? req.body?.passcode ?? '').trim();
    const requestedRole = String(req.body?.role ?? 'Editor-in-Chief');
    const role: AdminRoleName = isValidAdminRole(requestedRole)
      ? requestedRole
      : 'Editor-in-Chief';

    if (!passcode) {
      return res.status(401).json({ error: 'Staff token or passcode is required.' });
    }

    const envToken = process.env.BVAI_STAFF_TOKEN?.trim();
    let valid = false;
    if (envToken) {
      valid = timingSafeTokenEqual(passcode, envToken);
    } else {
      const claimed = getClaimedStaffPasscode(tenantId);
      if (claimed) {
        valid = verifyStaffPasscode(passcode, claimed.passcodeHash, claimed.passcodeSalt);
      }
    }

    if (!valid) {
      appendComplianceAuditLog({
        actorRole: role,
        surface: 'admin',
        action: 'STAFF_LOGIN',
        outcome: 'BLOCKED',
        detail: `Invalid BVAI_STAFF_TOKEN or staff passcode attempted on /editorial-desk [${tenantId}].`,
      }, tenantId);
      return res.status(401).json({ error: 'Invalid BVAI_STAFF_TOKEN or staff credentials.' });
    }

    const sessionToken = issueStaffSessionToken(role, 8 * 60 * 60 * 1000, tenantId);
    appendComplianceAuditLog({
      actorRole: role,
      surface: 'admin',
      action: 'STAFF_LOGIN',
      outcome: 'ALLOWED',
      detail: `Staff session issued for ${role} [${tenantId}].`,
    }, tenantId);

    authLimiter.reset(authKey(req));
    return res.json({ token: sessionToken, role, tenantId });
  });

  // ============================================================================
  // PROTECTED EDITORIAL CONTROL ROOM APIs (Require BVAI_STAFF_TOKEN + RBAC)
  // ============================================================================

  // Produce a complete verified broadcast package (Article + Strict JSON + Audio + MP4 Video)
  app.post(
    '/api/pipeline/produce',
    requireStaffAuth('canProduceStudio'),
    async (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const switches = getKillSwitchMap(tenantId);
      const actorRole = req.staffRole ?? 'Broadcast Producer';

      if (switches.emergency_broadcast_freeze) {
        const msg = 'Blocked by Admin Kill-Switch: Emergency Broadcast Freeze is ACTIVE.';
        appendComplianceAuditLog({
          actorRole,
          surface: 'studio',
          action: 'PIPELINE_PRODUCE',
          outcome: 'BLOCKED',
          detail: msg,
        }, tenantId);
        return res.status(423).json({ error: msg });
      }

      if (activePipelineTenants.has(tenantId)) {
        return res.status(409).json({
          error: 'Pipeline worker is currently producing a broadcast package. Please wait a moment.',
        });
      }

      const topicQuery = String(req.body?.topicQuery ?? '').trim();
      const cadenceType: CadenceType =
        req.body?.cadenceType === '14_min_article' ? '14_min_article' : 'peak_hour_video';
      const targetDurationSec = Number(req.body?.targetDurationSec ?? 42);
      const allowDuplicateOverride = Boolean(req.body?.allowDuplicateOverride);
      const forceBreaking = Boolean(req.body?.forceBreaking);

      if (!topicQuery || topicQuery.length < 3) {
        return res.status(400).json({ error: 'Please provide a news topic or event query (min 3 chars).' });
      }

      activePipelineTenants.add(tenantId);
      try {
        const result = await runAutonomousNewsPipeline({
          topicQuery,
          cadenceType,
          targetDurationSec,
          allowDuplicateOverride,
          forceBreaking,
          tenantId,
        });
        appendComplianceAuditLog({
          actorRole,
          surface: 'studio',
          action: 'PIPELINE_PRODUCE',
          outcome: 'ALLOWED',
          detail: `Produced verified package ${result.packageRecord.id}: ${result.packageRecord.contract.editorial_article.headline_bn}`,
        }, tenantId);
        return res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Pipeline execution failed';
        return res.status(422).json({ error: msg });
      } finally {
        activePipelineTenants.delete(tenantId);
      }
    },
  );

  // List produced broadcast packages (hydrated with live QC report) - Staff only
  app.get('/api/packages', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    const rawPackages = listBroadcastPackages(25, tenantId);
    const packages = rawPackages.map((pkg) => ({
      ...pkg,
      qcReport: evaluateBroadcastQcGate(pkg.contract),
    }));
    res.json({ packages });
  });

  // REPORTER APP ENDPOINTS (EXIF/C2PA Forensics + Policy-Gated Field Ingestion)
  app.post(
    '/api/reporter/inspect-media',
    requireStaffAuth('canSubmitField'),
    async (req, res) => {
      try {
        const sampleName = String(req.body?.sampleAsset ?? '').trim();
        const imageBase64 = String(req.body?.imageBase64 ?? '').trim();
        let buffer: Buffer;

        if (sampleName && /^[a-zA-Z0-9_.-]+$/.test(sampleName)) {
          const ext = path.extname(sampleName).toLowerCase();
          if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
            return res.status(400).json({ error: 'Only JPEG, PNG, or WebP media assets are allowed.' });
          }
          const candidatePath = path.join(MEDIA_DIR, path.basename(sampleName));
          if (!fs.existsSync(candidatePath)) {
            return res.status(404).json({ error: 'Sample media asset not found.' });
          }
          buffer = fs.readFileSync(candidatePath);
        } else if (imageBase64) {
          const mimeMatch = imageBase64.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
          if (imageBase64.startsWith('data:') && !mimeMatch) {
            return res.status(400).json({ error: 'Unsupported media MIME type. Use JPEG, PNG, or WebP.' });
          }
          const cleanB64 = imageBase64.replace(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i, '');
          if (cleanB64.length > 11_000_000) {
            return res.status(413).json({ error: 'Uploaded image exceeds 8 MB limit.' });
          }
          buffer = Buffer.from(cleanB64, 'base64');
        } else {
          return res.status(400).json({ error: 'Provide imageBase64 or sampleAsset for EXIF/C2PA inspection.' });
        }

        const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const isPng =
          buffer.length >= 8 &&
          buffer[0] === 0x89 &&
          buffer[1] === 0x50 &&
          buffer[2] === 0x4e &&
          buffer[3] === 0x47;
        const isWebp =
          buffer.length >= 12 &&
          buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buffer.subarray(8, 12).toString('ascii') === 'WEBP';
        if (buffer.length > 8 * 1024 * 1024 || (!isJpeg && !isPng && !isWebp)) {
          return res.status(400).json({ error: 'Invalid image file signature or size (max 8 MB JPEG/PNG/WebP).' });
        }

        const inspection = await inspectReporterMediaBuffer(buffer, 'reporter');
        // Promote verified photo buffer directly to public Supabase Storage so cards/portal never get broken local /api/media/ URLs
        const localFile = path.basename(inspection.previewUrl);
        const localPath = path.join(MEDIA_DIR, localFile);
        const storageBytes = fs.existsSync(localPath) ? fs.readFileSync(localPath) : buffer;
        const upload = await uploadReporterImageToPublicStorage(storageBytes, localFile, 'image/jpeg');
        return res.json({
          ...inspection,
          localFallbackUrl: inspection.previewUrl,
          publicMediaUrl: upload.uploaded && upload.publicUrl ? upload.publicUrl : null,
          previewUrl: upload.uploaded && upload.publicUrl ? upload.publicUrl : inspection.previewUrl,
          storageUploaded: upload.uploaded,
          storageReason: upload.reason ?? null,
        });
      } catch {
        return res.status(422).json({
          error: 'Failed to inspect media EXIF/C2PA metadata.',
        });
      }
    },
  );

  // Direct-to-Supabase Storage signed upload URL for reporter video clips (0 bytes buffered on Render 512 MB RAM!)
  app.post(
    '/api/reporter/video-upload-url',
    requireStaffAuth('canSubmitField'),
    async (req: AuthenticatedRequest, res) => {
      const filename = String(req.body?.filename ?? 'clip.mp4').trim();
      const contentType = String(req.body?.contentType ?? 'video/mp4').trim().toLowerCase();
      const sizeBytes = Number(req.body?.sizeBytes ?? 0);
      const maxBytes = Number(process.env.MAX_REPORTER_VIDEO_BYTES) || 50 * 1024 * 1024;
      const allowedMimes = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
      if (!allowedMimes.has(contentType)) {
        return res.status(400).json({ error: 'Only MP4, MOV (QuickTime), or WebM videos are supported.' });
      }
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
        return res.status(413).json({
          error: `Video size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB (free-tier safe cap).`,
        });
      }
      const draftId = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const signed = await createSignedVideoUploadUrl({ filename, contentType, sizeBytes, draftId });
      if (!signed.ok) {
        return res.status(503).json({
          error: `Direct video upload unavailable (${signed.reason ?? 'storage_unconfigured'}). Provide an HTTPS video URL or configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.`,
        });
      }
      return res.json({
        ok: true,
        draftId,
        bucket: signed.bucket,
        storagePath: signed.storagePath,
        signedUploadUrl: signed.signedUploadUrl,
        token: signed.token,
        maxBytes,
        whisperAutoTranscribeEligible: sizeBytes <= 24 * 1024 * 1024,
      });
    },
  );

  app.get('/api/reporter/submissions', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    res.json({ submissions: listFieldSubmissions(30, tenantId) });
  });

  app.post(
    '/api/reporter/submissions',
    requireStaffAuth('canSubmitField'),
    async (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Field Reporter';
      const switches = getKillSwitchMap(tenantId);
      const existingId = String(req.body?.id ?? '').trim();
      const headlineBn = String(req.body?.headlineBn ?? '').trim();
      const summaryBn = String(req.body?.summaryBn ?? '').trim();
      const reporterName = String(req.body?.reporterName ?? 'Field Correspondent').trim();
      const locationBn = String(req.body?.locationBn ?? 'ঢাকা, বাংলাদেশ').trim();
      const sourceCitation = String(req.body?.sourceCitation ?? '').trim();
      const visualType = String(req.body?.visualType ?? 'archive') as VisualType;
      const rawLabel = req.body?.mandatoryScreenLabelBn;
      const mandatoryScreenLabelBn: MandatoryScreenLabelBn | null =
        rawLabel && rawLabel !== 'none' ? (String(rawLabel) as MandatoryScreenLabelBn) : null;
      const licenseVerified = Boolean(req.body?.licenseVerified);
      const licenseProofUrl = String(req.body?.licenseProofUrl ?? '').trim();
      const taslCredit = String(req.body?.taslCredit ?? '').trim();
      const exifVerified = Boolean(req.body?.exifVerified);
      const exifSummary = String(req.body?.exifSummary ?? 'No EXIF block detected').trim();
      const c2paStatus = req.body?.c2paStatus === 'valid' ? 'valid' : 'absent';
      const phashHex = String(req.body?.phashHex ?? '0000000000000000').trim();
      const imagePreviewUrl = String(req.body?.imagePreviewUrl ?? '/api/media/sample_port.jpg').trim();
      const publicMediaUrlRaw = String(req.body?.publicMediaUrl ?? '').trim();
      const publicMediaUrl =
        publicMediaUrlRaw.startsWith('https://') &&
        !publicMediaUrlRaw.includes('/storage/v1/object/sign/') &&
        !publicMediaUrlRaw.includes('/storage/v1/object/authenticated/')
          ? publicMediaUrlRaw
          : imagePreviewUrl.startsWith('https://') &&
              !imagePreviewUrl.includes('/storage/v1/object/sign/') &&
              !imagePreviewUrl.includes('/storage/v1/object/authenticated/')
            ? imagePreviewUrl
            : null;
      const claimsVerified = Boolean(req.body?.claimsVerified ?? true);
      const requiresAuthorityApproval = Boolean(req.body?.requiresAuthorityApproval);
      const isBreaking = Boolean(req.body?.isBreaking);
      const parentRef = String(req.body?.parentRef ?? '').trim().slice(0, 80) || null;
      const videoStoragePath = String(req.body?.videoStoragePath ?? '').trim().slice(0, 240) || null;
      const videoUrlRaw = String(req.body?.videoUrl ?? '').trim();
      const videoUrl = videoUrlRaw.startsWith('https://') ? videoUrlRaw.slice(0, 500) : null;
      const videoMimeType = String(req.body?.videoMimeType ?? '').trim().slice(0, 64) || null;
      const videoSizeBytes = Number.isFinite(Number(req.body?.videoSizeBytes)) && Number(req.body?.videoSizeBytes) > 0
        ? Math.round(Number(req.body?.videoSizeBytes))
        : null;
      const videoDurationSec = Number.isFinite(Number(req.body?.videoDurationSec)) && Number(req.body?.videoDurationSec) > 0
        ? Math.round(Number(req.body?.videoDurationSec))
        : null;
      const requestedKind = String(req.body?.mediaKind ?? '').trim();
      const mediaKind: 'image' | 'video' | 'mixed' =
        requestedKind === 'video' || requestedKind === 'mixed'
          ? requestedKind
          : videoStoragePath || videoUrl
            ? 'video'
            : 'image';

      if (!headlineBn || headlineBn.length < 6) {
        return res.status(400).json({ error: 'Headline (minimum 6 characters) is required.' });
      }
      if (isBreaking && switches.emergency_broadcast_freeze) {
        return res.status(423).json({
          error: 'Emergency Broadcast Freeze kill-switch is active. Breaking live updates are temporarily held.',
        });
      }

      const policy = evaluateEditorialPolicyGate({
        headline: headlineBn,
        claimsVerified,
        sourceCitation,
        visualType,
        mandatoryScreenLabelBn,
        licenseVerified,
        licenseProofUrl,
        taslCredit,
        exifVerified,
        c2paStatus,
        killSwitches: switches,
        targetSurface: 'reporter',
      });

      if (!policy.allowed) {
        appendComplianceAuditLog({
          actorRole,
          surface: 'reporter',
          action: 'FIELD_SUBMISSION_POLICY_GATE',
          outcome: 'BLOCKED',
          detail: `${headlineBn.slice(0, 48)}: ${policy.violations.join(' | ')}`,
        }, tenantId);
        return res.status(422).json({
          error: policy.violations[0] ?? 'Editorial policy gate blocked submission.',
          policy,
        });
      }

      const allSubmissions = listFieldSubmissions(200, tenantId);
      const existing = existingId
        ? allSubmissions.find((item) => item.id === existingId)
        : undefined;
      const isResubmit = Boolean(existing && existing.reviewStatus === 'needs_info');
      const id = isResubmit && existing
        ? existing.id
        : `field_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

      // Compute thread update_seq automatically when parentRef matches prior updates
      const maxThreadSeq = parentRef
        ? allSubmissions
            .filter((s) => s.parentRef === parentRef && s.id !== id)
            .reduce((max, s) => Math.max(max, s.updateSeq ?? 1), 0)
        : 0;
      const updateSeq = isResubmit && existing
        ? existing.updateSeq ?? 1
        : parentRef
          ? maxThreadSeq + 1
          : 1;

      const record = saveFieldSubmission({
        id,
        reporterName,
        locationBn,
        headlineBn,
        summaryBn: summaryBn || headlineBn,
        sourceCitation,
        visualType,
        mandatoryScreenLabelBn,
        licenseVerified,
        licenseProofUrl,
        taslCredit,
        exifVerified,
        exifSummary,
        c2paStatus,
        phashHex,
        imagePreviewUrl,
        policyPassed: true,
        policyViolations: [],
        reviewStatus: 'pending_review',
        aiMissingFields: [],
        aiFeedbackBn: null,
        aiScore: isResubmit ? existing?.aiScore ?? null : null,
        needsInfoAtUtc: null,
        supabaseReportId: isResubmit ? existing?.supabaseReportId ?? null : null,
        requiresAuthorityApproval: requiresAuthorityApproval || Boolean(existing?.requiresAuthorityApproval),
        mediaKind,
        videoUrl,
        videoStoragePath,
        videoMimeType,
        videoSizeBytes,
        videoDurationSec,
        isBreaking,
        parentRef,
        updateSeq,
        publicMediaUrl,
      }, tenantId);

      // Bridge Track A -> canonical Track B (public.field_reports) with 6s timeout
      const cloudMirror = await mirrorFieldSubmissionToCanonicalSupabase(record);
      recordLocalAgentRun({
        idempotencyKey: `submit:${record.id}:seq${record.updateSeq ?? 1}:${isResubmit ? 'resub' : 'init'}`,
        submissionId: record.id,
        decision: isBreaking ? 'queued_breaking_triage' : 'queued_pending_review',
        status: cloudMirror.synced ? 'completed' : 'retry_scheduled',
        channels: [
          'web',
          'card',
          'telegram',
          ...(mediaKind === 'video' ? ['video_queue'] : []),
          ...(isBreaking ? ['tv_breaking_banner'] : []),
        ],
        lastError: cloudMirror.synced ? null : cloudMirror.reason ?? null,
      }, tenantId);

      appendComplianceAuditLog({
        actorRole,
        surface: 'reporter',
        action: isResubmit
          ? 'FIELD_SUBMISSION_RESUBMITTED'
          : isBreaking
            ? 'BREAKING_UPDATE_QUEUED'
            : 'FIELD_SUBMISSION_QUEUED_FOR_REVIEW',
        outcome: 'ALLOWED',
        detail: `${isResubmit ? 'Resubmitted' : 'Held'} ${record.id} [${mediaKind}${isBreaking ? `, BREAKING #${updateSeq}` : ''}] -> pending_review (canonicalSync=${cloudMirror.synced}${cloudMirror.reportId ? `, report=${cloudMirror.reportId}` : ''})`,
      }, tenantId);

      return res.status(isResubmit ? 200 : 201).json({
        submission: {
          ...record,
          supabaseReportId: cloudMirror.reportId ?? record.supabaseReportId ?? null,
        },
        policy,
        canonicalSync: cloudMirror,
        requiresHumanApproval: true,
      });
    },
  );

  app.get('/api/admin/pending', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    const pendingStatuses = new Set([
      'ready_for_approval',
      'pending_review',
      'pending_human_approval',
      'needs_info',
    ]);
    const rank: Record<string, number> = {
      ready_for_approval: 0,
      pending_review: 1,
      pending_human_approval: 2,
      needs_info: 3,
    };
    const pending = listFieldSubmissions(100, tenantId)
      .filter((s) => pendingStatuses.has(s.reviewStatus))
      .sort((a, b) => (rank[a.reviewStatus] ?? 9) - (rank[b.reviewStatus] ?? 9));
    res.json({ pending_count: pending.length, items: pending });
  });

  for (const [route, nextStatus, auditAction, outcome] of [
    ['/api/admin/approve', 'approved', 'FIELD_SUBMISSION_APPROVED', 'ALLOWED'],
    ['/api/admin/reject', 'rejected', 'FIELD_SUBMISSION_REJECTED', 'BLOCKED'],
  ] as const) {
    app.post(route, requireStaffAuth(), async (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const roles = listRbacRoles(tenantId);
      const canVerify = checkRolePermission(roles, actorRole, 'canVerifyForensics').allowed;
      const canAdmin = checkRolePermission(roles, actorRole, 'canToggleKillSwitch').allowed;
      const canStudio = checkRolePermission(roles, actorRole, 'canProduceStudio').allowed;
      if (!canVerify && !canAdmin && !canStudio) {
        return res.status(403).json({ error: `Role "${actorRole}" lacks review permission.` });
      }
      const id = String(req.body?.id ?? '').trim();
      const note = String(req.body?.note ?? '').trim();
      const authorityApproval = Boolean(req.body?.authorityApproval);
      if (!id) return res.status(400).json({ error: 'Submission id is required.' });

      const existing = listFieldSubmissions(200, tenantId).find((item) => item.id === id);
      if (!existing) return res.status(404).json({ error: 'Submission not found.' });
      if (existing.reviewStatus === 'approved' || existing.reviewStatus === 'rejected') {
        return res.status(409).json({
          error: `Submission already ${existing.reviewStatus} by ${existing.reviewedByRole ?? 'another editor'}.`,
          submission: existing,
        });
      }
      // Preserve dual authority gate for sensitive/critical stories
      if (nextStatus === 'approved' && existing.requiresAuthorityApproval) {
        if (!canAdmin || !authorityApproval) {
          return res.status(403).json({
            error: 'Critical story requires Admin/Editor-in-Chief with explicit authority approval.',
          });
        }
      }

      const updated = setFieldSubmissionReviewStatus(
        id,
        nextStatus,
        actorRole,
        note,
        tenantId,
        { requireUnlocked: true },
      );
      if (!updated) {
        return res.status(409).json({
          error: 'Submission was concurrently reviewed by another operator. Refresh queue.',
        });
      }

      // Sync final review status to canonical public.field_reports & promote approved stories to public.articles (+ video queue if video)
      const reportSync = await mirrorFieldSubmissionToCanonicalSupabase(updated);
      const articlePublish =
        nextStatus === 'approved'
          ? await publishApprovedSubmissionToPublicArticles(
              { ...updated, supabaseReportId: reportSync.reportId ?? updated.supabaseReportId ?? null },
              actorRole,
            )
          : null;

      recordLocalAgentRun({
        idempotencyKey: `hitl:${updated.id}:${nextStatus}`,
        submissionId: updated.id,
        decision: nextStatus === 'approved' ? 'approved_published' : 'rejected_held',
        status: 'completed',
        channels:
          nextStatus === 'approved'
            ? [
                'web',
                'card',
                'telegram',
                ...(articlePublish?.videoJobQueued ? ['video_queue'] : []),
                ...(updated.isBreaking ? ['tv_breaking_banner'] : []),
              ]
            : [],
      }, tenantId);

      appendComplianceAuditLog({
        actorRole,
        surface: canAdmin ? 'admin' : 'studio',
        action: auditAction,
        outcome,
        detail: `${nextStatus} ${updated.id} by ${actorRole}${articlePublish?.articleId ? ` -> public.articles:${articlePublish.articleId}` : ''}${articlePublish?.videoJobQueued ? ` + video_queue:${articlePublish.videoJobStatus ?? 'queued'}` : ''}${note ? ` (${note.slice(0, 80)})` : ''}`,
      }, tenantId);
      return res.json({
        ok: true,
        submission: updated,
        canonicalSync: reportSync,
        publishedArticle: articlePublish,
        articlesUncapped: true,
      });
    });
  }

  // PUBLIC LIVE & VOD STATUS (Reader & TV apps; respects emergency_broadcast_freeze)
  app.get('/api/live/status', (req, res) => {
    const tenantId = getRequestTenantId(req);
    const switches = getKillSwitchMap(tenantId);
    const liveState = getYouTubeLiveState(tenantId);
    const frozen = Boolean(switches.emergency_broadcast_freeze);
    const latestVideoId = listYouTubeVideos(1, tenantId)[0]?.youtubeVideoId;
    const latestVod =
      liveState?.vodUrl ||
      (latestVideoId ? `https://www.youtube.com/watch?v=${latestVideoId}` : null);
    const isLiveNow = Boolean(liveState?.isLiveNow && !frozen);
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30, stale-while-revalidate=60');
    return res.json({
      ok: true,
      emergencyFreeze: frozen,
      isLiveNow,
      youtubeLiveVideoId: liveState?.youtubeLiveVideoId ?? null,
      youtubeBroadcastStatus: frozen ? 'ended_vod' : (liveState?.youtubeBroadcastStatus ?? null),
      vodUrl: frozen ? latestVod : (liveState?.vodUrl ?? null),
      titleBn: liveState?.titleBn ?? null,
      fallbackMode: frozen ? (latestVod ? 'latest_vod' : 'static_slate') : null,
      fallbackVodUrl: latestVod,
      updatedAtUtc: liveState?.updatedAtUtc ?? null,
    });
  });

  // VIDEO DAILY QUOTA STATUS (Articles remain uncapped!)
  app.get('/api/admin/video-quota', requireStaffAuth(), async (_req: AuthenticatedRequest, res) => {
    const quota = await checkVideoDailyQuota();
    return res.json({ ok: true, quota });
  });

  // YOUTUBE LIVE -> PRODUCTION & VOD ARCHIVE SYNC (Low-quota videos.list?part=liveStreamingDetails,snippet,status)
  app.post(
    '/api/admin/youtube-live/sync',
    requireStaffAuth('canToggleKillSwitch'),
    async (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const rawId = String(req.body?.youtubeLiveVideoId ?? '').trim();
      const articleId = req.body?.articleId ? String(req.body.articleId).trim() : null;
      const customTitleBn = req.body?.titleBn ? String(req.body.titleBn).trim() : '';

      if (!/^[A-Za-z0-9_-]{11}$/.test(rawId)) {
        return res.status(400).json({ error: 'Valid 11-character YouTube video ID is required.' });
      }

      const switches = getKillSwitchMap(tenantId);
      const latestVideoId = listYouTubeVideos(1, tenantId)[0]?.youtubeVideoId;
      const latestVodFallback = latestVideoId
        ? `https://www.youtube.com/watch?v=${latestVideoId}`
        : null;

      const lookup = await fetchYouTubeVideoLiveDetails(rawId, tenantId);
      if (!lookup.ok || !lookup.details) {
        return res.status(502).json({
          error: lookup.error || 'youtube_videos_list_failed',
          emergencyFreeze: Boolean(switches.emergency_broadcast_freeze),
          fallbackMode: latestVodFallback ? 'latest_vod' : 'static_slate',
          fallbackVodUrl: latestVodFallback,
        });
      }

      const det = lookup.details;
      // Enforce emergency_broadcast_freeze: NEVER flip is_live_now=true during freeze!
      if (det.isLiveNow && switches.emergency_broadcast_freeze) {
        appendComplianceAuditLog({
          actorRole,
          surface: 'admin',
          action: 'YOUTUBE_LIVE_BLOCKED_BY_FREEZE',
          outcome: 'BLOCKED',
          detail: `Blocked live activation for ${det.videoId} (emergency_broadcast_freeze=true)`,
        }, tenantId);
        return res.status(423).json({
          error: 'emergency_broadcast_freeze is active. Live stream activation blocked.',
          emergencyFreeze: true,
          fallbackMode: latestVodFallback ? 'latest_vod' : 'static_slate',
          fallbackVodUrl: latestVodFallback,
          youtubeDetails: det,
        });
      }

      const syncResult = await syncYouTubeLiveBroadcastToCloud({
        youtubeLiveVideoId: det.videoId,
        youtubeBroadcastStatus: det.youtubeBroadcastStatus,
        isLiveNow: det.isLiveNow,
        vodUrl: det.vodUrl,
        titleBn: customTitleBn || det.title,
        thumbnailUrl: det.thumbnailUrl,
        articleId,
        tenantId,
      });

      appendComplianceAuditLog({
        actorRole,
        surface: 'admin',
        action: det.isLiveNow ? 'YOUTUBE_LIVE_ACTIVATED' : `YOUTUBE_LIVE_SYNC:${det.youtubeBroadcastStatus}`,
        outcome: 'UPDATED',
        detail: `${det.videoId} -> status=${det.youtubeBroadcastStatus}, is_live_now=${det.isLiveNow}, vod=${det.vodUrl ?? 'none'}`,
      }, tenantId);

      return res.json({
        ok: true,
        youtubeDetails: det,
        sync: syncResult,
        liveState: getYouTubeLiveState(tenantId),
      });
    },
  );

  // AI NEWSROOM AGENT & CIRCUIT BREAKER GOVERNANCE (RBAC-Protected)
  app.get('/api/admin/agent-status', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    return res.json({
      ok: true,
      config: getAiAgentConfig(tenantId),
      circuitBreakers: listChannelCircuitBreakers(tenantId),
      recentRuns: listLocalAgentRuns(25, tenantId),
    });
  });

  app.post(
    '/api/admin/agent-config',
    requireStaffAuth('canToggleKillSwitch'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const tierRaw = String(req.body?.autonomyTier ?? 'assisted_hitl');
      const autonomyTier: AgentAutonomyTier =
        tierRaw === 'policy_fast_track' ? 'policy_fast_track' : 'assisted_hitl';
      const fastTrackMinScore = Number(req.body?.fastTrackMinScore ?? 92);
      const config = setAiAgentConfig({ autonomyTier, fastTrackMinScore, updatedByRole: actorRole }, tenantId);
      appendComplianceAuditLog({
        actorRole,
        surface: 'admin',
        action: 'AI_AGENT_CONFIG_UPDATED',
        outcome: 'UPDATED',
        detail: `autonomyTier=${config.autonomyTier}, fastTrackMinScore=${config.fastTrackMinScore}`,
      }, tenantId);
      return res.json({ ok: true, config });
    },
  );

  app.post(
    '/api/admin/circuit-breakers/reset',
    requireStaffAuth('canToggleKillSwitch'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const channel = String(req.body?.channel ?? '') as CircuitBreakerChannel;
      if (!['facebook', 'telegram', 'supabase', 'video_queue'].includes(channel)) {
        return res.status(400).json({ error: 'Invalid circuit breaker channel.' });
      }
      const circuitBreakers = resetChannelCircuitBreaker(channel, tenantId);
      appendComplianceAuditLog({
        actorRole,
        surface: 'admin',
        action: `CIRCUIT_BREAKER_RESET:${channel}`,
        outcome: 'UPDATED',
        detail: `Reset ${channel} circuit breaker to closed by ${actorRole}`,
      }, tenantId);
      return res.json({ ok: true, circuitBreakers });
    },
  );

  // ADMIN GOVERNANCE ENDPOINTS (5-Role RBAC + Kill-Switches + Encrypted Key Vault + Social Logs)
  app.get('/api/admin/governance', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    const bridge = getCloudBridgeStatus();
    res.json({
      tenantId,
      roles: listRbacRoles(tenantId),
      killSwitches: listKillSwitches(tenantId),
      auditLogs: listComplianceAuditLogs(50, tenantId),
      aiProviderKeys: listAiProviderKeyMetadata(tenantId),
      configuredAiProviders: getConfiguredAiProviders(process.env, tenantId),
      aiDiagnostics: getRecentAiProviderDiagnostics(20),
      cloudBridge: bridge,
      videoCapabilities: getVideoPipelineCapabilities(),
      socialPublishLogs: listSocialPublishLogs(30, tenantId),
      dbBackend: bridge.mode,
      counts: {
        packages: listBroadcastPackages(50, tenantId).length,
        submissions: listFieldSubmissions(50, tenantId).length,
        entities: listSemanticEntities(tenantId).length,
        articles: listPublicArticles(50, tenantId).length,
        videos: listYouTubeVideos(10, tenantId).length,
        epaperEditions: listEpaperEditions(20, tenantId).length,
        newsletterSubscribers: listNewsletterSubscribers(200, tenantId).length,
      },
    });
  });

  app.post(
    '/api/admin/kill-switches',
    requireStaffAuth('canToggleKillSwitch'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const switchKey = String(req.body?.switchKey ?? '') as KillSwitchKey;
      const enabled = Boolean(req.body?.enabled);

      const existing = listKillSwitches(tenantId).find((k) => k.switchKey === switchKey);
      if (!existing) {
        return res.status(400).json({ error: `Unknown kill-switch "${switchKey}".` });
      }

      setKillSwitchState({ switchKey, enabled, updatedByRole: actorRole }, tenantId);
      appendComplianceAuditLog({
        actorRole,
        surface: 'admin',
        action: `KILL_SWITCH:${switchKey}`,
        outcome: 'UPDATED',
        detail: `${existing.label} set to ${enabled ? 'ACTIVE' : 'CLEARED'} by ${actorRole}`,
      }, tenantId);

      return res.json({
        killSwitches: listKillSwitches(tenantId),
        killSwitchMap: getKillSwitchMap(tenantId),
        auditLogs: listComplianceAuditLogs(50, tenantId),
      });
    },
  );

  app.post(
    '/api/admin/ai-keys',
    requireStaffAuth('canToggleKillSwitch'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const providerId = String(req.body?.providerId ?? '').trim().toLowerCase();
      const displayName = String(req.body?.displayName ?? providerId).trim();
      const plaintextKey = String(req.body?.apiKey ?? '').trim();

      if (!/^[a-z0-9_-]{2,32}$/.test(providerId) || plaintextKey.length < 8) {
        return res.status(400).json({
          error: 'Valid providerId (2-32 chars) and apiKey (min 8 chars) are required.',
        });
      }

      const saved = saveAiProviderKey({
        providerId,
        displayName,
        plaintextKey,
        updatedByRole: actorRole,
      }, tenantId);

      appendComplianceAuditLog({
        actorRole,
        surface: 'admin',
        action: `AI_VAULT_KEY_UPSERT:${providerId}`,
        outcome: 'UPDATED',
        detail: `Encrypted AES-256-GCM vault key updated for ${displayName} (${saved.keyHint})`,
      }, tenantId);

      return res.status(201).json({
        key: saved,
        aiProviderKeys: listAiProviderKeyMetadata(tenantId),
      });
    },
  );

  app.post(
    '/api/admin/social-publish',
    requireStaffAuth('canProduceStudio'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Broadcast Producer';
      const packageId = String(req.body?.packageId ?? '').trim();
      const channel = String(req.body?.channel ?? 'portal') as
        | 'youtube'
        | 'facebook'
        | 'x_wire'
        | 'portal'
        | 'tv_playout';
      const status = String(req.body?.status ?? 'published') as
        | 'published'
        | 'queued'
        | 'blocked';
      const externalRef = String(req.body?.externalRef ?? '').trim();
      const detail = String(req.body?.detail ?? '').trim();

      if (!packageId || !detail) {
        return res.status(400).json({ error: 'packageId and detail are required.' });
      }

      const log = recordSocialPublishLog({
        id: `soc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        packageId,
        channel,
        status,
        externalRef,
        detail,
      }, tenantId);

      appendComplianceAuditLog({
        actorRole,
        surface: 'studio',
        action: `SOCIAL_PUBLISH:${channel}`,
        outcome: status === 'blocked' ? 'BLOCKED' : 'ALLOWED',
        detail: `${packageId}: ${detail}`,
      }, tenantId);

      return res.status(201).json({ log });
    },
  );

  // Bengali Social Photo Card PNG Generator (Staff only)
  app.post(
    '/api/social/photo-card',
    requireStaffAuth('canProduceStudio'),
    async (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const headlineBn = String(
        req.body?.headlineBn ??
          'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
      ).trim();
      const microLabelBn = String(
        req.body?.microLabelBn ?? 'বাংলার ভয়েস · প্রতীকী ছবি · যাচাইকৃত বুলেটিন',
      ).trim();
      const accentColor =
        req.body?.accentColor === '#D9232E' ? '#D9232E' : '#D4AF37';

      if (headlineBn.length < 4) {
        return res.status(400).json({ error: 'Valid headlineBn is required.' });
      }

      try {
        const cardId = `social_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const generated = await generateBengaliSocialPhotoCard({
          cardId,
          headlineBn,
          microLabelBn,
          accentColor,
        });
        return res.status(201).json({
          ok: true,
          cardUrl: generated.cardUrl,
          byteLength: generated.byteLength,
          pngSignatureValid: generated.pngSignatureValid,
          outbox: listSocialPublishLogs(10, tenantId),
        });
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Social PNG card generation failed.',
        });
      }
    },
  );

  app.get('/api/social/photo-card', requireStaffAuth(), async (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    try {
      const generated = await generateBengaliSocialPhotoCard({
        cardId: 'studio_preview_social',
        headlineBn: String(
          req.query?.headlineBn ??
            'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
        ).trim(),
        microLabelBn: String(
          req.query?.microLabelBn ?? 'বাংলার ভয়েস · প্রতীকী ছবি · যাচাইকৃত বুলেটিন',
        ).trim(),
        accentColor: req.query?.accentColor === '#D9232E' ? '#D9232E' : '#D4AF37',
      });
      if (req.query?.format === 'png') {
        return res.type('image/png').sendFile(generated.cardOutPath);
      }
      return res.json({
        ok: true,
        cardUrl: generated.cardUrl,
        byteLength: generated.byteLength,
        pngSignatureValid: generated.pngSignatureValid,
        outbox: listSocialPublishLogs(10, tenantId),
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to render preview PNG card.',
      });
    }
  });

  // Full 5-App & Content Health Check (Staff only: HTTP 401 without valid credentials)
  app.get('/api/studio/full-e2e-check', requireStaffAuth(), async (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    try {
      const report = await runStudioFullE2ECheck(tenantId);
      appendComplianceAuditLog({
        actorRole: req.staffRole ?? 'Broadcast Producer',
        surface: 'studio',
        action: 'STUDIO_FULL_E2E_CHECK',
        outcome: report.overallStatus === 'PASS' ? 'ALLOWED' : 'BLOCKED',
        detail: `${report.checks.filter((c) => c.status === 'PASS').length}/5 subsystems passed [${report.dbBackend}]`,
      }, tenantId);
      return res.json(report);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        overallStatus: 'FAIL',
        error: err instanceof Error ? err.message : 'E2E check execution failed.',
      });
    }
  });

  // SMART TV 10-FOOT POLICY-GATED PLAYOUT ENDPOINT (Canonical public.articles/videos with local fallback)
  app.get('/api/tv/playout', requireStaffAuth(), async (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    const switches = getKillSwitchMap(tenantId);
    const items: TvPlayoutItem[] = [];
    let sourceMode: 'supabase_canonical' | 'local_fallback' = 'local_fallback';

    const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    if (supabaseUrl && serviceKey) {
      try {
        const headers = {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Accept-Profile': 'public',
        };
        let [vidRes, artRes] = await Promise.all([
          fetch(
            `${supabaseUrl}/rest/v1/videos?status=in.(published,live)&select=id,title_bn,thumbnail_url,duration_sec,category_key,published_at,youtube_id,is_live,youtube_live_video_id,youtube_broadcast_status,is_live_now,vod_url&order=is_live_now.desc.nullslast,published_at.desc.nullslast&limit=8`,
            { headers, signal: AbortSignal.timeout(5000) },
          ),
          fetch(
            `${supabaseUrl}/rest/v1/articles?status=eq.published&select=id,title_bn,featured_image,thumbnail_url,source_name,source_url,image_rights_verified,human_verified,is_breaking,parent_ref,update_seq,published_at,youtube_live_video_id,youtube_broadcast_status,is_live_now,vod_url&order=is_live_now.desc.nullslast,is_breaking.desc.nullslast,published_at.desc.nullslast&limit=12`,
            { headers, signal: AbortSignal.timeout(5000) },
          ),
        ]);
        if (vidRes.status === 400 || artRes.status === 400) {
          // Graceful fallback if YouTube Live/VOD columns migration is not yet pushed
          [vidRes, artRes] = await Promise.all([
            vidRes.ok
              ? Promise.resolve(vidRes)
              : fetch(
                  `${supabaseUrl}/rest/v1/videos?status=eq.published&select=id,title_bn,thumbnail_url,duration_sec,category_key,published_at,youtube_id,is_live&order=published_at.desc.nullslast&limit=8`,
                  { headers, signal: AbortSignal.timeout(5000) },
                ),
            artRes.ok
              ? Promise.resolve(artRes)
              : fetch(
                  `${supabaseUrl}/rest/v1/articles?status=eq.published&select=id,title_bn,featured_image,thumbnail_url,source_name,source_url,image_rights_verified,human_verified,is_breaking,parent_ref,update_seq,published_at&order=is_breaking.desc.nullslast,published_at.desc.nullslast&limit=12`,
                  { headers, signal: AbortSignal.timeout(5000) },
                ),
          ]);
        }
        const pubVideos = vidRes.ok ? ((await vidRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
        const pubArticles = artRes.ok ? ((await artRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];

        for (const v of pubVideos) {
          const headline = String(v.title_bn ?? '').trim();
          if (!headline) continue;
          const rawLiveFlag = Boolean(v.is_live_now || v.is_live);
          const isLiveNow = rawLiveFlag && !switches.emergency_broadcast_freeze;
          const ytId = String(v.youtube_live_video_id ?? v.youtube_id ?? '').trim() || null;
          const rawStatus = String(v.youtube_broadcast_status ?? '');
          const ytStatus: 'upcoming' | 'live' | 'ended_vod' | null =
            rawStatus === 'upcoming' || rawStatus === 'live' || rawStatus === 'ended_vod'
              ? rawStatus
              : rawLiveFlag
                ? 'live'
                : ytId
                  ? 'ended_vod'
                  : null;
          const vodUrl = v.vod_url
            ? String(v.vod_url)
            : ytId && ytStatus === 'ended_vod'
              ? `https://www.youtube.com/watch?v=${ytId}`
              : null;
          items.push({
            id: `yt_${String(v.id)}`,
            headlineBn: headline,
            microLabelBn: isLiveNow
              ? '🔴 লাইভ সম্প্রচার · YouTube Live'
              : ytStatus === 'ended_vod'
                ? 'বাংলার ভয়েস · VOD আর্কাইভ'
                : 'বাংলার ভয়েস · ২৪ নিউজ ভিডিও',
            accentColor: isLiveNow ? '#D9232E' : '#D4AF37',
            imageUrl: String(v.thumbnail_url ?? '/api/media/sample_port.jpg'),
            visualType: 'graphics_card',
            mandatoryScreenLabelBn: isLiveNow ? null : 'প্রতীকী ছবি',
            taslCredit: 'Banglar Voice Broadcast',
            sourceCitation: vodUrl || 'https://www.banglarvoice24news.com',
            durationSec: Number(v.duration_sec ?? 42) || 42,
            policyResult: rawLiveFlag && switches.emergency_broadcast_freeze
              ? { allowed: false, violations: ['emergency_broadcast_freeze active — fallback to static slate or VOD'], checks: [] }
              : { allowed: true, violations: [], checks: [] },
            origin: 'studio_package',
            youtubeLiveVideoId: ytId,
            youtubeBroadcastStatus: ytStatus,
            isLiveNow,
            vodUrl,
          });
        }

        for (const a of pubArticles) {
          const headline = String(a.title_bn ?? '').trim();
          if (!headline) continue;
          const isBreaking = Boolean(a.is_breaking) && Boolean(switches.tv_breaking_banner_override);
          const isLiveNow = Boolean(a.is_live_now) && !switches.emergency_broadcast_freeze;
          const seq = Number(a.update_seq ?? 1) || 1;
          const rawImg = String(a.featured_image ?? a.thumbnail_url ?? '').trim();
          const safeImg =
            rawImg.startsWith('https://') && !rawImg.includes('/storage/v1/object/sign/')
              ? rawImg
              : '/api/media/sample_port.jpg';
          const ytLiveId = a.youtube_live_video_id ? String(a.youtube_live_video_id) : null;
          const rawArtStatus = String(a.youtube_broadcast_status ?? '');
          const artYtStatus: 'upcoming' | 'live' | 'ended_vod' | null =
            rawArtStatus === 'upcoming' || rawArtStatus === 'live' || rawArtStatus === 'ended_vod'
              ? rawArtStatus
              : null;
          items.push({
            id: `art_${String(a.id)}`,
            headlineBn: headline,
            microLabelBn: isLiveNow
              ? '🔴 লাইভ এখন · YouTube Live'
              : isBreaking
                ? `🔴 ব্রেকিং নিউজ · আপডেট #${seq}`
                : a.human_verified
                  ? 'বাংলার ভয়েস · যাচাইকৃত সংবাদ'
                  : 'বাংলার ভয়েস · সর্বশেষ',
            accentColor: isLiveNow || isBreaking ? '#D9232E' : '#D4AF37',
            imageUrl: safeImg,
            visualType: a.image_rights_verified && safeImg.startsWith('https://') ? 'exact_footage' : 'graphics_card',
            mandatoryScreenLabelBn: a.image_rights_verified && safeImg.startsWith('https://') ? null : 'প্রতীকী ছবি',
            taslCredit: String(a.source_name ?? 'বাংলার ভয়েস ডেস্ক'),
            sourceCitation: String(a.source_url ?? 'https://www.banglarvoice24news.com'),
            durationSec: isLiveNow || isBreaking ? 55 : 42,
            policyResult: { allowed: true, violations: [], checks: [] },
            origin: 'field_submission',
            youtubeLiveVideoId: ytLiveId,
            youtubeBroadcastStatus: artYtStatus,
            isLiveNow,
            vodUrl: a.vod_url ? String(a.vod_url) : null,
          });
        }
        if (items.length > 0) {
          sourceMode = 'supabase_canonical';
        }
      } catch {
        // Gracefully fall back to local packages / approved submissions below
      }
    }

    // Fallback to local broadcast_packages and approved field_submissions ONLY when canonical cloud queue is empty
    if (items.length === 0) {
      const rawPackages = listBroadcastPackages(12, tenantId);
      const submissions = listFieldSubmissions(12, tenantId);

      for (const pkg of rawPackages) {
        const asset = pkg.contract.visual_assets[0];
        const policyResult = evaluateEditorialPolicyGate({
          headline: pkg.contract.editorial_article.headline_bn,
          claimsVerified: pkg.contract.pipeline_meta.verification_status === 'VERIFIED',
          sourceCitation: pkg.contract.editorial_article.sources[0]?.url ?? '',
          visualType: asset?.visual_type ?? 'graphics_card',
          mandatoryScreenLabelBn: asset?.mandatory_screen_label_bn ?? 'প্রতীকী ছবি',
          licenseVerified: Boolean(asset?.license_verified),
          licenseProofUrl: asset?.license_proof_url ?? '',
          taslCredit: asset?.tasl_credit ?? '',
          exifVerified: Boolean(asset?.forensics.exif_verified),
          c2paStatus: asset?.forensics.c2pa_status ?? 'absent',
          killSwitches: switches,
          targetSurface: 'tv',
        });
        items.push({
          id: pkg.id,
          headlineBn: pkg.contract.render_directives.screen_elements.headline_text,
          microLabelBn: pkg.contract.render_directives.screen_elements.micro_label,
          accentColor: pkg.contract.render_directives.accent_color,
          imageUrl: pkg.cardImageUrl,
          visualType: asset?.visual_type ?? 'graphics_card',
          mandatoryScreenLabelBn: asset?.mandatory_screen_label_bn ?? 'প্রতীকী ছবি',
          taslCredit: asset?.tasl_credit ?? 'Banglar Voice Studio',
          sourceCitation: pkg.contract.editorial_article.sources[0]?.url ?? '',
          durationSec: pkg.audioDurationSec || 42,
          policyResult,
          origin: 'studio_package',
        });
      }

      for (const sub of submissions) {
        if (sub.reviewStatus !== 'approved') continue;
        const policyResult = evaluateEditorialPolicyGate({
          headline: sub.headlineBn,
          claimsVerified: true,
          sourceCitation: sub.sourceCitation,
          visualType: sub.visualType,
          mandatoryScreenLabelBn: sub.mandatoryScreenLabelBn,
          licenseVerified: sub.licenseVerified,
          licenseProofUrl: sub.licenseProofUrl,
          taslCredit: sub.taslCredit,
          exifVerified: sub.exifVerified,
          c2paStatus: sub.c2paStatus,
          killSwitches: switches,
          targetSurface: 'tv',
        });
        items.push({
          id: sub.id,
          headlineBn: sub.headlineBn,
          microLabelBn: sub.mandatoryScreenLabelBn
            ? `বাংলার ভয়েস · ${sub.mandatoryScreenLabelBn} · ${sub.locationBn}`
            : `বাংলার ভয়েস · ${sub.locationBn}`,
          accentColor: '#D4AF37',
          imageUrl: sub.imagePreviewUrl,
          visualType: sub.visualType,
          mandatoryScreenLabelBn: sub.mandatoryScreenLabelBn,
          taslCredit: sub.taslCredit,
          sourceCitation: sub.sourceCitation,
          durationSec: 42,
          policyResult,
          origin: 'field_submission',
        });
      }
    }

    res.json({
      tenantId,
      sourceMode,
      killSwitches: switches,
      items,
    });
  });

  // Normalizer & Pre-Publish QC (Staff only)
  app.post('/api/normalizer/preview', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    const rawText = String(req.body?.text ?? '');
    const targetDurationSec = Number(req.body?.targetDurationSec ?? 42);
    if (!rawText.trim()) {
      return res.status(400).json({ error: 'Text is required' });
    }
    const normalized = normalizeBanglaBroadcastScript(rawText, tenantId);
    const budget = computeWordBudget(targetDurationSec);
    const hasLeftoverTokens = /[0-9০-৯%$৳?!]/.test(normalized.normalizedText);
    res.json({
      ...normalized,
      budget,
      hasLeftoverTokens,
      estimatedSecAt149Wpm: Number(((normalized.wordCount / 149) * 60).toFixed(1)),
    });
  });

  app.post('/api/qc/evaluate', requireStaffAuth(), (req, res) => {
    const contract = req.body?.contract as StrictNewsContract | undefined;
    if (!contract || !contract.pipeline_meta || !contract.editorial_article) {
      return res.status(400).json({ error: 'Valid StrictNewsContract payload is required.' });
    }
    res.json(evaluateBroadcastQcGate(contract));
  });

  // Persistent Agent Memory (Staff only)
  app.get('/api/memory', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    res.json({
      tenantId,
      episodic: listEpisodicMemory(40, tenantId),
      semanticEntities: listSemanticEntities(tenantId),
      visualPhash: listVisualPhashMemory(40, tenantId),
    });
  });

  app.post(
    '/api/memory/entities',
    requireStaffAuth('canProduceStudio'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const entityKey = String(req.body?.entityKey ?? '').trim();
      const canonicalBn = String(req.body?.canonicalBn ?? '').trim();
      const phoneticBn = String(req.body?.phoneticBn ?? '').trim();
      const category = String(req.body?.category ?? 'General').trim();

      if (!entityKey || !canonicalBn || !phoneticBn) {
        return res.status(400).json({
          error: 'entityKey, canonicalBn, and phoneticBn are required.',
        });
      }

      upsertSemanticEntity({ entityKey, canonicalBn, phoneticBn, category }, tenantId);
      res.json({ ok: true, semanticEntities: listSemanticEntities(tenantId) });
    },
  );

  app.delete(
    '/api/memory/entities/:entityKey',
    requireStaffAuth('canToggleKillSwitch'),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const key = decodeURIComponent(req.params.entityKey || '').trim();
      if (!key) {
        return res.status(400).json({ error: 'entityKey is required.' });
      }
      const deleted = deleteSemanticEntity(key, tenantId);
      res.json({ ok: deleted, semanticEntities: listSemanticEntities(tenantId) });
    },
  );

  // Scheduler controls (Staff only)
  app.get('/api/scheduler', requireStaffAuth(), (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId ?? getRequestTenantId(req);
    res.json(getSchedulerStatus(tenantId));
  });

  app.post(
    '/api/scheduler/autopilot',
    requireStaffAuth(),
    (req: AuthenticatedRequest, res) => {
      const tenantId = req.tenantId ?? getRequestTenantId(req);
      const actorRole = req.staffRole ?? 'Editor-in-Chief';
      const roles = listRbacRoles(tenantId);
      const canStudio = checkRolePermission(roles, actorRole, 'canProduceStudio').allowed;
      const canAdmin = checkRolePermission(roles, actorRole, 'canToggleKillSwitch').allowed;
      if (!canStudio && !canAdmin) {
        const reason = `Role "${actorRole}" lacks permission to control 24/7 Autopilot.`;
        appendComplianceAuditLog({
          actorRole,
          surface: 'studio',
          action: 'RBAC:AUTOPILOT_TOGGLE',
          outcome: 'BLOCKED',
          detail: reason,
        }, tenantId);
        return res.status(403).json({ error: reason });
      }

      const enabled = Boolean(req.body?.enabled);
      const switches = getKillSwitchMap(tenantId);
      if (enabled && switches.autopilot_master_pause) {
        return res.status(423).json({
          error: 'Blocked by Admin Kill-Switch: 24/7 Autopilot Master Pause is active.',
        });
      }
      setAutopilotEnabled(enabled, tenantId);
      appendComplianceAuditLog({
        actorRole,
        surface: canAdmin && !canStudio ? 'admin' : 'studio',
        action: 'AUTOPILOT_TOGGLE',
        outcome: 'UPDATED',
        detail: `24/7 Autopilot scheduler ${enabled ? 'ENABLED' : 'PAUSED'} by ${actorRole}`,
      }, tenantId);
      res.json(getSchedulerStatus(tenantId));
    },
  );

  // Mount Vite middleware in dev, or serve built dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.get('/news/:slug', async (req, res, next) => {
      try {
        const tenantId = getRequestTenantId(req);
        const slug = decodeURIComponent(String(req.params.slug || '')).trim();
        const article = getPublicArticleBySlug(slug, tenantId);
        if (!article) return next();
        const templatePath = path.resolve(process.cwd(), 'index.html');
        const rawHtml = fs.readFileSync(templatePath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        const pubIso = listPublicArticleTimestamps(100, tenantId)[article.slug];
        return res.status(200).set('Content-Type', 'text/html').end(injectArticleSeoMeta(transformed, article, pubIso));
      } catch (err) {
        return next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/news/:slug', (req, res) => {
      const tenantId = getRequestTenantId(req);
      const slug = decodeURIComponent(String(req.params.slug || '')).trim();
      const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
      const article = getPublicArticleBySlug(slug, tenantId);
      const pubIso = article ? listPublicArticleTimestamps(100, tenantId)[article.slug] : undefined;
      return res
        .status(200)
        .set('Content-Type', 'text/html')
        .end(article ? injectArticleSeoMeta(indexHtml, article, pubIso) : indexHtml);
    });
    app.get('/health', (_req, res) => {
      res.json({ ok: true, service: 'banglar-voice-production-server', endpoint: '/api/health' });
    });
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'API endpoint not found' });
      }
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Self-healing retry backoff state (2m -> 4m -> 8m, capped at 14m) + daily 00:05 BDT e-Paper tracker
  const articleRetryByTenant = new Map<string, { attempts: number; nextRetryAtMs: number }>();
  const lastEpaperDateByTenant = new Map<string, string>();

  // Periodically sync articles written by Supabase's 14m Edge Function into local SQLite
  // and auto-reconcile any active/upcoming YouTube Live stream to VOD when it ends (0 quota when idle).
  let isSyncingCloudArticles = false;
  setInterval(async () => {
    if (isSyncingCloudArticles) return;
    isSyncingCloudArticles = true;
    try {
      const synced = await syncArticlesFromCloud(undefined, 40);
      if (synced > 0) {
        console.log(`[cloud-sync] Synced ${synced} articles from Supabase public.articles`);
      }
      const liveState = getYouTubeLiveState();
      const switches = getKillSwitchMap();
      if (
        liveState &&
        (liveState.youtubeBroadcastStatus === 'live' || liveState.youtubeBroadcastStatus === 'upcoming') &&
        !switches.emergency_broadcast_freeze
      ) {
        const lookup = await fetchYouTubeVideoLiveDetails(liveState.youtubeLiveVideoId);
        if (lookup.ok && lookup.details) {
          const d = lookup.details;
          const changed =
            d.youtubeBroadcastStatus !== liveState.youtubeBroadcastStatus ||
            d.isLiveNow !== liveState.isLiveNow ||
            d.vodUrl !== liveState.vodUrl;
          if (changed) {
            await syncYouTubeLiveBroadcastToCloud({
              youtubeLiveVideoId: d.videoId,
              youtubeBroadcastStatus: d.youtubeBroadcastStatus,
              isLiveNow: d.isLiveNow,
              vodUrl: d.vodUrl,
              titleBn: liveState.titleBn || d.title,
              thumbnailUrl: d.thumbnailUrl,
              articleId: liveState.articleId,
            });
            console.log(
              `[live-reconcile] ${d.videoId}: ${liveState.youtubeBroadcastStatus} -> ${d.youtubeBroadcastStatus} (is_live_now=${d.isLiveNow})`,
            );
          }
        }
      }
    } catch (syncErr) {
      console.warn('[cloud-sync] Article/Live sync warning:', syncErr instanceof Error ? syncErr.message : String(syncErr));
    } finally {
      isSyncingCloudArticles = false;
    }
  }, 5 * 60 * 1000);

  // Real autonomous scheduler loop (checks every 60s across autopilot-enabled tenants)
  setInterval(async () => {
    const enabledTenants = listAutopilotEnabledTenants();
    for (const tenantId of enabledTenants) {
      const now = Date.now();
      const bdtNow = new Date(now + 6 * 60 * 60 * 1000);
      const bdtHour = bdtNow.getUTCHours();
      const bdtMinute = bdtNow.getUTCMinutes();
      const bdtDate = bdtNow.toISOString().slice(0, 10);

      // Daily automated e-Paper edition generator (runs at 00:05 Asia/Dhaka or if today's edition is absent)
      const isAfterMidnightRelease = bdtHour > 0 || bdtMinute >= 5;
      if (isAfterMidnightRelease && lastEpaperDateByTenant.get(tenantId) !== bdtDate) {
        try {
          const existingToday = listEpaperEditions(3, tenantId).some(
            (e) => e.editionDate === bdtDate,
          );
          if (!existingToday) {
            const compiled = compileDailyEpaperEdition(bdtDate, tenantId);
            if (compiled) {
              console.log(`[epaper-cron] Compiled daily edition ${compiled.editionDate} (${compiled.sections.length} pages) for ${tenantId}`);
            }
          }
          lastEpaperDateByTenant.set(tenantId, bdtDate);
        } catch (epaperErr) {
          console.warn(
            `[epaper-cron] Daily compile skipped for ${tenantId}: ${epaperErr instanceof Error ? epaperErr.message : 'error'}`,
          );
        }
      }

      if (activePipelineTenants.has(tenantId)) continue;
      const switches = getKillSwitchMap(tenantId);
      if (switches.emergency_broadcast_freeze || switches.autopilot_master_pause) continue;
      const status = getSchedulerStatus(tenantId);
      if (!status.autopilotEnabled) continue;
      if (!hasAnyConfiguredAiProvider(process.env, tenantId)) continue;

      const requiredIntervalMs = bdtHour < 6 ? 60 * 60 * 1000 : 14 * 60 * 1000;
      const bdtMinutes = bdtHour * 60 + bdtMinute;
      const matchedSlotIdx = BANGLADESH_PEAK_SLOTS_BDT.findIndex((s) => {
        const [h, m] = s.split(':').map(Number);
        return bdtMinutes >= h * 60 + m && bdtMinutes < h * 60 + m + 10;
      });
      const matchedSlot = matchedSlotIdx >= 0 ? BANGLADESH_PEAK_SLOTS_BDT[matchedSlotIdx] : undefined;
      const slotIndex = matchedSlotIdx >= 0 ? matchedSlotIdx + 1 : 0;
      const bdtSlotKey = matchedSlot ? `${bdtDate}T${matchedSlot}` : '';
      const isPeakSlot = Boolean(bdtHour >= 6 && matchedSlot && status.lastVideoSlotBdt !== bdtSlotKey);

      const retryState = articleRetryByTenant.get(tenantId);
      const isRetryReady = Boolean(retryState && now >= retryState.nextRetryAtMs);
      const isArticleDue =
        isRetryReady ||
        status.lastArticleRunUtc === 0 ||
        now - status.lastArticleRunUtc >= requiredIntervalMs;

      if (!isPeakSlot && !isArticleDue) continue;
      if (retryState && !isRetryReady && !isPeakSlot) continue;

      const cadenceType: CadenceType = isPeakSlot ? 'peak_hour_video' : '14_min_article';
      let topic = AUTOPILOT_TOPICS[Math.floor(now / 60000) % AUTOPILOT_TOPICS.length];
      try {
        const wire = await fetchLightweightWireContext('Bangladesh world economy technology climate breaking');
        const recentTexts = [
          ...listEpisodicMemory(100, tenantId).flatMap((m) => [m.topic_normalized, m.headline_bn]),
          ...listPublicArticles(100, tenantId).flatMap((a) => [a.slug.replace(/-/g, ' '), a.sourceName, a.headline]),
        ];
        const freshWireItem = wire.items.find(
          (w) =>
            w.title.length >= 15 &&
            isAutoPublishPermittedSource(w.url) &&
            !isSensitiveStoryText(`${w.title} ${w.summaryText}`) &&
            !isSimilarWireStory(w.title, recentTexts),
        );
        if (freshWireItem) {
          topic = freshWireItem.title;
        } else {
          const unusedFallback = AUTOPILOT_TOPICS.find((t) => !isSimilarWireStory(t, recentTexts));
          if (!unusedFallback) {
            updateSchedulerRun(
              cadenceType,
              'SKIPPED_NO_FRESH_TOPIC',
              'No eligible, non-duplicate wire story or fallback topic was available.',
              tenantId,
              isPeakSlot ? bdtSlotKey : undefined,
            );
            continue;
          }
          topic = unusedFallback;
        }
      } catch {
        // Retain curated fallback topic cleanly
      }

      if (isPeakSlot && matchedSlot && slotIndex >= 1 && slotIndex <= 10) {
        const claimedLocal = tryClaimVideoSlotLocal({
          slotDateBdt: bdtDate,
          slotIndex,
          slotTimeBdt: matchedSlot,
        });
        if (!claimedLocal) continue;
        const claimedCloud = await claimVideoSlotInCloud({
          slotDateBdt: bdtDate,
          slotIndex,
          slotTimeBdt: matchedSlot,
        });
        if (!claimedCloud) {
          console.log(`[video-slots] Slot ${bdtDate} #${slotIndex} (${matchedSlot}) already locked in cloud; aborting.`);
          continue;
        }
      }

      const isWireBreaking = /breaking|urgent|earthquake|cyclone|flood|emergency|alert/i.test(topic);
      activePipelineTenants.add(tenantId);
      try {
        await runAutonomousNewsPipeline({
          topicQuery: topic,
          cadenceType,
          targetDurationSec: 42,
          forceBreaking: isWireBreaking || Boolean(switches.tv_breaking_banner_override && isPeakSlot),
          ...(isPeakSlot && slotIndex >= 1 ? { videoSlotKey: bdtSlotKey, videoSlotDateBdt: bdtDate, videoSlotIndex: slotIndex } : {}),
          tenantId,
        });
        articleRetryByTenant.delete(tenantId);
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err ?? 'Autopilot cycle error');
        const safeMsg = rawMsg
          .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
          .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]')
          .replace(/(sk-|gsk_|or-)[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
          .slice(0, 400);
        const nextAttempts = (articleRetryByTenant.get(tenantId)?.attempts ?? 0) + 1;
        const backoffMs = Math.min(14 * 60 * 1000, 2 * 60 * 1000 * Math.pow(2, nextAttempts - 1));
        articleRetryByTenant.set(tenantId, {
          attempts: nextAttempts,
          nextRetryAtMs: Date.now() + backoffMs,
        });
        console.error(
          `[autopilot] ${tenantId} ${cadenceType} failed (retry #${nextAttempts} in ${Math.round(backoffMs / 60000)}m): ${safeMsg}`,
        );
        updateSchedulerRun(cadenceType, 'AUTOPILOT_FALLBACK_NOTE', safeMsg, tenantId, isPeakSlot ? bdtSlotKey : undefined);
      } finally {
        activePipelineTenants.delete(tenantId);
      }
    }
  }, 60_000);

  // Global error handler: never leak stack traces or internal environment details
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    console.error(`[server-error] ${msg.slice(0, 240)}`);
    if (!res.headersSent) {
      res.status(500).json({ error: 'An unexpected server error occurred.' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Banglar Voice Production Server running on http://0.0.0.0:${PORT} [db=${dbMode}]`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start BVAI server:', err);
  process.exit(1);
});
