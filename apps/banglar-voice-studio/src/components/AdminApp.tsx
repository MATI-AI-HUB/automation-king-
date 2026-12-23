import { useState } from 'react';
import { AlertTriangle, Check, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import type {
  AdminRoleName,
  AiProviderId,
  AiProviderKeyMetadata,
  CloudErrorEntry,
  ComplianceAuditLogRecord,
  DbBackendMode,
  KillSwitchKey,
  KillSwitchRecord,
  ProviderAttemptTrace,
  RbacRoleRecord,
  SocialPublishLogRecord,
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
  diagnostics = null,
  onRefresh,
}: AdminAppProps) {
  const [togglingKey, setTogglingKey] = useState<KillSwitchKey | null>(null);
  const [rbacError, setRbacError] = useState<string | null>(null);
  const [vaultProvider, setVaultProvider] = useState<string>('groq');
  const [vaultKeyInput, setVaultKeyInput] = useState('');
  const [vaultSaving, setVaultSaving] = useState(false);
  const [vaultMsg, setVaultMsg] = useState<{ ok: boolean; text: string } | null>(null);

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
