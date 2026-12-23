import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CheckSquare,
  Download,
  GitCommitHorizontal,
  Layers,
  Menu,
  Moon,
  Newspaper,
  RefreshCw,
  Settings2,
  Smartphone,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { OverviewView } from './components/OverviewView.tsx';
import { FeedQaView } from './components/FeedQaView.tsx';
import { CommitAuditView } from './components/CommitAuditView.tsx';
import { PatchesView } from './components/PatchesView.tsx';
import { ArchitectureView } from './components/ArchitectureView.tsx';
import { MobileReleaseView } from './components/MobileReleaseView.tsx';
import { GoLiveView } from './components/GoLiveView.tsx';
import { TargetsModal } from './components/TargetsModal.tsx';
import { DEFAULT_TARGETS, downloadAllPatchesBundle } from './data/blueprints.ts';
import { getCopy } from './i18n.ts';
import type {
  FeedInspectResult,
  Lang,
  NavSection,
  ProbeHistoryEntry,
  ProbeResult,
  RepoMeta,
  WorkspaceTargets,
} from './types.ts';

const NAV_DEFS: Array<{ id: NavSection; icon: typeof Activity }> = [
  { id: 'overview', icon: Activity },
  { id: 'feedqa', icon: Newspaper },
  { id: 'audit', icon: GitCommitHorizontal },
  { id: 'patches', icon: Wrench },
  { id: 'architecture', icon: Layers },
  { id: 'mobile', icon: Smartphone },
  { id: 'golive', icon: CheckSquare },
];

const THEME_STORAGE_KEY = 'bv_studio_theme';
const LANG_STORAGE_KEY = 'bv_studio_lang';
const TARGETS_STORAGE_KEY = 'bv_studio_targets_v1';
const HISTORY_STORAGE_KEY = 'bv_probe_history_v1';
const AUTO_REFRESH_STORAGE_KEY = 'bv_auto_refresh_sec_v1';

function loadTargets(): WorkspaceTargets {
  try {
    const raw = window.localStorage.getItem(TARGETS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkspaceTargets>;
      if (parsed.repoOwner && parsed.repoName && parsed.renderBaseUrl && parsed.feedUrl) {
        return {
          repoOwner: parsed.repoOwner,
          repoName: parsed.repoName,
          vercelUrl: parsed.vercelUrl || DEFAULT_TARGETS.vercelUrl,
          renderBaseUrl: parsed.renderBaseUrl,
          feedUrl: parsed.feedUrl,
          supabaseUrl: parsed.supabaseUrl || DEFAULT_TARGETS.supabaseUrl,
        };
      }
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_TARGETS;
}

function loadHistory(): ProbeHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.slice(0, 30) as ProbeHistoryEntry[];
      }
    }
  } catch {
    // Ignore storage issues
  }
  return [];
}

