import ProdHealthMonitor from "./ProdHealthMonitor";
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { FREE_TIER_BUDGET, ISSUE_DIAGNOSES, formatBst, formatUtc } from '../data/blueprints.ts';
import { getCopy } from '../i18n.ts';
import type { Lang, NavSection, ProbeHistoryEntry, ProbeResult, RepoMeta, WorkspaceTargets } from '../types.ts';

interface OverviewViewProps {
  lang: Lang;
  targets: WorkspaceTargets;
  probes: ProbeResult[];
  probeCheckedAt: string | null;
  probing: boolean;
  probeError: string | null;
  onRunProbe: () => void;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  probeHistory: ProbeHistoryEntry[];
  onClearHistory: () => void;
  repoMeta: RepoMeta | null;
  repoError: string | null;
  onNavigate: (section: NavSection) => void;
}

function getNextScheduleInfo(now: Date): {
  nextCycleText: string;
  activeCadenceLabel: string;
  nextSunsetText: string;
  bstClock: string;
  utcClock: string;
} {
  const bstClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const utcClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const bstHour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      hour12: false,
    }).format(now),
  );
  const bstMinute = now.getUTCMinutes();
  const isNightMode = bstHour >= 0 && bstHour < 6;
  const intervalMin = isNightMode ? 60 : 14;
  const activeCadenceLabel = isNightMode
    ? 'Night mode (24:00-06:00 BST): 60m'
    : 'Day mode (06:00-24:00 BST): 14m';

  const secs = now.getUTCSeconds();
  const remMin = (intervalMin - (bstMinute % intervalMin)) % intervalMin;
  const totalSec = remMin === 0 ? intervalMin * 60 - secs : remMin * 60 - secs;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const nextCycleText = `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;

  const targetSunsetUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
  if (targetSunsetUtc.getTime() <= now.getTime()) {
    targetSunsetUtc.setUTCDate(targetSunsetUtc.getUTCDate() + 1);
  }
  const diffSunsetSec = Math.floor((targetSunsetUtc.getTime() - now.getTime()) / 1000);
  const hs = Math.floor(diffSunsetSec / 3600);
  const ms = Math.floor((diffSunsetSec % 3600) / 60);
  const nextSunsetText = `${hs}h ${String(ms).padStart(2, '0')}m`;

  return { nextCycleText, activeCadenceLabel, nextSunsetText, bstClock, utcClock };
}

function StateText({ state }: { state: ProbeResult['state'] }) {
  if (state === 'healthy') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        Healthy
      </span>
    );
  }
  if (state === 'warning') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        Attention
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      Error
    </span>
  );
}

function LatencyChart({ history }: { history: ProbeHistoryEntry[] }) {
  const ordered = [...history].reverse();
  const maxLatency = Math.max(500, ...ordered.map((h) => Math.max(h.avgLatencyMs, h.feedLatencyMs ?? 0)));
  const width = 640;
  const height = 110;
  const barGap = 4;
  const barWidth = Math.max(8, Math.floor((width - barGap * (ordered.length - 1)) / Math.max(ordered.length, 1)));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-28 overflow-visible"
      role="img"
      aria-label="Latency trend chart across recent probe snapshots"
    >
      <line x1="0" y1={height - 1} x2={width} y2={height - 1} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="1" />
      <line x1="0" y1={height / 2} x2={width} y2={height / 2} className="stroke-slate-100 dark:stroke-slate-800/70" strokeWidth="1" strokeDasharray="3 3" />
      {ordered.map((entry, idx) => {
        const barH = Math.max(4, Math.round((entry.avgLatencyMs / maxLatency) * (height - 18)));
        const x = idx * (barWidth + barGap);
        const y = height - barH - 2;
        const fillClass =
          entry.errorCount > 0
            ? 'fill-red-500/80 dark:fill-red-400/80'
            : entry.warningCount > 0
              ? 'fill-amber-500/80 dark:fill-amber-400/80'
              : 'fill-emerald-600/80 dark:fill-emerald-500/80';
        return (
          <rect
            key={`${entry.checkedAt}-${idx}`}
            x={x}
            y={y}
            width={barWidth}
            height={barH}
            rx={2}
            className={fillClass}
          >
            <title>{`${formatBst(entry.checkedAt)} BST — avg ${entry.avgLatencyMs} ms (${entry.healthyCount}/${entry.totalCount} healthy)`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function OverviewView({
  lang,
  targets,
  probes,
  probeCheckedAt,
  probing,
  probeError,
  onRunProbe,
  autoRefreshSec,
  onChangeAutoRefresh,
  probeHistory,
  onClearHistory,
  repoMeta,
  repoError,
  onNavigate,
}: OverviewViewProps) {
  const t = getCopy(lang).overview;
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const schedule = getNextScheduleInfo(now);
  const feedProbe = probes.find((p) => p.id === 'render_feed');

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t.title}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            {t.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
            <span>{t.autoRefresh}:</span>
            <select
              value={autoRefreshSec}
              onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
              className="bg-transparent font-medium text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value={0}>{t.off}</option>
              <option value={60}>1m</option>
              <option value={300}>5m</option>
              <option value={600}>10m</option>
            </select>
          </label>
          <button
            type="button"
            onClick={onRunProbe}
            disabled={probing}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-900 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {probing ? '...' : t.runProbe}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('patches')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-blue-700 hover:bg-blue-800 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {lang === 'bn' ? 'সব সমস্যা সমাধান ও পুশ' : 'Fix All Issues'}
          </button>
        </div>
      </div>

      {/* Broadcast schedule & repository summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dhakaTime}</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {schedule.bstClock}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            UTC {schedule.utcClock}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.nextArticle}</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {schedule.nextCycleText}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {schedule.activeCadenceLabel}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.nextSunset}</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {schedule.nextSunsetText}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            12:00 UTC daily
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.lastPush}</div>
          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
            {repoMeta ? formatBst(repoMeta.pushedAt) : repoError ? 'Unavailable' : 'Loading...'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {repoMeta
              ? `${repoMeta.defaultBranch} · ${repoMeta.openIssuesCount} open issues`
              : repoError || `${targets.repoOwner}/${targets.repoName}`}
          </div>
        </div>
      </div>

      {/* Live Endpoint Diagnostics Table */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.liveEndpoints}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {probeCheckedAt
                ? `Last checked ${formatBst(probeCheckedAt)} BST · ${formatUtc(probeCheckedAt)} UTC`
                : 'Run a probe to inspect HTTP status codes, latencies, and feed cache headers.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('feedqa')}
            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open live Feed QA preview
          </button>
        </div>

        {probeError && (
          <div className="px-4 py-3 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-300">
            {probeError}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">State</th>
                  <th className="px-4 py-3 text-right">HTTP</th>
                  <th className="px-4 py-3 text-right">Latency</th>
                  <th className="px-4 py-3">Observation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {probing && probes.length === 0 && (
                  <>
                    {[0, 1, 2, 3].map((row) => (
                      <tr key={row}>
                        <td className="px-4 py-3.5" colSpan={5}>
                          <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded animate-pulse w-3/4" />
                        </td>
                      </tr>
                    ))}
                  </>
                )}
                {!probing && probes.length === 0 && (
                  <tr>
                    <td className="px-4 py-6 text-center text-slate-500 dark:text-slate-400" colSpan={5}>
                      No probe results yet.
                    </td>
                  </tr>
                )}
                {probes.map((probe) => (
                  <tr key={probe.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{probe.label}</div>
                      <a
                        href={probe.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-mono text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 mt-0.5 break-all"
                      >
                        {probe.url}
                        <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StateText state={probe.state} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {probe.status ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {probe.latencyMs} ms
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 text-xs leading-relaxed">
                      {probe.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {feedProbe?.feedAudit && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-medium text-slate-900 dark:text-slate-100">Feed audit:</span>
              <span className="font-mono tabular-nums">
                {(feedProbe.feedAudit.payloadBytes / 1024).toFixed(1)} KB payload
              </span>
              <span aria-hidden="true">·</span>
              <span>s-maxage: {feedProbe.feedAudit.hasSMaxAge ? 'Present' : 'Missing'}</span>
              <span aria-hidden="true">·</span>
              <span>ETag: {feedProbe.feedAudit.hasETag ? 'Present' : 'Missing'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Missing images: {feedProbe.feedAudit.missingImageCount}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Missing timestamps: {feedProbe.feedAudit.missingPublishedAtCount}
              </span>
              {typeof feedProbe.feedAudit.localhostLeakCount === 'number' && feedProbe.feedAudit.localhostLeakCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-red-700 dark:text-red-400 font-semibold">
                    localhost leaks: {feedProbe.feedAudit.localhostLeakCount}
                  </span>
                </>
              )}
              {typeof feedProbe.feedAudit.refusalCount === 'number' && feedProbe.feedAudit.refusalCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-red-700 dark:text-red-400 font-semibold">
                    Refusal headlines: {feedProbe.feedAudit.refusalCount}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Local Probe History Chart + Table */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.historyTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.historySubtitle}
            </p>
          </div>
          {probeHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-700 dark:hover:text-red-400 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {t.clearHistory}
            </button>
          )}
        </div>

        {probeHistory.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No history recorded yet. Each live probe is appended here automatically.
          </div>
        ) : (
          <>
            <LatencyChart history={probeHistory} />
            <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-3">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 dark:text-slate-400 font-medium">
                    <th className="py-1.5 pr-4">Timestamp (BST)</th>
                    <th className="py-1.5 px-3 text-right">Healthy</th>
                    <th className="py-1.5 px-3 text-right">Avg Latency</th>
                    <th className="py-1.5 px-3 text-right">Render</th>
                    <th className="py-1.5 pl-3 text-right">Feed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                  {probeHistory.slice(0, 6).map((entry) => (
                    <tr key={entry.checkedAt} className="text-slate-700 dark:text-slate-300">
                      <td className="py-2 pr-4">{formatBst(entry.checkedAt)}</td>
                      <td className="py-2 px-3 text-right">
                        {entry.healthyCount}/{entry.totalCount}
                      </td>
                      <td className="py-2 px-3 text-right">{entry.avgLatencyMs} ms</td>
                      <td className="py-2 px-3 text-right">
                        {entry.renderLatencyMs !== null ? `${entry.renderLatencyMs} ms` : '—'}
                      </td>
                      <td className="py-2 pl-3 text-right">
                        {entry.feedLatencyMs !== null ? `${entry.feedLatencyMs} ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Critical URL Corrections */}
      <section className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 p-5 space-y-3">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.urlTrapsTitle}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Fix both before pushing or running scheduled workflows to prevent failed pushes and backend sleep.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('patches')}
            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open rebase & patch scripts
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1 text-xs leading-relaxed">
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              1. Separate GitHub, Vercel, and Render domains
            </div>
            <div className="font-mono text-slate-800 dark:text-slate-200 space-y-1 pt-0.5 break-all">
              <div>Git: https://github.com/{targets.repoOwner}/{targets.repoName}.git</div>
              <div>Edge: {targets.vercelUrl}</div>
              <div>API: {targets.renderBaseUrl}</div>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              2. Keep-Alive targeting bare onrender.com
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Pinging <span className="font-mono">https://onrender.com</span> never wakes your backend. Always point keep-alive workflows to:
            </p>
            <div className="font-mono text-slate-900 dark:text-slate-100 pt-0.5 break-all">
              {targets.renderBaseUrl}/health
            </div>
          </div>
        </div>
      </section>

      {/* Root-Cause Diagnosis Table */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.diagnosisTitle}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('architecture')}
            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect pipelines & SQL gate
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 w-[28%]">Observed Symptom</th>
                  <th className="px-4 py-3 w-[34%]">Most Likely Root Cause</th>
                  <th className="px-4 py-3 w-[38%]">Permanent Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs leading-relaxed">
                {ISSUE_DIAGNOSES.map((row) => (
                  <tr key={row.issue} className="align-top hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{row.issue}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.cause}</td>
                    <td className="px-4 py-3 text-slate-800 dark:text-slate-200">{row.fix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Free-Tier Budget */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.budgetTitle}
          </h2>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3">Layer</th>
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">Hard Quota</th>
                  <th className="px-4 py-3">Engineering Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs leading-relaxed">
                {FREE_TIER_BUDGET.map((item) => (
                  <tr key={item.layer} className="align-top hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{item.layer}</td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{item.service}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{item.limits}</td>
                    <td className="px-4 py-3 text-slate-800 dark:text-slate-200">{item.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
      <ProdHealthMonitor defaultTarget="studio" />
    </div>
  );
}
