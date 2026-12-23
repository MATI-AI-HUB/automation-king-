import { useState } from 'react';
import { Clock, Database, Plus, RefreshCw, Trash2 } from 'lucide-react';

export interface MemorySnapshot {
  episodic: Array<{
    id: string;
    dedup_hash: string;
    topic_normalized: string;
    headline_bn: string;
    cadence_type: string;
    published_at_utc: number;
  }>;
  semanticEntities: Array<{
    entity_key: string;
    canonical_bn: string;
    phonetic_bn: string;
    category: string;
    updated_at_utc: number;
  }>;
  visualPhash: Array<{
    id: number;
    phash_hex: string;
    source_url: string;
    source_platform: string;
    tasl_credit: string;
    used_at_utc: number;
  }>;
}

export interface SchedulerStatus {
  autopilotEnabled: boolean;
  lastArticleRunUtc: number;
  nextArticleAtUtc: number;
  lastVideoSlotBdt: string;
  currentBdtClock: string;
  nextPeakVideoSlotBdt: string;
  dailyPeakVideoSlots: string[];
  logs: Array<{
    id: number;
    slot_bdt: string;
    cadence_type: string;
    status: string;
    detail: string;
    created_at_utc: number;
  }>;
}

interface AgentMemoryDeskProps {
  memory: MemorySnapshot;
  scheduler: SchedulerStatus | null;
  onRefresh: () => Promise<void>;
}

