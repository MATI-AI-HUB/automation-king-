import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  FileWarning,
  Folder,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { CodeBlock } from './CodeBlock.tsx';
import { FORENSIC_GIT_COMMANDS, formatBst, formatUtc } from '../data/blueprints.ts';
import { getCopy } from '../i18n.ts';
import type {
  AuditCommit,
  CommitDetail,
  Lang,
  TreeEntry,
  WorkflowAudit,
  WorkflowRunSummary,
  WorkspaceTargets,
} from '../types.ts';

interface CommitAuditViewProps {
  lang: Lang;
  targets: WorkspaceTargets;
  onNavigatePatches: () => void;
}

const WINDOW_OPTIONS = [24, 48, 96, 168] as const;

function CiStatusLabel({ run }: { run?: WorkflowRunSummary | null }) {
  if (!run) {
    return <span className="text-slate-400 font-mono text-[11px]">—</span>;
  }
  if (run.status !== 'completed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
        Running
      </span>
    );
  }
  if (run.conclusion === 'success') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
        Pass
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-400">
      <XCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
      {run.conclusion || 'Failed'}
    </span>
  );
}

export function CommitAuditView({ lang, targets, onNavigatePatches }: CommitAuditViewProps) {
  const t = getCopy(lang).audit;
  const repoQuery = `owner=${encodeURIComponent(targets.repoOwner)}&repo=${encodeURIComponent(targets.repoName)}`;

  const [hours, setHours] = useState<number>(96);
  const [commits, setCommits] = useState<AuditCommit[]>([]);
  const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rateRemaining, setRateRemaining] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [expandedSha, setExpandedSha] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, CommitDetail>>({});
  const [loadingDetailSha, setLoadingDetailSha] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [workflows, setWorkflows] = useState<WorkflowAudit | null>(null);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [tree, setTree] = useState<TreeEntry[]>([]);

  async function fetchCommitsAndRuns(windowHours: number) {
    setLoading(true);
    setError(null);
    try {
      const [commitRes, runsRes] = await Promise.all([
        fetch(`/api/audit/commits?hours=${windowHours}&${repoQuery}`),
        fetch(`/api/audit/runs?${repoQuery}`),
      ]);
      const commitJson = (await commitRes.json()) as {
        commits?: AuditCommit[];
        error?: string;
        rateLimitRemaining?: string | null;
      };
      if (!commitRes.ok) {
        setError(commitJson.error || 'Unable to load commits from GitHub.');
        setCommits([]);
      } else {
        setCommits(commitJson.commits || []);
        setRateRemaining(commitJson.rateLimitRemaining ?? null);
      }

      if (runsRes.ok) {
        const runsJson = (await runsRes.json()) as { runs?: WorkflowRunSummary[] };
        setRuns(runsJson.runs || []);
      }
    } catch {
      setError('Failed to reach backend audit endpoint.');
    } finally {
      setLoading(false);
    }
  }

  async function fetchRepoArtifacts() {
    setWorkflowError(null);
    try {
      const [wfRes, treeRes] = await Promise.all([
        fetch(`/api/audit/workflows?${repoQuery}`),
        fetch(`/api/audit/tree?${repoQuery}`),
      ]);
      if (wfRes.ok) {
        const wfJson = (await wfRes.json()) as WorkflowAudit;
        setWorkflows(wfJson);
      } else {
        const errJson = (await wfRes.json()) as { error?: string };
        setWorkflowError(errJson.error || 'Could not inspect workflows.');
      }
      if (treeRes.ok) {
        const treeJson = (await treeRes.json()) as { entries?: TreeEntry[] };
        setTree(treeJson.entries || []);
      }
    } catch {
      setWorkflowError('Failed to reach workflow audit endpoint.');
    }
  }

  useEffect(() => {
    setDetails({});
    setExpandedSha(null);
    void fetchCommitsAndRuns(hours);
  }, [hours, targets.repoOwner, targets.repoName]);

  useEffect(() => {
    void fetchRepoArtifacts();
  }, [targets.repoOwner, targets.repoName]);

  async function toggleCommitDetail(sha: string) {
    if (expandedSha === sha) {
      setExpandedSha(null);
      return;
    }
    setExpandedSha(sha);
    setDetailError(null);
    if (details[sha]) return;

    setLoadingDetailSha(sha);
    try {
      const res = await fetch(`/api/audit/commit/${sha}?${repoQuery}`);
      const json = (await res.json()) as CommitDetail & { error?: string };
      if (!res.ok) {
        setDetailError(json.error || 'Could not load file diff for this commit.');
      } else {
        setDetails((prev) => ({ ...prev, [sha]: json }));
      }
    } catch {
      setDetailError('Network error while reading commit files.');
    } finally {
      setLoadingDetailSha(null);
    }
  }

  const filteredCommits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.fullMessage.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        (c.authorLogin || '').toLowerCase().includes(q) ||
        c.shortSha.toLowerCase().includes(q),
    );
  }, [commits, query]);

  const removedFileAlerts = useMemo(() => {
    return Object.entries(details)
      .filter(([, d]) => d.removedCount > 0)
      .map(([sha, d]) => ({
        sha: sha.slice(0, 7),
        removedCount: d.removedCount,
        files: d.files.filter((f) => f.status === 'removed').map((f) => f.filename),
      }));
  }, [details]);

  const failedRunsCount = runs.filter((r) => r.status === 'completed' && r.conclusion && r.conclusion !== 'success').length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t.title}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {t.subtitle} <span className="font-mono text-slate-800 dark:text-slate-200">{targets.repoOwner}/{targets.repoName}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void fetchCommitsAndRuns(hours);
            void fetchRepoArtifacts();
          }}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {t.refresh}
        </button>
      </div>

      {/* Deleted-file alert summary */}
      {removedFileAlerts.length > 0 && (
        <div className="p-4 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/25 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-red-800 dark:text-red-300">
            <FileWarning className="w-4 h-4 shrink-0" aria-hidden="true" />
            Deleted files detected in inspected commits
          </div>
          {removedFileAlerts.map((alert) => (
            <div key={alert.sha} className="text-red-700 dark:text-red-300 font-mono">
              {alert.sha}: removed {alert.removedCount} file(s) — {alert.files.slice(0, 4).join(', ')}
            </div>
          ))}
        </div>
      )}

      {/* Live GitHub Actions Runs Panel */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.ciRunsTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {runs.length > 0
                ? `${runs.length} recent workflow runs · ${failedRunsCount} failed or cancelled`
                : 'Live status from GitHub Actions API'}
            </p>
          </div>
        </div>
        {runs.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-500 dark:text-slate-400 text-center">
            {loading ? 'Loading workflow runs...' : 'No recent GitHub Actions runs returned.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-left font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-2.5">Workflow</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Branch / SHA</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Started (BST)</th>
                  <th className="px-4 py-2.5 text-right">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {runs.slice(0, 8).map((run) => (
                  <tr key={run.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {run.name}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <CiStatusLabel run={run} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {run.headBranch} · {run.shortSha}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatBst(run.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <a
                        href={run.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        Run
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Workflow Keep-Alive Inspector */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Workflow Audit: .github/workflows
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Automatically scans <span className="font-mono">autopilot-keepalive.yml</span> for bare <span className="font-mono">onrender.com</span> URL traps.
            </p>
          </div>
          {workflows?.keepalive && workflows.keepalive.bareRenderHits.length > 0 && (
            <button
              type="button"
              onClick={onNavigatePatches}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Get one-shot patch
            </button>
          )}
        </div>

        {workflowError && (
          <div className="text-xs text-amber-700 dark:text-amber-400">{workflowError}</div>
        )}

        {workflows?.keepalive && workflows.keepalive.bareRenderHits.length > 0 && (
          <div className="p-3 rounded-md border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Detected bare onrender.com reference in {workflows.keepalive.path}
            </div>
            {workflows.keepalive.bareRenderHits.map((hit) => (
              <div key={`${hit.line}-${hit.text}`} className="font-mono break-all">
                Line {hit.line}: {hit.text}
              </div>
            ))}
          </div>
        )}

        {workflows && workflows.workflows.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
            {workflows.workflows.map((wf) => (
              <a
                key={wf.path}
                href={wf.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-xs transition-colors"
              >
                <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{wf.name}</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              </a>
            ))}
          </div>
        ) : (
          !workflowError && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {workflows ? 'No workflow files found under .github/workflows.' : 'Loading workflows...'}
            </div>
          )
        )}
      </section>

      {/* Filter Toolbar + Commit Table */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit">
            {WINDOW_OPTIONS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setHours(w)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hours === w
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Last {w}h
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>
            {rateRemaining !== null && (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap hidden md:inline">
                API quota: {rateRemaining}
              </span>
            )}
          </div>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-sm text-amber-800 dark:text-amber-300">
            {error}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 w-28">SHA</th>
                  <th className="px-4 py-3">Message</th>
                  <th className="px-4 py-3 w-24">CI</th>
                  <th className="px-4 py-3 w-36">Author</th>
                  <th className="px-4 py-3 w-44 whitespace-nowrap">Date (BST / UTC)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {loading && (
                  <>
                    {[0, 1, 2, 3, 4].map((i) => (
                      <tr key={i}>
                        <td className="px-4 py-3.5" colSpan={5}>
                          <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded animate-pulse w-4/5" />
                        </td>
                      </tr>
                    ))}
                  </>
                )}
                {!loading && filteredCommits.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      {commits.length === 0
                        ? `No commits returned in the last ${hours} hours.`
                        : 'No commits match your current search filter.'}
                    </td>
                  </tr>
                )}
                {!loading &&
                  filteredCommits.map((commit) => {
                    const isExpanded = expandedSha === commit.sha;
                    const detail = details[commit.sha];
                    return (
                      <tr key={commit.sha} className="align-top group">
                        <td colSpan={5} className="p-0">
                          <button
                            type="button"
                            onClick={() => void toggleCommitDetail(commit.sha)}
                            className="w-full text-left px-4 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors grid grid-cols-1 md:grid-cols-[7rem_1fr_6rem_9rem_11rem] gap-2 md:gap-4 items-start cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1 font-mono text-xs text-blue-700 dark:text-blue-400 whitespace-nowrap">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              {commit.shortSha}
                            </span>
                            <span className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                              {commit.title}
                              {commit.parentsCount > 1 && (
                                <span className="ml-2 text-slate-400 font-normal">· Merge</span>
                              )}
                              {detail && detail.removedCount > 0 && (
                                <span className="ml-2 text-red-700 dark:text-red-400 font-semibold">
                                  · {detail.removedCount} deleted
                                </span>
                              )}
                            </span>
                            <span className="whitespace-nowrap">
                              <CiStatusLabel run={commit.ciRun} />
                            </span>
                            <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                              {commit.authorName}
                            </span>
                            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              <div>{formatBst(commit.dateIso)} BST</div>
                              <div className="text-[11px] opacity-80">{formatUtc(commit.dateIso)} UTC</div>
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-slate-600 dark:text-slate-300">
                                  {detail ? (
                                    <span className="font-mono tabular-nums">
                                      +{detail.stats.additions} / -{detail.stats.deletions} lines · {detail.totalFiles} files
                                      {detail.removedCount > 0 && (
                                        <span className="text-red-700 dark:text-red-400 font-semibold">
                                          {' '}· {detail.removedCount} removed
                                        </span>
                                      )}
                                    </span>
                                  ) : loadingDetailSha === commit.sha ? (
                                    'Loading file diff from GitHub...'
                                  ) : (
                                    detailError || 'Expand to inspect changed files.'
                                  )}
                                </div>
                                <a
                                  href={commit.htmlUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                                >
                                  View commit on GitHub
                                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                                </a>
                              </div>

                              {detail && (
                                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
                                  {detail.files.map((file) => (
                                    <div
                                      key={file.filename}
                                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                                    >
                                      <span className="inline-flex items-center gap-1.5 font-mono text-slate-800 dark:text-slate-200 break-all">
                                        {file.status === 'removed' && (
                                          <FileWarning className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
                                        )}
                                        {file.filename}
                                      </span>
                                      <span className="font-mono tabular-nums text-[11px] whitespace-nowrap">
                                        <span
                                          className={
                                            file.status === 'removed'
                                              ? 'text-red-700 dark:text-red-400 font-semibold'
                                              : 'text-slate-500 dark:text-slate-400'
                                          }
                                        >
                                          {file.status}
                                        </span>
                                        <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                                        <span className="text-emerald-700 dark:text-emerald-400">+{file.additions}</span>
                                        <span className="mx-1">/</span>
                                        <span className="text-red-700 dark:text-red-400">-{file.deletions}</span>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {tree.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Repository Root Structure
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {tree.map((entry) => (
              <a
                key={entry.name}
                href={entry.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs transition-colors"
              >
                {entry.type === 'dir' ? (
                  <Folder className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                )}
                <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{entry.name}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      <CodeBlock
        title="Local Termux Forensic Commands"
        subtitle="Inspect deleted code, reflog overwrites, and cherry-pick verified commits safely"
        filename="forensic-audit.sh"
        code={FORENSIC_GIT_COMMANDS}
      />
    </div>
  );
}
