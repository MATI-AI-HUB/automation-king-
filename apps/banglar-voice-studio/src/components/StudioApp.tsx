import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Film,
  Loader2,
  Play,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type {
  AdminRoleName,
  BroadcastPackageRecord,
  CadenceType,
  FieldSubmissionRecord,
  KillSwitchKey,
  MandatoryScreenLabelBn,
  StudioFullE2ECheckReport,
} from '../../server/types';
import { ARTICLES, type NewsArticle } from '../data/newsroomData';
import type { SchedulerStatus } from './AgentMemoryDesk';
import { ArchitectureBlueprint } from './ArchitectureBlueprint';

interface StudioAppProps {
  activeRole: AdminRoleName;
  killSwitches: Partial<Record<KillSwitchKey, boolean>>;
  packages: BroadcastPackageRecord[];
  submissions: FieldSubmissionRecord[];
  initialArticle: NewsArticle;
  scheduler?: SchedulerStatus | null;
  onSchedulerUpdated?: () => Promise<void>;
  onPackageCreated: (pkg: BroadcastPackageRecord) => void;
}

const LIVE_BEATS = [
  'Bangladesh economy remittance export port update',
  'Dhaka metro rail urban transport update',
  'Bangladesh renewable energy solar power grid',
  'Global trade supply chain South Asia summit',
];

