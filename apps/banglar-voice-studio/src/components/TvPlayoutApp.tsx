import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Play,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import type { KillSwitchKey, TvPlayoutItem } from '../../server/types';

interface TvPlayoutAppProps {
  killSwitches: Partial<Record<KillSwitchKey, boolean>>;
  onRefresh: () => Promise<void>;
}

const TV_API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || 'https://banglar-voice-api.onrender.com').replace(/\/+$/, '');

export function TvPlayoutApp({ killSwitches, onRefresh }: TvPlayoutAppProps) {
  const [items, setItems] = useState<TvPlayoutItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dpadFocusZone, setDpadFocusZone] = useState<'queue' | 'play' | 'refresh'>('queue');
  const [isAiring, setIsAiring] = useState(true);
  const [motionKey, setMotionKey] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const loadPlayout = useCallback(async () => {
    try {
      const res = await fetch(`${TV_API_BASE}/api/tv/playout`);
      if (res.ok) {
        const data = await res.json();
        setItems(data.items ?? []);
      }
    } catch {
      // Retain existing playout queue cleanly during transient network blips
    }
  }, []);

  useEffect(() => {
    loadPlayout();
    const timer = window.setInterval(loadPlayout, 30_000);
    return () => window.clearInterval(timer);
  }, [loadPlayout, killSwitches]);

  // Preload next slide image to eliminate black flashes/buffering on 10-foot TV transitions.
  useEffect(() => {
    if (items.length < 2) return;
    const nextItem = items[(activeIndex + 1) % items.length];
    if (!nextItem?.imageUrl) return;
    const preload = new Image();
    preload.referrerPolicy = 'no-referrer';
    preload.src = nextItem.imageUrl;
  }, [items, activeIndex]);

  const activeItem = items[activeIndex] ?? null;

  const handleSelectSlot = useCallback((idx: number) => {
    setActiveIndex(idx);
    setMotionKey((k) => k + 1);
  }, []);

  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (items.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setDpadFocusZone('queue');
        handleSelectSlot((activeIndex + 1) % items.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setDpadFocusZone('queue');
        handleSelectSlot((activeIndex - 1 + items.length) % items.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setDpadFocusZone((z) => (z === 'queue' ? 'play' : 'refresh'));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setDpadFocusZone((z) => (z === 'refresh' ? 'play' : 'queue'));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (dpadFocusZone === 'play') {
          if (activeItem?.policyResult.allowed) {
            setIsAiring((prev) => !prev);
          }
        } else if (dpadFocusZone === 'refresh') {
          loadPlayout();
          onRefresh();
        } else {
          setMotionKey((k) => k + 1);
        }
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [items.length, activeIndex, dpadFocusZone, activeItem, handleSelectSlot, loadPlayout, onRefresh]);

  const emergencyFrozen = Boolean(killSwitches.emergency_broadcast_freeze);
  const breakingActive = Boolean(killSwitches.tv_breaking_banner_override);
  const isLiveNow = Boolean(activeItem?.isLiveNow && !emergencyFrozen && activeItem?.youtubeLiveVideoId);
  const accentHex =
    isLiveNow || breakingActive || activeItem?.accentColor === '#D9232E' ? '#D9232E' : '#D4AF37';

  return (
    <div
      data-surface="tv"
      tabIndex={0}
      aria-label="Smart TV 10-foot broadcast playout deck. Use ArrowUp, ArrowDown, ArrowLeft, ArrowRight, and Enter to navigate."
      className="space-y-6 border border-[#283142] bg-[#0A0F1A] p-4 text-[#F4F4F4] focus:outline-none sm:p-6"
    >
      {/* Broadcast Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#283142] pb-4">
        <div className="flex items-center gap-3">
          <Tv className="h-5 w-5 text-[#D4AF37]" aria-hidden="true" />
          <div>
            <h1 className="font-editorial text-xl font-bold text-[#F4F4F4]">
              বাংলার ভয়েস · 10-Foot Smart TV Broadcast Playout (1920×1080 Safe Zone)
            </h1>
            <p className="font-mono-code text-xs text-[#B8C0CC]">
              D-Pad: ArrowUp / ArrowDown / ArrowLeft / ArrowRight / Enter · 5% Title-Safe Overscan · Max 3 Text Elements
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectSlot((activeIndex - 1 + Math.max(1, items.length)) % Math.max(1, items.length))}
            aria-label="Prev channel item"
            className="inline-flex min-h-[44px] items-center gap-1 border border-[#283142] bg-[#121417] px-3 py-2 text-xs font-semibold text-[#F4F4F4] hover:border-[#D4AF37]"
          >
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectSlot((activeIndex + 1) % Math.max(1, items.length))}
            aria-label="Next channel item"
            className="inline-flex min-h-[44px] items-center gap-1 border border-[#283142] bg-[#121417] px-3 py-2 text-xs font-semibold text-[#F4F4F4] hover:border-[#D4AF37]"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
            <span>Next</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeItem?.policyResult.allowed) setIsAiring((v) => !v);
            }}
            disabled={!activeItem?.policyResult.allowed}
            className={`inline-flex min-h-[44px] items-center gap-2 border px-4 py-2 text-xs font-semibold transition-colors ${
              dpadFocusZone === 'play' ? 'tv-dpad-active border-[#D4AF37]' : 'border-[#283142]'
            } ${
              activeItem?.policyResult.allowed
                ? 'bg-[#D4AF37] text-[#0A0F1A]'
                : 'bg-[#121417] text-[#A8B3C2]'
            }`}
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>{isAiring && activeItem?.policyResult.allowed ? 'ON AIR' : 'PAUSED / BLOCKED'}</span>
          </button>
        </div>
      </div>

      {/* Main 10-Foot Stage + D-Pad Playout Rail */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* 16:9 TV Frame Stage with Strict 5% Title-Safe Overscan Zone */}
        <div className="xl:col-span-9">
          <div
            data-testid="tv-frame-stage"
            className="relative aspect-video w-full overflow-hidden border border-[#283142] bg-[#0A0F1A]"
          >
            {activeItem ? (
              <>
                {isLiveNow && activeItem.youtubeLiveVideoId ? (
                  <iframe
                    key={`live-${activeItem.youtubeLiveVideoId}`}
                    src={`https://www.youtube-nocookie.com/embed/${activeItem.youtubeLiveVideoId}?autoplay=1&rel=0&modestbranding=1`}
                    title={activeItem.headlineBn}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="absolute inset-0 h-full w-full border-0"
                  />
                ) : activeItem.imageUrl && !failedImages[activeItem.id] ? (
                  <img
                    key={`${activeItem.id}-${motionKey}`}
                    src={activeItem.imageUrl}
                    alt={activeItem.headlineBn}
                    width={1280}
                    height={720}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [activeItem.id]: true }))
                    }
                    className="nyt-photojournalism tv-motion-ease absolute inset-0 h-full w-full object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-br from-[#0A0F1A] via-[#10203A] to-[#08111F]"
                  />
                )}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-b from-[#0A0F1A]/35 via-[#0A0F1A]/30 to-[#0A0F1A]/95"
                />

                {/* 5% Title-Safe Overscan Boundary Container */}
                <div
                  data-testid="tv-safe-zone"
                  className="tv-safe-zone relative z-10 flex h-full w-full flex-col justify-between"
                >
                  {/* Top Safe-Zone Corner: Element #1 (Timecode / Channel Status) */}
                  <div className="flex items-center justify-between">
                    <div
                      data-testid="tv-text-element-1"
                      style={{ borderColor: accentHex }}
                      className="tv-motion-ease border-l-2 bg-[#121417]/90 px-4 py-2 font-mono-code text-xs font-semibold text-[#F4F4F4]"
                    >
                      {emergencyFrozen
                        ? 'EMERGENCY BROADCAST FREEZE · STATIC SLATE'
                        : isLiveNow
                          ? '🔴 LIVE NOW · YOUTUBE 16:9'
                          : breakingActive
                            ? 'LIVE BREAKING · 16:9 SAFE'
                            : activeItem.youtubeBroadcastStatus === 'ended_vod'
                              ? 'VOD ARCHIVE · YOUTUBE'
                              : `ON AIR · 00:${String(Math.round(activeItem.durationSec)).padStart(2, '0')} BDT`}
                    </div>
                  </div>

                  {/* Lower-Third Safe-Zone Band OR Policy Gate Block Overlay */}
                  {activeItem.policyResult.allowed && !emergencyFrozen ? (
                    <div
                      key={`hud-${activeItem.id}-${motionKey}`}
                      style={{ borderTopColor: accentHex }}
                      className="tv-motion-ease border border-[#283142] border-t-2 bg-[#121417]/92 p-5 sm:p-6"
                    >
                      {/* Text Element #2: Unified Micro-Label (Outlet + Mandatory Screen Label + Attribution) */}
                      <p
                        data-testid="tv-text-element-2"
                        style={{ color: accentHex === '#D9232E' ? '#FF6B7A' : accentHex }}
                        className="font-bangla text-xs font-bold sm:text-sm"
                      >
                        {activeItem.microLabelBn}
                      </p>

                      {/* Text Element #3: Single Broadcast Headline */}
                      <h2
                        data-testid="tv-text-element-3"
                        className="font-editorial mt-2 text-lg font-bold leading-snug text-[#F4F4F4] sm:text-2xl lg:text-3xl"
                      >
                        {activeItem.headlineBn}
                      </h2>
                    </div>
                  ) : (
                    <div
                      data-testid="tv-policy-blocked-overlay"
                      className="tv-motion-ease border-2 border-[#D9232E] bg-[#121417]/95 p-6"
                    >
                      <div className="flex items-center gap-3 text-[#D9232E]">
                        <ShieldAlert className="h-6 w-6 shrink-0" aria-hidden="true" />
                        <p className="font-editorial text-lg font-bold text-[#F4F4F4]">
                          AIRING BLOCKED BY POLICY GATE
                        </p>
                      </div>
                      <p className="font-bangla mt-2 text-sm text-[#B8C0CC]">
                        {activeItem.policyResult.violations[0] ??
                          'Mandatory license, TASL, screen label, or kill-switch violation.'}
                      </p>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="tv-safe-zone flex h-full items-center justify-center">
                <p className="font-mono-code text-sm text-[#B8C0CC]">Loading 16:9 Broadcast Queue...</p>
              </div>
            )}
          </div>
        </div>

        {/* Right: D-Pad Selectable Channel Playout Queue */}
        <aside
          aria-label="TV Playout Queue"
          className="space-y-3 border border-[#283142] bg-[#121417] p-4 xl:col-span-3"
        >
          <div className="flex items-center justify-between border-b border-[#283142] pb-2">
            <span className="text-xs font-bold text-[#F4F4F4]">Playout Queue ({items.length})</span>
            <Radio className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
          </div>

          <div
            tabIndex={0}
            aria-label="TV playout items"
            className="max-h-[480px] space-y-2 overflow-y-auto pr-1"
          >
            {items.map((item, idx) => {
              const selected = idx === activeIndex;
              const isBlocked = !item.policyResult.allowed || emergencyFrozen;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`tv-queue-item-${idx}`}
                  data-dpad-selected={selected ? 'true' : 'false'}
                  onClick={() => {
                    setDpadFocusZone('queue');
                    handleSelectSlot(idx);
                  }}
                  className={`tv-motion-ease w-full border p-3 text-left ${
                    selected
                      ? 'tv-dpad-active border-[#D4AF37] bg-[#0A0F1A]'
                      : 'border-[#283142] bg-[#121417] hover:border-[#B8C0CC]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-mono-code font-bold ${
                        isBlocked ? 'text-[#FF6B7A]' : 'text-[#D4AF37]'
                      }`}
                    >
                      {isBlocked ? 'BLOCKED' : 'READY TO AIR'}
                    </span>
                    <span className="font-mono-code text-[#B8C0CC]">
                      {item.mandatoryScreenLabelBn ?? 'Exact'}
                    </span>
                  </div>
                  <p className="font-bangla mt-1 text-xs font-semibold text-[#F4F4F4]">
                    {item.headlineBn}
                  </p>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#B8C0CC]">
                    {isBlocked ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-[#D9232E]" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                    )}
                    <span className="truncate">{item.taslCredit}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
