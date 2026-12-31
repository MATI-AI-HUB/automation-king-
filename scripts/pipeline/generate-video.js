const cfg = require('./config');

const VIDEO_CODEC = cfg.videoCodec();
const CODEC_OPTS = cfg.codecOptions().join(' ');
cfg.loadEnv();

/**
 * generate-video.js
 * ──────────────────
 * Article → AI script → Bengali voice → Slideshow MP4
 *
 * Usage:
 *   node scripts/pipeline/generate-video.js <article-id|--latest>
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const TMP = path.resolve(__dirname, 'tmp');
fs.mkdirSync(TMP, { recursive: true });
const OUTPUT = path.resolve(__dirname, 'output');
fs.mkdirSync(OUTPUT, { recursive: true });

const { Client } = require('pg');
const PEXELS_KEY = process.env.PEXELS_API_KEY;
const DB = process.env.SUPABASE_DB_URL;

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

function purgeTmp() {
  try {
    for (const entry of fs.readdirSync(TMP)) {
      safeUnlink(path.join(TMP, entry));
    }
  } catch {
    // ignore cleanup error
  }
}

// ─── Helper: Fetch latest article ───
async function fetchArticle(client, arg) {
  let query, params;
  if (arg === '--latest') {
    query = `SELECT id, title_bn, content_bn, category_key, thumbnail_url, featured_image, published_at
             FROM articles
             WHERE status = 'published' AND content_bn IS NOT NULL AND LENGTH(content_bn) > 200
               AND video_id IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM video_generation_jobs j
                 WHERE j.article_id = articles.id
                   AND j.status IN ('queued','scripting','rendering','needs_review','publishing','published')
               )
             ORDER BY published_at DESC LIMIT 1`;
    params = [];
  } else {
    query = `SELECT id, title_bn, content_bn, category_key, thumbnail_url, featured_image, published_at
             FROM articles WHERE id = $1`;
    params = [arg];
  }
  const { rows } = await client.query(query, params);
  return rows[0] || null;
}

const { generateScript } = require('./lib-generate-script');

// ─── Helper: edge-tts → Bengali voice + timed captions ───
function synthesizeVoice(script, outPath) {
  console.log('🎙️  Synthesizing Bengali voice with timed captions...');
  const textFile = path.join(TMP, 'script.txt');
  const subtitlePath = path.join(TMP, 'voice.vtt');
  fs.writeFileSync(textFile, script, 'utf8');
  const runVoice = (voice) =>
    execFileSync(
      'edge-tts',
      ['--voice', voice, '--rate=+4%', '--file', textFile, '--write-media', outPath, '--write-subtitles', subtitlePath],
      { stdio: 'pipe', timeout: 180_000 },
    );
  try {
    runVoice('bn-BD-PradeepNeural');
  } catch {
    console.log('   ⚠️  Primary Bangla neural voice failed; switching to Nabanita...');
    runVoice('bn-BD-NabanitaNeural');
  } finally {
    safeUnlink(textFile);
  }
  if (!fs.existsSync(subtitlePath) || fs.statSync(subtitlePath).size < 20) {
    throw new Error('Timed Bengali captions were not produced by edge-tts');
  }
  const size = fs.statSync(outPath).size;
  console.log('   ✅ Voice: ' + (size / 1024).toFixed(1) + ' KB; timed captions ready');
  return { voicePath: outPath, subtitlePath };
}

// ─── Helper: Fetch candidate image URLs (metadata only, zero upfront bulk download) ───
async function fetchImageCandidates(article, count = 3) {
  const candidates = [];
  const primaryThumb = article.featured_image || article.thumbnail_url;
  if (primaryThumb && /^https:\/\//i.test(primaryThumb) && !/\.svg(?:\?|$)/i.test(primaryThumb)) {
    candidates.push(primaryThumb);
  }
  if (PEXELS_KEY) {
    const query = encodeURIComponent(
      article.category_key === 'sports' ? 'bangladesh cricket stadium'
      : article.category_key === 'politics' ? 'bangladesh parliament building'
      : article.category_key === 'economy' ? 'dhaka city business port'
      : article.category_key === 'international' ? 'global diplomacy city skyline'
      : 'bangladesh news city',
    );
    try {
      const res = await fetch(
        `https://api.pexels.com/v1/search?query=${query}&orientation=landscape&per_page=10`,
        { headers: { Authorization: PEXELS_KEY }, signal: AbortSignal.timeout(15_000) },
      );
      if (res.ok) {
        const j = await res.json();
        const seen = new Set(candidates.map((u) => u.split('?')[0].toLowerCase()));
        for (const p of j.photos || []) {
          const url = p?.src?.large2x || p?.src?.large;
          const key = String(url || '').split('?')[0].toLowerCase();
          if (url && /^https:\/\//i.test(url) && !seen.has(key)) {
            seen.add(key);
            candidates.push(url);
            if (candidates.length >= count) break;
          }
        }
      }
    } catch (error) {
      console.log('   ⚠️  Pexels metadata search failed: ' + error.message);
    }
  }
  if (candidates.length === 0) {
    throw new Error('No unique HTTPS image candidates found for article');
  }
  return candidates.slice(0, count);
}

async function downloadSingleImage(url, destPath) {
  const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`Image fetch HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1024 || buffer.length > 8 * 1024 * 1024) {
    throw new Error('Downloaded image failed size bounds');
  }
  fs.writeFileSync(destPath, buffer);
}

function getDuration(mediaPath) {
  return Number(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', mediaPath],
      { encoding: 'utf8' },
    ).trim(),
  );
}

// ─── Helper: Sequential 1080p low-RAM scene encoding + final assemble ───
async function composeVideoSequential(imageUrls, voicePath, outPath, title, subtitlePath) {
  console.log('🎬 Composing 1080p low-RAM Bengali MP4 sequentially...');
  const audioDuration = getDuration(voicePath);
  if (!Number.isFinite(audioDuration) || audioDuration < 1) {
    throw new Error('Unable to determine Bengali narration duration');
  }
  if (!fs.existsSync(subtitlePath)) {
    throw new Error('Timed Bengali subtitle file is missing');
  }

  const totalDuration = Math.ceil((audioDuration + 1.25) * 100) / 100;
  const durPerShot = totalDuration / imageUrls.length;
  const sceneFiles = [];

  for (let i = 0; i < imageUrls.length; i++) {
    const rawImg = path.join(TMP, `raw-${i}.img`);
    const sceneOut = path.join(TMP, `scene-${i}.mp4`);
    try {
      await downloadSingleImage(imageUrls[i], rawImg);
      const frames = Math.max(1, Math.round(durPerShot * 24));
      execFileSync(
        'ffmpeg',
        [
          '-y', '-v', 'error', '-threads', '1', '-filter_threads', '1',
          '-i', rawImg,
          '-vf',
          `scale=2112:1188:force_original_aspect_ratio=increase,crop=2112:1188,zoompan=z='1+0.06*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1920x1080:fps=24,eq=contrast=1.05:saturation=1.08,setsar=1`,
          '-t', durPerShot.toFixed(3),
          '-an', '-c:v', 'libx264', '-preset', 'ultrafast',
          '-x264-params', 'rc-lookahead=10:ref=1:threads=1:sync-lookahead=0',
          '-threads', '1', '-pix_fmt', 'yuv420p', '-crf', '24',
          sceneOut,
        ],
        { stdio: 'pipe', timeout: 240_000 },
      );
      sceneFiles.push(sceneOut);
    } finally {
      safeUnlink(rawImg);
    }
  }

  const concatList = path.join(TMP, 'scenes.txt');
  fs.writeFileSync(concatList, sceneFiles.map((f) => `file '${path.basename(f)}'`).join('\n'), 'utf8');

  const words = String(title || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (next.length > 36 && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  const titlePath = path.join(TMP, 'headline.txt');
  fs.writeFileSync(titlePath, lines.slice(0, 2).join('\n'), 'utf8');

  const fontPath = [
    '/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansBengali-Regular.ttf',
    path.join(__dirname, 'fonts', 'HindSiliguri-Regular.ttf'),
  ].find((p) => fs.existsSync(p)) || '/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf';
  const fontsDir = path.dirname(fontPath);
  const safeSub = subtitlePath.replace(/:/g, '\\:');
  const safeFontsDir = fontsDir.replace(/:/g, '\\:');
  const safeFont = fontPath.replace(/:/g, '\\:');
  const safeTitle = titlePath.replace(/:/g, '\\:');

  const vf = `subtitles='${safeSub}':fontsdir='${safeFontsDir}':force_style='FontName=Noto Sans Bengali,FontSize=28,Outline=2,Shadow=1,Alignment=2,MarginV=48',drawbox=x=0:y=0:w=iw:h=160:color=black@0.48:t=fill,drawtext=fontfile='${safeFont}':textfile='${safeTitle}':fontcolor=white:fontsize=42:line_spacing=10:x=60:y=38`;

  try {
    execFileSync(
      'ffmpeg',
      [
        '-y', '-v', 'error', '-threads', '1', '-filter_threads', '1',
        '-f', 'concat', '-safe', '0', '-i', concatList,
        '-i', voicePath,
        '-vf', vf,
        '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,apad=pad_dur=1.25',
        '-t', totalDuration.toFixed(2),
        '-c:v', 'libx264', '-preset', 'ultrafast',
        '-x264-params', 'rc-lookahead=10:ref=1:threads=1:sync-lookahead=0',
        '-threads', '1', '-c:a', 'aac', '-b:a', '128k', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', outPath,
      ],
      { cwd: TMP, stdio: 'pipe', timeout: 300_000 },
    );
  } finally {
    sceneFiles.forEach(safeUnlink);
    safeUnlink(concatList);
    safeUnlink(titlePath);
  }

  const size = fs.statSync(outPath).size;
  const renderedDuration = getDuration(outPath);
  if (!Number.isFinite(renderedDuration) || renderedDuration + 0.25 < audioDuration) {
    throw new Error(`Rendered video (${renderedDuration}s) is shorter than narration (${audioDuration}s)`);
  }
  console.log(`   ✅ Video: ${(size / 1024 / 1024).toFixed(2)} MB (1080p); narration ${audioDuration.toFixed(2)}s; render ${renderedDuration.toFixed(2)}s`);
  return outPath;
}

// ─── Main flow ───
async function main() {
  const arg = process.argv[2] || '--latest';
  if (!DB) throw new Error('SUPABASE_DB_URL is not set');

  const client = new Client({ connectionString: DB, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const article = await fetchArticle(client, arg);
    if (!article) throw new Error('No eligible article found');

    const script = await generateScript(article);
    const voicePath = path.join(TMP, 'voice.mp3');
    const voice = synthesizeVoice(script, voicePath);
    const imageUrls = await fetchImageCandidates(article, 3);
    const slug = article.id.slice(0, 8);
    const outPath = path.join(OUTPUT, `video-${slug}.mp4`);
    await composeVideoSequential(imageUrls, voice.voicePath, outPath, article.title_bn, voice.subtitlePath);

    const metaPath = path.join(OUTPUT, `video-${slug}.json`);
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          article_id: article.id,
          title_bn: article.title_bn,
          category: article.category_key,
          script_bn: script,
          video_path: outPath,
          resolution: '1920x1080',
          generated_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    console.log('✅ VIDEO READY:', outPath);
  } finally {
    purgeTmp();
    await client.end().catch(() => {});
  }
}

main().catch((e) => {
  purgeTmp();
  console.error('❌ FATAL:', e.message);
  process.exit(1);
});
