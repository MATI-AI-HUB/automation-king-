import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function splitLines(text, maxChars, maxLines) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (next.length <= maxChars) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function assertSafeHttpsUrl(rawUrl, fieldName) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${fieldName}: must be a valid HTTPS URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Unsafe ${fieldName} protocol "${parsed.protocol}": HTTPS is required.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    throw new Error(`Blocked ${fieldName} host "${host}" (private/loopback addresses disallowed).`);
  }
  return parsed.toString();
}

async function downloadFile(url, destPath, maxBytes = 50 * 1024 * 1024) {
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`Download failed HTTP ${res.status} for ${url}`);
  }
  const len = Number(res.headers.get('content-length') || 0);
  if (len > maxBytes) {
    throw new Error(`Remote file exceeds ${maxBytes} bytes limit.`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new Error(`Downloaded payload exceeds ${maxBytes} bytes limit.`);
  }
  fs.writeFileSync(destPath, buf);
}

async function uploadToSupabaseStorage(localPath, objectKey) {
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'banglar-voice-media').trim();
  if (!supabaseUrl || !serviceKey) {
    return { uploaded: false, reason: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not configured.' };
  }

  const endpoint = `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${objectKey
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  const body = fs.readFileSync(localPath);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'Content-Type': 'video/mp4',
      'x-upsert': 'true',
    },
    body,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Supabase Storage upload HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const publicUrl = `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectKey}`;
  return { uploaded: true, publicUrl };
}

async function uploadToYouTube(localPath, titleBn, descriptionBn) {
  const clientId = (process.env.YOUTUBE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.YOUTUBE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.YOUTUBE_REFRESH_TOKEN || '').trim();
  const privacyRaw = (process.env.YOUTUBE_PRIVACY_STATUS || 'public').trim().toLowerCase();
  const privacyStatus =
    privacyRaw === 'unlisted' || privacyRaw === 'private' ? privacyRaw : 'public';

  if (!clientId || !clientSecret || !refreshToken) {
    return { uploaded: false, reason: 'YouTube OAuth2 secrets not configured.' };
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => tokenRes.statusText);
    throw new Error(`YouTube token refresh HTTP ${tokenRes.status}: ${errText.slice(0, 200)}`);
  }
  const { access_token: accessToken } = await tokenRes.json();
  if (!accessToken) {
    throw new Error('YouTube token response missing access_token.');
  }

  const stat = fs.statSync(localPath);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(stat.size),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: String(titleBn).slice(0, 100),
          description: String(descriptionBn).slice(0, 4800),
          categoryId: '25',
          defaultLanguage: 'bn',
          defaultAudioLanguage: 'bn',
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => initRes.statusText);
    throw new Error(`YouTube resumable init HTTP ${initRes.status}: ${errText.slice(0, 200)}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube resumable init missing Location header.');
  }

  const videoBuf = fs.readFileSync(localPath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(videoBuf.byteLength),
    },
    body: videoBuf,
    signal: AbortSignal.timeout(300_000),
  });
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => putRes.statusText);
    throw new Error(`YouTube video upload HTTP ${putRes.status}: ${errText.slice(0, 200)}`);
  }
  const uploaded = await putRes.json();
  return {
    uploaded: true,
    youtubeVideoId: uploaded.id,
    watchUrl: uploaded.id ? `https://www.youtube.com/watch?v=${uploaded.id}` : null,
  };
}

