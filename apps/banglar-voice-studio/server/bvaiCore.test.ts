import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  issueStaffSessionToken,
  verifyStaffSessionToken,
} from './auth';
import {
  buildTenantScopedRow,
  DEFAULT_DB_TENANT_ID,
  getTenantKeyColumnForTable,
  normalizeCloudTenantId,
  parseConflictColumns,
} from './db';
import { dispatchGitHubVideoRenderFallback } from './renderFallback';
import { resolveYouTubeUploadConfig } from './youtubeUploader';
import {
  appendComplianceAuditLog,
  checkEpisodicDuplicate72h,
  getClaimedStaffPasscode,
  getDecryptedAiProviderKey,
  getKillSwitchMap,
  getPublicArticleBySlug,
  getSchedulerStatus,
  isVisualPhashDuplicate,
  listAutopilotEnabledTenants,
  listBroadcastPackages,
  listComplianceAuditLogs,
  listEpaperEditions,
  listFieldSubmissions,
  listNewsletterSubscribers,
  listPublicArticles,
  listSemanticEntities,
  listSocialPublishLogs,
  listYouTubeVideos,
  recordEpisodicMemory,
  recordSocialPublishLog,
  recordVisualPhash,
  saveAiProviderKey,
  saveBroadcastPackage,
  saveClaimedStaffPasscode,
  saveFieldSubmission,
  setAutopilotEnabled,
  setKillSwitchState,
  updateSchedulerRun,
  upsertEpaperEdition,
  upsertNewsletterSubscriber,
  upsertPublicArticle,
  upsertSemanticEntity,
  upsertYouTubeVideo,
} from './memory';
import {
  computeWordBudget,
  integerToBanglaWords,
  normalizeBanglaBroadcastScriptWithEntities,
} from './normalizerCore';
import {
  computeJaccardOverlap,
  getBdtTimestamp,
  hammingDistanceHex64,
} from './memoryUtils';
import { evaluateBroadcastQcGate, getEditorialRepairCheckIds } from './qcGate';
import { resolveObjectStorageConfig, signS3PutRequest } from './objectStorage';
import {
  buildAndroidAssetLinksPayload,
  getSaaSReadinessReport,
  parseAndroidSha256Fingerprints,
  resolveTenantContext,
} from './tenantContext';
import type { StrictNewsContract } from './types';

test('normalizes dates, percentages, currencies, and abbreviations in spoken Bengali', () => {
  const input =
    '২৫/১১/২০২৬ তারিখে ইউএন ও ডিএমপি জানিয়েছে, শহরের পরিবহন ব্যয় ১০% কমে ১২৯৯ টাকা হয়েছে।';
  const result = normalizeBanglaBroadcastScriptWithEntities(input);
  assert.match(result.normalizedText, /পঁচিশ নভেম্বর দুই হাজার ছাব্বিশ/);
  assert.match(result.normalizedText, /জাতিসংঘ/);
  assert.match(result.normalizedText, /ঢাকা মেট্রোপলিটন পুলিশ/);
  assert.match(result.normalizedText, /দশ শতাংশ/);
  assert.match(result.normalizedText, /এক হাজার দুইশ নিরানব্বই টাকা/);
  assert.equal(/[0-9০-৯%$৳?!]/.test(result.normalizedText), false);
});

test('breaks numbers exceeding 6 digits with comma pauses and handles ranges + clock times', () => {
  const largeNum = integerToBanglaWords(1234567);
  assert.equal(largeNum, 'বারো লক্ষ, চৌত্রিশ হাজার, পাঁচশ সাতষট্টি');

  const timeAndRange = normalizeBanglaBroadcastScriptWithEntities(
    'সকাল ১০:৩০ মিনিটে ৪0-৪৫ শতাংশ অগ্রগতি দেখা গেছে।',
  );
  assert.match(timeAndRange.normalizedText, /দশটা ত্রিশ মিনিট/);
  assert.match(timeAndRange.normalizedText, /চল্লিশ থেকে পঁয়তাল্লিশ শতাংশ/);
});

test('strips raw URLs, markdown, and emotional punctuation from broadcast script', () => {
  const dirty =
    'সরকার নতুন **প্রকল্প** ঘোষণা করেছে! বিস্তারিত https://example.com/news দেখুন?';
  const result = normalizeBanglaBroadcastScriptWithEntities(dirty);
  assert.equal(result.normalizedText.includes('https://'), false);
  assert.equal(result.normalizedText.includes('!'), false);
  assert.equal(result.normalizedText.includes('?'), false);
  assert.equal(result.normalizedText.includes('*'), false);
});

