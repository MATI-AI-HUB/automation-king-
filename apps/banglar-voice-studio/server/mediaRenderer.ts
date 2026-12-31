import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { resolveProviderApiKey } from './aiRouter.ts';
import { MEDIA_DIR } from './memory.ts';
import { resolveYouTubeUploadConfig } from './youtubeUploader.ts';

const execFileAsync = promisify(execFile);

export function getVideoPipelineCapabilities(): {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  youtubeUploadConfigured: boolean;
} {
  return {
    ffmpegAvailable: fs.existsSync('/usr/bin/ffmpeg'),
    ffprobeAvailable: fs.existsSync('/usr/bin/ffprobe'),
    youtubeUploadConfigured: Boolean(resolveYouTubeUploadConfig()),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function splitLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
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

export async function synthesizeBroadcastVoice(params: {
  packageId: string;
  normalizedScriptBn: string;
}): Promise<{
  audioPath: string;
  engineUsed: string;
  durationSec: number;
  notes: string[];
}> {
  const notes: string[] = [];
  const audioOutPath = path.join(MEDIA_DIR, `${params.packageId}.wav`);

  // Primary Engine: Gemini TTS (gemini-3.8-flash-lite-tts via v1beta audioAi)
  const geminiKey = resolveProviderApiKey('gemini');
  const ttsModel = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-lite-tts';
  const ttsVoice = process.env.GEMINI_TTS_VOICE?.trim() || 'Kore';
  if (geminiKey) {
    try {
      const audioAi = new GoogleGenAI({ apiKey: geminiKey, apiVersion: 'v1beta' });
      const interaction = await audioAi.interactions.create({
        model: ttsModel,
        input: [
          {
            type: 'text',
            text: params.normalizedScriptBn,
            annotations: [
              {
                type: 'speech_metadata',
                style:
                  'Authoritative Bangladeshi prime-time television news anchor (Somoy TV / Jamuna TV style). Crisp standard Dhaka Bangla pronunciation, measured newsreader cadence, natural breath pauses at every dari (।), zero rushed syllables.',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'bn-BD',
              voice: ttsVoice,
            },
          ],
        },
        store: false,
      });

      const audioData = interaction.output_audio?.data;
      if (audioData) {
        const wavBuffer = Buffer.from(audioData, 'base64');
        fs.writeFileSync(audioOutPath, wavBuffer);
        const durationSec = await probeAudioDurationSec(audioOutPath);
        notes.push(`Primary TTS succeeded: ${ttsModel} (${durationSec.toFixed(1)}s WAV)`);
        return {
          audioPath: audioOutPath,
          engineUsed: `gemini_api (${ttsModel})`,
          durationSec,
          notes,
        };
      }
      notes.push('Gemini TTS returned empty audio buffer; checking fallback tier.');
    } catch (err) {
      notes.push(
        `Gemini TTS fallback triggered: ${err instanceof Error ? err.message : 'API error'}`,
      );
    }
  } else {
    notes.push('GEMINI_API_KEY missing in env and Vault; attempting configured TTS fallback.');
  }

  // Fallback 1: Microsoft Azure Neural TTS (bn-BD-NabanitaNeural)
  if (process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION) {
    try {
      const ssml = `<speak version='1.0' xml:lang='bn-BD'><voice xml:lang='bn-BD' name='bn-BD-NabanitaNeural'>${escapeXml(
        params.normalizedScriptBn,
      )}</voice></speak>`;
      const azureRes = await fetch(
        `https://${process.env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`,
        {
          method: 'POST',
          headers: {
            'Ocp-Apim-Subscription-Key': process.env.AZURE_SPEECH_KEY,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
          },
          body: ssml,
          signal: AbortSignal.timeout(12000),
        },
      );
      if (azureRes.ok) {
        const buf = Buffer.from(await azureRes.arrayBuffer());
        fs.writeFileSync(audioOutPath, buf);
        const durationSec = await probeAudioDurationSec(audioOutPath);
        notes.push(`Fallback 1 TTS succeeded: Azure bn-BD-NabanitaNeural (${durationSec.toFixed(1)}s)`);
        return {
          audioPath: audioOutPath,
          engineUsed: 'azure_bn_bd_nabanita',
          durationSec,
          notes,
        };
      }
    } catch (err) {
      notes.push(`Azure TTS failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  // Fallback 2: Google Cloud TTS
  if (process.env.GOOGLE_CLOUD_TTS_KEY) {
    try {
      const gcpRes = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(
          process.env.GOOGLE_CLOUD_TTS_KEY,
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: { text: params.normalizedScriptBn },
            voice: { languageCode: 'bn-IN', name: 'bn-IN-Wavenet-A' },
            audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24000 },
          }),
          signal: AbortSignal.timeout(12000),
        },
      );
      if (gcpRes.ok) {
        const data = (await gcpRes.json()) as { audioContent?: string };
        if (data.audioContent) {
          fs.writeFileSync(audioOutPath, Buffer.from(data.audioContent, 'base64'));
          const durationSec = await probeAudioDurationSec(audioOutPath);
          notes.push(`Fallback 2 TTS succeeded: GCP WaveNet (${durationSec.toFixed(1)}s)`);
          return {
            audioPath: audioOutPath,
            engineUsed: 'gcp_chirp3_hd',
            durationSec,
            notes,
          };
        }
      }
    } catch (err) {
      notes.push(`GCP TTS failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  // Fallback 3: Local free Edge-TTS neural Bangla voice (installed in Docker /opt/venv)
  const edgeTtsBin = fs.existsSync('/opt/venv/bin/edge-tts') ? '/opt/venv/bin/edge-tts' : 'edge-tts';
  if (fs.existsSync('/usr/bin/ffmpeg')) {
    const tmpTextPath = path.join(MEDIA_DIR, `${params.packageId}.tts.txt`);
    const tmpMp3Path = path.join(MEDIA_DIR, `${params.packageId}.tts.mp3`);
    try {
      const voice = process.env.EDGE_TTS_VOICE?.trim() || 'bn-BD-NabanitaNeural';
      fs.writeFileSync(tmpTextPath, params.normalizedScriptBn, 'utf-8');
      await execFileAsync(
        edgeTtsBin,
        ['--voice', voice, '--rate=+4%', '--file', tmpTextPath, '--write-media', tmpMp3Path],
        { timeout: 45_000 },
      );
      if (fs.existsSync(tmpMp3Path) && fs.statSync(tmpMp3Path).size > 512) {
        await execFileAsync(
          '/usr/bin/ffmpeg',
          ['-y', '-threads', '1', '-i', tmpMp3Path, '-af', 'highpass=f=80,equalizer=f=3000:t=q:w=1.5:g=2.5,loudnorm=I=-14:TP=-1.5:LRA=11', '-ar', '24000', '-ac', '1', audioOutPath],
          { timeout: 30_000 },
        );
        const durationSec = await probeAudioDurationSec(audioOutPath);
        notes.push(`Fallback 3 TTS succeeded: edge-tts (${voice}, ${durationSec.toFixed(1)}s WAV)`);
        return { audioPath: audioOutPath, engineUsed: `edge_tts (${voice})`, durationSec, notes };
      }
      notes.push('edge-tts produced empty MP3 buffer.');
    } catch (err) {
      notes.push(`edge-tts failed: ${err instanceof Error ? err.message : 'error'}`);
    } finally {
      try { if (fs.existsSync(tmpTextPath)) fs.unlinkSync(tmpTextPath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpMp3Path)) fs.unlinkSync(tmpMp3Path); } catch { /* ignore */ }
    }
  }

  throw new Error(
    `All TTS engines unavailable (${notes.join(' | ')}).`,
  );
}

async function probeAudioDurationSec(audioPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('/usr/bin/ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ]);
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 42;
  } catch (err) {
    console.warn(
      '[mediaRenderer] ffprobe duration lookup failed, defaulting to 42s:',
      err instanceof Error ? err.message : 'ffprobe error',
    );
    return 42;
  }
}

export async function compositeBroadcastFrame(params: {
  packageId: string;
  baseImagePath: string;
  headlineText: string;
  microLabel: string;
  accentColor: '#D4AF37' | '#D9232E';
}): Promise<{ cardOutPath: string; overlayOutPath: string }> {
  const headlineLines = splitLines(params.headlineText, 38, 2);
  const line1 = headlineLines[0] ?? params.headlineText;
  const line2 = headlineLines[1] ?? '';

  // Strictly enforces "Show Less, Look More Expensive":
  // 1 main visual + 1 headline + 1 micro-label (which includes outlet & mandatory screen label),
  // 1px hairline rule, glass-matte lower band, Deep Navy #0A0F1A + Gold #D4AF37 / Red #D9232E.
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
      <line x1="64" y1="532" x2="1216" y2="532" stroke="${params.accentColor}" stroke-width="2"/>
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
      <text x="92" y="646" fill="${params.accentColor}" font-family="Noto Sans Bengali, sans-serif" font-size="15" font-weight="600">
        ${escapeXml(params.microLabel)}
      </text>
    </svg>
  `;

  const overlayBuf = Buffer.from(overlaySvg);
  const overlayOutPath = path.join(MEDIA_DIR, `${params.packageId}_overlay.png`);
  await sharp(overlayBuf).png().toFile(overlayOutPath);

  const cardOutPath = path.join(MEDIA_DIR, `${params.packageId}_broadcast.png`);
  await sharp(params.baseImagePath)
    .resize(1280, 720, { fit: 'cover', position: 'attention' })
    .composite([{ input: overlayBuf, top: 0, left: 0 }])
    .png()
    .toFile(cardOutPath);

  return { cardOutPath, overlayOutPath };
}

export async function renderBroadcastMp4(params: {
  packageId: string;
  baseImagePath: string;
  overlayPath: string;
  audioPath: string | null;
  durationSec: number;
  brollVideoPath?: string | null;
  workDir?: string | null;
}): Promise<string> {
  const outDir = params.workDir?.trim() || MEDIA_DIR;
  fs.mkdirSync(outDir, { recursive: true });
  const videoOutPath = path.join(outDir, `${params.packageId}.mp4`);
  const safeDuration = Math.max(8, Math.min(60, Math.ceil(params.durationSec)));
  const fadeOutStart = Math.max(1, safeDuration - 0.5);
  const useBroll = Boolean(params.brollVideoPath && fs.existsSync(params.brollVideoPath));

  // 3-layer composited FFmpeg pipeline:
  // Input 0: Layer 1 visual (stock MP4 B-roll or still visual with slow Ken Burns push)
  // Input 1: Layer 2+3 glass-matte lower-third & hairline frame with 0.5s ease-out reveal
  // Input 2: Synthesized WAV voiceover (or silent AAC bed if TTS fallback exhausted)
  const bgFilter = useBroll
    ? `[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,fps=25,eq=contrast=1.04:saturation=0.92,trim=duration=${safeDuration},setpts=PTS-STARTPTS[bg]`
    : `[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,fps=25,eq=contrast=1.04:saturation=0.92[bg]`;

  const filterComplex = [
    bgFilter,
    `[1:v]scale=1280:720,format=rgba,fade=t=in:st=0:d=0.5:alpha=1[ov]`,
    `[bg][ov]overlay=0:0,fade=t=in:st=0:d=0.5,fade=t=out:st=${fadeOutStart}:d=0.5[vout]`,
  ].join(';');

  const args: string[] = ['-y'];
  if (useBroll && params.brollVideoPath) {
    args.push('-stream_loop', '-1', '-t', String(safeDuration), '-i', params.brollVideoPath);
  } else {
    args.push('-loop', '1', '-i', params.baseImagePath);
  }
  args.push('-loop', '1', '-i', params.overlayPath);

  if (params.audioPath) {
    args.push('-i', params.audioPath);
  } else {
    args.push('-f', 'lavfi', '-t', String(safeDuration), '-i', 'anullsrc=r=24000:cl=mono');
  }

  args.push(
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
    '-af',
    'highpass=f=80,loudnorm=I=-14:TP=-1.5:LRA=11',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-preset',
    'ultrafast',
    '-x264-params',
    'rc-lookahead=10:ref=1:threads=1:sync-lookahead=0',
    '-crf',
    '24',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-t',
    String(safeDuration),
    '-shortest',
    '-movflags',
    '+faststart',
    videoOutPath,
  );

  await execFileAsync('/usr/bin/ffmpeg', args, { timeout: 180000 });
  return videoOutPath;
}
