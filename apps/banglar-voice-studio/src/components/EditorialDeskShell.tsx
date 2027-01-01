import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound, Lock, LogOut, Moon, Radio, ShieldCheck, Sun } from 'lucide-react';
import type {
  AdminRoleName,
  AiProviderId,
  AiProviderKeyMetadata,
  BroadcastPackageRecord,
  CloudErrorEntry,
  ComplianceAuditLogRecord,
  DbBackendMode,
  FieldSubmissionRecord,
  KillSwitchKey,
  KillSwitchRecord,
  ProviderAttemptTrace,
  RbacRoleRecord,
  SocialPublishLogRecord,
} from '../../server/types';
import { ARTICLES, type NewsArticle } from '../data/newsroomData';
import type { GovernanceDiagnostics } from './AdminApp';
import type { MemorySnapshot, SchedulerStatus } from './AgentMemoryDesk';
import { AudioMiniPlayer } from './AudioMiniPlayer';
import { PortalView } from './PortalView';

const AdminApp = lazy(() => import('./AdminApp').then((m) => ({ default: m.AdminApp })));
const ReporterApp = lazy(() => import('./ReporterApp').then((m) => ({ default: m.ReporterApp })));
const StudioApp = lazy(() => import('./StudioApp').then((m) => ({ default: m.StudioApp })));
const TvPlayoutApp = lazy(() => import('./TvPlayoutApp').then((m) => ({ default: m.TvPlayoutApp })));

type AppSurface = 'reader' | 'reporter' | 'studio' | 'admin' | 'tv';
type ThemeMode = 'light' | 'dark';

interface EditorialDeskShellProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const EMPTY_MEMORY: MemorySnapshot = {
  episodic: [],
  semanticEntities: [],
  visualPhash: [],
};

const NAV_ITEMS: ReadonlyArray<{ key: AppSurface; label: string; mobileLabel: string }> = [
  { key: 'reader', label: 'Reader App', mobileLabel: 'Reader' },
  { key: 'reporter', label: 'Reporter App', mobileLabel: 'Report' },
  { key: 'studio', label: 'Studio App', mobileLabel: 'Studio' },
  { key: 'admin', label: 'Admin App', mobileLabel: 'Admin' },
  { key: 'tv', label: 'TV Playout', mobileLabel: 'TV' },
];

const ROLE_OPTIONS: readonly AdminRoleName[] = [
  'Editor-in-Chief',
  'Fact-Checker',
  'Broadcast Producer',
  'Field Reporter',
  'Compliance Auditor',
];

function getInitialEditorialApp(): AppSurface {
  if (typeof window === 'undefined') return 'studio';
  const params = new URLSearchParams(window.location.search);
  const target = (params.get('app') ?? params.get('role') ?? '').toLowerCase();
  if (
    target === 'reader' ||
    target === 'reporter' ||
    target === 'studio' ||
    target === 'admin' ||
    target === 'tv'
  ) {
    return target;
  }
  return 'studio';
}

function getInitialEditorialRole(): AdminRoleName {
  if (typeof window === 'undefined') return 'Editor-in-Chief';
  const params = new URLSearchParams(window.location.search);
  const roleParam = (params.get('role') ?? params.get('app') ?? '').toLowerCase();
  if (roleParam === 'reporter') return 'Field Reporter';
  if (roleParam === 'studio' || roleParam === 'tv') return 'Broadcast Producer';
  if (roleParam === 'admin') return 'Editor-in-Chief';
  return 'Editor-in-Chief';
}