test('computes accurate 149 WPM word budgets for 40s-45s scripts', () => {
  const b40 = computeWordBudget(40);
  assert.equal(b40.minWords, 95);
  assert.equal(b40.maxWords, 100);

  const b45 = computeWordBudget(45);
  assert.equal(b45.minWords, 108);
  assert.equal(b45.maxWords, 112);
});

test('formats strict YYYY-MM-DDTHH:MM:SS+06:00 BDT timestamp and 64-bit pHash distance', () => {
  const ts = getBdtTimestamp(new Date('2026-12-15T12:00:00.500Z'));
  assert.equal(ts, '2026-12-15T18:00:00+06:00');
  assert.equal(hammingDistanceHex64('ffffffffffffffff', 'fffffffffffffff0'), 4);
  assert.ok(
    computeJaccardOverlap(
      'Dhaka metro corridor economic investment update',
      'Dhaka metro corridor investment update report',
    ) >= 0.65,
  );
});

test('public listings omit starter stories and known demo YouTube videos', () => {
  const starterArticleIds = new Set([
    'dhaka-metro-corridor-2026',
    'geneva-digital-trade-2026',
    'edge-ai-bangla-newsroom-2026',
    'chittagong-port-record-2026',
  ]);
  const demoVideoIds = [
    'M7lc1UVf-VE',
    'aqz-KE-bpKQ',
    'YE7VzlLtp-4',
    'LXb3EKWsInQ',
  ];

  const publicArticles = listPublicArticles(100, DEFAULT_DB_TENANT_ID, 0, true);
  assert.equal(publicArticles.some((article) => starterArticleIds.has(article.id)), false);
  assert.equal(getPublicArticleBySlug('dhaka-metro-corridor-2026'), null);
  assert.equal(
    listYouTubeVideos(50, DEFAULT_DB_TENANT_ID).some((video) =>
      demoVideoIds.includes(video.youtubeVideoId),
    ),
    false,
  );
  for (const [index, youtubeVideoId] of demoVideoIds.entries()) {
    assert.throws(() =>
      upsertYouTubeVideo({
        id: `test_demo_video_${index}`,
        youtubeVideoId,
        titleBn: 'Demo video',
        category: 'Test',
        durationLabel: '00:01',
        screenLabelBn: 'প্রতীকী ছবি',
        taslCredit: 'Test | Author | Source | License',
        publishedAtLabel: '',
        sortOrder: index,
        isFeatured: true,
      }),
    );
  }
});

