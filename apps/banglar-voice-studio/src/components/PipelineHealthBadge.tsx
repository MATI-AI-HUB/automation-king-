import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';

interface PipelineHealth {
  ok: boolean;
  articles24h: number;
  activeLocks: number;
  lastBroadcastStatus: string;
  lastBroadcastSlot: string | null;
}

export function PipelineHealthBadge() {
  const [health, setHealth] = useState<PipelineHealth | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/health/pipeline')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setHealth(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!health) return null;

  return (
    <div
      className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-[#0B0F19] px-3 py-1 text-[11px] font-medium text-[#F8FAFC]"
      title="Live 14-min ingest & HQ Studio broadcast pipeline health"
    >
      <Activity
        className={`h-3.5 w-3.5 ${health.ok ? 'text-emerald-400' : 'text-amber-400'}`}
        aria-hidden="true"
      />
      <span>{health.articles24h} articles/24h</span>
      <span className="text-slate-500">·</span>
      <span>{health.lastBroadcastStatus}</span>
    </div>
  );
}
