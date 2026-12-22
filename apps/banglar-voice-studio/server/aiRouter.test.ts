import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearAiProviderDiagnostics,
  executeAiWithFailover,
  getProviderConfig,
  getRecentAiProviderDiagnostics,
  parseJsonWithFenceStrip,
  resolveSafeOpenAiEndpoint,
} from './aiRouter.ts';
import {
  buildCleanArticleSlug,
  normalizeEditorialCategory,
} from './normalizerCore.ts';

test('executeAiWithFailover fails over gemini -> groq -> openrouter -> meta -> agnes and records exact traces', async () => {
  clearAiProviderDiagnostics();
  const calledUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    calledUrls.push(url);

    if (url.includes('api.groq.com')) {
      return new Response(JSON.stringify({ error: 'rate limit' }), {
        status: 429,
        statusText: 'Too Many Requests',
      });
    }
    if (url.includes('openrouter.ai')) {
      return new Response('service unavailable', { status: 503 });
    }
    if (url.includes('api.llama.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'not valid json at all' } }] }),
        { status: 200 },
      );
    }
    if (url.includes('apihub.agnes-ai.com')) {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n{"headline_bn":"ঢাকা বন্দর"}\n```' } }],
        }),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await executeAiWithFailover(
    {
      task: 'json',
      prompt: 'Generate test headline JSON',
      jsonSchema: { type: 'object' },
    },
    {
      fetchImpl: mockFetch,
      keyResolver: (p) => `test_key_${p}_123456`,
      geminiRunner: async () => {
        throw new Error('Gemini 429 RESOURCE_EXHAUSTED');
      },
    },
  );

  assert.equal(result.providerUsed, 'agnes');
  assert.equal(result.modelUsed, 'agnes-3.0-flash');
  assert.equal(result.traces.length, 5);
  assert.equal(result.traces[0].provider, 'gemini');
  assert.equal(result.traces[0].status, 'failed');
  assert.match(result.traces[0].errorReason ?? '', /429|RESOURCE_EXHAUSTED/);
  assert.equal(result.traces[1].provider, 'groq');
  assert.equal(result.traces[1].httpStatus, 429);
  assert.equal(result.traces[2].provider, 'openrouter');
  assert.equal(result.traces[2].httpStatus, 503);
  assert.equal(result.traces[3].provider, 'meta');
  assert.equal(result.traces[3].status, 'failed');
  assert.equal(result.traces[4].provider, 'agnes');
  assert.equal(result.traces[4].status, 'succeeded');

  const parsed = parseJsonWithFenceStrip<{ headline_bn: string }>(result.text);
  assert.equal(parsed.headline_bn, 'ঢাকা বন্দর');
  assert.ok(calledUrls.some((u) => u === 'https://apihub.agnes-ai.com/v1/chat/completions'));

  const recent = getRecentAiProviderDiagnostics(10);
  assert.ok(recent.length >= 5);
});

test('executeAiWithFailover skips providers without keys and throws aggregated diagnostics when all fail', async () => {
  clearAiProviderDiagnostics();
  await assert.rejects(
    () =>
      executeAiWithFailover(
        { task: 'text', prompt: 'hello' },
        {
          keyResolver: (p) => (p === 'groq' ? 'gsk_test_only_12345' : null),
          fetchImpl: async () => new Response('unauthorized', { status: 401 }),
        },
      ),
    (err: Error) => {
      assert.match(err.message, /gemini\(skipped_no_key\)/);
      assert.match(err.message, /groq\(failed\)/);
      assert.match(err.message, /401/);
      return true;
    },
  );
});

test('resolveSafeOpenAiEndpoint blocks non-HTTPS and SSRF loopback/metadata hosts', () => {
  assert.equal(
    getProviderConfig('agnes', {}).endpoint,
    'https://apihub.agnes-ai.com/v1/chat/completions',
  );
  assert.throws(
    () => resolveSafeOpenAiEndpoint('http://api.groq.com/openai/v1', 'https://api.groq.com/openai/v1'),
    /HTTPS required/,
  );
  assert.throws(
    () => resolveSafeOpenAiEndpoint('https://127.0.0.1:8080/v1', 'https://api.groq.com/openai/v1'),
    /Blocked private\/loopback/,
  );
  assert.throws(
    () => resolveSafeOpenAiEndpoint('https://169.254.169.254/latest', 'https://api.groq.com/openai/v1'),
    /Blocked private\/loopback/,
  );
});

test('normalizeEditorialCategory & buildCleanArticleSlug avoid hardcoded defaults', () => {
  assert.equal(normalizeEditorialCategory('অর্থনীতি', 'any'), 'অর্থনীতি');
  assert.equal(normalizeEditorialCategory(undefined, 'Dhaka metro semiconductor AI hub'), 'প্রযুক্তি');
  assert.equal(normalizeEditorialCategory(undefined, 'Chittagong port export trade record'), 'বাণিজ্য');
  assert.equal(normalizeEditorialCategory(undefined, 'Bangladesh solar climate fund'), 'জলবায়ু');

  const slug = buildCleanArticleSlug(
    'Bangladesh economy remittance reserve update',
    'pkg_1760000000_a1b2c3',
  );
  assert.equal(slug, 'bangladesh-economy-remittance-reserve-update-a1b2c3');
});

test('Video slot FFmpeg + Sharp pipeline renders valid 1280x720 H.264 MP4 with Bangla text overlay', async () => {
  const { execFile } = await import('node:child_process');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { promisify } = await import('node:util');
  const {
    compositeBroadcastFrame,
    getVideoPipelineCapabilities,
    renderBroadcastMp4,
  } = await import('./mediaRenderer.ts');

  const caps = getVideoPipelineCapabilities();
  assert.equal(caps.ffmpegAvailable, true, 'FFmpeg must exist at /usr/bin/ffmpeg');
  assert.equal(caps.ffprobeAvailable, true, 'FFprobe must exist at /usr/bin/ffprobe');

  const baseImg = path.resolve(process.cwd(), 'src/assets/images/dhaka_skyline_economy_1797377645183.jpg');
  const pkgId = `video_slot_test_${Date.now()}`;
  const { cardOutPath, overlayOutPath } = await compositeBroadcastFrame({
    packageId: pkgId,
    baseImagePath: baseImg,
    headlineText: 'ঢাকা ও চট্টগ্রাম বাণিজ্যিক করিডোরে নতুন গতি',
    microLabel: 'বাংলার ভয়েস · প্রতীকী ছবি · ঢাকা বাণিজ্য ডেস্ক',
    accentColor: '#D9232E',
  });

  let mp4Path = '';
  try {
    mp4Path = await renderBroadcastMp4({
      packageId: pkgId,
      baseImagePath: baseImg,
      overlayPath: overlayOutPath,
      audioPath: null,
      durationSec: 8,
    });
    const stat = fs.statSync(mp4Path);
    assert.ok(stat.size > 20_000, 'Expected rendered H.264 MP4 > 20KB');

    const execFileAsync = promisify(execFile);
    const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height',
      '-of',
      'json',
      mp4Path,
    ]);
    const info = JSON.parse(stdout) as { streams?: Array<{ codec_name: string; width: number; height: number }> };
    assert.equal(info.streams?.[0]?.codec_name, 'h264');
    assert.equal(info.streams?.[0]?.width, 1280);
    assert.equal(info.streams?.[0]?.height, 720);
  } finally {
    for (const p of [cardOutPath, overlayOutPath, mp4Path]) {
      if (p && fs.existsSync(p)) fs.unlinkSync(p);
    }
  }
});

test('uploadBroadcastMp4ToYouTube executes OAuth2 resumable upload and deferred queue gracefully', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { uploadBroadcastMp4ToYouTube } = await import('./youtubeUploader.ts');

  const tmpMp4 = path.join(os.tmpdir(), `bvai_yt_test_${Date.now()}.mp4`);
  fs.writeFileSync(tmpMp4, Buffer.alloc(2048, 0xaa));

  try {
    // 1. Missing credentials returns clean queued status
    const unconfigured = await uploadBroadcastMp4ToYouTube(
      {
        videoPath: tmpMp4,
        titleBn: 'ঢাকা মেট্রোরেল সংবাদ',
        descriptionBn: 'সংক্ষিপ্ত বিবরণ',
        categoryBn: 'অর্থনীতি',
        screenLabelBn: 'প্রতীকী ছবি',
        taslCredit: 'BVAI | Author | Wikimedia | CC-BY',
        articleUrl: 'https://banglarvoice24news.com/news/test-slug',
      },
      { env: {}, vaultReader: () => null },
    );
    assert.equal(unconfigured.uploaded, false);
    assert.equal(unconfigured.status, 'queued');

    // 2. Full 3-step OAuth2 resumable upload flow succeeds with mock fetch
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.mock_access_token' }), {
          status: 200,
        });
      }
      if (url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) {
        return new Response(null, {
          status: 200,
          headers: { location: 'https://upload.googleapis.com/upload/session_abc123' },
        });
      }
      if (url === 'https://upload.googleapis.com/upload/session_abc123') {
        return new Response(JSON.stringify({ id: 'dQw4w9WgXcQ' }), { status: 200 });
      }
      throw new Error(`Unexpected YouTube URL: ${url}`);
    };

    const okRes = await uploadBroadcastMp4ToYouTube(
      {
        videoPath: tmpMp4,
        titleBn: 'চট্টগ্রাম বন্দর অটোমেশন বুলেটিন',
        descriptionBn: 'বন্দর সক্ষমতা বৃদ্ধি প্রতিবেদন।',
        categoryBn: 'বাণিজ্য',
        screenLabelBn: 'আর্কাইভ ফুটেজ',
        taslCredit: 'BVAI | Desk | Wikimedia | CC-BY',
        articleUrl: 'https://banglarvoice24news.com/news/ctg-port',
      },
      {
        fetchImpl: mockFetch,
        env: {
          YOUTUBE_CLIENT_ID: 'client_123',
          YOUTUBE_CLIENT_SECRET: 'secret_456',
          YOUTUBE_REFRESH_TOKEN: 'refresh_789',
        },
      },
    );

    assert.equal(okRes.uploaded, true);
    assert.equal(okRes.status, 'published');
    assert.equal(okRes.youtubeVideoId, 'dQw4w9WgXcQ');
    assert.equal(okRes.watchUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(calls.length, 3);
  } finally {
    if (fs.existsSync(tmpMp4)) fs.unlinkSync(tmpMp4);
  }
});

test('dispatchVerifiedPackageToSocial dispatches Facebook Graph & SSRF-safe X webhook', async () => {
  const path = await import('node:path');
  const { dispatchVerifiedPackageToSocial } = await import('./socialDispatcher.ts');

  const cardPath = path.resolve(
    process.cwd(),
    'src/assets/images/dhaka_skyline_economy_1797377645183.jpg',
  );
  const postedUrls: string[] = [];

  const logs = await dispatchVerifiedPackageToSocial(
    {
      packageId: `test_pkg_social_${Date.now()}`,
      headlineBn: 'ঢাকা বাণিজ্যিক করিডোর প্রতিবেদন',
      summaryBn: 'পরিবহন ব্যয় হ্রাসের নতুন অর্থনৈতিক সমীক্ষা।',
      articleUrl: 'https://banglarvoice24news.com/news/dhaka-corridor',
      cardImagePath: cardPath,
      categoryBn: 'অর্থনীতি',
      isBreaking: true,
      taslCredit: 'BVAI | Economics | Wikimedia | CC-BY',
    },
    {
      env: {
        FACEBOOK_PAGE_ID: '100200300',
        FACEBOOK_PAGE_ACCESS_TOKEN: 'fb_page_tok_abc',
        SOCIAL_WEBHOOK_URL: 'https://hooks.banglarvoice24news.com/x-wire',
      },
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        postedUrls.push(url);
        if (url.includes('graph.facebook.com')) {
          return new Response(JSON.stringify({ id: 'fb_photo_99', post_id: '100200300_99' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    },
  );

  assert.equal(logs.length, 2);
  assert.equal(logs[0].channel, 'facebook');
  assert.equal(logs[0].status, 'published');
  assert.equal(logs[1].channel, 'x_wire');
  assert.equal(logs[1].status, 'published');
  assert.ok(postedUrls.some((u) => u.includes('graph.facebook.com/v21.0/100200300/photos')));
  assert.ok(postedUrls.includes('https://hooks.banglarvoice24news.com/x-wire'));
});

test('buildVisualSearchQueries, getPublicArticleBySlug & upsertDailyEpaperFromArticle behave deterministically', async () => {
  const { buildVisualSearchQueries } = await import('./visualForensics.ts');
  const {
    getPublicArticleBySlug,
    listEpaperEditions,
    listPublicArticles,
    upsertDailyEpaperFromArticle,
  } = await import('./memory.ts');

  const queries = buildVisualSearchQueries(
    'Bangladesh Dhaka metro rail infrastructure breaking news update',
  );
  assert.equal(queries.length, 3);
  assert.equal(queries[1], 'Bangladesh Dhaka metro');
  assert.equal(queries[2], 'Bangladesh Dhaka');

  const seed = listPublicArticles(1)[0];
  assert.ok(seed, 'Seed article must exist');
  const fetched = getPublicArticleBySlug(seed.slug);
  assert.equal(fetched, null, 'Starter articles are not public');

  const epaper = upsertDailyEpaperFromArticle(seed);
  assert.ok(epaper.sections.length >= 1);
  assert.equal(epaper.sections[0].headlineBn, seed.headline);
  assert.ok(listEpaperEditions(5).some((e) => e.id === epaper.id));
});