test('QC Gate blocks raw URLs, unnormalized digits, and missing mandatory non-exact labels', () => {
  const compliantContract: StrictNewsContract = {
    pipeline_meta: {
      outlet: 'বাংলার ভয়েস',
      cadence_type: 'peak_hour_video',
      publish_slot_bdt: '2026-12-15T20:30:00+06:00',
      memory_dedup_hash: 'abc123',
      verification_status: 'VERIFIED',
    },
    editorial_article: {
      headline_bn: 'ঢাকার মেট্রো করিডোরে নতুন বিনিয়োগ',
      rewritten_body_bn: Array.from({ length: 300 }, () => 'প্রতিবেদন').join(' '),
      sources: [
        {
          name: 'Reuters',
          url: 'https://www.reuters.com/world/asia-pacific',
          relevance_score: 0.95,
        },
      ],
    },
    broadcast_script: {
      target_duration_sec: 42,
      wpm_standard: 149,
      word_count: 102,
      normalized_tts_script_bn:
        'ঢাকার মেট্রো করিডোরে নতুন বিনিয়োগ শুরু হয়েছে। এর ফলে পরিবহন ব্যয় আঠারো শতাংশ কমবে।',
      phonetic_glossary: [],
      tts_engine_order: ['gemini_api', 'azure_bn_bd_nabanita', 'gcp_chirp3_hd'],
    },
    visual_assets: [
      {
        fallback_tier: 3,
        visual_type: 'cc_pd',
        mandatory_screen_label_bn: 'প্রতীকী ছবি',
        source_platform: 'Wikimedia Commons',
        license_verified: true,
        license_proof_url: 'https://creativecommons.org/licenses/by/4.0/',
        tasl_credit: 'Dhaka Metro | Author | Wikimedia Commons | CC BY 4.0',
        forensics: {
          reverse_search_engines: ['Google Lens', 'Yandex', 'Bing', 'TinEye'],
          tineye_earliest_date: '2026-12-10',
          exif_verified: true,
          c2pa_status: 'absent',
          contextual_weather_shadow_match: true,
        },
      },
    ],
    render_directives: {
      engine: 'remotion_ffmpeg',
      aspect_ratio: '16:9',
      base_color: '#0A0F1A',
      accent_color: '#D4AF37',
      motion_easing: '0.5s ease-out',
      screen_elements: {
        visual_count: 1,
        headline_text: 'ঢাকার মেট্রো করিডোরে নতুন বিনিয়োগ',
        micro_label: 'বাংলার ভয়েস · প্রতীকী ছবি',
      },
    },
  };

  const passReport = evaluateBroadcastQcGate(compliantContract);
  assert.equal(passReport.passed, true);
  assert.equal(passReport.blockingFailures.length, 0);

  const badContract: StrictNewsContract = {
    ...compliantContract,
    editorial_article: {
      ...compliantContract.editorial_article,
      rewritten_body_bn: 'দেখুন https://leak.example.com এবং test@gmail.com',
    },
    broadcast_script: {
      ...compliantContract.broadcast_script,
      normalized_tts_script_bn: 'ব্যয় ১০% বেড়েছে!',
    },
  };

  const failReport = evaluateBroadcastQcGate(badContract);
  assert.equal(failReport.passed, false);
  assert.ok(failReport.blockingFailures.length >= 2);
});

test('editorial repair identifies exact article and broadcast draft failures', () => {
  const checks = getEditorialRepairCheckIds({
    headline: 'A'.repeat(90),
    body: 'সংক্ষিপ্ত প্রতিবেদন',
    verificationStatus: 'FLAGGED_FOR_HUMAN_REVIEW',
    normalizedScript: 'সংখ্যা ১০% বেড়েছে!',
    scriptWordCount: 2,
    targetDurationSec: 42,
  });
  assert.deepEqual(checks, [
    'autopilot_article_depth',
    'tts_word_budget',
    'tts_normalization_clean',
    'headline_length',
    'editorial_flagged',
  ]);
});

