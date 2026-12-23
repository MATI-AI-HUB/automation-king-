import { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CloudOff,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { evaluateEditorialPolicyGate, MANDATORY_SCREEN_LABELS } from '../../server/policyGate';
import type {
  AdminRoleName,
  FieldSubmissionRecord,
  KillSwitchKey,
  MandatoryScreenLabelBn,
  VisualType,
} from '../../server/types';

interface ReporterAppProps {
  activeRole: AdminRoleName;
  killSwitches: Partial<Record<KillSwitchKey, boolean>>;
  submissions: FieldSubmissionRecord[];
  onSubmitted: () => Promise<void>;
}

interface OfflineQueuedReport {
  localId: string;
  queuedAtUtc: string;
  payload: Record<string, unknown>;
  headlineBn: string;
  visualType: VisualType;
  mandatoryScreenLabelBn: MandatoryScreenLabelBn | null;
}

const OFFLINE_QUEUE_KEY = 'bvai-reporter-offline-queue';

const SAMPLE_PRESETS = [
  {
    key: 'sample_port.jpg',
    label: 'Chittagong Port Dawn (EXIF Sample)',
    locationBn: 'চট্টগ্রাম বন্দর, বাংলাদেশ',
    headlineBn: 'চট্টগ্রাম বন্দরে নতুন কনটেইনার স্ক্যানার চালু, পণ্য খালাসে গতি বৃদ্ধি',
    tasl: 'Chittagong Port Dawn | BVAI Field Desk | Wikimedia Commons | CC-BY-4.0',
    proofUrl: 'https://commons.wikimedia.org/wiki/File:Chittagong_Port.jpg',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/field/chittagong-scanner',
  },
  {
    key: 'sample_dhaka.jpg',
    label: 'Dhaka Skyline Dispatch (Archive)',
    locationBn: 'মতিঝিল, ঢাকা',
    headlineBn: 'ঢাকায় নতুন আর্থিক করিডোর ও মেট্রোরেল সংযোগ সড়কের কাজ পরিদর্শন',
    tasl: 'Dhaka Skyline | BVAI Correspondent | Wikimedia Commons | CC-BY-SA-4.0',
    proofUrl: 'https://commons.wikimedia.org/wiki/File:Dhaka_Skyline.jpg',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/field/dhaka-corridor',
  },
];

export function ReporterApp({
  activeRole,
  killSwitches,
  submissions,
  onSubmitted,
}: ReporterAppProps) {
  const [reporterName, setReporterName] = useState('তানভীর আহমেদ (ফিল্ড প্রতিনিধি)');
  const [locationBn, setLocationBn] = useState('চট্টগ্রাম বন্দর, বাংলাদেশ');
  const [headlineBn, setHeadlineBn] = useState(
    'চট্টগ্রাম বন্দরে নতুন কনটেইনার স্ক্যানার চালু, পণ্য খালাসে গতি বৃদ্ধি',
  );
  const [summaryBn, setSummaryBn] = useState(
    'বন্দর কর্তৃপক্ষ জানিয়েছে, আধুনিক স্ক্যানার চালুর ফলে আমদানি ও রপ্তানি পণ্য পরীক্ষা করার সময় উল্লেখযোগ্যভাবে কমেছে।',
  );
  const [sourceCitation, setSourceCitation] = useState(
    'https://banglar-voice-studio.vercel.app/field/chittagong-scanner',
  );
  const [claimsVerified, setClaimsVerified] = useState(true);
  const [visualType, setVisualType] = useState<VisualType>('archive');
  const [mandatoryScreenLabelBn, setMandatoryScreenLabelBn] =
    useState<MandatoryScreenLabelBn | null>('আর্কাইভ ফুটেজ');
  const [licenseVerified, setLicenseVerified] = useState(true);
  const [licenseProofUrl, setLicenseProofUrl] = useState(
    'https://commons.wikimedia.org/wiki/File:Chittagong_Port.jpg',
  );
  const [taslCredit, setTaslCredit] = useState(
    'Chittagong Port Dawn | BVAI Field Desk | Wikimedia Commons | CC-BY-4.0',
  );

  // EXIF / C2PA Inspection State
  const [imagePreviewUrl, setImagePreviewUrl] = useState('/api/media/sample_port.jpg');
  const [exifVerified, setExifVerified] = useState(true);
  const [exifSummary, setExifSummary] = useState(
    'Camera: Field DSLR | Date: 2026-12-15 | GPS: Verified',
  );
  const [c2paStatus, setC2paStatus] = useState<'valid' | 'absent'>('valid');
  const [phashHex, setPhashHex] = useState('b4e2910cf312a871');
  const [inspectingMedia, setInspectingMedia] = useState(false);

  // Offline / Sync State
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedReport[]>(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      return raw ? (JSON.parse(raw) as OfflineQueuedReport[]) : [];
    } catch {
      return [];
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
    } catch {
      // Storage unavailable
    }
  }, [offlineQueue]);

  // Live client-side policy evaluation matching server/policyGate.ts 1:1
  const livePolicy = useMemo(
    () =>
      evaluateEditorialPolicyGate({
        headline: headlineBn,
        claimsVerified,
        sourceCitation,
        visualType,
        mandatoryScreenLabelBn: visualType === 'exact_footage' ? null : mandatoryScreenLabelBn,
        licenseVerified,
        licenseProofUrl,
        taslCredit,
        exifVerified,
        c2paStatus,
        killSwitches,
        targetSurface: 'reporter',
      }),
    [
      headlineBn,
      claimsVerified,
      sourceCitation,
      visualType,
      mandatoryScreenLabelBn,
      licenseVerified,
      licenseProofUrl,
      taslCredit,
      exifVerified,
      c2paStatus,
      killSwitches,
    ],
  );

  const handleInspectSample = async (presetKey: string) => {
    const preset = SAMPLE_PRESETS.find((p) => p.key === presetKey);
    if (preset) {
      setLocationBn(preset.locationBn);
      setHeadlineBn(preset.headlineBn);
      setTaslCredit(preset.tasl);
      setLicenseProofUrl(preset.proofUrl);
      setSourceCitation(preset.sourceUrl);
    }

    setInspectingMedia(true);
    setStatusMessage(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/reporter/inspect-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleAsset: presetKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Media inspection failed');
      setImagePreviewUrl(data.previewUrl);
      setExifVerified(Boolean(data.exifVerified));
      setExifSummary(String(data.exifDetails || 'Inspected'));
      setC2paStatus(data.c2paStatus === 'valid' ? 'valid' : 'absent');
      setPhashHex(String(data.phashHex || '0000000000000000'));
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Inspection error',
      });
    } finally {
      setInspectingMedia(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setInspectingMedia(true);
    setStatusMessage(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('File read failed'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('https://banglar-voice-api.onrender.com/api/reporter/inspect-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: dataUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'EXIF/C2PA inspection failed');
      setImagePreviewUrl(data.previewUrl);
      setExifVerified(Boolean(data.exifVerified));
      setExifSummary(String(data.exifDetails || 'No embedded EXIF block'));
      setC2paStatus(data.c2paStatus === 'valid' ? 'valid' : 'absent');
      setPhashHex(String(data.phashHex || '0000000000000000'));
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Media inspection error',
      });
    } finally {
      setInspectingMedia(false);
    }
  };

  const handleSubmitDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!livePolicy.allowed) {
      setStatusMessage({
        type: 'error',
        text: `Policy Gate Blocked: ${livePolicy.violations[0]}`,
      });
      return;
    }

    const payload = {
      actorRole: activeRole,
      reporterName,
      locationBn,
      headlineBn,
      summaryBn,
      sourceCitation,
      claimsVerified,
      visualType,
      mandatoryScreenLabelBn: visualType === 'exact_footage' ? null : mandatoryScreenLabelBn,
      licenseVerified,
      licenseProofUrl,
      taslCredit,
      exifVerified,
      exifSummary,
      c2paStatus,
      phashHex,
      imagePreviewUrl,
    };

    if (offlineMode) {
      const item: OfflineQueuedReport = {
        localId: `offline_${Date.now()}`,
        queuedAtUtc: new Date().toISOString(),
        payload,
        headlineBn,
        visualType,
        mandatoryScreenLabelBn: visualType === 'exact_footage' ? null : mandatoryScreenLabelBn,
      };
      setOfflineQueue((prev) => [item, ...prev]);
      setStatusMessage({
        type: 'ok',
        text: 'Saved to device offline queue. Switch online and tap Sync Queue to publish to desk.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/reporter/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Submission rejected by server policy gate');
      }
      setStatusMessage({
        type: 'ok',
        text: `Synced to Newsroom SQLite (${data.submission.id}) · Policy Gate 100% PASS.`,
      });
      await onSubmitted();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Submission error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOfflineQueue = async () => {
    if (offlineQueue.length === 0 || offlineMode) return;
    setSyncing(true);
    setStatusMessage(null);
    const remaining: OfflineQueuedReport[] = [];
    let syncedCount = 0;

    for (const item of offlineQueue) {
      try {
        const res = await fetch('https://banglar-voice-api.onrender.com/api/reporter/submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...item.payload, actorRole: activeRole }),
        });
        if (res.ok) {
          syncedCount += 1;
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }

    setOfflineQueue(remaining);
    await onSubmitted();
    setSyncing(false);
    setStatusMessage({
      type: remaining.length === 0 ? 'ok' : 'error',
      text:
        remaining.length === 0
          ? `Synced ${syncedCount} offline field report(s) to newsroom desk.`
          : `Synced ${syncedCount}, ${remaining.length} failed policy or role gate.`,
    });
  };

  return (
    <div data-surface="reporter" className="space-y-8 border border-[var(--surface-border)] bg-[var(--surface-canvas)] p-4 text-[var(--surface-ink-primary)] sm:p-6">
      {/* Daylight Masthead & Offline/Sync Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[var(--surface-border-strong)] pb-4">
        <div>
          <h1 className="font-editorial text-2xl font-bold text-[#121212]">
            বাংলার ভয়েস · Field Reporter Ingestion App
          </h1>
          <p className="mt-1 text-sm text-[#404040]">
            High-contrast daylight field interface · Minimum 48px touch targets · EXIF/C2PA &amp; TASL Gate
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="reporter-offline-toggle"
            aria-pressed={offlineMode}
            onClick={() => setOfflineMode((v) => !v)}
            className={`inline-flex min-h-[48px] items-center gap-2 border px-4 py-2 text-xs font-semibold transition-colors ${
              offlineMode
                ? 'border-[#D0021B] bg-[#D0021B] text-white'
                : 'border-[#121212] bg-[#F4F4F0] text-[#121212]'
            }`}
          >
            {offlineMode ? (
              <>
                <CloudOff className="h-4 w-4" aria-hidden="true" />
                <span>Offline Queue Mode ({offlineQueue.length})</span>
              </>
            ) : (
              <>
                <Wifi className="h-4 w-4 text-[#326891]" aria-hidden="true" />
                <span>Online · Instant Sync ({offlineQueue.length} Queued)</span>
              </>
            )}
          </button>

          {offlineQueue.length > 0 && !offlineMode && (
            <button
              type="button"
              onClick={handleSyncOfflineQueue}
              disabled={syncing}
              className="inline-flex min-h-[48px] items-center gap-2 bg-[#326891] px-4 py-2 text-xs font-semibold text-white"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Sync {offlineQueue.length} Queued</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Field Ingestion Form (Strict >=48px touch targets) */}
        <form onSubmit={handleSubmitDispatch} className="space-y-6 lg:col-span-7">
          {/* EXIF / C2PA Camera Capture Block */}
          <section className="space-y-4 border border-[#C8C8C4] bg-[#F4F4F0] p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#C8C8C4] pb-3">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-[#326891]" aria-hidden="true" />
                <h2 className="font-editorial text-base font-bold text-[#121212]">
                  1. Field Media Capture &amp; EXIF / C2PA Scanner
                </h2>
              </div>
              <span className="font-mono-code text-xs font-semibold text-[#121212]">
                pHash: {phashHex}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 border-2 border-dashed border-[#121212] bg-white px-4 py-3 text-xs font-semibold text-[#121212] hover:bg-[#F7F7F5]">
                <Camera className="h-4 w-4 text-[#326891]" aria-hidden="true" />
                <span>{inspectingMedia ? 'Scanning EXIF/C2PA...' : 'Upload Camera Photo (EXIF)'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => handleInspectSample(preset.key)}
                    className="min-h-[48px] border border-[#121212] bg-white px-3 py-2 text-left text-xs font-semibold text-[#121212] hover:bg-[#326891] hover:text-white"
                  >
                    {preset.label.split('(')[0].trim()}
                  </button>
                ))}
              </div>
            </div>

            <figure>
              <div className="aspect-video w-full overflow-hidden border border-[#C8C8C4] bg-white">
                <img
                  src={imagePreviewUrl}
                  alt={headlineBn}
                  width={1280}
                  height={720}
                  className="nyt-photojournalism h-full w-full object-cover"
                />
              </div>
              <figcaption className="mt-2 space-y-1">
                <p className="font-bangla text-xs text-[#404040]">
                  {visualType === 'exact_footage'
                    ? 'সরাসরি মাঠ পর্যায়ের ছবি (Exact Footage)'
                    : `${mandatoryScreenLabelBn ?? 'লেবেল অনুপস্থিত'} · ${locationBn}`}
                </p>
                <span className="nyt-credit-line block text-[#5A5A5A]">
                  {taslCredit || 'TASL Credit Required'}
                </span>
              </figcaption>
            </figure>

            <div className="grid grid-cols-1 gap-3 border-t border-[#C8C8C4] pt-3 text-xs sm:grid-cols-3">
              <div>
                <span className="text-[#404040]">EXIF Block: </span>
                <span className="font-semibold text-[#121212]">
                  {exifVerified ? 'VERIFIED' : 'ABSENT'}
                </span>
              </div>
              <div>
                <span className="text-[#404040]">C2PA Marker: </span>
                <span className="font-mono-code font-semibold text-[#121212]">{c2paStatus}</span>
              </div>
              <div className="truncate text-[#404040]">{exifSummary}</div>
            </div>
          </section>

          {/* Editorial Facts & Policy Fields */}
          <section className="space-y-4 border border-[#C8C8C4] bg-white p-4 sm:p-6">
            <h2 className="font-editorial border-b border-[#C8C8C4] pb-3 text-base font-bold text-[#121212]">
              2. Verified Facts, TASL License &amp; Screen Label
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="rep-name" className="block text-xs font-semibold text-[#121212]">
                  Reporter Name
                </label>
                <input
                  id="rep-name"
                  type="text"
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  className="font-bangla min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-sm text-[#121212] focus:border-[#121212]"
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="rep-loc" className="block text-xs font-semibold text-[#121212]">
                  Dispatch Location (Bangladesh)
                </label>
                <input
                  id="rep-loc"
                  type="text"
                  value={locationBn}
                  onChange={(e) => setLocationBn(e.target.value)}
                  className="font-bangla min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-sm text-[#121212] focus:border-[#121212]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="rep-headline" className="block text-xs font-semibold text-[#121212]">
                Bangla Field Headline
              </label>
              <input
                id="rep-headline"
                type="text"
                value={headlineBn}
                onChange={(e) => setHeadlineBn(e.target.value)}
                className="font-editorial min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-base font-semibold text-[#121212] focus:border-[#121212]"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="rep-summary" className="block text-xs font-semibold text-[#121212]">
                Inverted Pyramid Summary (Verified Facts Only)
              </label>
              <textarea
                id="rep-summary"
                rows={3}
                value={summaryBn}
                onChange={(e) => setSummaryBn(e.target.value)}
                className="font-bangla min-h-[96px] w-full border border-[#C8C8C4] bg-white p-4 text-sm text-[#121212] focus:border-[#121212]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="rep-visual-type" className="block text-xs font-semibold text-[#121212]">
                  Visual Classification
                </label>
                <select
                  id="rep-visual-type"
                  value={visualType}
                  onChange={(e) => {
                    const nextType = e.target.value as VisualType;
                    setVisualType(nextType);
                    if (nextType === 'exact_footage') {
                      setMandatoryScreenLabelBn(null);
                    } else if (!mandatoryScreenLabelBn) {
                      setMandatoryScreenLabelBn('প্রতীকী ছবি');
                    }
                  }}
                  className="min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-sm text-[#121212]"
                >
                  <option value="archive">Archive Visual (আর্কাইভ ফুটেজ)</option>
                  <option value="stock">Stock / Symbolic (প্রতীকী ছবি)</option>
                  <option value="ai_reconstructed">AI Reconstructed (পুনর্নির্মিত দৃশ্য)</option>
                  <option value="exact_footage">Exact Field Footage (Requires EXIF/C2PA)</option>
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="rep-screen-label" className="block text-xs font-semibold text-[#121212]">
                  Mandatory Screen Label (Principle 2)
                </label>
                <select
                  id="rep-screen-label"
                  value={mandatoryScreenLabelBn ?? 'none'}
                  onChange={(e) =>
                    setMandatoryScreenLabelBn(
                      e.target.value === 'none'
                        ? null
                        : (e.target.value as MandatoryScreenLabelBn),
                    )
                  }
                  className="font-bangla min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-sm text-[#121212]"
                >
                  <option value="none">None (Exact Footage Only)</option>
                  {MANDATORY_SCREEN_LABELS.map((lbl) => (
                    <option key={lbl} value={lbl}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="rep-tasl" className="block text-xs font-semibold text-[#121212]">
                4-Part TASL Attribution (Title | Author | Source | License)
              </label>
              <input
                id="rep-tasl"
                type="text"
                value={taslCredit}
                onChange={(e) => setTaslCredit(e.target.value)}
                placeholder="Title | Author | Source | License"
                className="font-mono-code min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-xs text-[#121212]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="rep-source" className="block text-xs font-semibold text-[#121212]">
                  Primary Source Citation URL
                </label>
                <input
                  id="rep-source"
                  type="url"
                  value={sourceCitation}
                  onChange={(e) => setSourceCitation(e.target.value)}
                  className="font-mono-code min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-xs text-[#121212]"
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="rep-proof" className="block text-xs font-semibold text-[#121212]">
                  License Proof URL
                </label>
                <input
                  id="rep-proof"
                  type="url"
                  value={licenseProofUrl}
                  onChange={(e) => setLicenseProofUrl(e.target.value)}
                  className="font-mono-code min-h-[48px] w-full border border-[#C8C8C4] bg-white px-4 py-2 text-xs text-[#121212]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
              <label className="flex min-h-[48px] cursor-pointer items-center gap-3 border border-[#C8C8C4] bg-[#F4F4F0] px-4 py-2 text-xs font-semibold text-[#121212]">
                <input
                  type="checkbox"
                  checked={licenseVerified}
                  onChange={(e) => setLicenseVerified(e.target.checked)}
                  className="h-5 w-5 accent-[#326891]"
                />
                <span>Copyright / License Verified</span>
              </label>

              <label className="flex min-h-[48px] cursor-pointer items-center gap-3 border border-[#C8C8C4] bg-[#F4F4F0] px-4 py-2 text-xs font-semibold text-[#121212]">
                <input
                  type="checkbox"
                  checked={claimsVerified}
                  onChange={(e) => setClaimsVerified(e.target.checked)}
                  className="h-5 w-5 accent-[#326891]"
                />
                <span>Factual Claims Corroborated</span>
              </label>
            </div>

            <button
              type="submit"
              data-testid="reporter-submit-btn"
              disabled={submitting}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 bg-[#326891] px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? 'Verifying & Syncing...'
                  : offlineMode
                    ? 'Save to Offline Queue'
                    : 'Verify Policy Gate & Submit Dispatch'}
              </span>
            </button>

            {statusMessage && (
              <div
                role="alert"
                data-testid="reporter-status-alert"
                className={`border p-4 text-xs font-semibold ${
                  statusMessage.type === 'ok'
                    ? 'border-[#326891] bg-[#F4F4F0] text-[#121212]'
                    : 'border-[#D0021B] bg-[#F4F4F0] text-[#D0021B]'
                }`}
              >
                {statusMessage.text}
              </div>
            )}
          </section>
        </form>

        {/* Right: Real-Time Policy Gate Checklist & Synced Field Feed */}
        <aside className="space-y-6 lg:col-span-5">
          <div className="space-y-4 border border-[#C8C8C4] bg-[#F4F4F0] p-6">
            <div className="flex items-center justify-between border-b border-[#C8C8C4] pb-3">
              <div className="flex items-center gap-2">
                {livePolicy.allowed ? (
                  <ShieldCheck className="h-5 w-5 text-[#326891]" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-[#D0021B]" aria-hidden="true" />
                )}
                <h2 className="font-editorial text-base font-bold text-[#121212]">
                  Editorial Integrity Gate
                </h2>
              </div>
              <span
                data-testid="reporter-policy-badge"
                className={`font-mono-code text-xs font-bold ${
                  livePolicy.allowed ? 'text-[#326891]' : 'text-[#D0021B]'
                }`}
              >
                {livePolicy.allowed ? 'PASS · READY' : 'BLOCKED'}
              </span>
            </div>

            <div className="space-y-2">
              {livePolicy.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="flex items-start gap-3 border border-[#C8C8C4] bg-white p-3 text-xs"
                >
                  {chk.passed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#326891]" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#D0021B]" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-[#121212]">{chk.label}</p>
                    <p className="font-mono-code mt-0.5 break-all text-[11px] text-[#404040]">{chk.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Synced Newsroom SQLite Dispatches */}
          <div className="space-y-4 border border-[#C8C8C4] bg-white p-6">
            <div className="flex items-center justify-between border-b border-[#C8C8C4] pb-3">
              <h2 className="font-editorial text-base font-bold text-[#121212]">
                Synced Field Dispatches ({submissions.length})
              </h2>
              <span className="font-mono-code text-xs text-[#404040]">SQLite Live</span>
            </div>

            <div
              tabIndex={0}
              aria-label="Synced field dispatches"
              className="max-h-96 space-y-3 overflow-y-auto"
            >
              {submissions.map((sub) => (
                <article
                  key={sub.id}
                  className="border border-[#C8C8C4] bg-[#F4F4F0] p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#404040]">
                    <span className="font-semibold text-[#326891]">
                      {sub.mandatoryScreenLabelBn ?? 'Exact Footage'}
                    </span>
                    <span className="font-mono-code">pHash: {sub.phashHex}</span>
                  </div>
                  <h3 className="font-editorial mt-1 text-sm font-bold text-[#121212]">
                    {sub.headlineBn}
                  </h3>
                  <p className="font-bangla mt-1 text-[#404040]">
                    {sub.reporterName} · {sub.locationBn}
                  </p>
                  <p className="mt-1 text-[11px] text-[#5A5A5A]">{sub.taslCredit}</p>
                </article>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
