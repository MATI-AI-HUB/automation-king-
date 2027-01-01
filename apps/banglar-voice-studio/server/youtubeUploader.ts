import fs from 'node:fs';
import { isValidYoutubeVideoId } from './db.ts';
import { getDecryptedAiProviderKey } from './memory.ts';
import type { MandatoryScreenLabelBn } from './types.ts';

export interface YouTubeUploadConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  privacyStatus: 'public' | 'unlisted' | 'private';
}

export interface YouTubeUploadDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  tenantId?: string;
  vaultReader?: (keyId: string) => string | null;
}

export interface YouTubeUploadResult {
  uploaded: boolean;
  youtubeVideoId?: string;
  watchUrl?: string;
  status: 'published' | 'queued';
  reason: string;
}

/**
 * Resolves YouTube Data API v3 OAuth credentials from environment variables or the
 * AES-256-GCM encrypted Admin Vault (never bundled into client JS or APKs).
 */
export function resolveYouTubeUploadConfig(
  deps: Pick<YouTubeUploadDeps, 'env' | 'tenantId' | 'vaultReader'> = {},
): YouTubeUploadConfig | null {
  const env = deps.env ?? process.env;
  const readVault =
    deps.vaultReader ?? ((k: string) => getDecryptedAiProviderKey(k, deps.tenantId));

  const clientId = (env.YOUTUBE_CLIENT_ID?.trim() || readVault('youtube_client_id') || '').trim();
  const clientSecret = (
    env.YOUTUBE_CLIENT_SECRET?.trim() ||
    readVault('youtube_client_secret') ||
    ''
  ).trim();
  const refreshToken = (
    env.YOUTUBE_REFRESH_TOKEN?.trim() ||
    readVault('youtube_refresh_token') ||
    ''
  ).trim();

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const rawPrivacy = (env.YOUTUBE_PRIVACY_STATUS?.trim().toLowerCase() || 'public') as
    | 'public'
    | 'unlisted'
    | 'private';
  const privacyStatus =
    rawPrivacy === 'unlisted' || rawPrivacy === 'private' ? rawPrivacy : 'public';

  return { clientId, clientSecret, refreshToken, privacyStatus };
}

/**
 * Exchanges a stored OAuth2 refresh token for a short-lived Google YouTube Data API access token.
 */
async function exchangeRefreshTokenForAccessToken(
  cfg: YouTubeUploadConfig,
  fetchImpl: typeof fetch,
): Promise<string> {
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: cfg.refreshToken,
    grant_type: 'refresh_token',
  });

  const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!tokenRes.ok) {
    const errBody = await tokenRes.text().catch(() => tokenRes.statusText);
    throw new Error(`YouTube OAuth2 token refresh HTTP ${tokenRes.status}: ${errBody.slice(0, 180)}`);
  }

  const parsed = (await tokenRes.json()) as { access_token?: string };
  if (!parsed.access_token) {
    throw new Error('YouTube OAuth2 response omitted access_token.');
  }
  return parsed.access_token;
}

/**
 * Uploads a rendered 1280x720 H.264 MP4 bulletin to YouTube via Data API v3 Resumable Upload
 * and returns a validated 11-character YouTube video ID so the homepage 4-Video Hub updates live.
 */
