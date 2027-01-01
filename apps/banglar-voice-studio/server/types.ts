import type { QcGateReport } from './qcGate.ts';

export type CadenceType = '14_min_article' | 'peak_hour_video';
export type VerificationStatus = 'VERIFIED' | 'FLAGGED_FOR_HUMAN_REVIEW';
export type VisualType =
  | 'exact_footage'
  | 'archive'
  | 'cc_pd'
  | 'stock'
  | 'ai_reconstructed'
  | 'graphics_card';

export type MandatoryScreenLabelBn = 'আর্কাইভ ফুটেজ' | 'প্রতীকী ছবি' | 'পুনর্নির্মিত দৃশ্য';

export type AdminRoleName =
  | 'Editor-in-Chief'
  | 'Fact-Checker'
  | 'Broadcast Producer'
  | 'Field Reporter'
  | 'Compliance Auditor';

export type KillSwitchKey =
  | 'emergency_broadcast_freeze'
  | 'block_unverified_assets'
  | 'autopilot_master_pause'
  | 'tv_breaking_banner_override';

export interface PolicyCheckDetail {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface PolicyGateResult {
  allowed: boolean;
  violations: string[];
  checks: PolicyCheckDetail[];
}

export interface FieldSubmissionRecord {
  id: string;
  reporterName: string;
  locationBn: string;
  headlineBn: string;
  summaryBn: string;
  sourceCitation: string;
  visualType: VisualType;
  mandatoryScreenLabelBn: MandatoryScreenLabelBn | null;
  licenseVerified: boolean;
  licenseProofUrl: string;
  taslCredit: string;
  exifVerified: boolean;
  exifSummary: string;
  c2paStatus: 'valid' | 'absent';
  phashHex: string;
  imagePreviewUrl: string;
  policyPassed: boolean;
  policyViolations: string[];
  reviewStatus:
    | 'pending_human_approval'
    | 'pending_review'
    | 'needs_info'
    | 'ready_for_approval'
    | 'approved'
    | 'rejected';
  reviewedByRole?: string | null;
  reviewedAtUtc?: string | null;
  reviewNote?: string | null;
  aiMissingFields?: string[];
  aiFeedbackBn?: string | null;
  aiScore?: number | null;
  needsInfoAtUtc?: string | null;
  supabaseReportId?: string | null;
  requiresAuthorityApproval?: boolean;
  mediaKind?: 'image' | 'video' | 'mixed';
  videoUrl?: string | null;
  videoStoragePath?: string | null;
  videoMimeType?: string | null;
  videoSizeBytes?: number | null;
  videoDurationSec?: number | null;
  isBreaking?: boolean;
  parentRef?: string | null;
  updateSeq?: number;
  publicMediaUrl?: string | null;
  syncStatus: 'synced' | 'offline_queued';
  createdAtUtc: string;
}

export type AgentAutonomyTier = 'assisted_hitl' | 'policy_fast_track';
export type CircuitBreakerChannel = 'facebook' | 'telegram' | 'supabase' | 'video_queue';
export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

export interface AiAgentConfigRecord {
  autonomyTier: AgentAutonomyTier;
  fastTrackMinScore: number;
  maxRetryAttempts: number;
  updatedByRole: string;
  updatedAtUtc: string;
}

export interface ChannelCircuitBreakerRecord {
  channel: CircuitBreakerChannel;
  state: CircuitBreakerState;
  failureCount: number;
  failureThreshold: number;
  cooldownSeconds: number;
  openedUntilUtc: string | null;
  lastError: string | null;
  updatedAtUtc: string;
}

export interface AiAgentRunRecord {
  id: string;
  idempotencyKey: string;
  submissionId: string | null;
  decision: string;
  status: 'running' | 'completed' | 'retry_scheduled' | 'failed_dlq' | 'skipped_duplicate';
  attemptCount: number;
  channels: string[];
  lastError: string | null;
  createdAtUtc: string;
}

export interface RbacRoleRecord {
  roleName: AdminRoleName;
  labelBn: string;
  canSubmitField: boolean;
  canVerifyForensics: boolean;
  canProduceStudio: boolean;
  canAirTv: boolean;
  canToggleKillSwitch: boolean;
  description: string;
}

export interface KillSwitchRecord {
  switchKey: KillSwitchKey;
  label: string;
  description: string;
  enabled: boolean;
  updatedByRole: AdminRoleName;
  updatedAtUtc: string;
}

export interface ComplianceAuditLogRecord {
  id: number;
  actorRole: string;
  surface: 'reader' | 'reporter' | 'studio' | 'admin' | 'tv';
  action: string;
  outcome: 'ALLOWED' | 'BLOCKED' | 'UPDATED';
  detail: string;
  createdAtUtc: string;
}

export type YouTubeBroadcastStatus = 'upcoming' | 'live' | 'ended_vod';

export interface YouTubeLiveStateRecord {
  youtubeLiveVideoId: string;
  youtubeBroadcastStatus: YouTubeBroadcastStatus;
  isLiveNow: boolean;
  vodUrl: string | null;
  titleBn: string;
  articleId: string | null;
  thumbnailUrl: string | null;
  updatedAtUtc: string;
}

export interface VideoQuotaStatusRecord {
  bdtDate: string;
  dailyLimit: number;
  usedToday: number;
  remaining: number;
  quotaAvailable: boolean;
  articlesUncapped: boolean;
}

export interface TvPlayoutItem {
  id: string;
  headlineBn: string;
  microLabelBn: string;
  accentColor: '#D4AF37' | '#D9232E';
  imageUrl: string;
  visualType: VisualType;
  mandatoryScreenLabelBn: MandatoryScreenLabelBn | null;
  taslCredit: string;
  sourceCitation: string;
  durationSec: number;
  policyResult: PolicyGateResult;
  origin: 'studio_package' | 'field_submission' | 'flagship_desk';
  youtubeLiveVideoId?: string | null;
  youtubeBroadcastStatus?: YouTubeBroadcastStatus | null;
  isLiveNow?: boolean;
  vodUrl?: string | null;
}

export type AiProviderId = 'gemini' | 'groq' | 'openrouter' | 'meta' | 'agnes';

export interface ProviderAttemptTrace {
  provider: AiProviderId;
  model: string;
  task: 'text' | 'json' | 'grounded_search' | 'vision';
  status: 'succeeded' | 'failed' | 'skipped_no_key';
  httpStatus?: number;
  latencyMs: number;
  errorReason?: string;
  atUtc: string;
}

export interface CloudErrorEntry {
  table: string;
  operation: 'init' | 'upsert' | 'insert' | 'delete' | 'select';
  message: string;
  atUtc: string;
}

export interface StrictNewsContract {
  pipeline_meta: {
    outlet: 'বাংলার ভয়েস';
    cadence_type: CadenceType;
    publish_slot_bdt: string;
    memory_dedup_hash: string;
    verification_status: VerificationStatus;
    category?: string;
    slug?: string;
    ai_provider_used?: AiProviderId;
  };
  editorial_article: {
    headline_bn: string;
    rewritten_body_bn: string;
    sources: Array<{
      name: string;
      url: string;
      relevance_score: number;
    }>;
  };
  broadcast_script: {
    target_duration_sec: number;
    wpm_standard: 149;
    word_count: number;
    normalized_tts_script_bn: string;
    phonetic_glossary: Array<{
      term: string;
      pronunciation_bn: string;
    }>;
    tts_engine_order: string[];
  };
  visual_assets: Array<{
    fallback_tier: number;
    visual_type: VisualType;
    mandatory_screen_label_bn: MandatoryScreenLabelBn | null;
    source_platform: string;
    license_verified: boolean;
    license_proof_url: string;
    tasl_credit: string;
    forensics: {
      reverse_search_engines: string[];
      tineye_earliest_date: string;
      exif_verified: boolean;
      c2pa_status: 'valid' | 'absent';
      contextual_weather_shadow_match: boolean;
    };
  }>;
  render_directives: {
    engine: 'remotion_ffmpeg';
    aspect_ratio: '16:9';
    base_color: '#0A0F1A';
    accent_color: '#D4AF37' | '#D9232E';
    motion_easing: '0.5s ease-out';
    screen_elements: {
      visual_count: 1;
      headline_text: string;
      micro_label: string;
    };
  };
}

export interface BroadcastPackageRecord {
  id: string;
  topicQuery: string;
  contract: StrictNewsContract;
  cardImageUrl: string;
  audioUrl: string | null;
  videoUrl: string | null;
  ttsEngineUsed: string;
  audioDurationSec: number;
  phashHex: string;
  verificationNotes: string[];
  aiProviderUsed?: AiProviderId;
  providerTraces?: ProviderAttemptTrace[];
  reverseSearchLinks?: Record<string, string>;
  qcReport?: QcGateReport;
  createdAtUtc: string;
}

export interface YouTubeVideoRecord {
  id: string;
  youtubeVideoId: string;
  titleBn: string;
  category: string;
  durationLabel: string;
  screenLabelBn: MandatoryScreenLabelBn;
  taslCredit: string;
  publishedAtLabel: string;
  sortOrder: number;
  isFeatured: boolean;
  createdAtUtc: string;
}

export interface EpaperSectionItem {
  pageNumber: number;
  sectionBn: string;
  headlineBn: string;
  summaryBn: string;
}

export interface EpaperEditionRecord {
  id: string;
  editionDate: string;
  editionLabelBn: string;
  leadHeadlineBn: string;
  leadSummaryBn: string;
  pageCount: number;
  sections: EpaperSectionItem[];
  coverImageUrl: string;
  taslCredit: string;
  createdAtUtc: string;
}

export interface PublicArticleRecord {
  id: string;
  slug: string;
  category: string;
  headline: string;
  deck: string;
  bodyParagraphs: string[];
  headlineEn?: string;
  deckEn?: string;
  bodyParagraphsEn?: string[];
  imageUrl: string;
  imageAlt: string;
  captionBn: string;
  photoCredit: string;
  aspectRatio: '16:9' | '3:2';
  imageWidth: number;
  imageHeight: number;
  publishedAt?: string;
  publishedLabel: string;
  readMinutes: string;
  audioDurationSec: number;
  audioDurationLabel: string;
  anchorScriptBn: string;
  sourceName: string;
  sourceUrl: string;
  isBreaking?: boolean;
  audioUrl?: string | null;
  screenLabelBn?: string | null;
  youtubeLiveVideoId?: string | null;
  youtubeBroadcastStatus?: YouTubeBroadcastStatus | null;
  isLiveNow?: boolean;
  vodUrl?: string | null;
}

export interface NewsletterSubscriberRecord {
  id: string;
  email: string;
  status: 'active' | 'unsubscribed';
  preferredEdition: string;
  subscribedAtUtc: string;
}

export interface AiProviderKeyMetadata {
  providerId: string;
  displayName: string;
  keyHint: string;
  isActive: boolean;
  updatedByRole: string;
  updatedAtUtc: string;
}

export interface SocialPublishLogRecord {
  id: string;
  packageId: string;
  channel: 'youtube' | 'facebook' | 'x_wire' | 'portal' | 'tv_playout';
  status: 'published' | 'queued' | 'blocked';
  externalRef: string;
  detail: string;
  createdAtUtc: string;
}

export type DbBackendMode = 'postgres' | 'supabase_rest' | 'sqlite_local';

export type StudioCheckId =
  | 'public_reader_feed'
  | 'reporter_submission_audit'
  | 'studio_ai_vault'
  | 'social_photo_card_outbox'
  | 'tv_playout_policy';

export interface StudioHealthCheckItem {
  id: StudioCheckId;
  label: string;
  status: 'PASS' | 'FAIL';
  latencyMs: number;
  summary: string;
  metrics: Record<string, string | number | boolean>;
}

export interface StudioFullE2ECheckReport {
  ok: boolean;
  overallStatus: 'PASS' | 'FAIL';
  checkedAtUtc: string;
  dbBackend: DbBackendMode;
  checks: StudioHealthCheckItem[];
}