const CONJUNCT_STRESS_HEADLINE =
  'ক্ষুদ্র ও প্রজ্ঞাপনভিত্তিক বিজ্ঞান-প্রযুক্তি খাতে ত্রৈমাসিক প্রবৃদ্ধি এবং রাষ্ট্রীয় অবকাঠামোর রূপান্তর';

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export function StudioApp({
  activeRole,
  killSwitches,
  packages,
  submissions,
  initialArticle,
  scheduler = null,
  onSchedulerUpdated,
  onPackageCreated,
}: StudioAppProps) {
  const [topicQuery, setTopicQuery] = useState(LIVE_BEATS[0]);
  const [cadenceType, setCadenceType] = useState<CadenceType>('peak_hour_video');
  const [targetDurationSec, setTargetDurationSec] = useState(42);
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const [forceBreaking, setForceBreaking] = useState(false);
  const [isProducing, setIsProducing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedPkgId, setSelectedPkgId] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [showBlueprint, setShowBlueprint] = useState(false);
  const [reviewingSubId, setReviewingSubId] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const handleStudioReview = async (
    sub: FieldSubmissionRecord,
    action: 'approve' | 'reject',
  ) => {
    if (reviewingSubId) return;
    setReviewingSubId(sub.id);
    setReviewNotice(null);
    try {
      const res = await fetch(`https://banglar-voice-api.onrender.com/api/admin/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: sub.id,
          actorRole: activeRole,
          note:
            action === 'approve'
              ? `Approved via Studio (${activeRole})`
              : `Rejected via Studio (${activeRole})`,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReviewNotice({ ok: false, text: d.error || `Review failed (HTTP ${res.status})` });
      } else {
        setReviewNotice({
          ok: true,
          text:
            action === 'approve'
              ? `Published "${sub.headlineBn.slice(0, 40)}" -> Web/TV/Cards queue`
              : `Rejected "${sub.headlineBn.slice(0, 40)}"`,
        });
      }
      if (onSchedulerUpdated) await onSchedulerUpdated();
    } catch (err) {
      setReviewNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Review request failed',
      });
    } finally {
      setReviewingSubId(null);
    }
  };

  // Live Normalizer
  const [normInput, setNormInput] = useState(
    '২৫/১১/২০২৬ তারিখে ইউএন ও ডিএমপি জানিয়েছে, শহরের পরিবহন ব্যয় ১০% কমে ১২৯৯ টাকা হয়েছে।',
  );
  const [normOutput, setNormOutput] = useState<{
    normalizedText: string;
    wordCount: number;
    appliedTransformations: string[];
    estimatedSecAt149Wpm?: number;
    hasLeftoverTokens?: boolean;
  } | null>(null);
  const [normLoading, setNormLoading] = useState(false);

  // Right Pane 3-Layer Frame Studio
  const [previewArticle, setPreviewArticle] = useState<NewsArticle>(initialArticle);
  const [frameHeadline, setFrameHeadline] = useState(initialArticle.headline);
  const [screenLabel, setScreenLabel] = useState<MandatoryScreenLabelBn>('প্রতীকী ছবি');
  const [accentColor, setAccentColor] = useState<'#D4AF37' | '#D9232E'>('#D4AF37');
  const [aspectMode, setAspectMode] = useState<'broadcast' | 'og' | 'portrait'>('broadcast');
  const [motionReplayKey, setMotionReplayKey] = useState(0);
  const [motionActive, setMotionActive] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'shared' | 'copied'>('idle');
  const [e2eLoading, setE2eLoading] = useState(false);
  const [e2eReport, setE2eReport] = useState<StudioFullE2ECheckReport | null>(null);
  const [e2eError, setE2eError] = useState<string | null>(null);
  const [autopilotLoading, setAutopilotLoading] = useState(false);
  const [autopilotError, setAutopilotError] = useState<string | null>(null);

  useEffect(() => {
    setPreviewArticle(initialArticle);
    setFrameHeadline(initialArticle.headline);
  }, [initialArticle]);

  const activePackage = packages.find((p) => p.id === selectedPkgId) ?? packages[0] ?? null;
  const freezeActive = Boolean(killSwitches.emergency_broadcast_freeze);
  const autopilotMasterPause = Boolean(killSwitches.autopilot_master_pause);

  const handleProduce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicQuery.trim() || isProducing) return;
    setIsProducing(true);
    setErrorMsg(null);

    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/pipeline/produce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorRole: activeRole,
          topicQuery: topicQuery.trim(),
          cadenceType,
          targetDurationSec,
          allowDuplicateOverride,
          forceBreaking,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Pipeline execution failed');
      }
      onPackageCreated(data.packageRecord);
      setSelectedPkgId(data.packageRecord.id);
      setFrameHeadline(data.packageRecord.contract.editorial_article.headline_bn);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Production request failed');
    } finally {
      setIsProducing(false);
    }
  };

  const handleTestNormalizer = async () => {
    if (!normInput.trim()) return;
    setNormLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/normalizer/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: normInput, targetDurationSec }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Normalizer error (HTTP ${res.status})`);
      }
      setNormOutput(await res.json());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Normalizer preview failed');
    } finally {
      setNormLoading(false);
    }
  };

  const handleToggleAutopilot = async () => {
    if (!scheduler || autopilotLoading) return;
    setAutopilotLoading(true);
    setAutopilotError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/scheduler/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorRole: activeRole,
          enabled: !scheduler.autopilotEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Autopilot toggle blocked (HTTP ${res.status})`);
      }
      if (onSchedulerUpdated) {
        await onSchedulerUpdated();
      }
    } catch (err) {
      setAutopilotError(err instanceof Error ? err.message : 'Autopilot toggle failed');
    } finally {
      setAutopilotLoading(false);
    }
  };

  const handleRunFullE2ECheck = async () => {
    if (e2eLoading) return;
    setE2eLoading(true);
    setE2eError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/studio/full-e2e-check');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Health check returned HTTP ${res.status}`);
      }
      setE2eReport(data as StudioFullE2ECheckReport);
    } catch (err) {
      setE2eError(err instanceof Error ? err.message : 'Full E2E check failed');
    } finally {
      setE2eLoading(false);
    }
  };

  const handleReplayMotion = () => {
    setMotionActive(false);
    requestAnimationFrame(() => {
      setMotionReplayKey((k) => k + 1);
      setMotionActive(true);
    });
  };

  const handleCopyContract = async () => {
    if (!activePackage) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(activePackage.contract, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? `Clipboard unavailable: ${err.message}` : 'Clipboard copy blocked');
    }
  };

  const handleDownloadJson = () => {
    if (!activePackage) return;
    const blob = new Blob([JSON.stringify(activePackage.contract, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${activePackage.id}_contract.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleShareSocial = async () => {
    const slug = activePackage?.contract.pipeline_meta.slug || previewArticle.slug;
    const baseOrigin =
      typeof window !== 'undefined' && window.location.origin.startsWith('https://')
        ? window.location.origin
        : 'https://banglar-voice-api.onrender.com';
    const shareUrl = `${baseOrigin}/news/${encodeURIComponent(slug)}`;
    const shareText = `${frameHeadline}\nবাংলার ভয়েস · ${screenLabel}`;

    const copyFallback = async (): Promise<boolean> => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareUrl);
          return true;
        }
      } catch {
        // Continue to legacy textarea fallback
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: frameHeadline,
          text: shareText,
          url: shareUrl,
        });
        setShareState('shared');
        setTimeout(() => setShareState('idle'), 2200);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    const copied = await copyFallback();
    if (copied) {
      setShareState('copied');
      setTimeout(() => setShareState('idle'), 2200);
    } else {
      setErrorMsg('Unable to share or copy link in this browser context.');
    }
  };

  const handleExportPng = async () => {
    setExporting(true);
    try {
      const exportScale = 2;
      const width = aspectMode === 'broadcast' ? 1280 : aspectMode === 'og' ? 1200 : 1080;
      const height = aspectMode === 'broadcast' ? 720 : aspectMode === 'og' ? 630 : 1350;
      const canvas = document.createElement('canvas');
      canvas.width = width * exportScale;
      canvas.height = height * exportScale;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.scale(exportScale, exportScale);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (document.fonts?.ready) {
        await document.fonts.ready;
      }

      ctx.fillStyle = '#0A0F1A';
      ctx.fillRect(0, 0, width, height);

      await new Promise<void>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const scale = Math.max(width / img.width, height / img.height);
          const dw = img.width * scale;
          const dh = img.height * scale;
          ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = previewArticle.imageUrl;
      });

      const scrim = ctx.createLinearGradient(0, 0, 0, height);
      scrim.addColorStop(0, 'rgba(10, 15, 26, 0.30)');
      scrim.addColorStop(0.55, 'rgba(10, 15, 26, 0.40)');
      scrim.addColorStop(1, 'rgba(10, 15, 26, 0.96)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(244, 244, 244, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(32, 32, width - 64, height - 64);

      const pad = 64;
      const headlineSize = aspectMode === 'portrait' ? 44 : 34;
      ctx.font = `700 ${headlineSize}px "Noto Serif Bengali", "Hind Siliguri", serif`;
      const lines = wrapCanvasLines(ctx, frameHeadline, width - pad * 2 - 48, 2);
      const bandHeight = lines.length > 1 ? 148 : 114;
      const bandY = height - 56 - bandHeight;

      ctx.fillStyle = 'rgba(18, 20, 23, 0.94)';
      ctx.fillRect(pad, bandY, width - pad * 2, bandHeight);
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad, bandY);
      ctx.lineTo(width - pad, bandY);
      ctx.stroke();

      ctx.fillStyle = '#F4F4F4';
      lines.forEach((line, idx) => {
        ctx.fillText(line, pad + 24, bandY + 46 + idx * (headlineSize * 1.28));
      });

      ctx.fillStyle = accentColor;
      ctx.font = '600 16px "Hind Siliguri", sans-serif';
      ctx.fillText(`বাংলার ভয়েস · ${screenLabel} · ${previewArticle.sourceName}`, pad + 24, bandY + bandHeight - 20);

      const filename = `banglarvoice-studio-${aspectMode}@${exportScale}x.png`;
      await new Promise<void>((resolve) => {
        canvas.toBlob(
          (blob) => {
            const link = document.createElement('a');
            link.download = filename;
            if (blob) {
              const blobUrl = URL.createObjectURL(blob);
              link.href = blobUrl;
              link.click();
              setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
            } else {
              link.href = canvas.toDataURL('image/png');
              link.click();
            }
            resolve();
          },
          'image/png',
        );
      });
    } finally {
      setExporting(false);
    }
  };

  const microLabel = `বাংলার ভয়েস · ${screenLabel} · ${previewArticle.sourceName}`;

  return (
    <div
      data-surface="studio"
      className="space-y-6 border border-[#262D3A] bg-[#0A0F1A] p-4 text-[#F4F4F4] sm:p-6"
    >
      {/* Dark-Room Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#262D3A] border-t-2 border-t-[#D4AF37] pt-4 pb-4">
        <div>
          <h1 className="font-editorial text-2xl font-bold text-[#F4F4F4]">
            বাংলার ভয়েস · 3-Pane Dark-Room Broadcast Studio
          </h1>
          <p className="mt-1 text-xs text-[#A8A8A8]">
            Deep Navy (#0A0F1A) / Charcoal (#121417) · Single Accent (#D4AF37 Gold / #D9232E Signal Red) · 149 WPM Verification &amp; 0.5s Remotion Frame
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scheduler && (
            <button
              type="button"
              data-testid="studio-autopilot-toggle"
              onClick={handleToggleAutopilot}
              disabled={autopilotLoading || autopilotMasterPause}
              className={`inline-flex min-h-[40px] items-center gap-2 border px-4 py-2 text-xs font-bold transition-opacity hover:opacity-90 disabled:opacity-60 ${
                scheduler.autopilotEnabled
                  ? 'border-[#D9232E] bg-[#D9232E] text-[#F4F4F4]'
                  : 'border-[#D4AF37] bg-[#121417] text-[#D4AF37]'
              }`}
            >
              {autopilotLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {autopilotMasterPause
                  ? 'Autopilot Locked (Kill-Switch)'
                  : scheduler.autopilotEnabled
                    ? 'Auto-Publish: ON (Pause)'
                    : 'Auto-Publish: OFF (Enable)'}
              </span>
            </button>
          )}
          <button
            type="button"
            data-testid="studio-full-e2e-btn"
            onClick={handleRunFullE2ECheck}
            disabled={e2eLoading}
            className="inline-flex min-h-[40px] items-center gap-2 bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#0A0F1A] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {e2eLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Checking 5 Apps...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Run Full 5-App &amp; Content Health Check</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowBlueprint((v) => !v)}
            className="min-h-[40px] border border-[#262D3A] bg-[#121417] px-4 py-2 text-xs font-semibold text-[#F4F4F4] hover:border-[#D4AF37]"
          >
            {showBlueprint ? 'Close Architecture Spec' : 'Pipeline Architecture Spec'}
          </button>
        </div>
      </div>

      {scheduler && (
        <div
          data-testid="studio-autopilot-status-bar"
          className="flex flex-wrap items-center justify-between gap-3 border border-[#262D3A] bg-[#121417] px-4 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className={`font-mono-code font-bold ${
                scheduler.autopilotEnabled ? 'text-[#D4AF37]' : 'text-[#A8A8A8]'
              }`}
            >
              24/7 AUTOPILOT: {scheduler.autopilotEnabled ? 'ACTIVE (14m + Peak Video)' : 'PAUSED'}
            </span>
            <span className="font-mono-code text-[#A8A8A8]">
              BDT: {scheduler.currentBdtClock} · Next Peak Slot: {scheduler.nextPeakVideoSlotBdt} BDT
            </span>
          </div>
          {scheduler.logs.length > 0 && (
            <span className="font-mono-code text-[11px] text-[#A8A8A8]">
              Last Run: [{scheduler.logs[0].slot_bdt}] {scheduler.logs[0].status} — {scheduler.logs[0].detail.slice(0, 72)}
            </span>
          )}
        </div>
      )}

      {autopilotError && (
        <div
          role="alert"
          data-testid="studio-autopilot-error"
          className="border border-[#D9232E] bg-[#121417] px-4 py-3 text-xs font-semibold text-[#FF6B7A]"
        >
          {autopilotError}
        </div>
      )}

      {e2eError && (
        <div
          role="alert"
          data-testid="studio-e2e-error"
          className="border border-[#D9232E] bg-[#121417] px-4 py-3 text-xs font-semibold text-[#FF6B7A]"
        >
          {e2eError}
        </div>
      )}

      {e2eReport && (
        <section
          aria-label="5-App Full Content and Service Health Report"
          data-testid="studio-e2e-report"
          className="space-y-4 border border-[#262D3A] bg-[#121417] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262D3A] pb-3">
            <div className="flex items-center gap-2">
              {e2eReport.overallStatus === 'PASS' ? (
                <CheckCircle2 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-[#FF6B7A]" aria-hidden="true" />
              )}
              <h2 className="font-editorial text-sm font-bold text-[#F4F4F4]">
                5-App &amp; Content Health Report:{' '}
                <span
                  className={
                    e2eReport.overallStatus === 'PASS' ? 'text-[#D4AF37]' : 'text-[#FF6B7A]'
                  }
                >
                  {e2eReport.overallStatus}
                </span>
              </h2>
            </div>
            <span className="font-mono-code text-[11px] text-[#A8A8A8]">
              DB: {e2eReport.dbBackend} · {e2eReport.checkedAtUtc}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
            {e2eReport.checks.map((item) => (
              <div
                key={item.id}
                data-testid={`e2e-check-${item.id}`}
                className="flex flex-col justify-between border border-[#262D3A] bg-[#0A0F1A] p-3 text-xs"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono-code font-bold ${
                        item.status === 'PASS' ? 'text-[#D4AF37]' : 'text-[#FF6B7A]'
                      }`}
                    >
                      {item.status}
                    </span>
                    <span className="font-mono-code text-[11px] text-[#A8A8A8]">
                      {item.latencyMs}ms
                    </span>
                  </div>
                  <p className="font-semibold text-[#F4F4F4]">{item.label}</p>
                  <p className="leading-relaxed text-[#A8A8A8]">{item.summary}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {freezeActive && (
        <div
          role="alert"
          className="border border-[#D9232E] bg-[#121417] px-4 py-3 text-xs font-semibold text-[#FF6B7A]"
        >
          KILL-SWITCH ACTIVE: Emergency Broadcast Freeze is enabled in Admin Governance. Pipeline production is locked.
        </div>
      )}

      {showBlueprint ? (
        <div className="border border-[#262D3A] bg-[#121417] p-4">
          <ArchitectureBlueprint />
        </div>
      ) : (
        /* Strict 3-Pane Dark-Room Command Grid */
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
          {/* PANE 1 (Left, 3 cols): Ingestion Queue, Story Presets & 149 WPM Normalizer */}
          <aside
            aria-label="Story Queue & 149 WPM Normalizer"
            className="space-y-6 border border-[#262D3A] bg-[#121417] p-4 xl:col-span-3"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-[#262D3A] pb-2">
                <h2 className="font-editorial text-sm font-bold text-[#F4F4F4]">
                  1. Desk Story &amp; Field Queue
                </h2>
                <span className="font-mono-code text-[11px] text-[#D4AF37]">
                  {packages.length + submissions.length} Items
                </span>
              </div>

              <div
                tabIndex={0}
                aria-label="Studio story queue"
                className="max-h-60 space-y-2 overflow-y-auto pr-1"
              >
                {packages.map((pkg) => (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => {
                      setSelectedPkgId(pkg.id);
                      setFrameHeadline(pkg.contract.editorial_article.headline_bn);
                    }}
                    className={`w-full border p-3 text-left text-xs transition-colors ${
                      activePackage?.id === pkg.id
                        ? 'border-[#D4AF37] bg-[#0A0F1A] text-[#F4F4F4]'
                        : 'border-[#262D3A] bg-[#121417] text-[#A8A8A8] hover:text-[#F4F4F4]'
                    }`}
                  >
                    <p className="font-bangla font-semibold text-[#F4F4F4]">
                      {pkg.contract.editorial_article.headline_bn}
                    </p>
                    <p className="font-mono-code mt-1 text-[11px] text-[#D4AF37]">
                      Studio · {pkg.contract.broadcast_script.word_count}w · Tier{' '}
                      {pkg.contract.visual_assets[0]?.fallback_tier}
                    </p>
                  </button>
                ))}

                {reviewNotice && (
                  <div
                    role="alert"
                    className={`border px-3 py-2 text-[11px] font-semibold ${
                      reviewNotice.ok
                        ? 'border-[#326891] bg-[#0A0F1A] text-[#F4F4F4]'
                        : 'border-[#D0021B] bg-[#0A0F1A] text-[#FCA5A5]'
                    }`}
                  >
                    {reviewNotice.text}
                  </div>
                )}

                {submissions.map((sub) => {
                  const canDecide =
                    ['pending_human_approval', 'pending_review', 'ready_for_approval'].includes(
                      sub.reviewStatus,
                    ) && !sub.requiresAuthorityApproval;
                  return (
                    <div
                      key={sub.id}
                      className="w-full space-y-2 border border-[#262D3A] bg-[#0A0F1A] p-3 text-left text-xs hover:border-[#D4AF37]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setFrameHeadline(sub.headlineBn);
                          if (sub.mandatoryScreenLabelBn) {
                            setScreenLabel(sub.mandatoryScreenLabelBn);
                          }
                          setPreviewArticle({
                            ...ARTICLES[0],
                            id: sub.id,
                            headline: sub.headlineBn,
                            imageUrl: sub.imagePreviewUrl,
                            photoCredit: sub.taslCredit,
                            sourceName: sub.reporterName,
                          });
                        }}
                        className="w-full text-left"
                      >
                        <p className="font-bangla font-semibold text-[#F4F4F4]">{sub.headlineBn}</p>
                        <p className="font-mono-code mt-1 text-[11px] text-[#A8A8A8]">
                          Field · {sub.reviewStatus}
                          {typeof sub.aiScore === 'number' ? ` · AI ${sub.aiScore}%` : ''}
                        </p>
                      </button>
                      {canDecide && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={reviewingSubId === sub.id}
                            onClick={() => handleStudioReview(sub, 'approve')}
                            className="inline-flex min-h-[30px] items-center gap-1 border border-[#326891] bg-[#326891] px-2.5 py-1 font-mono-code text-[11px] font-bold text-white disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={reviewingSubId === sub.id}
                            onClick={() => handleStudioReview(sub, 'reject')}
                            className="inline-flex min-h-[30px] items-center gap-1 border border-[#D0021B] px-2.5 py-1 font-mono-code text-[11px] font-bold text-[#FCA5A5] disabled:opacity-50"
                          >
                            <span>Reject</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Module 3 Deterministic 149 WPM Normalizer */}
            <div className="space-y-3 border-t border-[#262D3A] pt-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="studio-norm-input"
                  className="text-xs font-semibold text-[#F4F4F4]"
                >
                  149 WPM TTS Normalizer
                </label>
                <button
                  type="button"
                  onClick={handleTestNormalizer}
                  disabled={normLoading}
                  className="min-h-[36px] bg-[#D4AF37] px-3 py-1 text-xs font-bold text-[#0A0F1A] hover:opacity-90 disabled:opacity-60"
                >
                  {normLoading ? 'Running...' : 'Normalize'}
                </button>
              </div>
              <textarea
                id="studio-norm-input"
                rows={3}
                value={normInput}
                onChange={(e) => setNormInput(e.target.value)}
                className="font-bangla w-full border border-[#262D3A] bg-[#0A0F1A] p-2.5 text-xs text-[#F4F4F4] focus:border-[#D4AF37] focus:outline-none"
              />
              {normOutput && (
                <div className="space-y-2 border border-[#262D3A] bg-[#0A0F1A] p-3 text-xs">
                  <p className="font-bangla text-[#F4F4F4]">{normOutput.normalizedText}</p>
                  <p className="font-mono-code text-[11px] text-[#D4AF37]">
                    {normOutput.wordCount} words · {normOutput.estimatedSecAt149Wpm ?? 0}s @ 149 WPM ·{' '}
                    {normOutput.hasLeftoverTokens ? 'Tokens Left' : 'TTS Clean'}
                  </p>
                </div>
              )}
            </div>
          </aside>

          {/* PANE 2 (Center, 5 cols): Production Trigger, Script Verification & Visual Forensics */}
          <section
            aria-label="149 WPM Script & Visual Verification Desk"
            className="space-y-6 border border-[#262D3A] bg-[#121417] p-4 sm:p-6 xl:col-span-5"
          >
            <div className="flex items-center justify-between border-b border-[#262D3A] pb-3">
              <h2 className="font-editorial text-base font-bold text-[#F4F4F4]">
                2. Autonomous Script &amp; Forensics Desk
              </h2>
              <span className="font-mono-code text-xs font-semibold text-[#D4AF37]">
                Role: {activeRole}
              </span>
            </div>

            <form onSubmit={handleProduce} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="studio-topic" className="block text-xs font-semibold text-[#F4F4F4]">
                  Event / Verification Query
                </label>
                <input
                  id="studio-topic"
                  type="text"
                  value={topicQuery}
                  onChange={(e) => setTopicQuery(e.target.value)}
                  className="min-h-[44px] w-full border border-[#262D3A] bg-[#0A0F1A] px-3 py-2 text-xs text-[#F4F4F4] focus:border-[#D4AF37] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="studio-cadence" className="block text-xs text-[#A8A8A8]">
                    Cadence Slot
                  </label>
                  <select
                    id="studio-cadence"
                    value={cadenceType}
                    onChange={(e) => setCadenceType(e.target.value as CadenceType)}
                    className="min-h-[44px] w-full border border-[#262D3A] bg-[#0A0F1A] px-3 py-2 text-xs text-[#F4F4F4]"
                  >
                    <option value="peak_hour_video">Peak-Hour Video (MP4 + Audio)</option>
                    <option value="14_min_article">14-Min Article + Audio</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="studio-dur" className="block text-xs text-[#A8A8A8]">
                    Target Duration (149 WPM)
                  </label>
                  <select
                    id="studio-dur"
                    value={targetDurationSec}
                    onChange={(e) => setTargetDurationSec(Number(e.target.value))}
                    className="min-h-[44px] w-full border border-[#262D3A] bg-[#0A0F1A] px-3 py-2 text-xs text-[#F4F4F4]"
                  >
                    <option value={40}>40 sec (95–100 words)</option>
                    <option value={42}>42 sec (100–105 words)</option>
                    <option value={45}>45 sec (108–112 words)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#A8A8A8]">
                    <input
                      type="checkbox"
                      checked={allowDuplicateOverride}
                      onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                      className="h-4 w-4 accent-[#D4AF37]"
                    />
                    <span>Override 72h dedup guard</span>
                  </label>

                  <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#FF6B7A]">
                    <input
                      type="checkbox"
                      data-testid="studio-force-breaking"
                      checked={forceBreaking}
                      onChange={(e) => setForceBreaking(e.target.checked)}
                      className="h-4 w-4 accent-[#D9232E]"
                    />
                    <span>Mark Breaking (#D9232E)</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={isProducing || freezeActive}
                  className="inline-flex min-h-[44px] items-center gap-2 bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#0A0F1A] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {isProducing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Producing...</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Run Autonomous Pipeline</span>
                    </>
                  )}
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="border border-[#D9232E] bg-[#0A0F1A] p-3 text-xs text-[#FF6B7A]"
                >
                  {errorMsg}
                </div>
              )}
            </form>

            {/* Produced Output OR Reference Forensic Inspection */}
            {activePackage ? (
              <div className="space-y-4 border-t border-[#262D3A] pt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-[#F4F4F4]">
                    <Film className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                    <span>{activePackage.contract.pipeline_meta.publish_slot_bdt}</span>
                  </span>
                  <span className="font-mono-code font-bold text-[#D4AF37]">
                    {activePackage.contract.broadcast_script.word_count} words · 149 WPM
                  </span>
                </div>

                <h3 className="font-editorial text-lg font-bold text-[#F4F4F4]">
                  {activePackage.contract.editorial_article.headline_bn}
                </h3>

                <div className="border border-[#262D3A] bg-[#0A0F1A] p-3">
                  <p className="text-[11px] font-semibold text-[#D4AF37]">
                    Normalized Anchor Script (Module 3)
                  </p>
                  <p className="font-bangla mt-1 text-xs leading-relaxed text-[#F4F4F4]">
                    {activePackage.contract.broadcast_script.normalized_tts_script_bn}
                  </p>
                </div>

                {activePackage.audioUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border border-[#262D3A] bg-[#0A0F1A] p-3 text-xs">
                    <span className="flex items-center gap-1.5 text-[#F4F4F4]">
                      <Volume2 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                      {activePackage.ttsEngineUsed} ({activePackage.audioDurationSec.toFixed(1)}s)
                    </span>
                    <audio controls src={activePackage.audioUrl} className="h-8 max-w-full" />
                  </div>
                )}

                {activePackage.qcReport && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-[#F4F4F4]">
                        <ShieldCheck className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                        Pre-Publish QC Gate
                      </span>
                      <span className="font-mono-code font-bold text-[#D4AF37]">
                        {activePackage.qcReport.score}%
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {activePackage.qcReport.checks.slice(0, 6).map((chk) => (
                        <div
                          key={chk.id}
                          className="flex items-start gap-2 border border-[#262D3A] bg-[#0A0F1A] p-2.5 text-[11px]"
                        >
                          {chk.passed ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D4AF37]" aria-hidden="true" />
                          ) : (
                            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D9232E]" aria-hidden="true" />
                          )}
                          <span className="text-[#F4F4F4]">{chk.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 border border-[#262D3A] bg-[#0A0F1A] p-4">
                <p className="font-editorial text-sm font-bold text-[#F4F4F4]">
                  Active Reference Script (149 WPM Verification Ready)
                </p>
                <p className="font-bangla text-xs leading-relaxed text-[#A8A8A8]">
                  {previewArticle.anchorScriptBn}
                </p>
                <div className="flex items-center justify-between border-t border-[#262D3A] pt-2 text-[11px] text-[#D4AF37]">
                  <span>TASL: {previewArticle.photoCredit}</span>
                  <a
                    href={previewArticle.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#F4F4F4] hover:underline"
                  >
                    <span>Verify Source</span>
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}
          </section>

          {/* PANE 3 (Right, 4 cols): 3-Layer Remotion Frame Preview + Strict JSON Contract */}
          <aside
            aria-label="Broadcast Frame Preview & Strict JSON Contract"
            className="space-y-6 border border-[#262D3A] bg-[#121417] p-4 xl:col-span-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262D3A] pb-2">
              <h2 className="font-editorial text-sm font-bold text-[#F4F4F4]">
                3. 3-Layer Frame &amp; Remotion Preview
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleReplayMotion}
                  className="min-h-[36px] whitespace-nowrap shrink-0 border border-[#262D3A] bg-[#0A0F1A] px-2.5 py-1 text-[11px] font-semibold text-[#F4F4F4] hover:border-[#D4AF37]"
                >
                  Replay 0.5s
                </button>
                <button
                  type="button"
                  data-testid="studio-share-btn"
                  onClick={handleShareSocial}
                  title="Share to social media or copy link"
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap shrink-0 border border-[#262D3A] bg-[#0A0F1A] px-2.5 py-1 text-[11px] font-semibold text-[#F4F4F4] hover:border-[#D4AF37]"
                >
                  {shareState !== 'idle' ? (
                    <Check className="h-3 w-3 text-[#D4AF37]" aria-hidden="true" />
                  ) : (
                    <Share2 className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {shareState === 'shared'
                      ? 'Shared'
                      : shareState === 'copied'
                        ? 'Copied'
                        : 'Share'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPng}
                  disabled={exporting}
                  title="Export 2x Retina PNG"
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap shrink-0 bg-[#D4AF37] px-3 py-1 text-[11px] font-bold text-[#0A0F1A]"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>{exporting ? '...' : 'PNG'}</span>
                </button>
              </div>
            </div>

            {/* Live 3-Layer Frame */}
            <figure>
              <div
                key={motionReplayKey}
                className={`relative mx-auto flex flex-col justify-end overflow-hidden border border-[#262D3A] bg-[#0A0F1A] ${
                  aspectMode === 'broadcast'
                    ? 'aspect-video w-full'
                    : aspectMode === 'og'
                      ? 'aspect-[1200/630] w-full'
                      : 'aspect-[4/5] max-w-[320px] w-full'
                }`}
              >
                <img
                  src={activePackage ? activePackage.cardImageUrl : previewArticle.imageUrl}
                  alt={frameHeadline}
                  width={1280}
                  height={720}
                  className="nyt-photojournalism tv-motion-ease absolute inset-0 h-full w-full object-cover"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-b from-[#0A0F1A]/25 via-[#0A0F1A]/20 to-[#0A0F1A]/95"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-3 border border-white/20"
                />
                <div
                  style={{ borderTopColor: accentColor }}
                  className={`relative z-10 m-4 border border-[#262D3A] border-t-2 bg-[#121417]/92 p-3 transition-all duration-500 ease-out ${
                    motionActive ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
                  }`}
                >
                  <p className="font-editorial text-sm font-bold leading-snug text-[#F4F4F4]">
                    {frameHeadline}
                  </p>
                  <p
                    style={{ color: accentColor === '#D9232E' ? '#FF6B7A' : accentColor }}
                    className="font-bangla mt-1.5 text-[11px] font-semibold"
                  >
                    {microLabel}
                  </p>
                </div>
              </div>
              <figcaption className="mt-2">
                <span className="nyt-credit-line block text-[#A8A8A8]">
                  {previewArticle.photoCredit}
                </span>
              </figcaption>
            </figure>

            {/* Studio Frame Controls */}
            <div className="space-y-3 border-t border-[#262D3A] pt-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAccentColor('#D4AF37')}
                  aria-pressed={accentColor === '#D4AF37'}
                  className={`min-h-[36px] border px-2 py-1 font-semibold ${
                    accentColor === '#D4AF37'
                      ? 'border-[#D4AF37] bg-[#D4AF37] text-[#0A0F1A]'
                      : 'border-[#262D3A] bg-[#0A0F1A] text-[#A8A8A8]'
                  }`}
                >
                  Gold #D4AF37
                </button>
                <button
                  type="button"
                  onClick={() => setAccentColor('#D9232E')}
                  aria-pressed={accentColor === '#D9232E'}
                  className={`min-h-[36px] border px-2 py-1 font-semibold ${
                    accentColor === '#D9232E'
                      ? 'border-[#D9232E] bg-[#D9232E] text-[#F4F4F4]'
                      : 'border-[#262D3A] bg-[#0A0F1A] text-[#A8A8A8]'
                  }`}
                >
                  Signal Red #D9232E
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {(['broadcast', 'og', 'portrait'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAspectMode(m)}
                    aria-pressed={aspectMode === m}
                    className={`min-h-[36px] border px-2 py-1 text-[11px] font-semibold ${
                      aspectMode === m
                        ? 'border-[#D4AF37] bg-[#0A0F1A] text-[#D4AF37]'
                        : 'border-[#262D3A] text-[#A8A8A8]'
                    }`}
                  >
                    {m === 'broadcast' ? '1280×720' : m === 'og' ? '1200×630' : '1080×1350'}
                  </button>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="studio-frame-hl" className="text-[11px] text-[#A8A8A8]">
                    On-Air Frame Headline
                  </label>
                  <button
                    type="button"
                    onClick={() => setFrameHeadline(CONJUNCT_STRESS_HEADLINE)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D4AF37] hover:underline"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>যুক্তবর্ণ Test</span>
                  </button>
                </div>
                <textarea
                  id="studio-frame-hl"
                  rows={2}
                  value={frameHeadline}
                  onChange={(e) => setFrameHeadline(e.target.value)}
                  className="font-editorial w-full border border-[#262D3A] bg-[#0A0F1A] p-2 text-xs text-[#F4F4F4]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="studio-frame-lbl" className="text-[11px] text-[#A8A8A8]">
                  Mandatory Screen Label
                </label>
                <select
                  id="studio-frame-lbl"
                  value={screenLabel}
                  onChange={(e) => setScreenLabel(e.target.value as MandatoryScreenLabelBn)}
                  className="font-bangla min-h-[40px] w-full border border-[#262D3A] bg-[#0A0F1A] px-2 py-1 text-xs text-[#F4F4F4]"
                >
                  <option value="প্রতীকী ছবি">প্রতীকী ছবি</option>
                  <option value="আর্কাইভ ফুটেজ">আর্কাইভ ফুটেজ</option>
                  <option value="পুনর্নির্মিত দৃশ্য">পুনর্নির্মিত দৃশ্য</option>
                </select>
              </div>
            </div>

            {/* Strict JSON Contract Inspector */}
            {activePackage && (
              <div className="border-t border-[#262D3A] pt-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#F4F4F4]">Strict JSON Contract</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyContract}
                      className="inline-flex items-center gap-1 border border-[#262D3A] px-2 py-1 text-[11px] text-[#F4F4F4]"
                    >
                      {copiedJson ? <Check className="h-3 w-3" aria-hidden="true" /> : <Copy className="h-3 w-3" aria-hidden="true" />}
                      <span>{copiedJson ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadJson}
                      className="inline-flex items-center gap-1 border border-[#262D3A] px-2 py-1 text-[11px] text-[#F4F4F4]"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      <span>JSON</span>
                    </button>
                  </div>
                </div>
                <pre
                  tabIndex={0}
                  aria-label="Strict JSON broadcast contract"
                  className="font-mono-code max-h-48 overflow-auto border border-[#262D3A] bg-[#0A0F1A] p-3 text-[11px] text-[#A8A8A8]"
                >
                  <code>{JSON.stringify(activePackage.contract, null, 2)}</code>
                </pre>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