export default function EditorialDeskShell({
  theme,
  onToggleTheme,
}: EditorialDeskShellProps) {
  const [authMode, setAuthMode] = useState<'env_token' | 'claimed_passcode' | 'setup_required'>(
    'env_token',
  );
  const [authChecking, setAuthChecking] = useState(true);
  const [staffToken, setStaffToken] = useState<string | null>(null);
  const [loginInput, setLoginInput] = useState('');
  const [loginRole, setLoginRole] = useState<AdminRoleName>(getInitialEditorialRole);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [activeApp, setActiveApp] = useState<AppSurface>(getInitialEditorialApp);
  const [activeRole, setActiveRole] = useState<AdminRoleName>(getInitialEditorialRole);

  const [packages, setPackages] = useState<BroadcastPackageRecord[]>([]);
  const [submissions, setSubmissions] = useState<FieldSubmissionRecord[]>([]);
  const [roles, setRoles] = useState<RbacRoleRecord[]>([]);
  const [killSwitches, setKillSwitches] = useState<KillSwitchRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<ComplianceAuditLogRecord[]>([]);
  const [memory, setMemory] = useState<MemorySnapshot>(EMPTY_MEMORY);
  const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null);
  const [governanceDiag, setGovernanceDiag] = useState<GovernanceDiagnostics | null>(null);

  const [studioArticle, setStudioArticle] = useState<NewsArticle>(ARTICLES[0]);
  const [activeAudioArticle, setActiveAudioArticle] = useState<NewsArticle | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);

  const tokenRef = useRef<string | null>(null);
  const roleRef = useRef<AdminRoleName>(activeRole);
  tokenRef.current = staffToken;
  roleRef.current = activeRole;

  // Scoped fetch interceptor while authenticated on /editorial-desk so child apps send Bearer token cleanly
  useEffect(() => {
    if (!staffToken) return;
    const origFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const isProtectedApi =
        urlStr.startsWith('/api/') && !urlStr.startsWith('https://banglar-voice-api.onrender.com/api/public/');
      if (!isProtectedApi || !tokenRef.current) {
        return origFetch(input, init);
      }
      const nextHeaders = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!nextHeaders.has('Authorization')) {
        nextHeaders.set('Authorization', `Bearer ${tokenRef.current}`);
      }
      if (!nextHeaders.has('X-BVAI-Role')) {
        nextHeaders.set('X-BVAI-Role', roleRef.current);
      }
      return origFetch(input, { ...init, headers: nextHeaders });
    };
    return () => {
      window.fetch = origFetch;
    };
  }, [staffToken]);

  useEffect(() => {
    let active = true;
    fetch('https://banglar-voice-api.onrender.com/api/editorial/auth/status')
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.mode) setAuthMode(d.mode);
      })
      .catch((err) => {
        console.warn('[EditorialDeskShell] Failed to fetch auth status:', err);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const killSwitchMap = useMemo(() => {
    const map: Partial<Record<KillSwitchKey, boolean>> = {};
    for (const sw of killSwitches) {
      map[sw.switchKey] = sw.enabled;
    }
    return map;
  }, [killSwitches]);

  const loadBackendState = useCallback(async () => {
    if (!tokenRef.current) return;
    const headers = {
      Authorization: `Bearer ${tokenRef.current}`,
      'X-BVAI-Role': roleRef.current,
    };
    try {
      const [pkgRes, memRes, schedRes, repRes, govRes] = await Promise.all([
        fetch('https://banglar-voice-api.onrender.com/api/packages', { headers }),
        fetch('https://banglar-voice-api.onrender.com/api/memory', { headers }),
        fetch('https://banglar-voice-api.onrender.com/api/scheduler', { headers }),
        fetch('https://banglar-voice-api.onrender.com/api/reporter/submissions', { headers }),
        fetch('https://banglar-voice-api.onrender.com/api/admin/governance', { headers }),
      ]);
      if (pkgRes.ok) {
        const d = await pkgRes.json();
        setPackages(d.packages ?? []);
      }
      if (memRes.ok) {
        setMemory(await memRes.json());
      }
      if (schedRes.ok) {
        setScheduler(await schedRes.json());
      }
      if (repRes.ok) {
        const d = await repRes.json();
        setSubmissions(d.submissions ?? []);
      }
      if (govRes.ok) {
        const d = await govRes.json();
        setRoles(d.roles ?? []);
        setKillSwitches(d.killSwitches ?? []);
        setAuditLogs(d.auditLogs ?? []);
        setGovernanceDiag({
          aiProviderKeys: (d.aiProviderKeys ?? []) as AiProviderKeyMetadata[],
          configuredAiProviders: (d.configuredAiProviders ?? []) as AiProviderId[],
          aiDiagnostics: (d.aiDiagnostics ?? []) as ProviderAttemptTrace[],
          cloudBridge: d.cloudBridge as {
            mode: DbBackendMode;
            cloudConfigured: boolean;
            cloudReady: boolean;
            mirroredWritesCount: number;
            lastMirroredAtUtc: string | null;
            lastError: string | null;
            recentErrors: CloudErrorEntry[];
          } | undefined,
          videoCapabilities: d.videoCapabilities as {
            ffmpegAvailable: boolean;
            ffprobeAvailable: boolean;
            youtubeUploadConfigured: boolean;
          } | undefined,
          socialPublishLogs: (d.socialPublishLogs ?? []) as SocialPublishLogRecord[],
        });
      }
    } catch (err) {
      console.warn('[EditorialDeskShell] Failed to refresh desk state:', err);
    }
  }, []);

  useEffect(() => {
    if (staffToken) {
      loadBackendState();
    }
  }, [staffToken, loadBackendState]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginInput.trim() || authSubmitting) return;
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const endpoint =
        authMode === 'setup_required' ? '/api/editorial/auth/claim' : '/api/editorial/auth/login';
      const payload =
        authMode === 'setup_required'
          ? { passcode: loginInput.trim(), role: loginRole }
          : { token: loginInput.trim(), role: loginRole };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      setStaffToken(data.token);
      setActiveRole(data.role ?? loginRole);
      setAuthMode('claimed_passcode');
      setLoginInput('');
    } catch {
      setAuthError('Network error while verifying editorial credentials.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handlePackageCreated = useCallback(
    (pkg: BroadcastPackageRecord) => {
      setPackages((prev) => [pkg, ...prev.filter((p) => p.id !== pkg.id)]);
      loadBackendState();
    },
    [loadBackendState],
  );

  const handlePlayArticle = useCallback((article: NewsArticle) => {
    setActiveAudioArticle(article);
    setIsAudioPlaying(true);
  }, []);

  const handleNextAudio = useCallback(() => {
    setActiveAudioArticle((current) => {
      if (!current) return ARTICLES[0];
      const idx = ARTICLES.findIndex((a) => a.id === current.id);
      return ARTICLES[(idx + 1) % ARTICLES.length];
    });
    setIsAudioPlaying(true);
  }, []);

  const handleOpenInStudio = useCallback((article: NewsArticle) => {
    setStudioArticle(article);
    setActiveApp('studio');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Render Staff Authentication Gate before ANY Control Room component mounts
  if (!staffToken) {
    return (
      <div className="min-h-screen bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)]">
        <header
          role="banner"
          className="border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
        >
          <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-4 sm:px-6">
            <span className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
              বাংলার ভয়েস · Editorial Desk
            </span>
            <button
              type="button"
              data-testid="theme-toggle"
              onClick={onToggleTheme}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-4 py-2 text-xs font-medium text-[var(--nyt-ink-primary)]"
            >
              {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              <span>{theme === 'light' ? 'Dark Edition' : 'Light Edition'}</span>
            </button>
          </div>
        </header>

        <main id="main-content" className="mx-auto max-w-md px-4 py-16">
          <div className="space-y-6 border-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-surface)] p-6 sm:p-8">
            <div className="space-y-2 border-b border-[var(--nyt-border)] pb-4">
              <div className="flex items-center gap-2 text-[var(--nyt-editorial-blue-ink)]">
                <Lock className="h-5 w-5" aria-hidden="true" />
                <span className="font-mono-code text-xs font-bold uppercase">
                  Restricted Authority · /editorial-desk
                </span>
              </div>
              <h1 className="font-editorial text-2xl font-bold text-[var(--nyt-ink-primary)]">
                {authMode === 'setup_required'
                  ? 'Initialize Staff Passcode'
                  : 'Staff RBAC Authentication'}
              </h1>
              <p className="text-xs text-[var(--nyt-ink-secondary)]">
                {authChecking
                  ? 'Checking server security status...'
                  : authMode === 'setup_required'
                    ? 'Set an initial 8+ character editorial desk passcode (or configure a server staff token in your environment).'
                    : 'Enter your Staff Token or claimed editorial desk passcode to access Reporter, Studio, Admin, and TV control rooms.'}
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                data-testid="editorial-auth-error"
                className="border border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] px-4 py-3 text-xs font-semibold text-[var(--nyt-signal-red-ink)]"
              >
                {authError}
              </div>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="editorial-role-input"
                  className="block text-xs font-semibold text-[var(--nyt-ink-primary)]"
                >
                  RBAC Authority Role
                </label>
                <select
                  id="editorial-role-input"
                  value={loginRole}
                  onChange={(e) => setLoginRole(e.target.value as AdminRoleName)}
                  className="min-h-[44px] w-full rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)]"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="editorial-token-input"
                  className="block text-xs font-semibold text-[var(--nyt-ink-primary)]"
                >
                  {authMode === 'setup_required'
                    ? 'New Staff Passcode (min 8 chars)'
                    : 'Staff Token / Editorial Passcode'}
                </label>
                <div className="relative">
                  <KeyRound
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--nyt-ink-secondary)]"
                    aria-hidden="true"
                  />
                  <input
                    id="editorial-token-input"
                    data-testid="editorial-token-input"
                    type="password"
                    required
                    value={loginInput}
                    onChange={(e) => setLoginInput(e.target.value)}
                    placeholder="Enter staff token..."
                    className="min-h-[44px] w-full rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] pr-3 pl-9 text-xs text-[var(--nyt-ink-primary)]"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-testid="editorial-login-submit"
                disabled={authSubmitting || authChecking}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {authSubmitting
                    ? 'Verifying...'
                    : authMode === 'setup_required'
                      ? 'Claim Staff Desk'
                      : 'Unlock Editorial Desk'}
                </span>
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const containerMaxWidth =
    activeApp === 'tv'
      ? 'max-w-[1920px]'
      : activeApp === 'studio'
        ? 'max-w-[1600px]'
        : 'max-w-[1280px]';

  return (
    <div className="min-h-screen bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)] transition-colors duration-200">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-4 focus:z-50 focus:border focus:border-[var(--nyt-border-strong)] focus:bg-[var(--nyt-canvas)] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[var(--nyt-ink-primary)]"
      >
        Skip to main content
      </a>

      {/* Authenticated Staff 3-Zone Editorial Desk Header */}
      <header
        role="banner"
        className="sticky top-0 z-40 border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
      >
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:h-16 sm:px-6 lg:gap-8">
          <a
            href="/"
            className="font-editorial text-lg font-bold tracking-tight text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 sm:text-2xl"
          >
            বাংলার ভয়েস · Desk
          </a>

          <nav
            aria-label="Primary sections"
            className="hidden items-center gap-6 text-sm font-medium lg:flex"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeApp === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveApp(item.key)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[44px] border-b-2 px-1 py-2 whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'border-[var(--nyt-border-strong)] font-semibold text-[var(--nyt-ink-primary)]'
                      : 'border-transparent text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveApp('studio')}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Studio</span>
            </button>
          </div>
        </div>
      </header>

      <nav
        aria-label="Mobile sections"
        className="border-b border-[var(--nyt-border)] bg-[var(--nyt-well)] px-4 py-2 lg:hidden"
      >
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.map((item) => {
            const isActive = activeApp === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveApp(item.key)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[44px] rounded-sm px-1.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                  isActive
                    ? 'border border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] font-semibold text-[var(--nyt-ink-primary)]'
                    : 'text-[var(--nyt-ink-secondary)]'
                }`}
              >
                {item.mobileLabel}
              </button>
            );
          })}
        </div>
      </nav>

      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto ${containerMaxWidth} px-4 py-6 sm:px-6 sm:py-8 ${
          activeAudioArticle ? 'pb-24' : 'pb-12'
        }`}
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--nyt-border)] pb-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--nyt-ink-secondary)]">
            <span className="font-semibold text-[var(--nyt-ink-primary)]">
              localhost/editorial-desk
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-code">Staff RBAC Authenticated</span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="active-role-select"
                className="text-xs font-medium text-[var(--nyt-ink-secondary)]"
              >
                Role:
              </label>
              <select
                id="active-role-select"
                data-testid="active-role-select"
                value={activeRole}
                onChange={(e) => setActiveRole(e.target.value as AdminRoleName)}
                className="min-h-[40px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)]"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              data-testid="theme-toggle"
              aria-pressed={theme === 'dark'}
              onClick={onToggleTheme}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-4 py-2 text-xs font-medium text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0"
            >
              {theme === 'light' ? (
                <>
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Dark Edition</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Light Edition</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setStaffToken(null)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lock Desk</span>
            </button>
          </div>
        </div>

        {activeApp === 'reader' && (
          <PortalView
            livePackages={packages}
            activeAudioId={activeAudioArticle?.id ?? null}
            isAudioPlaying={isAudioPlaying}
            breakingOverride={killSwitchMap.tv_breaking_banner_override ?? true}
            freezeActive={Boolean(killSwitchMap.emergency_broadcast_freeze)}
            onPlayArticle={handlePlayArticle}
            onOpenInStudio={handleOpenInStudio}
          />
        )}

        <Suspense
          fallback={
            <div className="flex min-h-[320px] items-center justify-center text-xs font-semibold text-[var(--nyt-ink-secondary)]">
              Loading editorial module...
            </div>
          }
        >
          {activeApp === 'reporter' && (
            <ReporterApp
              activeRole={activeRole}
              killSwitches={killSwitchMap}
              submissions={submissions}
              onSubmitted={loadBackendState}
            />
          )}

          {activeApp === 'studio' && (
            <StudioApp
              activeRole={activeRole}
              killSwitches={killSwitchMap}
              packages={packages}
              submissions={submissions}
              initialArticle={studioArticle}
              scheduler={scheduler}
              onSchedulerUpdated={loadBackendState}
              onPackageCreated={handlePackageCreated}
            />
          )}

          {activeApp === 'admin' && (
            <AdminApp
              activeRole={activeRole}
              roles={roles}
              killSwitches={killSwitches}
              auditLogs={auditLogs}
              memory={memory}
              scheduler={scheduler}
              submissions={submissions}
              diagnostics={governanceDiag}
              onRefresh={loadBackendState}
            />
          )}

          {activeApp === 'tv' && (
            <TvPlayoutApp killSwitches={killSwitchMap} onRefresh={loadBackendState} />
          )}
        </Suspense>
      </main>

      <AudioMiniPlayer
        article={activeAudioArticle}
        isPlaying={isAudioPlaying}
        onTogglePlay={() => setIsAudioPlaying((prev) => !prev)}
        onNext={handleNextAudio}
        onClose={() => {
          setIsAudioPlaying(false);
          setActiveAudioArticle(null);
        }}
      />
    </div>
  );
}
