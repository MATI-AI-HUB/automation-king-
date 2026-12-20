/**
 * GitHub Actions Video Render Fallback Dispatcher.
 *
 * When local FFmpeg rendering is unavailable or fails on the API host, this module
 * can trigger `.github/workflows/render-video-fallback.yml` via GitHub's
 * `repository_dispatch` API — ONLY when `GITHUB_DISPATCH_REPO` and
 * `GITHUB_DISPATCH_TOKEN` are explicitly configured. Never reports fake success.
 */

export interface RenderFallbackPayload {
  packageId: string;
  tenantId: string;
  headlineBn: string;
  microLabelBn: string;
  accentColor: '#D4AF37' | '#D9232E';
  imageUrl?: string | null;
  audioUrl?: string | null;
  durationSec?: number;
  uploadToYoutube?: boolean;
}

export interface RenderFallbackResult {
  dispatched: boolean;
  reason: string;
  repository?: string;
}

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isSafeHttpsUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function resolveGitHubDispatchConfig(env: NodeJS.ProcessEnv = process.env): {
  repo: string;
  token: string;
} | null {
  const repo = env.GITHUB_DISPATCH_REPO?.trim() || '';
  const token = env.GITHUB_DISPATCH_TOKEN?.trim() || '';
  if (!repo || !token || !REPO_PATTERN.test(repo)) {
    return null;
  }
  return { repo, token };
}

export async function dispatchGitHubVideoRenderFallback(
  payload: RenderFallbackPayload,
  deps: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<RenderFallbackResult> {
  const cfg = resolveGitHubDispatchConfig(deps.env);
  if (!cfg) {
    return {
      dispatched: false,
      reason:
        'GitHub Actions fallback not configured (set GITHUB_DISPATCH_REPO=owner/repo and GITHUB_DISPATCH_TOKEN with actions:write scope).',
    };
  }

  const safeImageUrl = isSafeHttpsUrl(payload.imageUrl) ? payload.imageUrl! : '';
  const safeAudioUrl = isSafeHttpsUrl(payload.audioUrl) ? payload.audioUrl! : '';

  if (!safeImageUrl) {
    return {
      dispatched: false,
      repository: cfg.repo,
      reason:
        'GitHub Actions fallback skipped: requires a publicly reachable HTTPS imageUrl (configure Supabase Storage or S3/R2 first).',
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const endpoint = `https://api.github.com/repos/${cfg.repo}/dispatches`;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'banglar-voice-render-fallback',
      },
      body: JSON.stringify({
        event_type: 'render-broadcast-video',
        client_payload: {
          package_id: payload.packageId,
          tenant_id: payload.tenantId,
          headline_bn: payload.headlineBn,
          micro_label_bn: payload.microLabelBn,
          accent_color: payload.accentColor,
          image_url: safeImageUrl,
          audio_url: safeAudioUrl,
          duration_sec: Math.max(8, Math.min(60, Math.ceil(payload.durationSec ?? 42))),
          upload_to_youtube: Boolean(payload.uploadToYoutube),
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (response.status === 204 || response.ok) {
      return {
        dispatched: true,
        repository: cfg.repo,
        reason: `Dispatched GitHub Actions render-broadcast-video workflow on ${cfg.repo} for ${payload.packageId}.`,
      };
    }

    const body = await response.text().catch(() => response.statusText);
    return {
      dispatched: false,
      repository: cfg.repo,
      reason: `GitHub dispatch HTTP ${response.status}: ${body.slice(0, 180)}`,
    };
  } catch (err) {
    return {
      dispatched: false,
      repository: cfg.repo,
      reason: `GitHub dispatch error: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}
