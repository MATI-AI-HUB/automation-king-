import { useMemo, useState } from 'react';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { CodeBlock } from './CodeBlock.tsx';
import {
  AI_CASCADE_TIERS,
  EPAPER_SUNSET_YAML,
  REPORTER_GATE_SQL,
} from '../data/blueprints.ts';

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function ArchitectureView() {
  const [title, setTitle] = useState('Dhaka Metro Rail announces extended evening schedule for commuters');
  const [body, setBody] = useState(
    'Passengers travelling between Uttara North and Motijheel will benefit from extended evening headways starting next week. Transit authorities confirmed that additional train sets will operate during peak return hours to ease congestion across major interchange stations. The updated timetable also syncs with feeder bus services operating near Farmgate, Shahbagh, and Karwan Bazar. Commuters using rapid transit cards can verify revised departure intervals inside the official schedule board before boarding.',
  );
  const [imageUrl, setImageUrl] = useState('https://images.pexels.com/photos/1571460/pexels-photo-1571460.jpeg');
  const [sourceType, setSourceType] = useState<'auto_ai' | 'reporter'>('auto_ai');
  const [verifiedBy, setVerifiedBy] = useState('');
  const [hasTimestamp, setHasTimestamp] = useState(true);

  const evaluation = useMemo(() => {
    const words = countWords(body);
    const titleLen = title.trim().length;
    const imageValid = /^https:\/\/.+\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(imageUrl.trim()) || /^https:\/\/images\.(pexels|pixabay)\.com\//i.test(imageUrl.trim());
    const hasVerifier = verifiedBy.trim().length >= 6;
    const isTruncated = /\{["']|```|\[object Object\]|TBD|lorem ipsum/i.test(body);

    const checks = [
      {
        label: 'Headline length >= 25 characters',
        pass: titleLen >= 25,
        detail: `${titleLen} chars`,
      },
      {
        label: 'Article body >= 250 words (complete journalism threshold)',
        pass: words >= 250,
        detail: `${words} words`,
      },
      {
        label: 'No truncated JSON, code fences, or placeholder tokens',
        pass: !isTruncated,
        detail: isTruncated ? 'Artifact detected' : 'Clean prose',
      },
      {
        label: 'Valid external HTTPS image URL (non-base64)',
        pass: imageValid,
        detail: imageValid ? 'HTTPS image URL' : 'Missing or non-image URL',
      },
      {
        label: 'published_at timestamp set (UTC ISO 8601)',
        pass: hasTimestamp,
        detail: hasTimestamp ? 'Set (Asia/Dhaka rendered)' : 'Missing timestamp',
      },
    ];

    const reporterBlocked = sourceType === 'reporter' && !hasVerifier;
    if (sourceType === 'reporter') {
      checks.push({
        label: 'Human Editor Verification (required for Reporter App)',
        pass: hasVerifier,
        detail: hasVerifier ? `Verified by ${verifiedBy.trim()}` : 'Missing verified_by UUID',
      });
    }

    const allPass = checks.every((c) => c.pass);
    const decision = reporterBlocked
      ? 'blocked_reporter'
      : allPass
        ? 'published'
        : 'quarantined';

    return { checks, decision, words };
  }, [title, body, imageUrl, sourceType, verifiedBy, hasTimestamp]);

  const sampleBst = new Intl.DateTimeFormat('bn-BD', {
    timeZone: 'Asia/Dhaka',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Newsroom Pipelines & Verification Gates
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Test the Atomic Publish Gate that prevents incomplete articles, verify the human-editor rule for the Reporter App, and review the 5-tier AI cascade, YouTube Shorts quotas, and ePaper Sunset workflow.
        </p>
      </div>

      {/* Interactive Atomic Publish Gate Simulator */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          01. Interactive Atomic Publish Gate Validator
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm">Draft Payload</span>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() => setSourceType('auto_ai')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceType === 'auto_ai'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  auto_ai
                </button>
                <button
                  type="button"
                  onClick={() => setSourceType('reporter')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceType === 'reporter'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  reporter
                </button>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="font-medium text-slate-700 dark:text-slate-300">Headline</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Article Body ({evaluation.words} words)
              </span>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="font-medium text-slate-700 dark:text-slate-300">Photo URL (External HTTPS)</span>
              <input
                type="text"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <label className="block space-y-1.5">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  verified_by (Editor UUID)
                </span>
                <input
                  type="text"
                  value={verifiedBy}
                  onChange={(e) => setVerifiedBy(e.target.value)}
                  placeholder="Required for reporter source"
                  className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </label>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 sm:pt-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasTimestamp}
                  onChange={(e) => setHasTimestamp(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                Include UTC published_at timestamp
              </label>
            </div>
          </div>

          <div className="lg:col-span-5 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Gate Decision</div>
                <div className="mt-1.5 flex items-center gap-2 text-base font-semibold">
                  {evaluation.decision === 'published' && (
                    <span className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                      Promote to published
                    </span>
                  )}
                  {evaluation.decision === 'quarantined' && (
                    <span className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-400">
                      <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                      Hold in quarantined
                    </span>
                  )}
                  {evaluation.decision === 'blocked_reporter' && (
                    <span className="inline-flex items-center gap-2 text-red-700 dark:text-red-400">
                      <XCircle className="w-5 h-5" aria-hidden="true" />
                      Blocked by DB trigger
                    </span>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                {evaluation.checks.map((check) => (
                  <div key={check.label} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <span className="text-slate-700 dark:text-slate-300 leading-relaxed">{check.label}</span>
                    <span
                      className={`font-mono tabular-nums whitespace-nowrap shrink-0 ${
                        check.pass
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {check.pass ? 'PASS' : 'FAIL'} · {check.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <div>
                Website <span className="font-mono">Asia/Dhaka</span> format preview:
              </div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                {sampleBst} (BST)
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5-Tier Free AI Cascade */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          02. 5-Tier Free AI Cascade
        </h2>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3">Tier</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Secret Name</th>
                  <th className="px-4 py-3 text-right">Timeout</th>
                  <th className="px-4 py-3">Fallback Trigger</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {AI_CASCADE_TIERS.map((tier) => (
                  <tr key={tier.tier} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      0{tier.tier}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                      {tier.provider}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                      {tier.envKey}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {tier.timeoutSec}s
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                      {tier.fallbackTrigger}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* SQL Trigger + ePaper Workflow */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <CodeBlock
          title="Human-Verified Reporter Gate (Supabase SQL)"
          subtitle="Blocks reporter publish without verified_by + blocks any publish missing image_url"
          filename="002_reporter_verification_gate.sql"
          code={REPORTER_GATE_SQL}
        />
        <CodeBlock
          title="ePaper Sunset Workflow (18:00 BST / 12:00 UTC)"
          subtitle="Offloads WebP/PDF generation from Render 512 MB RAM onto GitHub Actions"
          filename="epaper-sunset.yml"
          code={EPAPER_SUNSET_YAML}
        />
      </section>
    </div>
  );
}
