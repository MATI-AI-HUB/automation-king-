import { computeWordBudget } from './normalizerCore.ts';
import type { StrictNewsContract } from './types.ts';

export interface QcCheckItem {
  id: string;
  label: string;
  passed: boolean;
  severity: 'blocking' | 'warning';
  detail: string;
}

export interface QcGateReport {
  passed: boolean;
  score: number;
  checks: QcCheckItem[];
  blockingFailures: string[];
  warnings: string[];
}

const RAW_URL_REGEX = /(https?:\/\/\S+|www\.\S+)/i;
const PERSONAL_EMAIL_REGEX = /@gmail\.com/i;
const RAW_IMAGE_CREDIT_REGEX = /\(\s*image\s+credit\s*:/i;
const BENGALI_CHAR_REGEX = /[\u0980-\u09FF]/;
const LEFTOVER_DIGIT_OR_SYMBOL_REGEX = /[0-9০-৯%$৳?!]/;
const BDT_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+06:00$/;
const ARTICLE_MIN_WORDS = 180;
const ARTICLE_MAX_WORDS = 250;

function countBanglaTextWords(text: string): number {
  return text.trim().split(/\s+/u).filter((token) => token.length > 0).length;
}

export function getEditorialRepairCheckIds(params: {
  headline: string;
  body: string;
  verificationStatus: StrictNewsContract['pipeline_meta']['verification_status'];
  normalizedScript: string;
  scriptWordCount: number;
  targetDurationSec: number;
}): string[] {
  const checks: string[] = [];
  const { headline, body, verificationStatus, normalizedScript } = params;
  const articleWordCount = countBanglaTextWords(body);
  const hasRawUrlOrGmail =
    RAW_URL_REGEX.test(headline) ||
    RAW_URL_REGEX.test(body) ||
    RAW_URL_REGEX.test(normalizedScript) ||
    PERSONAL_EMAIL_REGEX.test(body) ||
    PERSONAL_EMAIL_REGEX.test(normalizedScript) ||
    RAW_IMAGE_CREDIT_REGEX.test(body) ||
    RAW_IMAGE_CREDIT_REGEX.test(headline);
  if (hasRawUrlOrGmail) checks.push('clean_prose_no_urls');
  if (!BENGALI_CHAR_REGEX.test(headline)) checks.push('bangla_headline_required');
  if (articleWordCount < ARTICLE_MIN_WORDS || articleWordCount > ARTICLE_MAX_WORDS) {
    checks.push('autopilot_article_depth');
  }
  const budget = computeWordBudget(params.targetDurationSec);
  if (
    params.scriptWordCount < budget.minWords - 5 ||
    params.scriptWordCount > budget.maxWords + 5
  ) {
    checks.push('tts_word_budget');
  }
  if (LEFTOVER_DIGIT_OR_SYMBOL_REGEX.test(normalizedScript)) {
    checks.push('tts_normalization_clean');
  }
  if (headline.trim().length > 88) checks.push('headline_length');
  if (verificationStatus === 'FLAGGED_FOR_HUMAN_REVIEW') {
    checks.push('editorial_flagged');
  }
  return checks;
}

export function evaluateBroadcastQcGate(contract: StrictNewsContract): QcGateReport {
  const checks: QcCheckItem[] = [];

  // 1. Headline & Screen Text Discipline
  const headline = contract.editorial_article.headline_bn.trim();
  checks.push({
    id: 'headline_length',
    label: 'Headline Length (<= 88 chars)',
    passed: headline.length > 0 && headline.length <= 88,
    severity: 'warning',
    detail: `${headline.length} chars`,
  });

  // 2. Zero Raw URLs or @gmail leaks inside prose / script
  const body = contract.editorial_article.rewritten_body_bn;
  const script = contract.broadcast_script.normalized_tts_script_bn;
  const hasRawUrlOrGmail =
    RAW_URL_REGEX.test(headline) ||
    RAW_URL_REGEX.test(body) ||
    RAW_URL_REGEX.test(script) ||
    PERSONAL_EMAIL_REGEX.test(body) ||
    PERSONAL_EMAIL_REGEX.test(script) ||
    RAW_IMAGE_CREDIT_REGEX.test(body) ||
    RAW_IMAGE_CREDIT_REGEX.test(headline);
  checks.push({
    id: 'clean_prose_no_urls',
    label: 'Zero Raw URLs, Image Credits, or Personal Email Leaks',
    passed: !hasRawUrlOrGmail,
    severity: 'blocking',
    detail: hasRawUrlOrGmail ? 'Found raw URL, Image credit leak, or @gmail in editorial text' : 'Clean editorial prose',
  });

  // 2b. Bangla Headline Discipline (Block untranslated English-only headlines)
  const hasBanglaHeadline = BENGALI_CHAR_REGEX.test(headline);
  checks.push({
    id: 'bangla_headline_required',
    label: 'Bangla Headline Required (No Untranslated English)',
    passed: hasBanglaHeadline,
    severity: 'blocking',
    detail: hasBanglaHeadline ? 'Contains Bangla script' : 'Untranslated English-only headline blocked',
  });

  // 3. Strict BDT (+06:00) Publish Slot Format
  const bdtValid = BDT_TIMESTAMP_REGEX.test(contract.pipeline_meta.publish_slot_bdt);
  checks.push({
    id: 'bdt_slot_format',
    label: 'Strict BDT (+06:00) ISO Timestamp',
    passed: bdtValid,
    severity: 'blocking',
    detail: contract.pipeline_meta.publish_slot_bdt,
  });

  // 4. Autonomous article depth (180-250 Bangla words). This is blocking for autopilot.
  const articleWordCount = countBanglaTextWords(contract.editorial_article.rewritten_body_bn);
  const articleDepthOk =
    articleWordCount >= ARTICLE_MIN_WORDS && articleWordCount <= ARTICLE_MAX_WORDS;
  checks.push({
    id: 'autopilot_article_depth',
    label: 'Autopilot Article Depth (180-250 Bangla Words)',
    passed: articleDepthOk,
    severity: 'blocking',
    detail: `${articleWordCount} words`,
  });

  // 4. Broadcast Script Word Budget (149 WPM, 40-45s)
  const budget = computeWordBudget(contract.broadcast_script.target_duration_sec);
  const wc = contract.broadcast_script.word_count;
  const wordBudgetOk = wc >= budget.minWords - 5 && wc <= budget.maxWords + 5;
  checks.push({
    id: 'tts_word_budget',
    label: `149 WPM Word Budget (${budget.minWords}-${budget.maxWords} words)`,
    passed: wordBudgetOk,
    severity: 'warning',
    detail: `${wc} words (target ${budget.targetWords})`,
  });

  // 5. TTS Normalization Completeness (No raw digits, %, $, ৳, ?, !)
  const ttsClean = !LEFTOVER_DIGIT_OR_SYMBOL_REGEX.test(script);
  checks.push({
    id: 'tts_normalization_clean',
    label: 'TTS Script Fully Spoken-Normalized (No digits/%/$/?/!)',
    passed: ttsClean,
    severity: 'blocking',
    detail: ttsClean ? '100% spoken-word ready' : 'Detected unnormalized digit or symbol in TTS script',
  });

  // 6. Grounded Source Attribution
  const hasSources =
    contract.editorial_article.sources.length > 0 &&
    contract.editorial_article.sources.every((s) => s.url.startsWith('https://'));
  checks.push({
    id: 'verified_sources',
    label: 'Verified HTTPS Source Attribution',
    passed: hasSources,
    severity: 'blocking',
    detail: `${contract.editorial_article.sources.length} source(s)`,
  });

  // 7. Visual License & Mandatory Label Compliance (Principle 2)
  const asset = contract.visual_assets[0];
  const labelOk = Boolean(
    asset &&
      asset.license_verified &&
      asset.tasl_credit.includes('|') &&
      (asset.visual_type === 'exact_footage'
        ? asset.mandatory_screen_label_bn === null
        : asset.mandatory_screen_label_bn !== null),
  );
  checks.push({
    id: 'visual_license_tasl',
    label: 'Zero Copyright Risk (Verified License + TASL + Mandatory Label)',
    passed: labelOk,
    severity: 'blocking',
    detail: asset
      ? `Tier ${asset.fallback_tier} (${asset.visual_type}) · Label=${asset.mandatory_screen_label_bn ?? 'null'}`
      : 'No visual asset',
  });

  // 8. Brand Kit & "Show Less, Look More Expensive" 3-Element Screen Limit
  const rd = contract.render_directives;
  const brandOk =
    (rd.base_color === '#0A0F1A' || rd.base_color === '#121417') &&
    (rd.accent_color === '#D4AF37' || rd.accent_color === '#D9232E') &&
    rd.screen_elements.visual_count === 1 &&
    Boolean(rd.screen_elements.headline_text.trim()) &&
    Boolean(rd.screen_elements.micro_label.trim());
  checks.push({
    id: 'brand_kit_compliance',
    label: 'Locked Brand Kit & <=3 Screen Elements',
    passed: brandOk,
    severity: 'blocking',
    detail: `${rd.base_color} / ${rd.accent_color} · ${rd.motion_easing}`,
  });

  const blockingFailures = checks
    .filter((c) => !c.passed && c.severity === 'blocking')
    .map((c) => `${c.label}: ${c.detail}`);
  const warnings = checks
    .filter((c) => !c.passed && c.severity === 'warning')
    .map((c) => `${c.label}: ${c.detail}`);

  const passedCount = checks.filter((c) => c.passed).length;
  const score = Math.round((passedCount / checks.length) * 100);

  return {
    passed: blockingFailures.length === 0,
    score,
    checks,
    blockingFailures,
    warnings,
  };
}