export async function uploadBroadcastMp4ToYouTube(
  params: {
    videoPath: string;
    titleBn: string;
    descriptionBn: string;
    categoryBn: string;
    screenLabelBn: MandatoryScreenLabelBn;
    taslCredit: string;
    articleUrl: string;
  },
  deps: YouTubeUploadDeps = {},
): Promise<YouTubeUploadResult> {
  const cfg = resolveYouTubeUploadConfig(deps);
  if (!cfg) {
    return {
      uploaded: false,
      status: 'queued',
      reason:
        'YouTube OAuth2 credentials incomplete (requires YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN in env or Admin Vault). MP4 queued locally for /editorial-desk & TV.',
    };
  }

  if (!fs.existsSync(params.videoPath)) {
    return {
      uploaded: false,
      status: 'queued',
      reason: `Rendered MP4 file not found at ${params.videoPath}.`,
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;

  try {
    const accessToken = await exchangeRefreshTokenForAccessToken(cfg, fetchImpl);
    const mp4Buffer = fs.readFileSync(params.videoPath);
    if (mp4Buffer.byteLength < 1024) {
      throw new Error('Rendered MP4 buffer too small to be valid broadcast video.');
    }

    const siteDomain = (() => {
      const raw = deps.env?.APP_URL?.trim() ?? process.env.APP_URL?.trim();
      if (raw) {
        try {
          const host = new URL(raw).host;
          if (host && !host.includes('localhost')) return host;
        } catch { /* ignore invalid APP_URL */ }
      }
      return 'banglar-voice-studio.vercel.app';
    })();

    const fullDescription = [
      params.descriptionBn,
      '',
      `প্রতিবেদন লিংক: ${params.articleUrl}`,
      `পর্দার লেবেল: ${params.screenLabelBn}`,
      `তথ্য ও চিত্র স্বীকৃতি (TASL): ${params.taslCredit}`,
      `বাংলার ভয়েস (Banglar Voice 24News) · ${siteDomain}`,
    ]
      .join('\n')
      .slice(0, 4800);

    const metadata = {
      snippet: {
        title: params.titleBn.slice(0, 98),
        description: fullDescription,
        tags: ['বাংলার ভয়েস', 'Banglar Voice', params.categoryBn, 'Bangladesh News'],
        categoryId: '25', // News & Politics
        defaultLanguage: 'bn',
        defaultAudioLanguage: 'bn',
      },
      status: {
        privacyStatus: cfg.privacyStatus,
        selfDeclaredMadeForKids: false,
      },
    };

    const initRes = await fetchImpl(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(mp4Buffer.byteLength),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(metadata),
        signal: AbortSignal.timeout(20_000),
      },
    );

    if (!initRes.ok) {
      const errBody = await initRes.text().catch(() => initRes.statusText);
      throw new Error(`YouTube resumable init HTTP ${initRes.status}: ${errBody.slice(0, 180)}`);
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl || !uploadUrl.startsWith('https://')) {
      throw new Error('YouTube resumable upload response missing HTTPS Location header.');
    }

    const putRes = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(mp4Buffer.byteLength),
      },
      body: mp4Buffer,
      signal: AbortSignal.timeout(120_000),
    });

    if (!putRes.ok) {
      const errBody = await putRes.text().catch(() => putRes.statusText);
      throw new Error(`YouTube MP4 PUT upload HTTP ${putRes.status}: ${errBody.slice(0, 180)}`);
    }

    const uploadedJson = (await putRes.json()) as { id?: string };
    const youtubeVideoId = (uploadedJson.id ?? '').trim();
    if (!isValidYoutubeVideoId(youtubeVideoId)) {
      throw new Error(`YouTube returned invalid video ID "${youtubeVideoId}".`);
    }

    return {
      uploaded: true,
      youtubeVideoId,
      watchUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
      status: 'published',
      reason: `Uploaded 1280x720 MP4 to YouTube (${youtubeVideoId}) and synced homepage 4-Video Hub.`,
    };
  } catch (err) {
    return {
      uploaded: false,
      status: 'queued',
      reason: `YouTube upload deferred (${err instanceof Error ? err.message : 'upload error'}).`,
    };
  }
}

export async function uploadYouTubeThumbnail(
  youtubeVideoId: string,
  imagePath: string,
  tenantId?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidYoutubeVideoId(youtubeVideoId) || !imagePath || !fs.existsSync(imagePath)) {
    return { ok: false, error: 'Invalid video ID or missing thumbnail file' };
  }
  const cfg = resolveYouTubeUploadConfig({ tenantId });
  if (!cfg) return { ok: false, error: 'YouTube OAuth not configured' };
  try {
    const accessToken = await exchangeRefreshTokenForAccessToken(cfg, fetch);
    const bytes = fs.readFileSync(imagePath);
    const contentType = imagePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    const res = await fetch(
      `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(youtubeVideoId)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': contentType,
          'Content-Length': String(bytes.byteLength),
        },
        body: bytes,
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, error: `HTTP ${res.status}: ${txt.slice(0, 140)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'thumbnail upload error' };
  }
}


