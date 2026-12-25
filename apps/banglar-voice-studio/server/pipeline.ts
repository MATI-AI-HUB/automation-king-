import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  executeAiWithFailover,
  hasAnyConfiguredAiProvider,
  parseJsonWithFenceStrip,
  type AiCitationItem,
} from './aiRouter.ts';
import { DEFAULT_DB_TENANT_ID, normalizeCloudTenantId, updateVideoSlotInCloud } from './db.ts';
import {
  checkEpisodicDuplicate72h,
  getBdtTimestamp,
  recordEpisodicMemory,
  recordSocialPublishLog,
  saveBroadcastPackage,
  updateSchedulerRun,
  updateVideoSlotLocal,
  upsertDailyEpaperFromArticle,
  upsertPublicArticle,
  upsertSemanticEntity,
  upsertYouTubeVideo,
} from './memory.ts';
import {
  compositeBroadcastFrame,
  getVideoPipelineCapabilities,
  renderBroadcastMp4,
  synthesizeBroadcastVoice,
} from './mediaRenderer.ts';
import {
  buildCleanArticleSlug,
  computeWordBudget,
  normalizeBanglaBroadcastScript,
  normalizeEditorialCategory,
  PORTAL_CATEGORIES,
} from './normalizer.ts';
import { evaluateBroadcastQcGate, getEditorialRepairCheckIds } from './qcGate.ts';
import { mirrorMediaFileToObjectStorage } from './objectStorage.ts';
import { dispatchGitHubVideoRenderFallback } from './renderFallback.ts';
import {
  checkSingleSourceConsistency,
  fetchLightweightWireContext,
  isSensitiveStoryText,
  selectPrimaryWireItem,
} from './retriever.ts';
import type {
  AiProviderId,
  BroadcastPackageRecord,
  CadenceType,
  ProviderAttemptTrace,
  StrictNewsContract,
  VerificationStatus,
} from './types.ts';
import { dispatchVerifiedPackageToSocial } from './socialDispatcher.ts';
import { acquireAndVerifyVisual } from './visualForensics.ts';
import { uploadBroadcastMp4ToYouTube } from './youtubeUploader.ts';

const EDITORIAL_SCHEMA = {
  type: 'object',
  properties: {
    topic_normalized_en: { type: 'string' },
    category: {
      type: 'string',
      enum: [...PORTAL_CATEGORIES],
    },
    headline_bn: { type: 'string' },
    screen_headline_bn: { type: 'string' },
    rewritten_body_bn: { type: 'string' },
    broadcast_script_bn: { type: 'string' },
    is_breaking_urgent: { type: 'boolean' },
    verification_status: {
      type: 'string',
      enum: ['VERIFIED', 'FLAGGED_FOR_HUMAN_REVIEW'],
    },
    verification_notes: {
      type: 'array',
      items: { type: 'string' },
    },
    visual_search_query_en: { type: 'string' },
    phonetic_glossary: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          pronunciation_bn: { type: 'string' },
        },
        required: ['term', 'pronunciation_bn'],
      },
    },
    canonical_entities: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          entity_key: { type: 'string' },
          canonical_bn: { type: 'string' },
          phonetic_bn: { type: 'string' },
          category: { type: 'string' },
        },
        required: ['entity_key', 'canonical_bn', 'phonetic_bn', 'category'],
      },
    },
  },
  required: [
    'topic_normalized_en',
    'category',
    'headline_bn',
    'screen_headline_bn',
    'rewritten_body_bn',
    'broadcast_script_bn',
    'is_breaking_urgent',
    'verification_status',
    'verification_notes',
    'visual_search_query_en',
    'phonetic_glossary',
    'canonical_entities',
  ],
};

interface EditorialLlmOutput {
  topic_normalized_en: string;
  category?: string;
  headline_bn: string;
  screen_headline_bn: string;
  rewritten_body_bn: string;
  broadcast_script_bn: string;
  is_breaking_urgent: boolean;
  verification_status: VerificationStatus;
  verification_notes: string[];
  visual_search_query_en: string;
  phonetic_glossary: Array<{ term: string; pronunciation_bn: string }>;
  canonical_entities: Array<{
    entity_key: string;
    canonical_bn: string;
    phonetic_bn: string;
    category: string;
  }>;
}