async function main() {
  const packageId = (process.env.PACKAGE_ID || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const tenantId = (process.env.TENANT_ID || 'banglarvoice-main').replace(/[^a-zA-Z0-9_-]/g, '_');
  const headlineBn = (process.env.HEADLINE_BN || '').trim();
  const microLabelBn = (process.env.MICRO_LABEL_BN || 'বাংলার ভয়েস | সংবাদ বুলেটিন').trim();
  const accentColor = process.env.ACCENT_COLOR === '#D9232E' ? '#D9232E' : '#D4AF37';
  const durationSec = Math.max(8, Math.min(60, Math.ceil(Number(process.env.DURATION_SEC || 42))));
  const imageUrlRaw = (process.env.IMAGE_URL || '').trim();
  const audioUrlRaw = (process.env.AUDIO_URL || '').trim();
  const uploadToYoutubeFlag = String(process.env.UPLOAD_TO_YOUTUBE || 'false').toLowerCase() === 'true';

  if (!packageId || !headlineBn || !imageUrlRaw) {
    throw new Error('Missing required inputs: PACKAGE_ID, HEADLINE_BN, and IMAGE_URL are required.');
  }

  const imageUrl = assertSafeHttpsUrl(imageUrlRaw, 'IMAGE_URL');
  const audioUrl = audioUrlRaw ? assertSafeHttpsUrl(audioUrlRaw, 'AUDIO_URL') : '';

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bvai-render-'));
  const outDir = path.resolve(process.cwd(), 'fallback-output');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const baseImagePath = path.join(workDir, 'base_input.img');
    await downloadFile(imageUrl, baseImagePath, 20 * 1024 * 1024);

    let audioPath = null;
    if (audioUrl) {
      audioPath = path.join(workDir, 'voice_input.audio');
      await downloadFile(audioUrl, audioPath, 40 * 1024 * 1024);
    }

    const lines = splitLines(headlineBn, 38, 2);
    const line1 = lines[0] || headlineBn;
    const line2 = lines[1] || '';

    const overlaySvg = `
      <svg width="1280" height="720" viewBox="0 0 1280 720" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0A0F1A" stop-opacity="0.32"/>
            <stop offset="52%" stop-color="#0A0F1A" stop-opacity="0.18"/>
            <stop offset="82%" stop-color="#0A0F1A" stop-opacity="0.88"/>
            <stop offset="100%" stop-color="#0A0F1A" stop-opacity="0.98"/>
          </linearGradient>
        </defs>
        <rect width="1280" height="720" fill="url(#scrim)"/>
        <rect x="36" y="36" width="1208" height="648" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
        <rect x="64" y="532" width="1152" height="128" rx="8" fill="rgba(10,15,26,0.82)" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
        <line x1="64" y1="532" x2="1216" y2="532" stroke="${accentColor}" stroke-width="2"/>
        <text x="92" y="576" fill="#F8FAFC" font-family="Noto Serif Bengali, sans-serif" font-size="32" font-weight="700">
          ${escapeXml(line1)}
        </text>
        ${
          line2
            ? `<text x="92" y="614" fill="#F8FAFC" font-family="Noto Serif Bengali, sans-serif" font-size="32" font-weight="700">${escapeXml(
                line2,
              )}</text>`
            : ''
        }
        <text x="92" y="646" fill="${accentColor}" font-family="Noto Sans Bengali, sans-serif" font-size="15" font-weight="600">
          ${escapeXml(microLabelBn)}
        </text>
      </svg>
    `;

    const overlayPath = path.join(workDir, 'overlay.png');
    await sharp(Buffer.from(overlaySvg)).png().toFile(overlayPath);

    const cardOutPath = path.join(outDir, `${packageId}_broadcast.png`);
    await sharp(baseImagePath)
      .resize(1280, 720, { fit: 'cover', position: 'attention' })
      .composite([{ input: overlayPath, top: 0, left: 0 }])
      .png()
      .toFile(cardOutPath);

    const baseRgbPath = path.join(workDir, 'base_1280.png');
    await sharp(baseImagePath)
      .resize(1408, 792, { fit: 'cover', position: 'attention' })
      .png()
      .toFile(baseRgbPath);

    const videoOutPath = path.join(outDir, `${packageId}.mp4`);
    const fadeOutStart = Math.max(1, durationSec - 0.5);
    const filterComplex = [
      `[0:v]scale=1408:792:force_original_aspect_ratio=increase,crop=1408:792,eq=contrast=1.04:saturation=0.92,zoompan=z='min(zoom+0.0005,1.07)':d=${durationSec * 25}:s=1280x720:fps=25[bg]`,
      `[1:v]format=rgba,fade=t=in:st=0:d=0.5:alpha=1[ov]`,
      `[bg][ov]overlay=0:0,fade=t=in:st=0:d=0.5,fade=t=out:st=${fadeOutStart}:d=0.5[vout]`,
    ].join(';');

    const ffmpegArgs = [
      '-y',
      '-loop',
      '1',
      '-i',
      baseRgbPath,
      '-loop',
      '1',
      '-i',
      overlayPath,
    ];
    if (audioPath) {
      ffmpegArgs.push('-i', audioPath);
    } else {
      ffmpegArgs.push('-f', 'lavfi', '-t', String(durationSec), '-i', 'anullsrc=r=24000:cl=mono');
    }
    ffmpegArgs.push(
      '-filter_threads',
      '1',
      '-filter_complex_threads',
      '1',
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      '-map',
      '2:a',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-x264-params',
      'rc-lookahead=10:ref=1:threads=1:sync-lookahead=0',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-t',
      String(durationSec),
      '-shortest',
      '-movflags',
      '+faststart',
      videoOutPath,
    );

    const ffmpegBin = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
    await execFileAsync(ffmpegBin, ffmpegArgs, { timeout: 300_000 });

    const objectKey = `media/${tenantId}/${packageId}.mp4`;
    const storageResult = await uploadToSupabaseStorage(videoOutPath, objectKey);
    const ytResult = uploadToYoutubeFlag
      ? await uploadToYouTube(videoOutPath, headlineBn, `${headlineBn}\n\n${microLabelBn}`)
      : { uploaded: false, reason: 'upload_to_youtube not requested.' };

    const resultSummary = {
      ok: true,
      packageId,
      tenantId,
      videoFile: path.basename(videoOutPath),
      videoBytes: fs.statSync(videoOutPath).size,
      cardFile: path.basename(cardOutPath),
      storage: storageResult,
      youtube: ytResult,
    };

    fs.writeFileSync(
      path.join(outDir, `${packageId}_result.json`),
      JSON.stringify(resultSummary, null, 2),
      'utf8',
    );
    console.log(JSON.stringify(resultSummary, null, 2));
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[render-fallback-video] FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