export async function fetchChannelVideosFromYouTube(
  limit = 12,
  tenantId?: string | { tenantId?: string },
): Promise<Array<{
  id: string;
  youtubeVideoId: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
  watchUrl: string;
  status: string;
}>> {
  const resolvedTenant = typeof tenantId === 'string' ? tenantId : tenantId?.tenantId;
  const maxItems = Math.min(Math.max(1, Number(limit) || 12), 50);
  const validId = (id: string) => /^[A-Za-z0-9_-]{11}$/.test(id);

  // 1. Authenticated YouTube Data API v3
  try {
    const cfg = resolveYouTubeUploadConfig({ tenantId: resolvedTenant });
    if (cfg) {
      const accessToken = await exchangeRefreshTokenForAccessToken(cfg, fetch);
      const channelUrl = "https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true";
      const channelRes = await fetch(channelUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (channelRes.ok) {
        const channelJson = (await channelRes.json()) as {
          items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
        };
        const uploadsPlaylistId =
          channelJson.items?.[0]?.contentDetails?.relatedPlaylists?.uploads?.trim();
        if (uploadsPlaylistId) {
          const playlistUrl =
            "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=" +
            encodeURIComponent(uploadsPlaylistId) +
            "&maxResults=" +
            maxItems;
          const playlistRes = await fetch(playlistUrl, {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(15_000),
          });
          if (playlistRes.ok) {
            const playlistJson = (await playlistRes.json()) as {
              items?: Array<{
                snippet?: {
                  title?: string;
                  description?: string;
                  publishedAt?: string;
                  resourceId?: { videoId?: string };
                  thumbnails?: {
                    high?: { url?: string };
                    medium?: { url?: string };
                    default?: { url?: string };
                  };
                };
              }>;
            };
            const items = (playlistJson.items ?? [])
              .map((item) => {
                const snippet = item.snippet ?? {};
                const youtubeVideoId = (snippet.resourceId?.videoId ?? "").trim();
                if (!validId(youtubeVideoId)) return null;
                return {
                  id: `yt-${youtubeVideoId}`,
                  youtubeVideoId,
                  title: snippet.title ?? "",
                  description: snippet.description ?? "",
                  publishedAt: snippet.publishedAt ?? new Date().toISOString(),
                  thumbnailUrl:
                    snippet.thumbnails?.high?.url ??
                    snippet.thumbnails?.medium?.url ??
                    snippet.thumbnails?.default?.url ??
                    `https://i.ytimg.com/vi/${youtubeVideoId}/mqdefault.jpg`,
                  watchUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
                  status: "published",
                };
              })
              .filter((v): v is NonNullable<typeof v> => v !== null);
            if (items.length > 0) return items;
          }
        }
      }
    }
  } catch {
    // Fall through to zero-quota YouTube RSS feed
  }

  // 2. Zero-quota Public YouTube Channel RSS Fallback
  const channelId = (
    process.env.YOUTUBE_CHANNEL_ID ||
    process.env.NEXT_PUBLIC_YOUTUBE_CHANNEL_ID ||
    ""
  ).trim();
  if (!channelId) return [];
  try {
    const rssUrl =
      "https://www.youtube.com/feeds/videos.xml?channel_id=" + encodeURIComponent(channelId);
    const rssRes = await fetch(rssUrl, { signal: AbortSignal.timeout(12_000) });
    if (!rssRes.ok) return [];
    const xml = await rssRes.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].slice(0, maxItems);
    return entries
      .map((m) => {
        const block = m[1] ?? "";
        const youtubeVideoId = (/<yt:videoId>([^<]+)<\/yt:videoId>/i.exec(block)?.[1] ?? "").trim();
        if (!validId(youtubeVideoId)) return null;
        const title = (/<title>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? "").trim();
        const description = (/<media:description>([\s\S]*?)<\/media:description>/i.exec(block)?.[1] ?? "").trim();
        const publishedAt = (/<published>([^<]+)<\/published>/i.exec(block)?.[1] ?? new Date().toISOString()).trim();
        return {
          id: `yt-${youtubeVideoId}`,
          youtubeVideoId,
          title,
          description,
          publishedAt,
          thumbnailUrl: `https://i.ytimg.com/vi/${youtubeVideoId}/mqdefault.jpg`,
          watchUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
          status: "published",
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);
  } catch {
    return [];
  }
}

export interface YouTubeLiveStreamInfo {
  isLive: boolean;
  channelId: string | null;
  liveVideoId: string | null;
  title: string | null;
  embedUrl: string | null;
  channelUrl: string;
  checkedAtUtc: string;
}

const DEFAULT_YOUTUBE_CHANNEL_URL = 'https://www.youtube.com/@banglarvoice-d6d6g';

/**
 * Checks whether the configured YouTube channel has an active live broadcast.
 * Uses authenticated YouTube Data API v3 liveBroadcasts when OAuth credentials exist,
 * and otherwise provides the verified channel-ID live embed URL ONLY when
 * YOUTUBE_CHANNEL_ID is explicitly configured in environment variables.
 */
export async function fetchLiveStreamInfo(
  tenantId?: string,
): Promise<YouTubeLiveStreamInfo> {
  const checkedAtUtc = new Date().toISOString();
  const channelId = (
    process.env.YOUTUBE_CHANNEL_ID ||
    process.env.NEXT_PUBLIC_YOUTUBE_CHANNEL_ID ||
    ''
  ).trim() || null;
  const channelUrl = (process.env.YOUTUBE_CHANNEL_URL || DEFAULT_YOUTUBE_CHANNEL_URL).trim();

  try {
    const cfg = resolveYouTubeUploadConfig({ tenantId });
    if (cfg) {
      const accessToken = await exchangeRefreshTokenForAccessToken(cfg, fetch);
      const liveRes = await fetch(
        'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status&broadcastStatus=active&mine=true&maxResults=1',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (liveRes.ok) {
        const liveJson = (await liveRes.json()) as {
          items?: Array<{
            id?: string;
            snippet?: { title?: string; channelId?: string };
          }>;
        };
        const active = liveJson.items?.[0];
        const liveVideoId = active?.id?.trim() || null;
        if (liveVideoId && isValidYoutubeVideoId(liveVideoId)) {
          const resolvedChannelId = active?.snippet?.channelId?.trim() || channelId;
          return {
            isLive: true,
            channelId: resolvedChannelId,
            liveVideoId,
            title: active?.snippet?.title?.trim() || 'বাংলার ভয়েস লাইভ সম্প্রচার',
            embedUrl: `https://www.youtube-nocookie.com/embed/${liveVideoId}?rel=0`,
            channelUrl,
            checkedAtUtc,
          };
        }
      }
    }
  } catch {
    // Non-fatal: fall through to passive channel live stream reference
  }

  return {
    isLive: false,
    channelId,
    liveVideoId: null,
    title: null,
    embedUrl: null,
    channelUrl,
    checkedAtUtc,
  };
}

export interface YouTubeVideoLiveDetails {
  videoId: string;
  youtubeBroadcastStatus: 'upcoming' | 'live' | 'ended_vod';
  isLiveNow: boolean;
  vodUrl: string | null;
  title: string;
  thumbnailUrl: string;
  embedUrl: string;
  actualStartTime: string | null;
  actualEndTime: string | null;
  scheduledStartTime: string | null;
  privacyStatus: string;
  source: 'youtube_videos_list_api';
  checkedAtUtc: string;
}

export function classifyYouTubeBroadcastStatus(item: {
  snippet?: { liveBroadcastContent?: string };
  liveStreamingDetails?: {
    actualStartTime?: string;
    actualEndTime?: string;
    scheduledStartTime?: string;
  };
}): 'upcoming' | 'live' | 'ended_vod' {
  const lbc = String(item.snippet?.liveBroadcastContent ?? '').toLowerCase();
  const lsd = item.liveStreamingDetails ?? {};
  if (lsd.actualEndTime) return 'ended_vod';
  if (lbc === 'live' || (lsd.actualStartTime && !lsd.actualEndTime)) return 'live';
  if (lbc === 'upcoming' || (lsd.scheduledStartTime && !lsd.actualStartTime)) return 'upcoming';
  return 'ended_vod';
}

/**
 * Low-quota (1 unit/call) YouTube Data API v3 check using videos.list.
 * Prefers YOUTUBE_API_KEY when set, otherwise reuses configured YouTube OAuth refresh token.
 */
export async function fetchYouTubeVideoLiveDetails(
  rawVideoId: string,
  tenantId?: string,
): Promise<{ ok: boolean; details?: YouTubeVideoLiveDetails; error?: string }> {
  const videoId = String(rawVideoId ?? '').trim();
  if (!isValidYoutubeVideoId(videoId)) {
    return { ok: false, error: 'invalid_youtube_video_id' };
  }
  const checkedAtUtc = new Date().toISOString();
  const apiKey = (
    process.env.YOUTUBE_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();

  const headers: Record<string, string> = {};
  const params = new URLSearchParams({
    part: 'liveStreamingDetails,snippet,status',
    id: videoId,
  });

  if (apiKey) {
    params.set('key', apiKey);
  } else {
    try {
      const cfg = resolveYouTubeUploadConfig({ tenantId });
      if (!cfg) {
        return { ok: false, error: 'youtube_api_credentials_not_configured' };
      }
      const accessToken = await exchangeRefreshTokenForAccessToken(cfg, fetch);
      headers.Authorization = `Bearer ${accessToken}`;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'youtube_oauth_exchange_failed',
      };
    }
  }

  try {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { ok: false, error: `youtube_api_http_${res.status}` };
    }
    const payload = (await res.json()) as {
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          liveBroadcastContent?: string;
          thumbnails?: {
            maxres?: { url?: string };
            high?: { url?: string };
            medium?: { url?: string };
            default?: { url?: string };
          };
        };
        status?: { privacyStatus?: string };
        liveStreamingDetails?: {
          actualStartTime?: string;
          actualEndTime?: string;
          scheduledStartTime?: string;
        };
      }>;
    };
    const item = payload.items?.[0];
    if (!item?.id) {
      return { ok: false, error: 'youtube_video_not_found' };
    }
    const status = classifyYouTubeBroadcastStatus(item);
    const isLiveNow = status === 'live';
    const thumbs = item.snippet?.thumbnails;
    const thumbnailUrl =
      thumbs?.maxres?.url ||
      thumbs?.high?.url ||
      thumbs?.medium?.url ||
      thumbs?.default?.url ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    return {
      ok: true,
      details: {
        videoId,
        youtubeBroadcastStatus: status,
        isLiveNow,
        vodUrl: status === 'ended_vod' ? `https://www.youtube.com/watch?v=${videoId}` : null,
        title: String(item.snippet?.title ?? '').trim() || 'বাংলার ভয়েস লাইভ সম্প্রচার',
        thumbnailUrl,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`,
        actualStartTime: item.liveStreamingDetails?.actualStartTime ?? null,
        actualEndTime: item.liveStreamingDetails?.actualEndTime ?? null,
        scheduledStartTime: item.liveStreamingDetails?.scheduledStartTime ?? null,
        privacyStatus: String(item.status?.privacyStatus ?? 'public'),
        source: 'youtube_videos_list_api',
        checkedAtUtc,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'youtube_api_network_error',
    };
  }
}