export async function runAutonomousNewsPipeline(params: {
  topicQuery: string;
  cadenceType: CadenceType;
  targetDurationSec?: number;
  allowDuplicateOverride?: boolean;
  forceBreaking?: boolean;
  videoSlotKey?: string;
  videoSlotDateBdt?: string;
  videoSlotIndex?: number;
  tenantId?: string;
}): Promise<{
  packageRecord: BroadcastPackageRecord;
  duplicateBlocked?: { matchedHeadline: string; matchedAgeHours: number };
}> {
  const safeTenantId = params.tenantId
    ? normalizeCloudTenantId(params.tenantId)
    : DEFAULT_DB_TENANT_ID;

  if (!hasAnyConfiguredAiProvider(process.env, safeTenantId)) {
    throw new Error(
      'No AI provider API key is configured (checked gemini, groq, openrouter, meta, agnes in env and Vault). Configure at least one key in Settings > Secrets or Admin Vault.',
    );
  }

  const targetSec = Math.min(45, Math.max(40, params.targetDurationSec ?? 42));
  const wordBudget = computeWordBudget(targetSec);
  const packageId = `bvai_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const publishSlotBdt = getBdtTimestamp();
  const allTraces: ProviderAttemptTrace[] = [];

  // Module 1: Parallel Wire RSS Extraction + Grounded Search (Gemini primary -> failover LLMs with wire context)
  const wirePromise = fetchLightweightWireContext(params.topicQuery);

  let geminiBrief = '';
  let geminiCitations: AiCitationItem[] = [];
  let retrievalFailureNote: string | null = null;
  let primaryProviderUsed: AiProviderId = 'gemini';

  try {
    const geminiSearch = await executeAiWithFailover({
      task: 'grounded_search',
      chain: ['gemini'],
      useGoogleSearch: true,
      tenantId: safeTenantId,
      prompt: `Search and verify the latest factual news developments regarding: "${params.topicQuery}".
Extract only confirmed facts (Who, What, Where, When, Causes/Impact, Current Status) with exact dates, numbers, locations, and verified source attributions. Do not speculate.`,
    });
    geminiBrief = geminiSearch.text;
    geminiCitations = geminiSearch.citations;
    allTraces.push(...geminiSearch.traces);
    primaryProviderUsed = geminiSearch.providerUsed;
  } catch (err) {
    retrievalFailureNote = err instanceof Error ? err.message : 'Gemini search grounding failed';
  }

  const wireContext = await wirePromise;
  // Strict single-source isolation: select ONLY one matching verified wire dispatch
  // so unrelated stories from RSS feeds can never bleed into a single article.
  const primaryWireItem = selectPrimaryWireItem(wireContext.items, 0.35);
  const wireBriefText = primaryWireItem
    ? `[${primaryWireItem.sourceName}] (${primaryWireItem.url})\nTitle: ${primaryWireItem.title}\nPublished: ${primaryWireItem.publishedAt || 'recent'}\nCleaned Text: ${primaryWireItem.summaryText}`
    : 'None matched directly.';

  let groundedBrief = geminiBrief;
  if (!groundedBrief) {
    if (!primaryWireItem) {
      throw new Error(
        `No matching single-source wire dispatch found for "${params.topicQuery}"${retrievalFailureNote ? ` (${retrievalFailureNote})` : ''}.`,
      );
    }
    const fallbackBrief = await executeAiWithFailover({
      task: 'text',
      chain: ['groq', 'openrouter', 'meta', 'agnes'],
      tenantId: safeTenantId,
      systemInstruction:
        'You are a strict single-source fact verification assistant. Summarize ONLY verifiable facts from the ONE provided wire dispatch below. Never merge outside stories, and never invent names, countries, dates, or statistics.',
      prompt: `Topic Query: "${params.topicQuery}"\n\nPrimary Verified Wire Dispatch (SINGLE SOURCE):\n${wireBriefText}\n\nExtract confirmed Who, What, Where, When, Causes/Impact, and Current Status points strictly from this single dispatch.`,
    });
    groundedBrief = fallbackBrief.text;
    primaryProviderUsed = fallbackBrief.providerUsed;
    allTraces.push(...fallbackBrief.traces);
  }

  if (!groundedBrief.trim()) {
    throw new Error(
      `Grounded news retrieval returned empty output${retrievalFailureNote ? ` (${retrievalFailureNote})` : ''}.`,
    );
  }

  const citationMap = new Map<string, AiCitationItem>();
  if (primaryWireItem) {
    citationMap.set(primaryWireItem.url, {
      name: `${primaryWireItem.sourceName}: ${primaryWireItem.title}`.slice(0, 90),
      url: primaryWireItem.url,
      relevance_score: primaryWireItem.relevanceScore,
    });
  }
  for (const c of geminiCitations) {
    if (!citationMap.has(c.url)) {
      citationMap.set(c.url, c);
    }
  }

  const verifiedSources = Array.from(citationMap.values()).slice(0, 3);
  const singleSourceEvidenceText = [
    params.topicQuery,
    groundedBrief,
    primaryWireItem ? `${primaryWireItem.title} ${primaryWireItem.summaryText}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Module 3 + Editor-in-Chief + Fact-Checker: Strict JSON Schema Synthesis with 5-Provider Failover
  let synthesisResult = await executeAiWithFailover({
    task: 'json',
    jsonSchema: EDITORIAL_SCHEMA,
    tenantId: safeTenantId,
    systemInstruction: `You are the BVAI News Editor-in-Chief and Fact-Checker for 'বাংলার ভয়েস' (Banglar Voice).
Strict rules:
1. Classify category strictly as one of: ${PORTAL_CATEGORIES.join(', ')}.
2. SINGLE-SOURCE ISOLATION: Report ONLY the single news event in the provided primary verified brief. NEVER combine, stitch, or mention unrelated news items, foreign courts, secondary countries, or unrelated people.
3. Rewrite completely copyright-free in standard Bangladeshi Bengali (প্রমিত বাংলা) using the Inverted Pyramid format:
   - 1st sentence: Who, What, Where, When (core news).
   - Middle: max 2 key causes or impacts from this SAME story.
   - Final sentence: Current status or next steps.
4. NEVER include raw URLs or @gmail addresses inside headline_bn, screen_headline_bn, rewritten_body_bn, or broadcast_script_bn.
5. Keep headline_bn and screen_headline_bn concise (<= 75 characters).
6. rewritten_body_bn MUST contain 180-250 standard Bangla words using only sourced facts from this single story; if the source cannot support that length, flag for human review rather than padding with unrelated stories. broadcast_script_bn MUST be strictly between ${wordBudget.minWords} and ${wordBudget.maxWords} words (for a ${targetSec}-second broadcast at 149 WPM).
7. Keep every broadcast sentence 12-15 words max, serious neutral Somoy TV / Jamuna TV anchor tone, zero exclamation or question marks, use commas (,) and danda (।).
8. Spell out numbers, dates, percentages, and abbreviations in standard Bengali words or clear numeric tokens for the downstream normalizer.
9. Set verification_status to "FLAGGED_FOR_HUMAN_REVIEW" if any key detail lacks corroboration or sources < 1; otherwise "VERIFIED".
10. visual_search_query_en must follow "[Event] [Location] [Subject]" in concise English keywords for Pexels / Pixabay / Wikimedia Commons search.
11. Attribute key claims naturally in spoken Bangla (e.g., "সংশ্লিষ্ট সূত্রে জানা গেছে", "সরকারি বিজ্ঞপ্তিতে বলা হয়েছে") without mentioning raw URLs.
12. Never output Latin/English acronyms (like BNP, RAB, IMF, GDP, UN) in broadcast_script_bn; write all acronyms phonetically in Bangla script (বিএনপি, র‍্যাব, আইএমএফ, জিডিপি, জাতিসংঘ).
13. Use crisp, active-voice Dhaka broadcast Bangla (চলিত রীতি) and avoid robotic filler phrases like "উল্লেখ্য যে" or "পরিশেষে বলা যায়".`,
    prompt: `Topic Query: ${params.topicQuery}

Primary Verified Brief (SINGLE SOURCE — do NOT add other stories):
${groundedBrief}
${primaryWireItem ? `\nMatched Primary Wire Dispatch:\n${wireBriefText}` : ''}

Verified Source Count: ${verifiedSources.length}`,
  });
  allTraces.push(...synthesisResult.traces);
  primaryProviderUsed = synthesisResult.providerUsed;

  let editorial = parseJsonWithFenceStrip<EditorialLlmOutput>(synthesisResult.text);
  const editorialRepairNotes: string[] = [];
  for (let attempt = 1; attempt <= 2 && verifiedSources.length > 0; attempt += 1) {
    const normalizedDraftScript = normalizeBanglaBroadcastScript(
      editorial.broadcast_script_bn,
      safeTenantId,
    );
    const failedChecks = getEditorialRepairCheckIds({
      headline: editorial.headline_bn,
      body: editorial.rewritten_body_bn,
      verificationStatus: editorial.verification_status,
      normalizedScript: normalizedDraftScript.normalizedText,
      scriptWordCount: normalizedDraftScript.wordCount,
      targetDurationSec: targetSec,
    });
    if (failedChecks.length === 0) break;

    const repairResult = await executeAiWithFailover({
      task: 'json',
      jsonSchema: EDITORIAL_SCHEMA,
      tenantId: safeTenantId,
      systemInstruction: `You are repairing a Bangladeshi newsroom draft that failed deterministic checks. Correct only these failed checks: ${failedChecks.join(', ')}. Use only facts directly supported by the verified grounded brief and approved wire citations below. Never invent or pad facts to meet length. The body must be 180-250 Bangla words (strictly Bangla prose with no raw URLs or Image credit notes), and the headline must be written in Bangla. Keep URLs out of all prose. Set verification_status to VERIFIED only when every material claim is supported by the supplied evidence; otherwise keep FLAGGED_FOR_HUMAN_REVIEW. Return the complete required JSON object matching the supplied schema.`,
      prompt: `Failed check IDs: ${failedChecks.join(', ')}
Repair attempt: ${attempt} of 2
Topic: ${params.topicQuery}

Verified grounded brief:
${groundedBrief}

Approved wire citations:
${verifiedSources.map((source) => `- ${source.name}: ${source.url}`).join('\n')}

Current draft to repair:
${JSON.stringify(editorial)}`,
    });
    allTraces.push(...repairResult.traces);
    const repairedEditorial = parseJsonWithFenceStrip<EditorialLlmOutput>(repairResult.text);
    const normalizedRepairedScript = normalizeBanglaBroadcastScript(
      repairedEditorial.broadcast_script_bn,
      safeTenantId,
    );
    const remainingChecks = getEditorialRepairCheckIds({
      headline: repairedEditorial.headline_bn,
      body: repairedEditorial.rewritten_body_bn,
      verificationStatus: repairedEditorial.verification_status,
      normalizedScript: normalizedRepairedScript.normalizedText,
      scriptWordCount: normalizedRepairedScript.wordCount,
      targetDurationSec: targetSec,
    });
    if (remainingChecks.length >= failedChecks.length) {
      editorialRepairNotes.push(
        `Editorial repair attempt ${attempt} did not reduce failed checks (${remainingChecks.join(', ') || 'none'}); original draft retained.`,
      );
      break;
    }

    editorial = repairedEditorial;
    primaryProviderUsed = repairResult.providerUsed;
    editorialRepairNotes.push(
      `Editorial repair attempt ${attempt} reduced failed checks from ${failedChecks.join(',')} to ${remainingChecks.join(',') || 'none'} via ${repairResult.providerUsed}.`,
    );
  }
  const articleCategory = normalizeEditorialCategory(
    editorial.category,
    `${editorial.topic_normalized_en || ''} ${params.topicQuery}`,
  );
  const articleSlug = buildCleanArticleSlug(editorial.topic_normalized_en || params.topicQuery, packageId);

  // Module 1: 72-Hour Episodic Memory Deduplication Check
  const dedupHash = crypto
    .createHash('sha256')
    .update((editorial.topic_normalized_en || params.topicQuery).toLowerCase().trim())
    .digest('hex');

  const dupCheck = checkEpisodicDuplicate72h(
    dedupHash,
    editorial.topic_normalized_en || params.topicQuery,
    editorial.headline_bn,
    safeTenantId,
  );
  if (dupCheck.isDuplicate && !params.allowDuplicateOverride) {
    updateSchedulerRun(
      params.cadenceType,
      'SKIPPED_DUPLICATE_72H',
      `Skipped duplicate within 72h: ${dupCheck.matchedHeadline ?? editorial.headline_bn}`,
      safeTenantId,
    );
    throw new Error(
      `72h Episodic Memory blocked duplicate broadcast ("${dupCheck.matchedHeadline ?? editorial.headline_bn}", published ${dupCheck.matchedAgeHours ?? 0}h ago). Pass allowDuplicateOverride=true to force re-production.`,
    );
  }

  // Update Semantic Entity Memory for consistent Bangladeshi Bengali spellings
  for (const ent of editorial.canonical_entities ?? []) {
    if (ent.entity_key && ent.canonical_bn && ent.phonetic_bn) {
      upsertSemanticEntity({
        entityKey: ent.entity_key,
        canonicalBn: ent.canonical_bn,
        phoneticBn: ent.phonetic_bn,
        category: ent.category || 'News',
      }, safeTenantId);
    }
  }

  // Module 3: Deterministic Bengali TTS Text Normalization + Word-Budget Auto-Refinement
  let normalizedScript = normalizeBanglaBroadcastScript(
    editorial.broadcast_script_bn,
    safeTenantId,
  );
  const refineNotes: string[] = [];

  if (
    normalizedScript.wordCount < wordBudget.minWords - 3 ||
    normalizedScript.wordCount > wordBudget.maxWords + 3
  ) {
    try {
      const refinedResult = await executeAiWithFailover({
        task: 'text',
        tenantId: safeTenantId,
        systemInstruction: `You are a Bangladeshi TV news script editor. Rewrite the Bengali broadcast script below to hit EXACTLY ${wordBudget.targetWords} words (strictly ${wordBudget.minWords} to ${wordBudget.maxWords} words) at 149 WPM while keeping all verified facts, Inverted Pyramid order, 12-15 words per sentence, commas (,) and danda (।) only, and zero URLs/digits/symbols.`,
        prompt: `Current script (${normalizedScript.wordCount} words):\n${normalizedScript.normalizedText}`,
      });
      allTraces.push(...refinedResult.traces);
      const refinedText = refinedResult.text.trim();
      if (refinedText) {
        const reNormalized = normalizeBanglaBroadcastScript(refinedText, safeTenantId);
        if (
          Math.abs(reNormalized.wordCount - wordBudget.targetWords) <
          Math.abs(normalizedScript.wordCount - wordBudget.targetWords)
        ) {
          refineNotes.push(
            `Auto-refined TTS script word count (${refinedResult.providerUsed}): ${normalizedScript.wordCount} -> ${reNormalized.wordCount} words (target ${wordBudget.targetWords})`,
          );
          normalizedScript = reNormalized;
        }
      }
    } catch (refineErr) {
      refineNotes.push(
        `Word-budget refinement skipped (${
          refineErr instanceof Error ? refineErr.message : 'refinement error'
        }). Kept primary normalized script.`,
      );
    }
  }

  // Module 2: Multi-Layer Visual Sourcing, EXIF/C2PA/pHash & License Verification
  const accentColor: '#D4AF37' | '#D9232E' =
    params.forceBreaking ||
    editorial.is_breaking_urgent ||
    editorial.verification_status === 'FLAGGED_FOR_HUMAN_REVIEW'
      ? '#D9232E'
      : '#D4AF37';

  const visualResult = await acquireAndVerifyVisual({
    packageId,
    searchQuery: editorial.visual_search_query_en || params.topicQuery,
    headlineBn: editorial.screen_headline_bn || editorial.headline_bn,
    accentColor,
    tenantId: safeTenantId,
    preferredSourceImageUrl: primaryWireItem?.imageUrl,
    sourceArticleUrl: primaryWireItem?.url ?? verifiedSources[0]?.url,
  });

  // Strict 3-element rule: 1 visual + 1 headline + 1 unified micro-label
  const shortCredit = visualResult.taslCredit.split('|')[0]?.trim() || visualResult.sourcePlatform;
  const microLabel = visualResult.mandatoryScreenLabelBn
    ? `বাংলার ভয়েস · ${visualResult.mandatoryScreenLabelBn} · ${shortCredit}`
    : `বাংলার ভয়েস · ${shortCredit}`;

  // Module 4 (Step A): Composite 3-layer Locked Brand Kit 1280x720 Broadcast Card + Overlay
  const { cardOutPath: broadcastCardPath, overlayOutPath } = await compositeBroadcastFrame({
    packageId,
    baseImagePath: visualResult.localImagePath,
    headlineText: editorial.screen_headline_bn || editorial.headline_bn,
    microLabel: microLabel.slice(0, 74),
    accentColor,
  });

  // Module 3 (Voice) + Module 4 (3-Layer FFmpeg Assembly)
  let audioPath: string | null = null;
  let videoPath: string | null = null;
  let ttsEngineUsed = 'silent_fallback_aac';
  let audioDurationSec = targetSec;
  const pipelineNotes: string[] = [
    ...editorialRepairNotes,
    ...(retrievalFailureNote ? [`Retrieval failover note: ${retrievalFailureNote}`] : []),
    `AI Synthesis Provider: ${primaryProviderUsed} (${synthesisResult.modelUsed})`,
    ...allTraces
      .filter((t) => t.status === 'failed')
      .map((t) => `AI Provider Failed [${t.provider}]: ${t.errorReason ?? 'unknown'}`),
    ...wireContext.extractorLog,
    ...(editorial.verification_notes ?? []),
    ...refineNotes,
    ...normalizedScript.appliedTransformations.map((t) => `TTS Norm: ${t}`),
    ...visualResult.forensicLog,
  ];

  try {
    const ttsResult = await synthesizeBroadcastVoice({
      packageId,
      normalizedScriptBn: normalizedScript.normalizedText,
    });
    audioPath = ttsResult.audioPath;
    ttsEngineUsed = ttsResult.engineUsed;
    audioDurationSec = ttsResult.durationSec;
    pipelineNotes.push(...ttsResult.notes);
  } catch (ttsErr) {
    pipelineNotes.push(
      `TTS fallback warning (video remains active with silent AAC bed): ${
        ttsErr instanceof Error ? ttsErr.message : 'TTS unavailable'
      }`,
    );
  }

  const videoCaps = getVideoPipelineCapabilities();
  const tempRenderDir = path.join('/tmp', `bv-job-${packageId.replace(/[^A-Za-z0-9_-]/g, '')}`);
  try {
    if (params.cadenceType === 'peak_hour_video' || audioPath) {
      if (!videoCaps.ffmpegAvailable) {
        pipelineNotes.push(
          'FFmpeg binary unavailable at /usr/bin/ffmpeg; skipped MP4 muxing (card & article still published).',
        );
      } else {
        fs.mkdirSync(tempRenderDir, { recursive: true });
        videoPath = await renderBroadcastMp4({
          packageId,
          baseImagePath: visualResult.localImagePath,
          overlayPath: overlayOutPath,
          audioPath,
          durationSec: audioDurationSec,
          brollVideoPath: visualResult.localVideoBrollPath ?? null,
          workDir: tempRenderDir,
        });
        pipelineNotes.push(
          `FFmpeg 3-layer MP4 rendered in isolated /tmp job workspace (-threads 2 -preset ultrafast, ${Math.ceil(audioDurationSec)}s${visualResult.localVideoBrollPath ? ' + Pexels B-Roll' : ''}). YouTube upload=${videoCaps.youtubeUploadConfigured ? 'configured' : 'manual/OAuth-pending'}.`,
        );
      }
    }
  } catch (videoErr) {
    pipelineNotes.push(
      `FFmpeg video fallback warning (card & article still published): ${
        videoErr instanceof Error ? videoErr.message : 'FFmpeg error'
      }`,
    );
  }

  const holdReasons: string[] = [];
  if (verifiedSources.length === 0) holdReasons.push('no_verified_sources');
  if (editorial.verification_status === 'FLAGGED_FOR_HUMAN_REVIEW') {
    holdReasons.push('editorial_flagged');
  }
  if (!visualResult.contextualWeatherShadowMatch) {
    holdReasons.push('visual_context_mismatch');
  }
  const consistencyCheck = checkSingleSourceConsistency(
    singleSourceEvidenceText,
    `${editorial.headline_bn}\n${editorial.rewritten_body_bn}\n${normalizedScript.normalizedText}`,
  );
  if (!consistencyCheck.passed) {
    holdReasons.push('cross_story_bleed');
    pipelineNotes.push(
      `Single-source bleed guard flagged ungrounded entities: ${consistencyCheck.bleedFlags.join(', ')}`,
    );
  }
  const initialStatus: VerificationStatus =
    holdReasons.length > 0 ? 'FLAGGED_FOR_HUMAN_REVIEW' : 'VERIFIED';

  const strictContract: StrictNewsContract = {
    pipeline_meta: {
      outlet: 'বাংলার ভয়েস',
      cadence_type: params.cadenceType,
      publish_slot_bdt: publishSlotBdt,
      memory_dedup_hash: dedupHash,
      verification_status: initialStatus,
      category: articleCategory,
      slug: articleSlug,
      ai_provider_used: primaryProviderUsed,
    },
    editorial_article: {
      headline_bn: editorial.headline_bn,
      rewritten_body_bn: editorial.rewritten_body_bn,
      sources:
        verifiedSources.length > 0
          ? verifiedSources
          : [
              {
                name: 'Google Search Grounded Wire',
                url: 'https://news.google.com',
                relevance_score: 0.75,
              },
            ],
    },
    broadcast_script: {
      target_duration_sec: targetSec,
      wpm_standard: 149,
      word_count: normalizedScript.wordCount,
      normalized_tts_script_bn: normalizedScript.normalizedText,
      phonetic_glossary: editorial.phonetic_glossary ?? [],
      tts_engine_order: ['gemini_api', 'azure_bn_bd_nabanita', 'gcp_chirp3_hd'],
    },
    visual_assets: [
      {
        fallback_tier: visualResult.fallbackTier,
        visual_type: visualResult.visualType,
        mandatory_screen_label_bn: visualResult.mandatoryScreenLabelBn,
        source_platform: visualResult.sourcePlatform,
        license_verified: visualResult.licenseVerified,
        license_proof_url: visualResult.licenseProofUrl,
        tasl_credit: visualResult.taslCredit,
        forensics: {
          reverse_search_engines: ['Google Lens', 'Yandex', 'Bing', 'TinEye'],
          tineye_earliest_date: visualResult.tineyeEarliestDate,
          exif_verified: visualResult.exifVerified,
          c2pa_status: visualResult.c2paStatus,
          contextual_weather_shadow_match: visualResult.contextualWeatherShadowMatch,
        },
      },
    ],
    render_directives: {
      engine: 'remotion_ffmpeg',
      aspect_ratio: '16:9',
      base_color: '#0A0F1A',
      accent_color: accentColor,
      motion_easing: '0.5s ease-out',
      screen_elements: {
        visual_count: 1,
        headline_text: editorial.screen_headline_bn || editorial.headline_bn,
        micro_label: microLabel.slice(0, 74),
      },
    },
  };

  // Pre-Publish QC Gate Enforcement
  const qcReport = evaluateBroadcastQcGate(strictContract);
  if (!qcReport.passed) {
    strictContract.pipeline_meta.verification_status = 'FLAGGED_FOR_HUMAN_REVIEW';
    holdReasons.push(
      ...qcReport.checks
        .filter((check) => !check.passed && check.severity === 'blocking')
        .map((check) => `qc_${check.id}`),
    );
  }
  pipelineNotes.push(
    `Pre-Publish QC Gate: ${qcReport.score}% (${qcReport.passed ? 'PASS' : 'FLAGGED'})`,
  );

  recordEpisodicMemory({
    id: packageId,
    dedupHash,
    topicNormalized: editorial.topic_normalized_en || params.topicQuery,
    headlineBn: editorial.headline_bn,
    summaryBn: normalizedScript.normalizedText,
    cadenceType: params.cadenceType,
  }, safeTenantId);

  const [cardMirror, audioMirror] = await Promise.all([
    mirrorMediaFileToObjectStorage({
      localFilePath: broadcastCardPath,
      objectKey: `media/${safeTenantId}/${packageId}_broadcast.png`,
    }),
    audioPath
      ? mirrorMediaFileToObjectStorage({
          localFilePath: audioPath,
          objectKey: `media/${safeTenantId}/${packageId}.wav`,
        })
      : Promise.resolve(null),
  ]);
  pipelineNotes.push(`Object Storage [card]: ${cardMirror.detail}`);
  if (audioMirror) pipelineNotes.push(`Object Storage [audio]: ${audioMirror.detail}`);
  if (videoPath) pipelineNotes.push('Video storage: YouTube Data API v3 only (zero raw MP4 stored in Supabase Storage or Render disk).');

  if (!videoPath && (params.cadenceType === 'peak_hour_video' || audioPath)) {
    const fallbackResult = await dispatchGitHubVideoRenderFallback({
      packageId,
      tenantId: safeTenantId,
      headlineBn: editorial.screen_headline_bn || editorial.headline_bn,
      microLabelBn: microLabel.slice(0, 74),
      accentColor,
      imageUrl: cardMirror.publicUrl,
      audioUrl: audioMirror?.publicUrl ?? null,
      durationSec: audioDurationSec,
      uploadToYoutube: videoCaps.youtubeUploadConfigured,
    });
    pipelineNotes.push(`Video Render Fallback: ${fallbackResult.reason}`);
  }

  saveBroadcastPackage({
    id: packageId,
    topicQuery: params.topicQuery,
    contract: strictContract,
    cardImagePath: broadcastCardPath,
    audioPath,
    videoPath,
    ttsEngineUsed,
    audioDurationSec,
    phashHex: visualResult.phashHex,
    verificationNotes: pipelineNotes,
  }, safeTenantId);

  const bodyParas = strictContract.editorial_article.rewritten_body_bn
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const durSec = Math.max(40, Math.round(audioDurationSec || 42));
  const mins = Math.floor(durSec / 60);
  const secs = durSec % 60;
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  const durLabel = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`.replace(
    /\d/g,
    (d) => bnDigits[Number(d)],
  );

  const publishedArticleRecord = {
    id: packageId,
    slug: articleSlug,
    category: articleCategory,
    headline: strictContract.editorial_article.headline_bn,
    deck: bodyParas[0] ?? strictContract.broadcast_script.normalized_tts_script_bn,
    bodyParagraphs:
      bodyParas.length > 0
        ? bodyParas
        : [strictContract.broadcast_script.normalized_tts_script_bn],
    imageUrl: cardMirror.publicUrl ?? `/api/media/${packageId}_broadcast.png`,
    imageAlt: strictContract.editorial_article.headline_bn,
    captionBn: visualResult.mandatoryScreenLabelBn
      ? `${visualResult.mandatoryScreenLabelBn} · স্বয়ংক্রিয়ভাবে যাচাইকৃত সংবাদ চিত্র`
      : 'স্বয়ংক্রিয়ভাবে যাচাইকৃত সংবাদ চিত্র',
    photoCredit: visualResult.taslCredit,
    aspectRatio: '16:9' as const,
    imageWidth: 1280,
    imageHeight: 720,
    publishedLabel: `BDT ${publishSlotBdt.slice(11, 16)} · স্বয়ংক্রিয় বুলেটিন`,
    readMinutes: '২ মিনিট পড়া',
    audioDurationSec: durSec,
    audioDurationLabel: durLabel,
    anchorScriptBn: strictContract.broadcast_script.normalized_tts_script_bn,
    sourceName: verifiedSources[0]?.name ?? 'বাংলার ভয়েস ডেস্ক',
    sourceUrl: verifiedSources[0]?.url ?? 'https://banglar-voice-studio.vercel.app',
    isBreaking: accentColor === '#D9232E',
    audioUrl: audioMirror?.publicUrl ?? (audioPath ? `/api/media/${packageId}.wav` : null),
    screenLabelBn: visualResult.mandatoryScreenLabelBn,
  };

  if (isSensitiveStoryText(`${params.topicQuery} ${editorial.headline_bn}`)) {
    strictContract.pipeline_meta.verification_status = 'FLAGGED_FOR_HUMAN_REVIEW';
    pipelineNotes.push('Sensitive-story gate held article for human editor approval.');
    holdReasons.push('sensitive_story');
  }
  const isRefusalOutput =
    /পাওয়া যায়নি|কোনো নিউজ|নিশ্চিত খবর নেই|তথ্য অনুপস্থিত|সংগ্রহে ব্যর্থতা|no news found|failed to fetch/i.test(
      `${editorial.headline_bn} ${editorial.rewritten_body_bn ?? ''}`,
    );
  if (isRefusalOutput) {
    strictContract.pipeline_meta.verification_status = 'FLAGGED_FOR_HUMAN_REVIEW';
    pipelineNotes.push('Refusal/empty-fetch filter blocked non-news output.');
    holdReasons.push('refusal_output');
  }
  const isVerifiedForAutoPublish =
    !isRefusalOutput &&
    qcReport.passed &&
    strictContract.pipeline_meta.verification_status === 'VERIFIED';
  if (isVerifiedForAutoPublish) {
    upsertPublicArticle(publishedArticleRecord, safeTenantId);
    upsertDailyEpaperFromArticle(publishedArticleRecord, safeTenantId);
  } else {
    pipelineNotes.push(`Held pending human review (QC=${qcReport.score}%, status=${strictContract.pipeline_meta.verification_status}).`);
  }

  const appOriginRaw = process.env.APP_URL?.trim().replace(/\/+$/, '');
  const canonicalOrigin =
    appOriginRaw && appOriginRaw.startsWith('https://')
      ? appOriginRaw
      : 'https://banglar-voice-studio.vercel.app';
  const canonicalArticleUrl = `${canonicalOrigin}/news/${articleSlug}`;

  recordSocialPublishLog({
    id: `soc_${packageId}`,
    packageId,
    channel: 'portal',
    status: isVerifiedForAutoPublish ? 'published' : 'queued',
    externalRef: canonicalArticleUrl,
    detail: `Pipeline persisted [${articleCategory}] article, card & daily E-Paper via ${primaryProviderUsed} (${strictContract.pipeline_meta.verification_status}).`,
  }, safeTenantId);

  recordSocialPublishLog({
    id: `soc_tv_${packageId}`,
    packageId,
    channel: 'tv_playout',
    status:
      qcReport.passed && strictContract.pipeline_meta.verification_status === 'VERIFIED'
        ? 'published'
        : 'queued',
    externalRef: `${canonicalOrigin}/editorial-desk?role=tv`,
    detail: `TV 10-foot playout queue ${qcReport.passed ? 'PASSED' : 'FLAGGED'} (${qcReport.score}% QC).`,
  }, safeTenantId);

  let youtubeWatchUrl: string | undefined;
  let uploadedYoutubeId: string | null = null;
  try {
    if (videoPath && isVerifiedForAutoPublish) {
      const ytUpload = await uploadBroadcastMp4ToYouTube(
        {
          videoPath,
          titleBn: editorial.headline_bn,
          descriptionBn: publishedArticleRecord.deck,
          categoryBn: articleCategory,
          screenLabelBn: visualResult.mandatoryScreenLabelBn ?? 'প্রতীকী ছবি',
          taslCredit: visualResult.taslCredit,
          articleUrl: canonicalArticleUrl,
        },
        { tenantId: safeTenantId },
      );
      pipelineNotes.push(ytUpload.reason);
      if (ytUpload.watchUrl) youtubeWatchUrl = ytUpload.watchUrl;
      if (ytUpload.uploaded && ytUpload.youtubeVideoId) {
        uploadedYoutubeId = ytUpload.youtubeVideoId;
        upsertYouTubeVideo({
          id: `yt_${packageId}`,
          youtubeVideoId: ytUpload.youtubeVideoId,
          titleBn: editorial.headline_bn,
          category: articleCategory,
          durationLabel: durLabel,
          screenLabelBn: visualResult.mandatoryScreenLabelBn ?? 'প্রতীকী ছবি',
          taslCredit: visualResult.taslCredit,
          publishedAtLabel: `BDT ${publishSlotBdt.slice(11, 16)} · অটো-হাব`,
          sortOrder: 0,
          isFeatured: true,
        }, safeTenantId);
      }
      recordSocialPublishLog({
        id: `soc_yt_${packageId}`,
        packageId,
        channel: 'youtube',
        status: ytUpload.status,
        externalRef: ytUpload.watchUrl ?? '',
        detail: ytUpload.reason,
      }, safeTenantId);
    }
  } finally {
    if (params.videoSlotDateBdt && params.videoSlotIndex) {
      const slotStatus = uploadedYoutubeId ? 'published' : 'failed';
      updateVideoSlotLocal({
        slotDateBdt: params.videoSlotDateBdt,
        slotIndex: params.videoSlotIndex,
        status: slotStatus,
        youtubeId: uploadedYoutubeId,
      });
      await updateVideoSlotInCloud({
        slotDateBdt: params.videoSlotDateBdt,
        slotIndex: params.videoSlotIndex,
        status: slotStatus,
        youtubeId: uploadedYoutubeId,
      });
    }
    try {
      fs.rmSync(tempRenderDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on ephemeral /tmp workspace
    }
  }

  if (isVerifiedForAutoPublish) await dispatchVerifiedPackageToSocial({
    packageId,
    headlineBn: editorial.headline_bn,
    summaryBn: publishedArticleRecord.deck,
    articleUrl: canonicalArticleUrl,
    cardImagePath: broadcastCardPath,
    videoPath: null,
    youtubeWatchUrl,
    categoryBn: articleCategory,
    isBreaking: accentColor === '#D9232E',
    taslCredit: visualResult.taslCredit,
    tenantId: safeTenantId,
  });

  // Update persisted package verification notes with YouTube upload trace if appended
  saveBroadcastPackage({
    id: packageId,
    topicQuery: params.topicQuery,
    contract: strictContract,
    cardImagePath: broadcastCardPath,
    audioPath,
    videoPath: null,
    ttsEngineUsed,
    audioDurationSec,
    phashHex: visualResult.phashHex,
    verificationNotes: pipelineNotes,
  }, safeTenantId);

  updateSchedulerRun(
    params.cadenceType,
    strictContract.pipeline_meta.verification_status,
    `Pipeline ${isVerifiedForAutoPublish ? 'published' : 'held'} ${articleSlug} [${articleCategory}] via ${primaryProviderUsed}; hold_reasons=${holdReasons.length ? [...new Set(holdReasons)].join(',') : 'none'}`,
    safeTenantId,
    params.videoSlotKey,
  );

  return {
    packageRecord: {
      id: packageId,
      topicQuery: params.topicQuery,
      contract: strictContract,
      cardImageUrl: cardMirror.publicUrl ?? `/api/media/${packageId}_broadcast.png`,
      audioUrl: audioMirror?.publicUrl ?? (audioPath ? `/api/media/${packageId}.wav` : null),
      videoUrl: youtubeWatchUrl ?? null,
      ttsEngineUsed,
      audioDurationSec,
      phashHex: visualResult.phashHex,
      verificationNotes: pipelineNotes,
      aiProviderUsed: primaryProviderUsed,
      providerTraces: allTraces,
      reverseSearchLinks: visualResult.reverseSearchLinks,
      qcReport,
      createdAtUtc: new Date().toISOString(),
    },
  };
}
