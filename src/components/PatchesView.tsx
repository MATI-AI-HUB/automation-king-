import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { CodeBlock } from './CodeBlock.tsx';
import { RemediationPanel } from './RemediationPanel.tsx';
import {
  FEED_NODE_PATCH,
  FEED_PYTHON_PATCH,
  FEED_SQL_INDEX,
  FEED_VERCEL_PROXY_PATCH,
  KEEPALIVE_WORKFLOW_YAML,
  buildTermuxRebaseScript,
  downloadAllPatchesBundle,
} from '../data/blueprints.ts';
import { getCopy } from '../i18n.ts';
import type { Lang, WorkspaceTargets } from '../types.ts';

type FeedTab = 'node' | 'python' | 'vercel' | 'sql';

interface PatchesViewProps {
  lang: Lang;
  targets: WorkspaceTargets;
}

export function PatchesView({ lang, targets }: PatchesViewProps) {
  const t = getCopy(lang).patches;
  const [branch, setBranch] = useState('main');
  const [healthPath, setHealthPath] = useState('/health');
  const [createBackup, setCreateBackup] = useState(true);
  const [autoStash, setAutoStash] = useState(true);
  const [feedTab, setFeedTab] = useState<FeedTab>('node');

  const safeHealthUrl = `${targets.renderBaseUrl.replace(/\/+$/, '')}${
    healthPath.startsWith('/') ? healthPath : `/${healthPath}`
  }`;

  const rebaseScript = useMemo(
    () =>
      buildTermuxRebaseScript({
        branch,
        healthPath,
        createBackup,
        autoStash,
      })
        .replaceAll(
          'https://github.com/MATI-AI-HUB/automation-king-.git',
          `https://github.com/${targets.repoOwner}/${targets.repoName}.git`,
        )
        .replaceAll(
          `https://banglar-voice-api.onrender.com${healthPath.startsWith('/') ? healthPath : `/${healthPath}`}`,
          safeHealthUrl,
        ),
    [branch, healthPath, createBackup, autoStash, targets, safeHealthUrl],
  );

  const keepaliveYaml = useMemo(
    () =>
      KEEPALIVE_WORKFLOW_YAML.replaceAll(
        'https://banglar-voice-api.onrender.com/health',
        safeHealthUrl,
      ),
    [safeHealthUrl],
  );

  const feedCodeConfig = {
    node: {
      title: 'Node.js / Express Hardened /api/public/feed.json',
      subtitle: 'Strict pagination (max 50), disconnect guards, EPIPE protection, ETag 304, and CDN cache headers',
      filename: 'feed-handler.js',
      code: FEED_NODE_PATCH,
    },
    python: {
      title: 'Python / FastAPI Hardened /api/public/feed.json',
      subtitle: 'Bounded query params, disconnect guard, compact JSON bytes, ETag 304, and s-maxage=60',
      filename: 'feed_handler.py',
      code: FEED_PYTHON_PATCH,
    },
    vercel: {
      title: 'Vercel Edge Proxy Route (Absorbs Reader Traffic)',
      subtitle: 'Place at app/api/public/feed.json/route.ts so readers hit Vercel CDN instead of Render 512 MB',
      filename: 'route.ts',
      code: FEED_VERCEL_PROXY_PATCH.replaceAll(
        'https://banglar-voice-api.onrender.com',
        targets.renderBaseUrl.replace(/\/+$/, ''),
      ),
    },
    sql: {
      title: 'Supabase Feed Index Migration',
      subtitle: 'Speeds up ordered published feed scans and lowers database CPU under traffic bursts',
      filename: '001_feed_index.sql',
      code: FEED_SQL_INDEX,
    },
  }[feedTab];

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t.title}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {t.subtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => downloadAllPatchesBundle(targets)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          {t.bundleBtn}
        </button>
      </div>

      <RemediationPanel lang={lang} />

      {/* Termux Rebase Script Builder */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          01. One-Shot Termux Rebase & Keep-Alive URL Fix
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Target Branch</span>
            <input
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            />
          </label>
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Health Check Path</span>
            <input
              type="text"
              value={healthPath}
              onChange={(e) => setHealthPath(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 md:pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={createBackup}
              onChange={(e) => setCreateBackup(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            Create safety backup branch
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 md:pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStash}
              onChange={(e) => setAutoStash(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            Auto-stash uncommitted edits
          </label>
        </div>

        <CodeBlock
          title="Termux Safe Rebase & Push Script"
          subtitle="Patches bare onrender.com URL, fetches upstream PRs, rebases cleanly, and pushes via fast-forward"
          filename="rebase-and-fix.sh"
          code={rebaseScript}
        />
      </section>

      {/* Feed Broken Pipe Fix */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              02. /api/public/feed.json Broken Pipe Elimination
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Eliminates EPIPE/BrokenPipeError caused by unbounded payloads, slow cold starts, and missing CDN headers.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit overflow-x-auto">
            {(
              [
                ['node', 'Node.js'],
                ['python', 'FastAPI'],
                ['vercel', 'Vercel Proxy'],
                ['sql', 'SQL Index'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFeedTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  feedTab === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <CodeBlock
          title={feedCodeConfig.title}
          subtitle={feedCodeConfig.subtitle}
          filename={feedCodeConfig.filename}
          code={feedCodeConfig.code}
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          03. Hardened Autopilot Keep-Alive Workflow
        </h2>
        <CodeBlock
          title=".github/workflows/autopilot-keepalive.yml"
          subtitle="Runs every 10 minutes with concurrency protection, timeout, and retry against /health"
          filename="autopilot-keepalive.yml"
          code={keepaliveYaml}
        />
      </section>
    </div>
  );
}
