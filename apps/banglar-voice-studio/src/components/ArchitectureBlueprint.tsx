import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { OPS_OPPORTUNITIES, PIPELINE_STAGES } from '../data/newsroomData';

export function ArchitectureBlueprint() {
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const [expandedRank, setExpandedRank] = useState<number | null>(1);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const stage = PIPELINE_STAGES[activeStageIdx];

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-8">
      {/* Architecture Summary Banner (2px structural rule) */}
      <section className="border-t-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-surface)] pt-6">
        <div className="flex flex-col justify-between gap-4 border-b border-[var(--nyt-border)] pb-4 md:flex-row md:items-end">
          <div>
            <h1 className="font-editorial text-2xl font-bold tracking-tight text-[var(--nyt-ink-primary)]">
              Broadcast Pipeline &amp; QC Architecture
            </h1>
            <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
              Four-module autonomous production architecture and pre-publish verification contract
              for banglarvoice24news.com.
            </p>
          </div>
          <span className="font-mono-code text-xs font-medium text-[var(--nyt-editorial-blue-ink)]">
            4 Modules · 8 QC Gates · SQLite Memory
          </span>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-4">
            <p className="text-xs font-semibold text-[var(--nyt-editorial-blue-ink)]">
              Verified Pipeline
            </p>
            <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
              Browser-free HTTPS retrieval, 72-hour episodic deduplication, and SQLite semantic
              entity normalization ensure repeatable editorial integrity.
            </p>
          </div>

          <div className="border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-4">
            <p className="text-xs font-semibold text-[var(--nyt-signal-red-ink)]">
              Zero Copyright Risk
            </p>
            <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
              7-tier visual fallback inspects EXIF, C2PA provenance, and 64-bit perceptual hashes
              while attaching mandatory screen labels and TASL credits.
            </p>
          </div>

          <div className="border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-4">
            <p className="text-xs font-semibold text-[var(--nyt-ink-primary)]">
              149 WPM Broadcast Pacing
            </p>
            <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
              Inverted-pyramid scripts stay locked to 40–45 seconds with spoken-word normalization
              and 3-layer H.264/AAC FFmpeg rendering.
            </p>
          </div>
        </div>
      </section>

      {/* 4-Stage Pipeline Specification */}
      <section className="space-y-4 border-t-2 border-[var(--nyt-border-strong)] pt-6">
        <div>
          <h2 className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
            01. Autonomous Decision &amp; Render Stages
          </h2>
          <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
            Idempotent worker stages separating retrieval, spoken-Bangla normalization, visual
            forensics, and pre-publish QC validation.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-5">
            {PIPELINE_STAGES.map((item, idx) => (
              <button
                key={item.step}
                type="button"
                onClick={() => setActiveStageIdx(idx)}
                aria-pressed={activeStageIdx === idx}
                className={`w-full border p-4 text-left transition-colors ${
                  activeStageIdx === idx
                    ? 'border-[var(--nyt-border-strong)] bg-[var(--nyt-well)]'
                    : 'border-[var(--nyt-border)] bg-[var(--nyt-surface)] hover:border-[var(--nyt-border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono-code font-semibold text-[var(--nyt-editorial-blue-ink)] tabular-nums">
                    Stage {item.step}
                  </span>
                  <span className="text-[var(--nyt-ink-secondary)]">{item.owner}</span>
                </div>
                <p className="mt-2 text-sm font-semibold text-[var(--nyt-ink-primary)]">
                  {item.title}
                </p>
              </button>
            ))}
          </div>

          <div className="flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-6 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nyt-border)] pb-4">
                <h3 className="font-editorial text-lg font-bold text-[var(--nyt-ink-primary)]">
                  {stage.step}. {stage.title}
                </h3>
                <span className="text-xs font-semibold text-[var(--nyt-editorial-blue-ink)]">
                  {stage.owner}
                </span>
              </div>

              <p className="editorial-prose text-sm text-[var(--nyt-ink-primary)]">
                {stage.summary}
              </p>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--nyt-ink-secondary)]">
                  Enforced QC Guardrails
                </p>
                <ul className="editorial-prose space-y-2 text-sm text-[var(--nyt-ink-primary)]">
                  {stage.guardrails.map((rule, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="font-mono-code text-xs text-[var(--nyt-editorial-blue-ink)]"
                      >
                        —
                      </span>
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-6 overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-well)]">
              <div className="flex items-center justify-between border-b border-[var(--nyt-border)] px-4 py-2">
                <span className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
                  {stage.codeLabel}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(stage.step, stage.codeSnippet)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 px-2 text-xs font-medium text-[var(--nyt-ink-primary)] hover:text-[var(--nyt-editorial-blue-ink)]"
                >
                  {copiedKey === stage.step ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <pre
                tabIndex={0}
                aria-label="Pipeline stage code snippet"
                className="font-mono-code overflow-x-auto p-4 text-xs leading-relaxed text-[var(--nyt-ink-primary)]"
              >
                <code>{stage.codeSnippet}</code>
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* Ranked AI Ops & Automation Matrix */}
      <section className="space-y-4 border-t-2 border-[var(--nyt-border-strong)] pt-6">
        <div>
          <h2 className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
            02. Production Safeguards &amp; Automation Matrix
          </h2>
          <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
            Core deterministic controls preventing TTS mispronunciation, duplicate broadcasts,
            and copyright risks across 24/7 operation.
          </p>
        </div>

        <div className="divide-y divide-[var(--nyt-border)] border border-[var(--nyt-border)] bg-[var(--nyt-surface)]">
          {OPS_OPPORTUNITIES.map((op) => {
            const isOpen = expandedRank === op.rank;
            return (
              <div key={op.rank}>
                <button
                  type="button"
                  onClick={() => setExpandedRank(isOpen ? null : op.rank)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left transition-colors hover:bg-[var(--nyt-well)]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-mono-code font-semibold text-[var(--nyt-editorial-blue-ink)] tabular-nums">
                        #{op.rank}
                      </span>
                      <span>Impact: {op.impact}</span>
                      <span aria-hidden="true">·</span>
                      <span>Ease: {op.ease}</span>
                      <span aria-hidden="true">·</span>
                      <span>Risk: {op.risk}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[var(--nyt-ink-primary)]">
                        {op.timeSaved}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-[var(--nyt-ink-primary)] sm:text-base">
                      {op.title}
                    </p>
                  </div>

                  <span className="shrink-0 text-[var(--nyt-ink-secondary)]">
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </span>
                </button>

                {isOpen && (
                  <div className="grid grid-cols-1 gap-4 border-t border-[var(--nyt-border)] bg-[var(--nyt-well)] px-6 py-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">ROI &amp; Outcome</p>
                      <p className="mt-1 leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {op.roi}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">
                        Runtime Modules
                      </p>
                      <p className="mt-1 leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {op.toolsNeeded} · {op.mcpApps.join(', ')}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">
                        Failure Mode
                      </p>
                      <p className="mt-1 leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {op.whatCouldGoWrong}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">
                        Editorial Review
                      </p>
                      <p className="mt-1 leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {op.humanReview}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">Verification</p>
                      <p className="font-mono-code mt-1 leading-relaxed text-[var(--nyt-editorial-blue-ink)]">
                        {op.easiestTest}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[var(--nyt-ink-primary)]">Integration</p>
                      <p className="mt-1 leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {op.setupSteps}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