test('objectStorage resolves S3/R2, Supabase Storage, and signs AWS SigV4 PUT headers deterministically', () => {
  const s3Cfg = resolveObjectStorageConfig({
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_BUCKET: 'bvai-media',
    S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
    S3_SECRET_ACCESS_KEY: 'secret-example-key',
    STORAGE_PUBLIC_BASE_URL: 'https://cdn.banglarvoice24news.com',
  });
  assert.equal(s3Cfg.backend, 's3_compatible');
  assert.equal(s3Cfg.configured, true);
  assert.equal(s3Cfg.publicBaseUrl, 'https://cdn.banglarvoice24news.com');

  const signed = signS3PutRequest({
    endpoint: 'https://account123.r2.cloudflarestorage.com',
    bucket: 'bvai-media',
    objectKey: 'media/test_card.png',
    body: Buffer.from('pngbytes'),
    contentType: 'image/png',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-example-key',
    region: 'auto',
    now: new Date('2026-12-18T12:00:00.000Z'),
  });
  assert.equal(signed.url, 'https://account123.r2.cloudflarestorage.com/bvai-media/media/test_card.png');
  assert.match(signed.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261218\/auto\/s3\/aws4_request/);

  const supaCfg = resolveObjectStorageConfig({
    SUPABASE_URL: 'https://demo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  });
  assert.equal(supaCfg.backend, 'supabase_storage');
  assert.equal(supaCfg.bucket, 'banglar-voice-media');

  assert.throws(() =>
    resolveObjectStorageConfig({
      S3_ENDPOINT: 'http://insecure.example.com',
      S3_BUCKET: 'bvai-media',
      S3_ACCESS_KEY_ID: 'id',
      S3_SECRET_ACCESS_KEY: 'sec',
    }),
  );
});

test('tenantContext resolves host/header tenants, Android Asset Links for 5 packages, and SaaS readiness', () => {
  assert.equal(resolveTenantContext({ host: 'banglarvoice24news.com' }).tenantId, 'banglarvoice-main');
  assert.equal(resolveTenantContext({ host: 'dhaka.saasnews.example.com' }).tenantId, 'dhaka');
  assert.equal(resolveTenantContext({ 'x-bvai-tenant-id': 'chittagong_desk' }).tenantId, 'chittagong_desk');

  const fp = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  const parsed = parseAndroidSha256Fingerprints(`${fp}, invalid-fp`);
  assert.deepEqual(parsed, [fp]);

  const assetLinks = buildAndroidAssetLinksPayload(parsed);
  assert.equal(assetLinks.length, 5);
  assert.ok(assetLinks.some((s) => s.target.package_name === 'com.banglarvoice.tv'));
  assert.ok(assetLinks.some((s) => s.target.package_name === 'com.banglarvoice.reporter'));

  const readiness = getSaaSReadinessReport({
    VAULT_ENCRYPTION_KEY: 'prod-vault-secret-key',
    BVAI_STAFF_TOKEN: 'staff-token',
    DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/postgres',
    S3_ENDPOINT: 'https://r2.example.com',
    S3_BUCKET: 'media',
    S3_ACCESS_KEY_ID: 'ak',
    S3_SECRET_ACCESS_KEY: 'sk',
    ANDROID_SHA256_FINGERPRINTS: fp,
  });
  assert.equal(readiness.persistentCloudDbConfigured, true);
  assert.equal(readiness.durableObjectStorageConfigured, true);
  assert.equal(readiness.vaultKeyPersistent, true);
  assert.equal(readiness.androidAssetLinksConfigured, true);
});

test('db tenant helpers normalize IDs, support composite conflict columns, and reject invalid identifiers', () => {
  assert.equal(normalizeCloudTenantId(undefined), DEFAULT_DB_TENANT_ID);
  assert.equal(normalizeCloudTenantId('  Sylhet_Desk-01 '), 'sylhet_desk-01');
  assert.throws(() => normalizeCloudTenantId('../drop-table'));
  assert.throws(() => normalizeCloudTenantId('a'));

  assert.equal(getTenantKeyColumnForTable('tenants'), 'id');
  assert.equal(getTenantKeyColumnForTable('articles'), 'tenant_id');

  assert.deepEqual(parseConflictColumns('tenant_id,switch_key'), ['tenant_id', 'switch_key']);
  assert.throws(() => parseConflictColumns('tenant_id; DROP TABLE articles'));
  assert.throws(() => parseConflictColumns('   '));

  assert.deepEqual(buildTenantScopedRow('tenants', { slug: 'demo' }, 'Demo_Org'), {
    slug: 'demo',
    id: 'demo_org',
  });
  assert.deepEqual(buildTenantScopedRow('articles', { id: 'a1' }, 'Demo_Org'), {
    id: 'a1',
    tenant_id: 'demo_org',
  });
});

test('staff session JWT tokens are strictly bound to their issuing tenantId', () => {
  const tokenAlpha = issueStaffSessionToken('Editor-in-Chief', 60_000, 'tenant-alpha');
  const verifiedAlpha = verifyStaffSessionToken(tokenAlpha, 'tenant-alpha');
  assert.ok(verifiedAlpha);
  assert.equal(verifiedAlpha.role, 'Editor-in-Chief');
  assert.equal(verifiedAlpha.tenantId, 'tenant-alpha');

  // Cross-tenant replay must fail closed
  assert.equal(verifyStaffSessionToken(tokenAlpha, 'tenant-beta'), null);
  assert.equal(verifyStaffSessionToken(tokenAlpha, DEFAULT_DB_TENANT_ID), null);
});

test('SQLite multi-tenant layer enforces strict isolation across all newsroom tables', () => {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const tenantA = `test_alpha_${suffix}`;
  const tenantB = `test_beta_${suffix}`;
  const dbPath = path.resolve(process.cwd(), 'data/bvai_newsroom.db');

  try {
    // Tenants start empty without inheriting flagship banglarvoice-main editorial rows
    assert.equal(listPublicArticles(20, tenantA).length, 0);
    assert.equal(listPublicArticles(20, tenantB).length, 0);

    // Articles & shared slug isolation
    upsertPublicArticle(
      {
        id: `art_a_${suffix}`,
        slug: 'shared-budget-story',
        category: 'অর্থনীতি',
        headline: 'আলফা বাজেট প্রতিবেদন',
        deck: 'আলফা সারাংশ',
        bodyParagraphs: ['আলফা অনুচ্ছেদ'],
        imageUrl: '/api/media/sample_dhaka.jpg',
        imageAlt: 'আলফা চিত্র',
        captionBn: 'প্রতীকী ছবি',
        photoCredit: 'Alpha | CC-BY',
        aspectRatio: '16:9',
        imageWidth: 1280,
        imageHeight: 720,
        publishedLabel: 'BDT 10:00',
        readMinutes: '২ মিনিট',
        audioDurationSec: 42,
        audioDurationLabel: '০০:৪২',
        anchorScriptBn: 'আলফা অডিও স্ক্রিপ্ট',
        sourceName: 'Alpha Wire',
        sourceUrl: 'https://example.com/a',
        isBreaking: true,
        audioUrl: null,
        screenLabelBn: 'প্রতীকী ছবি',
      },
      tenantA,
    );

    assert.equal(getPublicArticleBySlug('shared-budget-story', tenantA)?.headline, 'আলফা বাজেট প্রতিবেদন');
    assert.equal(getPublicArticleBySlug('shared-budget-story', tenantB), null);

    // Videos & E-Paper isolation
    upsertYouTubeVideo(
      {
        id: `vid_a_${suffix}`,
        youtubeVideoId: 'dQw4w9WgXcQ',
        titleBn: 'আলফা ভিডিও',
        category: 'বাংলাদেশ',
        durationLabel: '০১:০০',
        screenLabelBn: 'প্রতীকী ছবি',
        taslCredit: 'Alpha Video',
        publishedAtLabel: 'BDT 10:00',
        sortOrder: 0,
        isFeatured: true,
      },
      tenantA,
    );
    assert.equal(listYouTubeVideos(4, tenantA).length, 1);
    assert.equal(listYouTubeVideos(4, tenantB).length, 0);

    upsertEpaperEdition(
      {
        id: `ep_a_${suffix}`,
        editionDate: '2026-12-18',
        editionLabelBn: 'আলফা সংস্করণ',
        leadHeadlineBn: 'আলফা ই-পেপার',
        leadSummaryBn: 'সারাংশ',
        pageCount: 8,
        sections: [],
        coverImageUrl: '/api/media/sample_dhaka.jpg',
        taslCredit: 'Alpha',
      },
      tenantA,
    );
    upsertEpaperEdition(
      {
        id: `ep_b_${suffix}`,
        editionDate: '2026-12-18',
        editionLabelBn: 'বিটা সংস্করণ',
        leadHeadlineBn: 'বিটা ই-পেপার',
        leadSummaryBn: 'সারাংশ',
        pageCount: 8,
        sections: [],
        coverImageUrl: '/api/media/sample_port.jpg',
        taslCredit: 'Beta',
      },
      tenantB,
    );
    assert.equal(listEpaperEditions(5, tenantA)[0]?.leadHeadlineBn, 'আলফা ই-পেপার');
    assert.equal(listEpaperEditions(5, tenantB)[0]?.leadHeadlineBn, 'বিটা ই-পেপার');

    // Newsletter allows same email independently per tenant
    const subA = upsertNewsletterSubscriber('reader@example.com', 'daily_morning_bn', tenantA);
    const subB = upsertNewsletterSubscriber('reader@example.com', 'evening_bn', tenantB);
    assert.notEqual(subA.id, subB.id);
    assert.equal(listNewsletterSubscribers(10, tenantA).length, 1);
    assert.equal(listNewsletterSubscribers(10, tenantB)[0]?.preferredEdition, 'evening_bn');

    // Episodic memory & visual pHash dedup do not cross-block other tenants
    recordEpisodicMemory(
      {
        id: `epm_a_${suffix}`,
        dedupHash: 'same_hash_123',
        topicNormalized: 'Dhaka metro trade expansion',
        headlineBn: 'ঢাকা মেট্রো বাণিজ্য সম্প্রসারণ',
        summaryBn: 'সারাংশ',
        cadenceType: '14_min_article',
      },
      tenantA,
    );
    assert.equal(
      checkEpisodicDuplicate72h('same_hash_123', 'Dhaka metro trade expansion', 'ঢাকা মেট্রো বাণিজ্য সম্প্রসারণ', tenantA).isDuplicate,
      true,
    );
    assert.equal(
      checkEpisodicDuplicate72h('same_hash_123', 'Dhaka metro trade expansion', 'ঢাকা মেট্রো বাণিজ্য সম্প্রসারণ', tenantB).isDuplicate,
      false,
    );

    recordVisualPhash(
      {
        phashHex: 'aaaaaaaaaaaaaaaa',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Alpha.jpg',
        sourcePlatform: 'Wikimedia Commons',
        taslCredit: 'Alpha | CC-BY',
      },
      tenantA,
    );
    assert.equal(isVisualPhashDuplicate('aaaaaaaaaaaaaaaa', 6, tenantA), true);
    assert.equal(isVisualPhashDuplicate('aaaaaaaaaaaaaaaa', 6, tenantB), false);

    // Semantic entities, AI vault keys, kill switches, audit logs, field submissions, packages, social logs, scheduler, passcode
    upsertSemanticEntity(
      {
        entityKey: 'alpha_term',
        canonicalBn: 'আলফা শব্দ',
        phoneticBn: 'আলফা শব্দ',
        category: 'Test',
      },
      tenantA,
    );
    assert.ok(listSemanticEntities(tenantA).some((e) => e.entity_key === 'alpha_term'));
    assert.equal(listSemanticEntities(tenantB).some((e) => e.entity_key === 'alpha_term'), false);

    saveAiProviderKey(
      {
        providerId: 'groq',
        displayName: 'Groq Alpha',
        plaintextKey: 'gsk_alpha_test_key_9999',
        updatedByRole: 'Editor-in-Chief',
      },
      tenantA,
    );
    assert.equal(getDecryptedAiProviderKey('groq', tenantA), 'gsk_alpha_test_key_9999');
    assert.equal(getDecryptedAiProviderKey('groq', tenantB), null);

    setKillSwitchState(
      { switchKey: 'emergency_broadcast_freeze', enabled: true, updatedByRole: 'Editor-in-Chief' },
      tenantA,
    );
    assert.equal(getKillSwitchMap(tenantA).emergency_broadcast_freeze, true);
    assert.equal(getKillSwitchMap(tenantB).emergency_broadcast_freeze, false);

    appendComplianceAuditLog(
      {
        actorRole: 'Editor-in-Chief',
        surface: 'admin',
        action: 'TENANT_ALPHA_TEST',
        outcome: 'ALLOWED',
        detail: 'Alpha-only audit row',
      },
      tenantA,
    );
    assert.ok(listComplianceAuditLogs(10, tenantA).some((l) => l.action === 'TENANT_ALPHA_TEST'));
    assert.equal(listComplianceAuditLogs(10, tenantB).some((l) => l.action === 'TENANT_ALPHA_TEST'), false);

    saveFieldSubmission(
      {
        id: `fld_a_${suffix}`,
        reporterName: 'Alpha Reporter',
        locationBn: 'সিলেট',
        headlineBn: 'আলফা মাঠ প্রতিবেদন',
        summaryBn: 'বিস্তারিত',
        sourceCitation: 'https://example.com/field',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: true,
        licenseProofUrl: 'https://example.com/license',
        taslCredit: 'Alpha | CC0',
        exifVerified: true,
        exifSummary: 'Verified',
        c2paStatus: 'valid',
        phashHex: 'bbbbbbbbbbbbbbbb',
        imagePreviewUrl: '/api/media/sample_port.jpg',
        policyPassed: true,
        policyViolations: [],
      },
      tenantA,
    );
    assert.equal(listFieldSubmissions(10, tenantA).length, 1);
    assert.equal(listFieldSubmissions(10, tenantB).length, 0);

    saveBroadcastPackage(
      {
        id: `pkg_a_${suffix}`,
        topicQuery: 'Alpha topic',
        contract: { pipeline_meta: { outlet: 'Alpha' } },
        cardImagePath: '/tmp/alpha_card.png',
        audioPath: null,
        videoPath: null,
        ttsEngineUsed: 'test',
        audioDurationSec: 42,
        phashHex: 'cccccccccccccccc',
        verificationNotes: ['ok'],
      },
      tenantA,
    );
    assert.equal(listBroadcastPackages(10, tenantA).length, 1);
    assert.equal(listBroadcastPackages(10, tenantB).length, 0);

    recordSocialPublishLog(
      {
        id: `soc_a_${suffix}`,
        packageId: `pkg_a_${suffix}`,
        channel: 'portal',
        status: 'published',
        externalRef: 'https://alpha.example.com/news/1',
        detail: 'Alpha publish',
      },
      tenantA,
    );
    assert.equal(listSocialPublishLogs(10, tenantA).length, 1);
    assert.equal(listSocialPublishLogs(10, tenantB).length, 0);

    setAutopilotEnabled(true, tenantA);
    updateSchedulerRun('14_min_article', 'VERIFIED', 'Alpha run', tenantA);
    assert.equal(getSchedulerStatus(tenantA).autopilotEnabled, true);
    assert.equal(getSchedulerStatus(tenantB).autopilotEnabled, false);
    assert.equal(
      getSchedulerStatus(tenantA).logs.find((log) => log.cadence_type === '14_min_article')
        ?.status,
      'VERIFIED',
    );
    assert.ok(listAutopilotEnabledTenants().includes(tenantA));
    assert.equal(listAutopilotEnabledTenants().includes(tenantB), false);

    assert.equal(
      saveClaimedStaffPasscode(
        { passcodeHash: 'hash_a', passcodeSalt: 'salt_a', claimedByRole: 'Editor-in-Chief' },
        tenantA,
      ),
      true,
    );
    assert.equal(getClaimedStaffPasscode(tenantA)?.passcodeHash, 'hash_a');
    assert.equal(getClaimedStaffPasscode(tenantB), null);
  } finally {
    // Clean up ephemeral test tenant rows so local newsroom DB remains clean
    const cleanupDb = new DatabaseSync(dbPath);
    const tenantTables = [
      'articles',
      'videos',
      'epaper_editions',
      'newsletter_subscribers',
      'field_submissions',
      'admin_rbac_roles',
      'admin_kill_switches',
      'compliance_audit_logs',
      'ai_provider_keys',
      'social_publish_logs',
      'episodic_memory',
      'semantic_entities',
      'visual_phash_memory',
      'broadcast_packages',
      'scheduler_config',
      'scheduler_logs',
      'staff_auth_config',
    ];
    for (const tbl of tenantTables) {
      cleanupDb.prepare(`DELETE FROM ${tbl} WHERE tenant_id IN (?, ?)`).run(tenantA, tenantB);
    }
    cleanupDb.prepare(`DELETE FROM tenants WHERE id IN (?, ?)`).run(tenantA, tenantB);
    cleanupDb.close();
  }
});

test('Supabase schema and idempotent migration enforce RLS across all 20 tables', () => {
  const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/saas_multitenant_migration.sql'),
    'utf8',
  );

  const all20Tables = [
    'tenants',
    'tenant_memberships',
    'tenant_usage_metering',
    'articles',
    'videos',
    'epaper_editions',
    'newsletter_subscribers',
    'field_submissions',
    'admin_rbac_roles',
    'admin_kill_switches',
    'compliance_audit_logs',
    'ai_provider_keys',
    'social_publish_logs',
    'episodic_memory',
    'semantic_entities',
    'visual_phash_memory',
    'broadcast_packages',
    'scheduler_config',
    'scheduler_logs',
    'staff_auth_config',
  ];

  for (const tbl of all20Tables) {
    assert.ok(
      schemaSql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`),
      `schema.sql missing RLS enable on ${tbl}`,
    );
    assert.ok(
      migrationSql.includes(`'${tbl}'`),
      `saas_multitenant_migration.sql missing table ${tbl}`,
    );
  }

  assert.match(schemaSql, /REVOKE ALL ON .*public\.ai_provider_keys.*FROM anon/);
  assert.match(schemaSql, /REVOKE ALL ON .*public\.staff_auth_config.*FROM anon/);
  assert.match(migrationSql, /REVOKE ALL ON .*public\.ai_provider_keys.*FROM anon/);
  assert.match(migrationSql, /REVOKE ALL ON .*public\.staff_auth_config.*FROM anon/);
  assert.doesNotMatch(schemaSql, /auth\.jwt\(/);
  assert.doesNotMatch(migrationSql, /auth\.jwt\(/);
});

test('dispatchGitHubVideoRenderFallback fails honestly when unconfigured or given non-HTTPS URLs', async () => {
  const unconfigured = await dispatchGitHubVideoRenderFallback(
    {
      packageId: 'pkg_test_1',
      tenantId: 'banglarvoice-main',
      headlineBn: 'পরীক্ষামূলক শিরোনাম',
      microLabelBn: 'বাংলার ভয়েস | সংবাদ বুলেটিন',
      accentColor: '#D4AF37',
      imageUrl: 'https://cdn.example.com/card.png',
    },
    { env: {} },
  );
  assert.equal(unconfigured.dispatched, false);
  assert.match(unconfigured.reason, /GITHUB_DISPATCH_REPO/);

  const badUrl = await dispatchGitHubVideoRenderFallback(
    {
      packageId: 'pkg_test_2',
      tenantId: 'banglarvoice-main',
      headlineBn: 'পরীক্ষামূলক শিরোনাম',
      microLabelBn: 'বাংলার ভয়েস | সংবাদ বুলেটিন',
      accentColor: '#D9232E',
      imageUrl: 'http://insecure.example.com/card.png',
    },
    {
      env: {
        GITHUB_DISPATCH_REPO: 'parliamentarianahosan-razib/Bn',
        GITHUB_DISPATCH_TOKEN: 'ghp_test_token',
      },
    },
  );
  assert.equal(badUrl.dispatched, false);
  assert.match(badUrl.reason, /HTTPS/);

  let capturedUrl = '';
  let capturedEvent = '';
  const ok = await dispatchGitHubVideoRenderFallback(
    {
      packageId: 'pkg_test_3',
      tenantId: 'tenant-news',
      headlineBn: 'যাচাইকৃত শিরোনাম',
      microLabelBn: 'বাংলার ভয়েস | সংবাদ বুলেটিন',
      accentColor: '#D4AF37',
      imageUrl: 'https://cdn.example.com/card.png',
      audioUrl: 'https://cdn.example.com/voice.wav',
      durationSec: 42,
      uploadToYoutube: false,
    },
    {
      env: {
        GITHUB_DISPATCH_REPO: 'parliamentarianahosan-razib/Bn',
        GITHUB_DISPATCH_TOKEN: 'ghp_test_token',
      },
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        const body = JSON.parse(String(init?.body ?? '{}')) as { event_type?: string };
        capturedEvent = body.event_type ?? '';
        return new Response(null, { status: 204 });
      },
    },
  );
  assert.equal(ok.dispatched, true);
  assert.equal(capturedUrl, 'https://api.github.com/repos/parliamentarianahosan-razib/Bn/dispatches');
  assert.equal(capturedEvent, 'render-broadcast-video');
});

test('resolveYouTubeUploadConfig scopes vault secret reads strictly to tenantId', () => {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const tenantA = `yt_alpha_${suffix}`;
  const tenantB = `yt_beta_${suffix}`;
  const dbPath = path.resolve(process.cwd(), 'data', 'bvai_newsroom.db');

  try {
    saveAiProviderKey(
      { providerId: 'youtube_client_id', displayName: 'YouTube Client ID', plaintextKey: 'cid-alpha', updatedByRole: 'Editor-in-Chief' },
      tenantA,
    );
    saveAiProviderKey(
      { providerId: 'youtube_client_secret', displayName: 'YouTube Client Secret', plaintextKey: 'sec-alpha', updatedByRole: 'Editor-in-Chief' },
      tenantA,
    );
    saveAiProviderKey(
      { providerId: 'youtube_refresh_token', displayName: 'YouTube Refresh Token', plaintextKey: 'ref-alpha', updatedByRole: 'Editor-in-Chief' },
      tenantA,
    );

    const cfgA = resolveYouTubeUploadConfig({ env: {}, tenantId: tenantA });
    const cfgB = resolveYouTubeUploadConfig({ env: {}, tenantId: tenantB });
    assert.equal(cfgA?.clientId, 'cid-alpha');
    assert.equal(cfgB, null);
  } finally {
    const cleanupDb = new DatabaseSync(dbPath);
    cleanupDb.prepare('DELETE FROM ai_provider_keys WHERE tenant_id IN (?, ?)').run(tenantA, tenantB);
    cleanupDb.prepare('DELETE FROM tenants WHERE id IN (?, ?)').run(tenantA, tenantB);
    cleanupDb.close();
  }
});


