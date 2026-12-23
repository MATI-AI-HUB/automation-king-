import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ImageOff,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { formatBst } from '../data/blueprints.ts';
import { getCopy } from '../i18n.ts';
import type { FeedArticleQa, FeedInspectResult, Lang } from '../types.ts';

interface FeedQaViewProps {
  feedUrl: string;
  lang: Lang;
  onInspectFeed: () => void;
  inspecting: boolean;
  result: FeedInspectResult | null;
  error: string | null;
}

type QaFilter = 'all' | 'issues' | 'broken' | 'timestamp';

function ArticleImageCell({
  item,
  onClientBroken,
}: {
  item: FeedArticleQa;
  onClientBroken: (id: string) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  if (!item.imageUrl || item.imageState === 'missing' || item.imageState === 'base64' || item.imageState === 'broken' || imgFailed) {
    const label =
      item.imageState === 'base64'
        ? 'Base64'
        : item.imageState === 'missing'
          ? 'No photo'
          : 'Broken';
    return (
      <div className="w-28 h-20 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex flex-col items-center justify-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        <ImageOff className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span>{label}</span>
      </div>
    );
  }

  return (
    <img
      src={item.imageUrl}
      alt={item.title || 'Article thumbnail'}
      referrerPolicy="no-referrer"
      onError={() => {
        setImgFailed(true);
        onClientBroken(item.id);
      }}
      className="w-28 h-20 rounded-md object-cover border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 shrink-0"
    />
  );
}

export function FeedQaView({
  feedUrl,
  lang,
  onInspectFeed,
  inspecting,
  result,
  error,
}: FeedQaViewProps) {
  const t = getCopy(lang).feedqa;
  const [filter, setFilter] = useState<QaFilter>('all');
  const [clientBrokenIds, setClientBrokenIds] = useState<Set<string>>(() => new Set());

  function markClientBroken(id: string) {
    setClientBrokenIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  const filteredItems = useMemo(() => {
    const list = result?.items || [];
    return list.filter((item) => {
      const hasClientBroken = clientBrokenIds.has(item.id);
      const hasImgIssue =
        hasClientBroken ||
        item.imageState === 'broken' ||
        item.imageState === 'missing' ||
        item.imageState === 'base64';
      const hasTimeIssue = item.timestampState !== 'ok';
      const hasAnyIssue = item.issues.length > 0 || hasClientBroken;

      if (filter === 'issues') return hasAnyIssue;
      if (filter === 'broken') return hasImgIssue;
      if (filter === 'timestamp') return hasTimeIssue;
      return true;
    });
  }, [result, filter, clientBrokenIds]);

  const effectiveBrokenCount = useMemo(() => {
    if (!result) return 0;
    const extra = Array.from(clientBrokenIds).filter((id) => {
      const row = result.items.find((i) => i.id === id);
      return row && row.imageState === 'ok';
    }).length;
    return result.summary.missingImageCount + result.summary.brokenImageCount + result.summary.base64ImageCount + extra;
  }, [result, clientBrokenIds]);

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
          <div className="mt-1.5 text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
            {feedUrl}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setClientBrokenIds(new Set());
            onInspectFeed();
          }}
          disabled={inspecting}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${inspecting ? 'animate-spin' : ''}`} aria-hidden="true" />
          {inspecting ? t.inspecting : t.inspectBtn}
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      {result && !result.ok && result.error && (
        <div className="px-4 py-3 rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-sm text-amber-800 dark:text-amber-300">
          {result.error}
        </div>
      )}

      {result &&
        result.ok &&
        (result.summary.localhostLeakCount > 0 ||
          result.summary.refusalCount > 0 ||
          result.summary.hasVideoMetadataCount === 0) && (
          <div className="px-4 py-3 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/25 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Production feed alerts:
            </span>
            {result.summary.localhostLeakCount > 0 && (
              <span className="font-mono tabular-nums">
                {result.summary.localhostLeakCount} items leak localhost URLs
              </span>
            )}
            {result.summary.refusalCount > 0 && (
              <span className="font-mono tabular-nums">
                {result.summary.refusalCount} refusal / no-news headlines published
              </span>
            )}
            {result.summary.hasVideoMetadataCount === 0 && (
              <span>No video_status or youtube_video_id fields exposed</span>
            )}
          </div>
        )}

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.total}</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {result ? result.summary.totalItems : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {result ? `${(result.payloadBytes / 1024).toFixed(1)} KB · ${result.latencyMs} ms` : 'Awaiting run'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.healthy}</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {result ? result.summary.healthyItems : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {result ? `s-maxage: ${result.cacheOk ? 'OK' : 'Missing'} · ETag: ${result.hasETag ? 'OK' : 'Missing'}` : 'Cache headers checked'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.imageIssues}</div>
          <div
            className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
              effectiveBrokenCount > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {result ? effectiveBrokenCount : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {result ? `${result.summary.checkedImageCount} verified live` : 'HEAD / GET image probe'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.timeIssues}</div>
          <div
            className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
              result && result.summary.missingTimestampCount > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {result ? result.summary.missingTimestampCount : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Asia/Dhaka BST checked
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit">
        {(
          [
            ['all', t.filters.all],
            ['issues', t.filters.issues],
            ['broken', t.filters.broken],
            ['timestamp', t.filters.timestamp],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Article Preview Feed */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        {inspecting && !result && (
          <div className="p-6 space-y-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        )}
        {!inspecting && !result && (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.empty}
          </div>
        )}
        {result && filteredItems.length === 0 && (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.noMatches}
          </div>
        )}
        {filteredItems.map((item) => {
          const clientBroken = clientBrokenIds.has(item.id);
          const allIssues = clientBroken
            ? Array.from(new Set([...item.issues, 'broken_image']))
            : item.issues;
          const isHealthy = allIssues.length === 0;

          return (
            <article key={`${item.id}-${item.index}`} className="p-4 flex flex-col sm:flex-row gap-4">
              <ArticleImageCell item={item} onClientBroken={markClientBroken} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">#{item.index}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.sourceType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {item.timestampState === 'ok' && item.publishedAt
                      ? `${formatBst(item.publishedAt)} BST`
                      : item.timestampState === 'invalid'
                        ? 'Invalid timestamp'
                        : 'Missing timestamp'}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {item.title || '(Empty headline)'}
                </h3>

                {item.summary && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {item.summary}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {isHealthy ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        QA Passed
                      </span>
                    ) : (
                      allIssues.map((code) => (
                        <span
                          key={code}
                          className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium"
                        >
                          {code === 'broken_image' || code === 'missing_image' ? (
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          )}
                          {code.replace(/_/g, ' ')}
                        </span>
                      ))
                    )}
                    {item.imageStatus !== null && (
                      <span className="font-mono tabular-nums text-slate-400">
                        img HTTP {item.imageStatus}
                      </span>
                    )}
                  </div>

                  {item.articleUrl && (
                    <a
                      href={item.articleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      {t.openArticle}
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