export default function App() {
  const [section, setSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [targetsModalOpen, setTargetsModalOpen] = useState(false);

  const [lang, setLang] = useState<Lang>(() => {
    try {
      return window.localStorage.getItem(LANG_STORAGE_KEY) === 'bn' ? 'bn' : 'en';
    } catch {
      return 'en';
    }
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [targets, setTargets] = useState<WorkspaceTargets>(loadTargets);
  const [probeHistory, setProbeHistory] = useState<ProbeHistoryEntry[]>(loadHistory);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem(AUTO_REFRESH_STORAGE_KEY);
      const parsed = Number(saved);
      if (Number.isFinite(parsed) && [0, 60, 300, 600].includes(parsed)) return parsed;
    } catch {
      // Ignore
    }
    return 300;
  });

  const [probes, setProbes] = useState<ProbeResult[]>([]);
  const [probeCheckedAt, setProbeCheckedAt] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [feedResult, setFeedResult] = useState<FeedInspectResult | null>(null);
  const [feedInspecting, setFeedInspecting] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [repoMeta, setRepoMeta] = useState<RepoMeta | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);

  const copy = getCopy(lang);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
      document.documentElement.lang = lang;
    } catch {
      // Ignore
    }
  }, [lang]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TARGETS_STORAGE_KEY, JSON.stringify(targets));
    } catch {
      // Ignore
    }
  }, [targets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(probeHistory.slice(0, 30)));
    } catch {
      // Ignore
    }
  }, [probeHistory]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(autoRefreshSec));
    } catch {
      // Ignore
    }
  }, [autoRefreshSec]);

  const runLiveProbe = useCallback(
    async (activeTargets: WorkspaceTargets = targets) => {
      setProbing(true);
      setProbeError(null);
      try {
        const res = await fetch('/api/probe/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vercelUrl: activeTargets.vercelUrl,
            renderBaseUrl: activeTargets.renderBaseUrl,
            feedUrl: activeTargets.feedUrl,
            supabaseUrl: activeTargets.supabaseUrl,
          }),
        });
        const json = (await res.json()) as {
          checkedAt?: string;
          results?: ProbeResult[];
          error?: string;
        };
        if (!res.ok || !json.results) {
          setProbeError(json.error || 'Unable to execute live endpoint probe.');
        } else {
          const checkedAt = json.checkedAt || new Date().toISOString();
          setProbes(json.results);
          setProbeCheckedAt(checkedAt);

          const totalCount = json.results.length;
          const avgLatencyMs = Math.round(
            json.results.reduce((sum, r) => sum + r.latencyMs, 0) / Math.max(totalCount, 1),
          );
          const feedEntry = json.results.find((r) => r.id === 'render_feed');
          const renderEntry = json.results.find((r) => r.id === 'render_health');
          const snapshot: ProbeHistoryEntry = {
            checkedAt,
            avgLatencyMs,
            healthyCount: json.results.filter((r) => r.state === 'healthy').length,
            warningCount: json.results.filter((r) => r.state === 'warning').length,
            errorCount: json.results.filter((r) => r.state === 'error').length,
            totalCount,
            feedLatencyMs: feedEntry ? feedEntry.latencyMs : null,
            renderLatencyMs: renderEntry ? renderEntry.latencyMs : null,
          };
          setProbeHistory((prev) => [snapshot, ...prev].slice(0, 30));
        }
      } catch {
        setProbeError('Network error while running live endpoint probe.');
      } finally {
        setProbing(false);
      }
    },
    [targets],
  );

  const loadRepoMeta = useCallback(
    async (activeTargets: WorkspaceTargets = targets) => {
      setRepoError(null);
      try {
        const res = await fetch(
          `/api/audit/repo?owner=${encodeURIComponent(activeTargets.repoOwner)}&repo=${encodeURIComponent(activeTargets.repoName)}`,
        );
        const json = (await res.json()) as RepoMeta & { error?: string };
        if (!res.ok) {
          setRepoError(json.error || 'Repository metadata unavailable.');
          setRepoMeta(null);
        } else {
          setRepoMeta(json);
        }
      } catch {
        setRepoError('Failed to reach GitHub proxy.');
      }
    },
    [targets],
  );

  const inspectFeed = useCallback(
    async (activeTargets: WorkspaceTargets = targets) => {
      setFeedInspecting(true);
      setFeedError(null);
      try {
        const res = await fetch('/api/feed/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ feedUrl: activeTargets.feedUrl }),
        });
        const json = (await res.json()) as FeedInspectResult;
        if (!res.ok) {
          setFeedError(json.error || 'Feed inspection failed.');
        } else {
          setFeedResult(json);
        }
      } catch {
        setFeedError('Network error while inspecting live feed.');
      } finally {
        setFeedInspecting(false);
      }
    },
    [targets],
  );

  useEffect(() => {
    void loadRepoMeta(targets);
    void runLiveProbe(targets);
  }, [targets, loadRepoMeta, runLiveProbe]);

  useEffect(() => {
    if (autoRefreshSec <= 0) return;
    const id = window.setInterval(() => {
      void runLiveProbe(targets);
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(id);
  }, [autoRefreshSec, targets, runLiveProbe]);

  function handleSelectSection(next: NavSection) {
    setSection(next);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleSaveTargets(next: WorkspaceTargets) {
    setTargets(next);
    setFeedResult(null);
    setProbes([]);
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleSelectSection('overview')}
            className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copy.brand}
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
          {NAV_DEFS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{copy.nav[item.id]}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-4 py-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => downloadAllPatchesBundle(targets)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {copy.downloadBundle}
          </button>

          <button
            type="button"
            onClick={() => setTargetsModalOpen(true)}
            className="w-full inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Settings2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{copy.switchTargets}</span>
            </span>
          </button>

          <div className="pt-1 space-y-1">
            <a
              href={`https://github.com/${targets.repoOwner}/${targets.repoName}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <span className="truncate font-mono text-[11px]">
                {targets.repoOwner}/{targets.repoName}
              </span>
              <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
            </a>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {copy.brand}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_DEFS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSection(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{copy.nav[item.id]}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setTargetsModalOpen(true);
                }}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                {copy.switchTargets}
              </button>
              <button
                type="button"
                onClick={() => downloadAllPatchesBundle(targets)}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {copy.downloadBundle}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">{copy.studio}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {copy.breadcrumbs[section]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void runLiveProbe(targets)}
              disabled={probing}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {probing ? copy.probing : copy.probeLive}
            </button>
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'en' ? 'bn' : 'en'))}
              className="inline-flex items-center justify-center px-2.5 h-8 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copy.langToggle}
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {section === 'overview' && (
            <OverviewView
              lang={lang}
              targets={targets}
              probes={probes}
              probeCheckedAt={probeCheckedAt}
              probing={probing}
              probeError={probeError}
              onRunProbe={() => void runLiveProbe(targets)}
              autoRefreshSec={autoRefreshSec}
              onChangeAutoRefresh={setAutoRefreshSec}
              probeHistory={probeHistory}
              onClearHistory={() => setProbeHistory([])}
              repoMeta={repoMeta}
              repoError={repoError}
              onNavigate={handleSelectSection}
            />
          )}
          {section === 'feedqa' && (
            <FeedQaView
              feedUrl={targets.feedUrl}
              lang={lang}
              onInspectFeed={() => void inspectFeed(targets)}
              inspecting={feedInspecting}
              result={feedResult}
              error={feedError}
            />
          )}
          {section === 'audit' && (
            <CommitAuditView
              lang={lang}
              targets={targets}
              onNavigatePatches={() => handleSelectSection('patches')}
            />
          )}
          {section === 'patches' && <PatchesView lang={lang} targets={targets} />}
          {section === 'architecture' && <ArchitectureView />}
          {section === 'mobile' && <MobileReleaseView />}
          {section === 'golive' && <GoLiveView />}
        </main>

        <footer className="px-4 sm:px-6 lg:px-8 py-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>{copy.brand}</span>
          <a
            href={`https://github.com/${targets.repoOwner}/${targets.repoName}`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors font-mono"
          >
            {targets.repoOwner}/{targets.repoName}
          </a>
        </footer>
      </div>

      <TargetsModal
        open={targetsModalOpen}
        lang={lang}
        targets={targets}
        onClose={() => setTargetsModalOpen(false)}
        onSave={handleSaveTargets}
      />
    </div>
  );
}
