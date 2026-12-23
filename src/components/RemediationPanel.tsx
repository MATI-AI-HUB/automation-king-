import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitPullRequest,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { Lang } from '../types.ts';

interface RemediationStatus {
  tokenConfigured: boolean;
  canPush: boolean;
  repo: string;
  defaultBranch: string;
  reason?: string;
}

interface PreviewFile {
  path: string;
  action: 'update' | 'create';
  summary: string;
  changes: string[];
  changed: boolean;
}

interface PreviewResponse {
  repo: string;
  branch: string;
  baseCommitSha: string;
  changedCount: number;
  files: PreviewFile[];
  error?: string;
}

interface ApplyResponse {
  ok?: boolean;
  alreadyClean?: boolean;
  mode?: 'main' | 'branch_pr';
  branch?: string;
  commitSha?: string;
  commitUrl?: string;
  prUrl?: string | null;
  filesUpdated?: string[];
  message?: string;
  error?: string;
}

export function RemediationPanel({ lang }: { lang: Lang }) {
  const isBn = lang === 'bn';
  const [status, setStatus] = useState<RemediationStatus | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [applyingMode, setApplyingMode] = useState<'main' | 'branch_pr' | null>(null);
  const [result, setResult] = useState<ApplyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/remediate/status')
      .then((r) => r.json())
      .then((d: RemediationStatus) => setStatus(d))
      .catch(() => setStatus(null));
  }, []);

  async function handlePreview() {
    setLoadingPreview(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/remediate/preview', { method: 'POST' });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) {
        setError(data.error || 'Could not load remediation preview.');
      } else {
        setPreview(data);
      }
    } catch {
      setError('Network error while loading GitHub preview.');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleApply(mode: 'branch_pr' | 'main') {
    setApplyingMode(mode);
    setError(null);
    try {
      const res = await fetch('/api/remediate/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, mode }),
      });
      const data = (await res.json()) as ApplyResponse;
      if (!res.ok || data.error) {
        setError(data.error || 'Push failed.');
      } else {
        setResult(data);
        setPreview(null);
      }
    } catch {
      setError('Network error while pushing commit to GitHub.');
    } finally {
      setApplyingMode(null);
    }
  }

  return (
    <section className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {isBn
              ? 'সরাসরি GitHub ফিক্স ও পুশ (MATI-AI-HUB/automation-king-)'
              : 'Direct GitHub Fix & Push (MATI-AI-HUB/automation-king-)'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            {isBn
              ? 'সার্ভারে সংরক্ষিত GITHUB_TOKEN ব্যবহার করে ৮টি প্রমাণিত বাগ (localhost:10000 লিক, App.tsx ও memory.ts সিনট্যাক্স এরর, /health JSON, ১৪মি/৬০মি BST শিডিউল, QC গেট বাইপাস, keepalive ওয়ার্কফ্লো ও Supabase articles কলাম মাইগ্রেশন) একটি অ্যাটমিক কমিটে ঠিক করুন।'
              : 'Uses your server-side GITHUB_TOKEN to atomically fix all 8 proven bugs (localhost:10000 leaks, App.tsx & memory.ts syntax errors, /health JSON alias, 14m/60m BST schedule, QC gate bypass, keepalive workflow, and Supabase articles mirror migration).'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handlePreview()}
          disabled={loadingPreview || Boolean(applyingMode)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isBn ? 'পরিবর্তন প্রিভিউ করুন' : 'Preview exact fixes'}
        </button>
      </div>

      {status && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              status.tokenConfigured && status.canPush
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {status.tokenConfigured && status.canPush ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            {status.tokenConfigured && status.canPush
              ? isBn
                ? 'GITHUB_TOKEN সংযুক্ত এবং push অনুমতি সক্রিয়'
                : 'GITHUB_TOKEN connected with push access'
              : status.reason ||
                (isBn
                  ? 'GITHUB_TOKEN পাওয়া গেছে, কিন্তু push অনুমতি নেই'
                  : 'GITHUB_TOKEN found without push permission')}
          </span>
          <span className="font-mono text-slate-400">
            branch: {status.defaultBranch}
          </span>
        </div>
      )}

      {error && (
        <div className="px-3.5 py-2.5 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      {result && (
        <div className="px-4 py-3 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 text-xs text-emerald-900 dark:text-emerald-300 space-y-1.5">
          <div className="font-semibold inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            {result.alreadyClean
              ? isBn
                ? 'সব ফাইল ইতোমধ্যে ঠিক আছে।'
                : result.message || 'Already clean.'
              : isBn
                ? `${result.filesUpdated?.length ?? 0}টি ফাইল সফলভাবে GitHub-এ পুশ করা হয়েছে!`
                : `Successfully pushed ${result.filesUpdated?.length ?? 0} file(s) to GitHub!`}
          </div>
          <div className="flex flex-wrap items-center gap-4 pt-0.5">
            {result.commitUrl && (
              <a
                href={result.commitUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono underline hover:opacity-80"
              >
                Commit {result.commitSha?.slice(0, 7)}
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
            {result.prUrl && (
              <a
                href={result.prUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium underline hover:opacity-80"
              >
                Open Pull Request
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      )}

      {preview && (
        <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>
              {isBn
                ? `বেস কমিট ${preview.baseCommitSha} — ${preview.changedCount}টি ফাইল পরিবর্তনের জন্য প্রস্তুত`
                : `Base ${preview.baseCommitSha} (${preview.branch}) — ${preview.changedCount} file(s) ready to update`}
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
            {preview.files.map((file) => (
              <div key={file.path} className="px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                    {file.path}
                  </span>
                  <span
                    className={`font-mono text-[11px] whitespace-nowrap ${
                      file.changed
                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {file.changed ? file.action.toUpperCase() : 'NO CHANGE'}
                  </span>
                </div>
                {file.changes.length > 0 ? (
                  <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400 space-y-0.5">
                    {file.changes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-slate-500 dark:text-slate-400">{file.summary}</div>
                )}
              </div>
            ))}
          </div>

          {preview.changedCount > 0 && status?.canPush && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleApply('branch_pr')}
                disabled={Boolean(applyingMode)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-700 hover:bg-blue-800 text-white transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <GitPullRequest className="w-3.5 h-3.5" aria-hidden="true" />
                {applyingMode === 'branch_pr'
                  ? isBn
                    ? 'PR তৈরি হচ্ছে...'
                    : 'Creating PR...'
                  : isBn
                    ? 'নিরাপদ Pull Request তৈরি করুন'
                    : 'Open Pull Request (Recommended)'}
              </button>
              <button
                type="button"
                onClick={() => void handleApply('main')}
                disabled={Boolean(applyingMode)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                {applyingMode === 'main'
                  ? isBn
                    ? 'main-এ পুশ হচ্ছে...'
                    : 'Pushing to main...'
                  : isBn
                    ? 'সরাসরি main-এ পুশ করুন'
                    : 'Push directly to main'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