export function AgentMemoryDesk({
  memory,
  scheduler,
  onRefresh,
}: AgentMemoryDeskProps) {
  const [entityKey, setEntityKey] = useState('');
  const [canonicalBn, setCanonicalBn] = useState('');
  const [phoneticBn, setPhoneticBn] = useState('');
  const [category] = useState('Organization');
  const [savingEntity, setSavingEntity] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [entityError, setEntityError] = useState<string | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [togglingAutopilot, setTogglingAutopilot] = useState(false);

  const handleAddEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entityKey.trim() || !canonicalBn.trim() || !phoneticBn.trim()) {
      setEntityError('All three fields (Term, Canonical Bangla, Phonetic Bangla) are required.');
      return;
    }
    setSavingEntity(true);
    setEntityError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/memory/entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityKey, canonicalBn, phoneticBn, category }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to save entity');
      }
      setEntityKey('');
      setCanonicalBn('');
      setPhoneticBn('');
      await onRefresh();
    } catch (err) {
      setEntityError(err instanceof Error ? err.message : 'Failed to save entity');
    } finally {
      setSavingEntity(false);
    }
  };

  const handleDeleteEntity = async (key: string) => {
    setDeletingKey(key);
    setEntityError(null);
    try {
      const res = await fetch(`https://banglar-voice-api.onrender.com/api/memory/entities/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to delete entity');
      }
      await onRefresh();
    } catch (err) {
      setEntityError(err instanceof Error ? err.message : 'Failed to delete entity');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleToggleAutopilot = async () => {
    if (!scheduler) return;
    setTogglingAutopilot(true);
    setSchedulerError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/scheduler/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !scheduler.autopilotEnabled }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Autopilot toggle failed (HTTP ${res.status})`);
      }
      await onRefresh();
    } catch (err) {
      setSchedulerError(err instanceof Error ? err.message : 'Autopilot toggle failed');
    } finally {
      setTogglingAutopilot(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-t-2 border-[var(--nyt-border-strong)] pt-6 pb-4 border-b border-b-[var(--nyt-border)]">
        <div>
          <h1 className="font-editorial text-2xl font-bold text-[var(--nyt-ink-primary)]">
            Persistent Agent Memory &amp; 24/7 Scheduler
          </h1>
          <p className="editorial-prose mt-2 text-sm text-[var(--nyt-ink-primary)]">
            SQLite-backed 72h episodic deduplication, semantic Bengali spelling glossary,
            64-bit pHash visual memory, and Bangladesh Time (+06:00) cadence scheduler.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onRefresh()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] px-4 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 transition-colors hover:bg-[var(--nyt-well)]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh State</span>
        </button>
      </div>

      {/* Scheduler Control Card */}
      {scheduler && (
        <section className="border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--nyt-border)] pb-4">
            <div className="flex items-center gap-4">
              <Clock className="h-5 w-5 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
              <div>
                <h2 className="font-editorial text-base font-bold text-[var(--nyt-ink-primary)]">
                  14-Minute Article &amp; 10 Daily Peak-Hour Video Scheduler (BDT +06:00)
                </h2>
                <p className="font-mono-code text-xs text-[var(--nyt-ink-secondary)]">
                  Current BDT: {scheduler.currentBdtClock} · Next Peak Video Slot:{' '}
                  {scheduler.nextPeakVideoSlotBdt} BDT
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleAutopilot}
              disabled={togglingAutopilot}
              className={`min-h-[40px] rounded-sm px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 ${
                scheduler.autopilotEnabled
                  ? 'bg-[var(--nyt-signal-red)]'
                  : 'bg-[var(--nyt-editorial-blue)]'
              }`}
            >
              {scheduler.autopilotEnabled
                ? 'Pause 24/7 Auto-Pilot'
                : 'Enable 24/7 Auto-Pilot'}
            </button>
          </div>

          {schedulerError && (
            <p role="alert" className="mt-3 text-xs font-semibold text-[var(--nyt-signal-red-ink)]">
              {schedulerError}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-[var(--nyt-ink-secondary)]">
              Daily Video Slots (BDT):
            </span>
            {scheduler.dailyPeakVideoSlots.map((slot) => (
              <span
                key={slot}
                className={`font-mono-code border px-2 py-1 tabular-nums ${
                  slot === scheduler.nextPeakVideoSlotBdt
                    ? 'border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] font-semibold text-[var(--nyt-ink-primary)]'
                    : 'border-[var(--nyt-border)] text-[var(--nyt-ink-secondary)]'
                }`}
              >
                {slot}
              </span>
            ))}
          </div>

          {scheduler.logs.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-[var(--nyt-border)] pt-4">
              <p className="text-xs font-semibold text-[var(--nyt-ink-primary)]">
                Recent Execution Logs
              </p>
              <div
                tabIndex={0}
                aria-label="Recent execution logs"
                className="max-h-36 space-y-1 overflow-y-auto font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]"
              >
                {scheduler.logs.map((log) => (
                  <div key={log.id}>
                    [{log.slot_bdt}] {log.cadence_type} · {log.status} · {log.detail}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Semantic Entity Memory */}
        <section className="space-y-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-6 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-[var(--nyt-border)] pb-3">
            <Database className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            <h2 className="font-editorial text-base font-bold text-[var(--nyt-ink-primary)]">
              Semantic Entity Memory ({memory.semanticEntities.length})
            </h2>
          </div>

          <form onSubmit={handleAddEntity} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input
              type="text"
              aria-label="Entity Term"
              placeholder="Term (e.g. ADB)"
              value={entityKey}
              onChange={(e) => setEntityKey(e.target.value)}
              className="min-h-[44px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)] focus:border-[var(--nyt-border-strong)] focus:outline-none"
            />
            <input
              type="text"
              aria-label="Canonical Bangla"
              placeholder="Canonical Bangla"
              value={canonicalBn}
              onChange={(e) => setCanonicalBn(e.target.value)}
              className="font-bangla min-h-[44px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)] focus:border-[var(--nyt-border-strong)] focus:outline-none"
            />
            <input
              type="text"
              aria-label="TTS Phonetic Bangla"
              placeholder="TTS Phonetic Bangla"
              value={phoneticBn}
              onChange={(e) => setPhoneticBn(e.target.value)}
              className="font-bangla min-h-[44px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)] focus:border-[var(--nyt-border-strong)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={savingEntity}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Entity</span>
            </button>
          </form>

          {entityError && (
            <p role="alert" className="text-xs font-medium text-[var(--nyt-signal-red-ink)]">
              {entityError}
            </p>
          )}

          <div
            tabIndex={0}
            aria-label="Semantic entity glossary list"
            className="max-h-72 overflow-y-auto border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
          >
            {memory.semanticEntities.map((ent) => (
              <div
                key={ent.entity_key}
                className="nyt-rule-dotted flex items-center justify-between gap-4 px-4 py-2 text-xs last:border-b-0"
              >
                <div className="min-w-0">
                  <span className="font-mono-code font-semibold text-[var(--nyt-editorial-blue-ink)]">
                    {ent.entity_key}
                  </span>
                  <span className="mx-2 text-[var(--nyt-ink-secondary)]">→</span>
                  <span className="font-bangla text-[var(--nyt-ink-primary)]">{ent.canonical_bn}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-bangla text-[var(--nyt-ink-secondary)]">
                    TTS: {ent.phonetic_bn}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteEntity(ent.entity_key)}
                    disabled={deletingKey === ent.entity_key}
                    aria-label={`Delete entity ${ent.entity_key}`}
                    className="inline-flex h-9 w-9 items-center justify-center text-[var(--nyt-ink-secondary)] transition-colors hover:text-[var(--nyt-signal-red-ink)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Episodic 72h & Visual pHash Memory */}
        <section className="space-y-6 lg:col-span-6">
          <div className="space-y-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-6">
            <h2 className="font-editorial border-b border-[var(--nyt-border)] pb-3 text-base font-bold text-[var(--nyt-ink-primary)]">
              72-Hour Episodic Memory ({memory.episodic.length})
            </h2>
            {memory.episodic.length === 0 ? (
              <p className="text-xs text-[var(--nyt-ink-secondary)]">
                No stories published in the last 72h window yet.
              </p>
            ) : (
              <div
                tabIndex={0}
                aria-label="72-hour episodic memory records"
                className="max-h-48 overflow-y-auto border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
              >
                {memory.episodic.map((ep) => (
                  <div key={ep.id} className="nyt-rule-dotted px-4 py-2 text-xs last:border-b-0">
                    <p className="font-bangla font-semibold text-[var(--nyt-ink-primary)]">
                      {ep.headline_bn}
                    </p>
                    <p className="font-mono-code mt-1 text-[11px] text-[var(--nyt-ink-secondary)]">
                      SHA256: {ep.dedup_hash.slice(0, 16)}... · {ep.cadence_type}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-4 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-6">
            <h2 className="font-editorial border-b border-[var(--nyt-border)] pb-3 text-base font-bold text-[var(--nyt-ink-primary)]">
              Visual Deduplication Memory · 64-bit pHash ({memory.visualPhash.length})
            </h2>
            {memory.visualPhash.length === 0 ? (
              <p className="text-xs text-[var(--nyt-ink-secondary)]">
                No visual perceptual hashes stored yet.
              </p>
            ) : (
              <div
                tabIndex={0}
                aria-label="Visual perceptual hash records"
                className="max-h-48 overflow-y-auto border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
              >
                {memory.visualPhash.map((vp) => (
                  <div key={vp.id} className="nyt-rule-dotted px-4 py-2 text-xs last:border-b-0">
                    <p className="font-mono-code font-semibold text-[var(--nyt-editorial-blue-ink)]">
                      pHash: {vp.phash_hex} · {vp.source_platform}
                    </p>
                    <p className="mt-1 text-[var(--nyt-ink-secondary)]">{vp.tasl_credit}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
