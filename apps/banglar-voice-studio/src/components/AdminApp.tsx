import { useEffect, useState } from 'react';
import { AlertTriangle, Bot, Check, KeyRound, Lock, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type {
  AdminRoleName,
  AgentAutonomyTier,
  AiAgentConfigRecord,
  AiProviderId,
  AiProviderKeyMetadata,
  ChannelCircuitBreakerRecord,
  CircuitBreakerChannel,
  CloudErrorEntry,
  ComplianceAuditLogRecord,
  DbBackendMode,
  FieldSubmissionRecord,
  KillSwitchKey,
  KillSwitchRecord,
  ProviderAttemptTrace,
  RbacRoleRecord,
  SocialPublishLogRecord,
  VideoQuotaStatusRecord,
  YouTubeLiveStateRecord,
} from '../../server/types';
import {
  AgentMemoryDesk,
  type MemorySnapshot,
  type SchedulerStatus,
} from './AgentMemoryDesk';

export interface GovernanceDiagnostics {
  aiProviderKeys: AiProviderKeyMetadata[];
  configuredAiProviders: AiProviderId[];
  aiDiagnostics: ProviderAttemptTrace[];
  cloudBridge?: {
    mode: DbBackendMode;
    cloudConfigured: boolean;
    cloudReady: boolean;
    mirroredWritesCount: number;
    lastMirroredAtUtc: string | null;
    lastError: string | null;
    recentErrors: CloudErrorEntry[];
  };
  videoCapabilities?: {
    ffmpegAvailable: boolean;
    ffprobeAvailable: boolean;
    youtubeUploadConfigured: boolean;
  };
  socialPublishLogs?: SocialPublishLogRecord[];
}

const VAULT_SECRET_LABELS: Record<string, string> = {
  gemini: 'Google Gemini (gemini-2.5-flash)',
  groq: 'Groq Cloud (Llama 3.3 70B)',
  openrouter: 'OpenRouter Gateway',
  meta: 'Meta Llama API',
  agnes: 'Agnes AI Hub',
  youtube_client_id: 'YouTube Data API v3 OAuth Client ID',
  youtube_client_secret: 'YouTube Data API v3 OAuth Client Secret',
  youtube_refresh_token: 'YouTube Data API v3 OAuth Refresh Token',
  facebook_page_id: 'Facebook Page ID (Graph API v21)',
  facebook_page_token: 'Facebook Page Access Token',
  social_webhook_url: 'X / Social Distribution HTTPS Webhook URL',
};

interface AdminAppProps {
  activeRole: AdminRoleName;
  roles: RbacRoleRecord[];
  killSwitches: KillSwitchRecord[];
  auditLogs: ComplianceAuditLogRecord[];
  memory: MemorySnapshot;
  scheduler: SchedulerStatus | null;
  submissions?: FieldSubmissionRecord[];
  diagnostics?: GovernanceDiagnostics | null;
  onRefresh: () => Promise<void>;
}

export function AdminApp({
  activeRole,
  roles,
  killSwitches,
  auditLogs,
  memory,
  scheduler,
  submissions = [],
  diagnostics = null,
  onRefresh,
}: AdminAppProps) {
  const [togglingKey, setTogglingKey] = useState<KillSwitchKey | null>(null);
  const [rbacError, setRbacError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewMsg, setReviewMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [vaultProvider, setVaultProvider] = useState<string>('groq');
  const [vaultKeyInput, setVaultKeyInput] = useState('');
  const [vaultSaving, setVaultSaving] = useState(false);
  const [vaultMsg, setVaultMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [agentConfig, setAgentConfig] = useState<AiAgentConfigRecord | null>(null);
  const [circuitBreakers, setCircuitBreakers] = useState<ChannelCircuitBreakerRecord[]>([]);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentMsg, setAgentMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [videoQuota, setVideoQuota] = useState<VideoQuotaStatusRecord | null>(null);
  const [liveState, setLiveState] = useState<YouTubeLiveStateRecord | null>(null);
  const [liveIdInput, setLiveIdInput] = useState('');
  const [liveSyncBusy, setLiveSyncBusy] = useState(false);
  const [liveSyncMsg, setLiveSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAgentStatus = async () => {
    try {
      const [agentRes, quotaRes, liveRes] = await Promise.all([
        fetch('https://banglar-voice-api.onrender.com/api/admin/agent-status'),
        fetch('https://banglar-voice-api.onrender.com/api/admin/video-quota'),
        fetch('https://banglar-voice-api.onrender.com/api/live/status'),
      ]);
      if (agentRes.ok) {
        const d = await agentRes.json();
        if (d.config) setAgentConfig(d.config);
        if (Array.isArray(d.circuitBreakers)) setCircuitBreakers(d.circuitBreakers);
      }
      if (quotaRes.ok) {
        const q = await quotaRes.json();
        if (q.quota) setVideoQuota(q.quota);
      }
      if (liveRes.ok) {
        const l = await liveRes.json();
        if (l.youtubeLiveVideoId) {
          setLiveState({
            youtubeLiveVideoId: l.youtubeLiveVideoId,
            youtubeBroadcastStatus: l.youtubeBroadcastStatus ?? 'upcoming',
            isLiveNow: Boolean(l.isLiveNow),
            vodUrl: l.vodUrl ?? null,
            titleBn: l.titleBn ?? '',
            articleId: null,
            thumbnailUrl: null,
            updatedAtUtc: l.updatedAtUtc ?? '',
          });
        }
      }
    } catch {
      // Non-fatal
    }
  };

  useEffect(() => {
    void loadAgentStatus();
  }, []);

  const handleSyncYouTubeLive = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = liveIdInput.trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
      setLiveSyncMsg({ ok: false, text: 'Enter a valid 11-character YouTube video ID.' });
      return;
    }
    setLiveSyncBusy(true);
    setLiveSyncMsg(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/admin/youtube-live/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeLiveVideoId: id, actorRole: activeRole }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLiveSyncMsg({
          ok: false,
          text:
            res.status === 423
              ? `Blocked (HTTP 423): emergency_broadcast_freeze active (${d.fallbackMode ?? 'static_slate'}).`
              : (d.error || `Sync failed (HTTP ${res.status})`),
        });
      } else {
        if (d.liveState) setLiveState(d.liveState);
        setLiveSyncMsg({
          ok: true,
          text: `Synced ${id}: ${d.youtubeDetails?.youtubeBroadcastStatus ?? 'ok'} (is_live_now=${Boolean(d.youtubeDetails?.isLiveNow)})`,
        });
      }
    } catch {
      setLiveSyncMsg({ ok: false, text: 'Network error syncing YouTube Live state.' });
    } finally {
      setLiveSyncBusy(false);
    }
  };

  const handleUpdateAutonomy = async (nextTier: AgentAutonomyTier) => {
    if (agentBusy) return;
    setAgentBusy(true);
    setAgentMsg(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/admin/agent-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorRole: activeRole,
          autonomyTier: nextTier,
          fastTrackMinScore: agentConfig?.fastTrackMinScore ?? 92,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAgentMsg({ ok: false, text: d.error || 'Agent config update denied' });
      } else {
        setAgentConfig(d.config);
        setAgentMsg({ ok: true, text: `AI Agent tier set to ${d.config.autonomyTier}` });
      }
      await onRefresh();
    } finally {
      setAgentBusy(false);
    }
  };

  const handleResetBreaker = async (channel: CircuitBreakerChannel) => {
    if (agentBusy) return;
    setAgentBusy(true);
    setAgentMsg(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/admin/circuit-breakers/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorRole: activeRole, channel }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAgentMsg({ ok: false, text: d.error || 'Breaker reset denied' });
      } else if (Array.isArray(d.circuitBreakers)) {
        setCircuitBreakers(d.circuitBreakers);
        setAgentMsg({ ok: true, text: `Reset ${channel} circuit breaker to closed.` });
      }
    } finally {
      setAgentBusy(false);
    }
  };

  const pendingSubmissions = submissions.filter((s) =>
    ['ready_for_approval', 'pending_review', 'pending_human_approval', 'needs_info'].includes(
      s.reviewStatus,
    ),
  );

  const handleReviewSubmission = async (
    sub: FieldSubmissionRecord,
    action: 'approve' | 'reject',
  ) => {
    if (reviewingId) return;
    setReviewingId(sub.id);
    setReviewMsg(null);
    try {
      const res = await fetch(`https://banglar-voice-api.onrender.com/api/admin/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: sub.id,
          actorRole: activeRole,
          authorityApproval: action === 'approve' && Boolean(sub.requiresAuthorityApproval),
          note:
            action === 'approve'
              ? `Approved via Admin Console (${activeRole})`
              : `Rejected via Admin Console (${activeRole})`,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReviewMsg({ ok: false, text: d.error || `Review failed (HTTP ${res.status})` });
      } else {
        setReviewMsg({
          ok: true,
          text:
            action === 'approve'
              ? `Approved "${sub.headlineBn.slice(0, 48)}" -> published to public.articles & TV playout.`
              : `Rejected "${sub.headlineBn.slice(0, 48)}".`,
        });
      }
      await onRefresh();
    } catch (err) {
      setReviewMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Review request failed',
      });
    } finally {
      setReviewingId(null);
    }
  };

  const handleSaveVaultKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultKeyInput.trim() || vaultSaving) return;
    setVaultSaving(true);
    setVaultMsg(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/admin/ai-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorRole: activeRole,
          providerId: vaultProvider,
          displayName: VAULT_SECRET_LABELS[vaultProvider] ?? vaultProvider,
          apiKey: vaultKeyInput.trim(),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(d.error || `Vault key update failed (HTTP ${res.status})`);
      }
      setVaultKeyInput('');
      setVaultMsg({
        ok: true,
        text: `Encrypted AES-256-GCM key saved for ${vaultProvider} (${d.key?.keyHint ?? 'stored'}).`,
      });
      await onRefresh();
    } catch (err) {
      setVaultMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Vault key save failed',
      });
    } finally {
      setVaultSaving(false);
    }
  };

  const handleToggleKillSwitch = async (sw: KillSwitchRecord) => {
    setTogglingKey(sw.switchKey);
    setRbacError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/admin/kill-switches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorRole: activeRole,
          switchKey: sw.switchKey,
          enabled: !sw.enabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRbacError(data.error || 'RBAC denied kill-switch update');
      }
      await onRefresh();
    } finally {
      setTogglingKey(null);
    }
  };

  return (
    <div data-surface="admin" className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-t-2 border-[var(--nyt-border-strong)] border-b border-b-[var(--nyt-border)] pt-6 pb-4">
        <div>
          <h1 className="font-editorial text-2xl font-bold text-[var(--nyt-ink-primary)]">
            বাংলার ভয়েস · Governance, 5-Role RBAC &amp; Compliance Console
          </h1>
          <p className="editorial-prose mt-1 text-sm text-[var(--nyt-ink-primary)]">
            High-density tabular administration · Separation of duties across 5 editorial roles · SQLite-backed emergency kill-switches &amp; immutable audit logs.
          </p>
        </div>

        <span className="font-mono-code border border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] px-3 py-1.5 text-xs font-semibold tabular-nums text-[var(--nyt-ink-primary)]">
          Active Operator: {activeRole}
        </span>
      </div>

      {/* One-Tap HITL Approval Queue (Shared with Studio) */}
      <section aria-label="Reporter HITL Approval Queue" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nyt-border)] pb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
              HITL Reporter Approval Queue ({pendingSubmissions.length})
            </h2>
          </div>
          <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
            Single-Actor Fast Approve · Optimistic Lock · Admin Authority Gate for Critical
          </span>
        </div>

        {reviewMsg && (
          <div
            role="alert"
            className={`border px-4 py-3 text-xs font-semibold ${
              reviewMsg.ok
                ? 'border-[var(--nyt-editorial-blue-ink)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]'
                : 'border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] text-[var(--nyt-signal-red-ink)]'
            }`}
          >
            {reviewMsg.text}
          </div>
        )}

        {pendingSubmissions.length === 0 ? (
          <p className="border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4 text-xs text-[var(--nyt-ink-secondary)]">
            No pending field reports awaiting approval.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingSubmissions.map((sub) => (
              <article
                key={sub.id}
                className="flex flex-wrap items-start justify-between gap-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono-code text-[11px]">
                    <span className="border border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] px-2 py-0.5 font-bold uppercase text-[var(--nyt-ink-primary)]">
                      {sub.reviewStatus}
                    </span>
                    {typeof sub.aiScore === 'number' && (
                      <span className="text-[var(--nyt-editorial-blue-ink)]">
                        AI Score: {sub.aiScore}%
                      </span>
                    )}
                    {sub.isBreaking && (
                      <span className="border border-[var(--nyt-signal-red)] bg-[var(--nyt-signal-red)] px-2 py-0.5 font-bold text-white">
                        BREAKING #{sub.updateSeq ?? 1}
                      </span>
                    )}
                    {(sub.mediaKind === 'video' || sub.mediaKind === 'mixed') && (
                      <span className="border border-[var(--nyt-editorial-blue-ink)] px-2 py-0.5 font-bold uppercase text-[var(--nyt-editorial-blue-ink)]">
                        {sub.mediaKind}
                      </span>
                    )}
                    {sub.requiresAuthorityApproval && (
                      <span className="text-[var(--nyt-signal-red-ink)] font-bold">
                        Admin Authority Required
                      </span>
                    )}
                  </div>
                  <h3 className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
                    {sub.headlineBn}
                  </h3>
                  <p className="font-bangla text-[var(--nyt-ink-secondary)]">
                    {sub.reporterName} · {sub.locationBn}
                    {sub.parentRef ? ` · Thread: ${sub.parentRef}` : ''}
                  </p>
                  {sub.aiFeedbackBn && (
                    <p className="whitespace-pre-line border-l-2 border-[var(--nyt-signal-red)] pl-2 text-[11px] text-[var(--nyt-signal-red-ink)]">
                      {sub.aiFeedbackBn}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={reviewingId === sub.id || sub.reviewStatus === 'needs_info'}
                    onClick={() => handleReviewSubmission(sub, 'approve')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 border border-[var(--nyt-editorial-blue-ink)] bg-[var(--nyt-editorial-blue-ink)] px-3 py-1.5 font-mono-code text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{sub.requiresAuthorityApproval ? 'Authority Approve' : 'Approve & Publish'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={reviewingId === sub.id}
                    onClick={() => handleReviewSubmission(sub, 'reject')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 border border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] px-3 py-1.5 font-mono-code text-xs font-bold text-[var(--nyt-signal-red-ink)] disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Autonomous AI Agent Tiers & Circuit Breakers */}
      <section aria-label="AI Agent Orchestration and Circuit Breakers" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nyt-border)] pb-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
              AI Newsroom Agent &amp; Channel Circuit Breakers
            </h2>
          </div>
          <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
            Tier: {agentConfig?.autonomyTier ?? 'assisted_hitl'} · Min Score: {agentConfig?.fastTrackMinScore ?? 92}%
          </span>
        </div>

        {agentMsg && (
          <div
            role="status"
            className={`border px-4 py-2 text-xs font-semibold ${
              agentMsg.ok
                ? 'border-[var(--nyt-editorial-blue-ink)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]'
                : 'border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] text-[var(--nyt-signal-red-ink)]'
            }`}
          >
            {agentMsg.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={agentBusy}
            onClick={() => handleUpdateAutonomy('assisted_hitl')}
            className={`min-h-[38px] border px-4 py-1.5 font-mono-code text-xs font-bold ${
              (agentConfig?.autonomyTier ?? 'assisted_hitl') === 'assisted_hitl'
                ? 'border-[var(--nyt-editorial-blue-ink)] bg-[var(--nyt-editorial-blue-ink)] text-white'
                : 'border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]'
            }`}
          >
            assisted_hitl (Default)
          </button>
          <button
            type="button"
            disabled={agentBusy}
            onClick={() => handleUpdateAutonomy('policy_fast_track')}
            className={`min-h-[38px] border px-4 py-1.5 font-mono-code text-xs font-bold ${
              agentConfig?.autonomyTier === 'policy_fast_track'
                ? 'border-[var(--nyt-signal-red)] bg-[var(--nyt-signal-red)] text-white'
                : 'border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]'
            }`}
          >
            policy_fast_track (Score &ge; 92, Non-Breaking Only)
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {circuitBreakers.map((cb) => (
            <div key={cb.channel} className="space-y-2 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-3 text-xs">
              <div className="flex items-center justify-between font-mono-code">
                <span className="font-bold uppercase text-[var(--nyt-ink-primary)]">{cb.channel}</span>
                <span
                  className={`font-bold uppercase ${
                    cb.state === 'closed'
                      ? 'text-[var(--nyt-editorial-blue-ink)]'
                      : 'text-[var(--nyt-signal-red-ink)]'
                  }`}
                >
                  {cb.state}
                </span>
              </div>
              <p className="font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                Failures: {cb.failureCount}/{cb.failureThreshold}
              </p>
              {cb.state !== 'closed' && (
                <button
                  type="button"
                  disabled={agentBusy}
                  onClick={() => handleResetBreaker(cb.channel)}
                  className="inline-flex items-center gap-1 border border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] px-2 py-1 font-mono-code text-[11px] font-bold text-[var(--nyt-ink-primary)]"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Uncapped Articles Policy + Capped Video Quota + YouTube Live -> VOD Sync */}
        <div className="grid grid-cols-1 gap-3 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4 lg:grid-cols-12">
          <div className="space-y-1 lg:col-span-5">
            <p className="font-mono-code text-xs font-bold uppercase text-[var(--nyt-ink-primary)]">
              Publishing Quotas ($0 Free-Tier)
            </p>
            <p className="font-mono-code text-xs text-[var(--nyt-editorial-blue-ink)]">
              Articles: UNCAPPED (public.articles / public-feed)
            </p>
            <p className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
              Videos Today: {videoQuota ? `${videoQuota.usedToday}/${videoQuota.dailyLimit} (remaining: ${videoQuota.remaining})` : '5/day capped (deferred_quota queue)'}
            </p>
            {liveState && (
              <p className="font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                Live: {liveState.youtubeLiveVideoId} · {liveState.youtubeBroadcastStatus} · is_live_now={String(liveState.isLiveNow)}
              </p>
            )}
          </div>
          <form onSubmit={handleSyncYouTubeLive} className="flex flex-wrap items-center gap-2 lg:col-span-7">
            <input
              type="text"
              aria-label="YouTube Live Video ID"
              placeholder="11-char YouTube Live ID"
              value={liveIdInput}
              onChange={(e) => setLiveIdInput(e.target.value)}
              maxLength={11}
              className="min-h-[38px] min-w-[200px] flex-1 border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-1.5 font-mono-code text-xs text-[var(--nyt-ink-primary)]"
            />
            <button
              type="submit"
              disabled={liveSyncBusy}
              className="min-h-[38px] border border-[var(--nyt-editorial-blue-ink)] bg-[var(--nyt-editorial-blue-ink)] px-3 py-1.5 font-mono-code text-xs font-bold text-white disabled:opacity-60"
            >
              {liveSyncBusy ? 'Syncing...' : 'Sync YouTube Live / VOD'}
            </button>
            {liveSyncMsg && (
              <p
                role="status"
                className={`w-full font-mono-code text-[11px] font-semibold ${
                  liveSyncMsg.ok ? 'text-[var(--nyt-editorial-blue-ink)]' : 'text-[var(--nyt-signal-red-ink)]'
                }`}
              >
                {liveSyncMsg.text}
              </p>
            )}
          </form>
        </div>
      </section>

      {/* Kill-Switch Command Row */}
      <section aria-label="Emergency Kill-Switches" className="space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--nyt-border)] pb-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[var(--nyt-signal-red-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
              Broadcast Kill-Switches (Real-Time SQLite Enforcement)
            </h2>
          </div>
          <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
            Requires Editor-in-Chief or Compliance Auditor
          </span>
        </div>

        {rbacError && (
          <div
            role="alert"
            data-testid="admin-rbac-error"
            className="border border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] px-4 py-3 text-xs font-semibold text-[var(--nyt-signal-red-ink)]"
          >
            {rbacError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {killSwitches.map((sw) => (
            <div
              key={sw.switchKey}
              className="flex items-start justify-between gap-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4"
            >
              <div className="space-y-1">
                <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
                  {sw.label}
                </p>
                <p className="text-xs text-[var(--nyt-ink-secondary)]">{sw.description}</p>
                <p className="font-mono-code pt-1 text-[11px] tabular-nums text-[var(--nyt-ink-secondary)]">
                  Updated by {sw.updatedByRole} · {sw.updatedAtUtc.slice(0, 19).replace('T', ' ')}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={sw.enabled}
                aria-label={`Toggle ${sw.label}`}
                data-testid={`kill-switch-${sw.switchKey}`}
                disabled={togglingKey === sw.switchKey}
                onClick={() => handleToggleKillSwitch(sw)}
                className={`min-h-[40px] shrink-0 border px-4 py-2 font-mono-code text-xs font-bold transition-colors ${
                  sw.enabled
                    ? 'border-[var(--nyt-signal-red)] bg-[var(--nyt-signal-red)] text-white'
                    : 'border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]'
                }`}
              >
                {sw.enabled ? 'ACTIVE' : 'CLEAR'}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 5-Role RBAC Matrix Table */}
      <section aria-label="5-Role RBAC Matrix" className="space-y-4">
        <div className="flex items-center gap-2 border-b border-[var(--nyt-border)] pb-2">
          <Lock className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
          <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
            5-Role RBAC Capability Matrix
          </h2>
        </div>

        <div
          tabIndex={0}
          aria-label="5-Role RBAC capabilities table"
          className="overflow-x-auto border border-[var(--nyt-border)] bg-[var(--nyt-surface)]"
        >
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]">
                <th className="px-4 py-3 font-bold">Role</th>
                <th className="px-4 py-3 font-bold">Field Submit</th>
                <th className="px-4 py-3 font-bold">Forensics Verify</th>
                <th className="px-4 py-3 font-bold">Studio Produce</th>
                <th className="px-4 py-3 font-bold">TV Playout</th>
                <th className="px-4 py-3 font-bold">Kill-Switches</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nyt-border)]">
              {roles.map((role) => {
                const isActive = role.roleName === activeRole;
                const cells = [
                  role.canSubmitField,
                  role.canVerifyForensics,
                  role.canProduceStudio,
                  role.canAirTv,
                  role.canToggleKillSwitch,
                ];
                return (
                  <tr
                    key={role.roleName}
                    className={isActive ? 'bg-[var(--nyt-well)] font-semibold' : ''}
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">
                        {role.roleName} {isActive ? '(Active)' : ''}
                      </p>
                      <p className="font-bangla text-[11px] text-[var(--nyt-ink-secondary)]">
                        {role.labelBn}
                      </p>
                    </td>
                    {cells.map((ok, i) => (
                      <td key={i} className="px-4 py-3">
                        {ok ? (
                          <span className="inline-flex items-center gap-1 font-mono-code font-semibold text-[var(--nyt-editorial-blue-ink)]">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>YES</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono-code text-[var(--nyt-ink-secondary)]">
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>NO</span>
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable Compliance Audit Logs */}
      <section aria-label="Immutable Compliance Audit Logs" className="space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--nyt-border)] pb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
              Immutable Compliance Audit Ledger ({auditLogs.length})
            </h2>
          </div>
          <span className="font-mono-code text-xs tabular-nums text-[var(--nyt-ink-secondary)]">
            Append-Only SQLite
          </span>
        </div>

        <div
          tabIndex={0}
          aria-label="Compliance audit log table"
          className="max-h-72 overflow-auto border border-[var(--nyt-border)] bg-[var(--nyt-surface)]"
        >
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]">
                <th className="px-4 py-2.5 font-bold">ID</th>
                <th className="px-4 py-2.5 font-bold">Timestamp (UTC)</th>
                <th className="px-4 py-2.5 font-bold">Actor Role</th>
                <th className="px-4 py-2.5 font-bold">Surface</th>
                <th className="px-4 py-2.5 font-bold">Action</th>
                <th className="px-4 py-2.5 font-bold">Outcome</th>
                <th className="px-4 py-2.5 font-bold">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nyt-border)]">
              {auditLogs.map((log) => (
                <tr key={log.id} data-testid={`audit-row-${log.id}`}>
                  <td className="px-4 py-2 font-mono-code text-[var(--nyt-ink-secondary)]">
                    #{log.id}
                  </td>
                  <td className="px-4 py-2 font-mono-code whitespace-nowrap text-[var(--nyt-ink-secondary)]">
                    {log.createdAtUtc.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-4 py-2 font-semibold text-[var(--nyt-ink-primary)]">
                    {log.actorRole}
                  </td>
                  <td className="px-4 py-2 font-mono-code uppercase text-[var(--nyt-ink-secondary)]">
                    {log.surface}
                  </td>
                  <td className="px-4 py-2 font-mono-code text-[var(--nyt-ink-primary)]">
                    {log.action}
                  </td>
                  <td
                    className={`px-4 py-2 font-mono-code font-bold ${
                      log.outcome === 'BLOCKED'
                        ? 'text-[var(--nyt-signal-red-ink)]'
                        : 'text-[var(--nyt-editorial-blue-ink)]'
                    }`}
                  >
                    {log.outcome}
                  </td>
                  <td className="px-4 py-2 text-[var(--nyt-ink-primary)]">{log.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cloud Mirror, Video Capabilities & Multi-AI Vault Diagnostics */}
      <section aria-label="Cloud Mirror and Multi-AI Vault Diagnostics" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nyt-border)] pb-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
              Cloud Mirror Telemetry, AES-256-GCM AI Vault &amp; Provider Diagnostics
            </h2>
          </div>
          {diagnostics?.cloudBridge && (
            <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
              Backend: {diagnostics.cloudBridge.mode} · Mirrored Writes:{' '}
              {diagnostics.cloudBridge.mirroredWritesCount} · Errors:{' '}
              {diagnostics.cloudBridge.recentErrors.length}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Encrypted Vault Key Manager */}
          <div className="space-y-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-5 lg:col-span-6">
            <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
              Add / Rotate AI Provider Key (Encrypted AES-256-GCM Vault)
            </p>
            <p className="text-xs text-[var(--nyt-ink-secondary)]">
              Active Failover Chain: gemini → groq → openrouter → meta → agnes · Configured now:{' '}
              <span className="font-mono-code font-semibold text-[var(--nyt-ink-primary)]">
                {diagnostics?.configuredAiProviders?.length
                  ? diagnostics.configuredAiProviders.join(', ')
                  : 'none'}
              </span>
            </p>

            <form onSubmit={handleSaveVaultKey} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                aria-label="Vault Secret Identifier"
                value={vaultProvider}
                onChange={(e) => setVaultProvider(e.target.value)}
                className="min-h-[42px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)]"
              >
                {Object.entries(VAULT_SECRET_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {id} — {label}
                  </option>
                ))}
              </select>
              <input
                type="password"
                aria-label="Provider API Key"
                placeholder="Enter provider API key..."
                value={vaultKeyInput}
                onChange={(e) => setVaultKeyInput(e.target.value)}
                className="min-h-[42px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)]"
              />
              <button
                type="submit"
                disabled={vaultSaving}
                className="min-h-[42px] rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] disabled:opacity-60"
              >
                {vaultSaving ? 'Encrypting...' : 'Save Vault Key'}
              </button>
            </form>

            {vaultMsg && (
              <p
                role="status"
                className={`text-xs font-semibold ${
                  vaultMsg.ok ? 'text-[var(--nyt-editorial-blue-ink)]' : 'text-[var(--nyt-signal-red-ink)]'
                }`}
              >
                {vaultMsg.text}
              </p>
            )}

            {diagnostics?.aiProviderKeys && diagnostics.aiProviderKeys.length > 0 && (
              <div className="divide-y divide-[var(--nyt-border)] border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-xs">
                {diagnostics.aiProviderKeys.map((k) => (
                  <div key={k.providerId} className="flex items-center justify-between px-3 py-2">
                    <span className="font-mono-code font-semibold text-[var(--nyt-ink-primary)]">
                      {k.providerId} ({k.keyHint})
                    </span>
                    <span className="text-[var(--nyt-ink-secondary)]">
                      {k.updatedByRole} · {k.updatedAtUtc.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cloud Mirror & Provider Trace Diagnostics */}
          <div className="space-y-3 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-5 lg:col-span-6">
            <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
              Provider Failure Traces &amp; Cloud Mirror Error Ring Buffer
            </p>
            {diagnostics?.videoCapabilities && (
              <p className="font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                FFmpeg: {diagnostics.videoCapabilities.ffmpegAvailable ? 'READY' : 'MISSING'} · FFprobe:{' '}
                {diagnostics.videoCapabilities.ffprobeAvailable ? 'READY' : 'MISSING'} · YouTube OAuth:{' '}
                {diagnostics.videoCapabilities.youtubeUploadConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED'}
              </p>
            )}

            <div className="max-h-44 space-y-1.5 overflow-y-auto border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] p-3 font-mono-code text-[11px]">
              {(!diagnostics?.aiDiagnostics || diagnostics.aiDiagnostics.length === 0) &&
              (!diagnostics?.cloudBridge?.recentErrors || diagnostics.cloudBridge.recentErrors.length === 0) ? (
                <p className="text-[var(--nyt-ink-secondary)]">
                  No provider failure traces or cloud mirror errors recorded yet.
                </p>
              ) : (
                <>
                  {diagnostics?.cloudBridge?.recentErrors.map((ce, idx) => (
                    <div key={`ce_${idx}`} className="text-[var(--nyt-signal-red-ink)]">
                      [CLOUD:{ce.table}/{ce.operation}] {ce.atUtc.slice(11, 19)} — {ce.message}
                    </div>
                  ))}
                  {diagnostics?.aiDiagnostics.map((tr, idx) => (
                    <div
                      key={`tr_${idx}`}
                      className={
                        tr.status === 'failed'
                          ? 'text-[var(--nyt-signal-red-ink)]'
                          : 'text-[var(--nyt-ink-secondary)]'
                      }
                    >
                      [{tr.provider}:{tr.model}] {tr.status}
                      {tr.httpStatus ? ` HTTP ${tr.httpStatus}` : ''} ({tr.latencyMs}ms)
                      {tr.errorReason ? ` — ${tr.errorReason}` : ''}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Multi-Channel Distribution & Social Outbox Ledger */}
      <section aria-label="Multi-Channel Distribution Outbox" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nyt-border)] pb-2">
          <h2 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
            Multi-Channel Distribution &amp; Social Outbox ({diagnostics?.socialPublishLogs?.length ?? 0})
          </h2>
          <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
            Portal · YouTube Hub · Facebook Graph · X Wire · TV Playout
          </span>
        </div>

        <div
          tabIndex={0}
          aria-label="Social and multi-channel publish logs table"
          className="max-h-72 overflow-auto border border-[var(--nyt-border)] bg-[var(--nyt-surface)]"
        >
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] text-[var(--nyt-ink-primary)]">
                <th className="px-4 py-2.5 font-bold">Timestamp (UTC)</th>
                <th className="px-4 py-2.5 font-bold">Channel</th>
                <th className="px-4 py-2.5 font-bold">Status</th>
                <th className="px-4 py-2.5 font-bold">Detail</th>
                <th className="px-4 py-2.5 font-bold">Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nyt-border)]">
              {(!diagnostics?.socialPublishLogs || diagnostics.socialPublishLogs.length === 0) ? (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-[var(--nyt-ink-secondary)]">
                    No multi-channel dispatch entries recorded yet.
                  </td>
                </tr>
              ) : (
                diagnostics.socialPublishLogs.map((soc) => (
                  <tr key={soc.id}>
                    <td className="px-4 py-2 font-mono-code whitespace-nowrap text-[var(--nyt-ink-secondary)]">
                      {soc.createdAtUtc.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2 font-mono-code font-semibold uppercase text-[var(--nyt-ink-primary)]">
                      {soc.channel}
                    </td>
                    <td
                      className={`px-4 py-2 font-mono-code font-bold uppercase ${
                        soc.status === 'published'
                          ? 'text-[var(--nyt-editorial-blue-ink)]'
                          : soc.status === 'blocked'
                            ? 'text-[var(--nyt-signal-red-ink)]'
                            : 'text-[var(--nyt-ink-secondary)]'
                      }`}
                    >
                      {soc.status}
                    </td>
                    <td className="px-4 py-2 text-[var(--nyt-ink-primary)]">{soc.detail}</td>
                    <td className="px-4 py-2 font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                      {soc.externalRef.startsWith('https://') ? (
                        <a
                          href={soc.externalRef}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--nyt-editorial-blue-ink)] hover:underline"
                        >
                          {soc.externalRef}
                        </a>
                      ) : (
                        soc.externalRef || '—'
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Agent Memory & 24/7 Scheduler Governance */}
      <AgentMemoryDesk memory={memory} scheduler={scheduler} onRefresh={onRefresh} />
    </div>
  );
}
