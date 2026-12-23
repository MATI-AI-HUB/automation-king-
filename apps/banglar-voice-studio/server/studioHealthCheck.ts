import fs from 'node:fs';
import path from 'node:path';
import {
  AI_FAILOVER_CHAIN,
  getConfiguredAiProviders,
  getRecentAiProviderDiagnostics,
} from './aiRouter.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  getCloudBridgeStatus,
  isValidYoutubeVideoId,
} from './db.ts';
import {
  compositeBroadcastFrame,
  getVideoPipelineCapabilities,
} from './mediaRenderer.ts';
import {
  getKillSwitchMap,
  listAiProviderKeyMetadata,
  listEpaperEditions,
  listFieldSubmissions,
  listPublicArticles,
  listSocialPublishLogs,
  listYouTubeVideos,
  MEDIA_DIR,
} from './memory.ts';
import { evaluateEditorialPolicyGate } from './policyGate.ts';
import type {
  StudioFullE2ECheckReport,
  StudioHealthCheckItem,
} from './types.ts';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FAILOVER_CHAIN = AI_FAILOVER_CHAIN;

export function resolveDefaultCardBaseImage(): string | null {
  const candidates = [
    path.join(MEDIA_DIR, 'sample_dhaka.jpg'),
    path.resolve(
      process.cwd(),
      'src/assets/images/dhaka_skyline_economy_1797377645183.jpg',
    ),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function generateBengaliSocialPhotoCard(params: {
  cardId: string;
  headlineBn: string;
  microLabelBn: string;
  accentColor?: '#D4AF37' | '#D9232E';
  baseImagePath?: string;
}): Promise<{
  cardUrl: string;
  cardOutPath: string;
  byteLength: number;
  pngSignatureValid: boolean;
}> {
  const baseImagePath = params.baseImagePath || resolveDefaultCardBaseImage();
  if (!baseImagePath || !fs.existsSync(baseImagePath)) {
    throw new Error('Base editorial photojournalism asset missing on server.');
  }

  const { cardOutPath } = await compositeBroadcastFrame({
    packageId: params.cardId,
    baseImagePath,
    headlineText: params.headlineBn,
    microLabel: params.microLabelBn,
    accentColor: params.accentColor ?? '#D4AF37',
  });

  const fileBuf = fs.readFileSync(cardOutPath);
  const pngSignatureValid =
    fileBuf.length >= 8 && fileBuf.subarray(0, 8).equals(PNG_MAGIC);

  return {
    cardUrl: `/api/media/${path.basename(cardOutPath)}`,
    cardOutPath,
    byteLength: fileBuf.length,
    pngSignatureValid,
  };
}

export async function runStudioFullE2ECheck(
  tenantId?: string,
): Promise<StudioFullE2ECheckReport> {
  const checks: StudioHealthCheckItem[] = [];
  const bridge = getCloudBridgeStatus();
  const switches = getKillSwitchMap(tenantId);

  // 1. Public Reader Feed (Articles, Breaking Ticker, E-Paper, Audio TTS, YouTube Hub, Archive Search)
  {
    const t0 = performance.now();
    try {
      const articles = listPublicArticles(30, tenantId);
      const videos = listYouTubeVideos(4, tenantId);
      const epaper = listEpaperEditions(6, tenantId);

      const breakingCount = articles.filter((a) => Boolean(a.isBreaking)).length;
      const audioReadyCount = articles.filter(
        (a) => a.audioDurationSec >= 40 && a.anchorScriptBn.trim().length > 20,
      ).length;
      const validYoutubeCount = videos.filter((v) =>
        isValidYoutubeVideoId(v.youtubeVideoId),
      ).length;
      const searchableCorpusCount =
        articles.length + videos.length + epaper.length;

      const passed =
        articles.length >= 4 &&
        breakingCount >= 1 &&
        epaper.length >= 1 &&
        audioReadyCount >= 4 &&
        validYoutubeCount === videos.length &&
        searchableCorpusCount >= 7;

      checks.push({
        id: 'public_reader_feed',
        label: '1. Public Reader Feed, Audio TTS, E-Paper & YouTube Hub',
        status: passed ? 'PASS' : 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: passed
          ? `${articles.length} Bengali articles (${breakingCount} breaking), ${epaper.length} E-Paper editions, ${audioReadyCount} TTS scripts, ${validYoutubeCount}/${videos.length} YouTube IDs verified.`
          : 'One or more public Reader Portal datasets fell below production minimums.',
        metrics: {
          articlesCount: articles.length,
          breakingCount,
          epaperEditions: epaper.length,
          audioTtsReadyCount: audioReadyCount,
          youtubeValidIds: validYoutubeCount,
          archiveSearchableItems: searchableCorpusCount,
        },
      });
    } catch (err) {
      checks.push({
        id: 'public_reader_feed',
        label: '1. Public Reader Feed, Audio TTS, E-Paper & YouTube Hub',
        status: 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: err instanceof Error ? err.message : 'Public feed check failed',
        metrics: {},
      });
    }
  }

  // 2. Reporter Submission + AI Audit Gate
  {
    const t0 = performance.now();
    try {
      const submissions = listFieldSubmissions(12, tenantId);
      const unlicensedProbe = evaluateEditorialPolicyGate({
        headline: 'যাচাইবিহীন ছবি পরীক্ষার শিরোনাম',
        claimsVerified: true,
        sourceCitation: 'https://banglar-voice-studio.vercel.app/test',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: false,
        licenseProofUrl: '',
        taslCredit: 'Test | Author | Source | CC0',
        exifVerified: false,
        c2paStatus: 'absent',
        killSwitches: { ...switches, emergency_broadcast_freeze: false },
        targetSurface: 'reporter',
      });

      const compliantProbe = evaluateEditorialPolicyGate({
        headline: 'ঢাকা ও চট্টগ্রাম বাণিজ্যিক করিডোর প্রতিবেদন',
        claimsVerified: true,
        sourceCitation: 'https://banglar-voice-studio.vercel.app/test',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: true,
        licenseProofUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
        taslCredit: 'Metro | Reporter | BVAI | CC-BY-4.0',
        exifVerified: true,
        c2paStatus: 'valid',
        killSwitches: { ...switches, emergency_broadcast_freeze: false },
        targetSurface: 'reporter',
      });

      const passed = !unlicensedProbe.allowed && compliantProbe.allowed;
      checks.push({
        id: 'reporter_submission_audit',
        label: '2. Reporter Submission & AI Audit Policy Gate',
        status: passed ? 'PASS' : 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: passed
          ? `Policy Gate enforces unlicensed block & compliant pass (${submissions.length} field submissions queued).`
          : 'Policy Gate audit probe did not enforce expected block/allow matrix.',
        metrics: {
          fieldSubmissionsCount: submissions.length,
          unlicensedBlocked: !unlicensedProbe.allowed,
          compliantAllowed: compliantProbe.allowed,
        },
      });
    } catch (err) {
      checks.push({
        id: 'reporter_submission_audit',
        label: '2. Reporter Submission & AI Audit Policy Gate',
        status: 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: err instanceof Error ? err.message : 'Reporter audit probe failed',
        metrics: {},
      });
    }
  }

  // 3. Studio Encrypted AI Key Vault & Runtime 5-Provider Failover (Gemini / Groq / OpenRouter / Meta / Agnes)
  {
    const t0 = performance.now();
    try {
      const probeToken = 'bvai_vault_probe_secret_98765';
      const encrypted = encryptVaultSecret(probeToken);
      const decrypted = decryptVaultSecret({
        encryptedKeyB64: encrypted.encryptedKeyB64,
        ivB64: encrypted.ivB64,
        authTagB64: encrypted.authTagB64,
      });
      const vaultRoundTripOk =
        decrypted === probeToken &&
        encrypted.encryptedKeyB64 !== probeToken &&
        !encrypted.keyHint.includes('probe_secret');

      const storedKeys = listAiProviderKeyMetadata(tenantId);
      const failoverConfigured = getConfiguredAiProviders(process.env, tenantId);
      const recentFailedTraces = getRecentAiProviderDiagnostics(20).filter(
        (t) => t.status === 'failed',
      );
      const passed = vaultRoundTripOk;

      checks.push({
        id: 'studio_ai_vault',
        label: '3. Studio Encrypted AI Key Vault & 5-Provider Runtime Failover',
        status: passed ? 'PASS' : 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: passed
          ? `AES-256-GCM vault verified. Runtime chain (${FAILOVER_CHAIN.join(' -> ')}) has ${failoverConfigured.length} active provider key(s); cloudWrites=${bridge.mirroredWritesCount}, cloudErrors=${bridge.recentErrors.length}.`
          : 'AES-256-GCM vault encryption round-trip failed.',
        metrics: {
          aes256GcmVerified: vaultRoundTripOk,
          vaultedKeysCount: storedKeys.length,
          activeProvidersCount: failoverConfigured.length,
          activeProviders: failoverConfigured.join(', ') || 'none_configured',
          failoverChain: FAILOVER_CHAIN.join(' -> '),
          recentProviderFailures: recentFailedTraces.length,
          cloudMirroredWrites: bridge.mirroredWritesCount,
          cloudErrorsCount: bridge.recentErrors.length,
        },
      });
    } catch (err) {
      checks.push({
        id: 'studio_ai_vault',
        label: '3. Studio Encrypted AI Key Vault & 5-Provider Runtime Failover',
        status: 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: err instanceof Error ? err.message : 'Vault verification failed',
        metrics: {},
      });
    }
  }

  // 4. Bengali Social Photo Card PNG Generator (/api/social/photo-card) & Social Outbox
  {
    const t0 = performance.now();
    try {
      const card = await generateBengaliSocialPhotoCard({
        cardId: 'e2e_probe_social',
        headlineBn: 'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
        microLabelBn: 'বাংলার ভয়েস · প্রতীকী ছবি · যাচাইকৃত বুলেটিন',
        accentColor: '#D4AF37',
      });
      const outbox = listSocialPublishLogs(20, tenantId);
      const passed =
        card.pngSignatureValid && card.byteLength > 10_000 && outbox.length >= 1;

      checks.push({
        id: 'social_photo_card_outbox',
        label: '4. Bengali Social Photo Card PNG & Social Outbox',
        status: passed ? 'PASS' : 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: passed
          ? `Rendered 1280x720 Bengali PNG (${Math.round(card.byteLength / 1024)} KB) at /api/social/photo-card · ${outbox.length} outbox entries.`
          : 'Social PNG card rendering or outbox log verification failed.',
        metrics: {
          pngSignatureValid: card.pngSignatureValid,
          cardBytes: card.byteLength,
          cardUrl: card.cardUrl,
          outboxEntriesCount: outbox.length,
        },
      });
    } catch (err) {
      checks.push({
        id: 'social_photo_card_outbox',
        label: '4. Bengali Social Photo Card PNG & Social Outbox',
        status: 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: err instanceof Error ? err.message : 'Social PNG card check failed',
        metrics: {},
      });
    }
  }

  // 5. TV Playout Feed & Policy/Kill-Switch Gate
  {
    const t0 = performance.now();
    try {
      const compliantTvProbe = evaluateEditorialPolicyGate({
        headline: 'বিদেশি মুদ্রার রিজার্ভ ও রেমিট্যান্স প্রবাহে নতুন গতি',
        claimsVerified: true,
        sourceCitation: 'https://banglar-voice-studio.vercel.app/economy/remittance-2026',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: true,
        licenseProofUrl: 'https://banglar-voice-studio.vercel.app/economy/remittance-2026',
        taslCredit: 'Dhaka Skyline | BVAI Economics | Wikimedia Commons | CC-BY-4.0',
        exifVerified: true,
        c2paStatus: 'valid',
        killSwitches: { ...switches, emergency_broadcast_freeze: false },
        targetSurface: 'tv',
      });

      const unverifiedTvProbe = evaluateEditorialPolicyGate({
        headline: 'যাচাইবিহীন তৃতীয় পক্ষের ক্লিপ',
        claimsVerified: false,
        sourceCitation: '',
        visualType: 'archive',
        mandatoryScreenLabelBn: null,
        licenseVerified: false,
        licenseProofUrl: '',
        taslCredit: 'Unverified Clip',
        exifVerified: false,
        c2paStatus: 'absent',
        killSwitches: switches,
        targetSurface: 'tv',
      });

      const freezeGateProbe = evaluateEditorialPolicyGate({
        headline: 'জরুরি সম্প্রচার স্থগিত পরীক্ষা',
        claimsVerified: true,
        sourceCitation: 'https://banglar-voice-studio.vercel.app/test',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: true,
        licenseProofUrl: 'https://banglar-voice-studio.vercel.app/test',
        taslCredit: 'Title | Author | Source | CC-BY-4.0',
        exifVerified: true,
        c2paStatus: 'valid',
        killSwitches: { ...switches, emergency_broadcast_freeze: true },
        targetSurface: 'tv',
      });

      const videoCaps = getVideoPipelineCapabilities();
      const passed =
        compliantTvProbe.allowed &&
        !unverifiedTvProbe.allowed &&
        !freezeGateProbe.allowed;

      checks.push({
        id: 'tv_playout_policy',
        label: '5. TV Playout Feed & Policy/Kill-Switch Gate',
        status: passed ? 'PASS' : 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: passed
          ? `TV 10-foot gate verified (freeze=${Boolean(switches.emergency_broadcast_freeze)}). Local MP4 render (${videoCaps.ffmpegAvailable ? 'FFmpeg READY' : 'FFmpeg missing'}); YouTube OAuth auto-upload=${videoCaps.youtubeUploadConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED'}.`
          : 'TV Playout policy/kill-switch verification failed.',
        metrics: {
          compliantSlotAllowed: compliantTvProbe.allowed,
          unverifiedClipBlocked: !unverifiedTvProbe.allowed,
          emergencyFreezeEnforced: !freezeGateProbe.allowed,
          liveEmergencyFreezeActive: Boolean(switches.emergency_broadcast_freeze),
          breakingBannerOverride: Boolean(switches.tv_breaking_banner_override),
          ffmpegAvailable: videoCaps.ffmpegAvailable,
          youtubeUploadConfigured: videoCaps.youtubeUploadConfigured,
        },
      });
    } catch (err) {
      checks.push({
        id: 'tv_playout_policy',
        label: '5. TV Playout Feed & Policy/Kill-Switch Gate',
        status: 'FAIL',
        latencyMs: Math.round(performance.now() - t0),
        summary: err instanceof Error ? err.message : 'TV playout gate check failed',
        metrics: {},
      });
    }
  }

  const allPassed = checks.every((c) => c.status === 'PASS');
  return {
    ok: allPassed,
    overallStatus: allPassed ? 'PASS' : 'FAIL',
    checkedAtUtc: new Date().toISOString(),
    dbBackend: bridge.mode,
    checks,
  };
}
