import chittagongPortImg from '../assets/images/chittagong_port_dawn_1797377646183.jpg';
import dhakaSkylineImg from '../assets/images/dhaka_skyline_economy_1797377645183.jpg';
import globalSummitImg from '../assets/images/global_diplomacy_summit_1797377643813.jpg';
import aiLabImg from '../assets/images/semiconductor_ai_lab_1797377646859.jpg';

export const NEWS_CATEGORIES = [
  'সব',
  'বাংলাদেশ',
  'অর্থনীতি',
  'বাণিজ্য',
  'বিশ্ব',
  'প্রযুক্তি',
  'জলবায়ু',
  'রাজনীতি',
  'খেলাধুলা',
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export interface NewsArticle {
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
}

export interface PipelineStageSpec {
  step: string;
  title: string;
  owner: string;
  summary: string;
  guardrails: string[];
  codeLabel: string;
  codeSnippet: string;
}

export interface OpsOpportunitySpec {
  rank: number;
  title: string;
  impact: string;
  ease: string;
  risk: string;
  timeSaved: string;
  roi: string;
  toolsNeeded: string;
  mcpApps: string[];
  whatCouldGoWrong: string;
  humanReview: string;
  easiestTest: string;
  setupSteps: string;
}

export const ARTICLES: NewsArticle[] = [
  {
    id: 'dhaka-metro-corridor-2026',
    slug: 'dhaka-metro-corridor-investment',
    category: 'অর্থনীতি',
    headline: 'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
    deck: 'রাজধানীর প্রধান অর্থনৈতিক অঞ্চলের সঙ্গে দ্রুতগতির গণপরিবহন যুক্ত হওয়ায় সরবরাহ ব্যবস্থায় গতি এসেছে বলে জানিয়েছে অর্থনৈতিক সমীক্ষা।',
    bodyParagraphs: [
      'ঢাকার প্রধান বাণিজ্যিক করিডোর ঘিরে নতুন প্রাতিষ্ঠানিক বিনিয়োগ বাড়তে শুরু করেছে। মেট্রোরেল ও এলিভেটেড সংযোগ সড়কের কারণে অফিস ও খুচরা বাণিজ্যিক এলাকায় দৈনিক যাতায়াত সময় গড়ে ৩৮ শতাংশ কমেছে বলে সাম্প্রতিক সমীক্ষায় উঠে এসেছে।',
      'অর্থনীতিবিদদের মতে, পরিবহন খাতে সময় ও জ্বালানি ব্যয় সাশ্রয় হওয়ায় ক্ষুদ্র ও মাঝারি উদ্যোক্তাদের পরিচালন খরচ প্রায় ১৮ শতাংশ পর্যন্ত হ্রাস পেতে পারে।',
      'তবে দীর্ঘমেয়াদী সুফল ধরে রাখতে হলে স্টেশন-সংলগ্ন ফিডার বাস সার্ভিস এবং ডিজিটাল টিকিটিং ব্যবস্থার সমন্বয় জরুরি বলে প্রতিবেদনে উল্লেখ করা হয়েছে।',
    ],
    imageUrl: dhakaSkylineImg,
    imageAlt: 'সন্ধ্যায় ঢাকার বাণিজ্যিক এলাকা ও মেট্রোরেল ভায়াডাক্টের দৃশ্য',
    captionBn: 'সন্ধ্যার আলোয় ঢাকার মতিঝিল-ফার্মগেট মেট্রোরেল করিডোর ও বাণিজ্যিক অঞ্চলের সংযোগ সড়ক।',
    photoCredit: 'বাংলার ভয়েস আর্কাইভ · ফটোগ্রাফি ডেস্ক',
    aspectRatio: '16:9',
    imageWidth: 1280,
    imageHeight: 720,
    publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ২৫ মিনিট আগে',
    readMinutes: '৪ মিনিট পড়া',
    audioDurationSec: 85,
    audioDurationLabel: '০১:২৫',
    anchorScriptBn:
      'ঢাকার প্রধান বাণিজ্যিক করিডোর ঘিরে নতুন বিনিয়োগ বাড়তে শুরু করেছে। অর্থনৈতিক সমীক্ষায় দেখা গেছে, মেট্রোরেল সংযোগের ফলে যাতায়াত সময় কমেছে এবং পরিবহন ব্যয় আঠারো শতাংশ পর্যন্ত কমতে পারে।',
    sourceName: 'Bangladesh Economic Review',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/economic-review',
    isBreaking: true,
    screenLabelBn: 'প্রতীকী ছবি',
  },
  {
    id: 'geneva-digital-trade-2026',
    slug: 'geneva-digital-customs-accord',
    category: 'বিশ্ব',
    headline: 'জেনেভা সম্মেলনে ডিজিটাল শুল্ক ও সরবরাহ নিরাপত্তা চুক্তিতে ঐকমত্য',
    deck: 'উন্নয়নশীল দেশগুলোর রপ্তানি প্রক্রিয়া সহজ করতে সীমান্ত-পারাপার কাগজপত্র শতভাগ ডিজিটাল করার প্রস্তাব গৃহীত হয়েছে।',
    bodyParagraphs: [
      'জেনেভায় অনুষ্ঠিত আন্তর্জাতিক বাণিজ্য সম্মেলনে ৪২টি দেশের প্রতিনিধিরা ডিজিটাল কাস্টমস ক্লিয়ারেন্স ও স্বয়ংক্রিয় শুল্ক যাচাইকরণ কাঠামোয় একমত হয়েছেন।',
      'নতুন এই কাঠামোর আওতায় বন্দর থেকে পণ্য খালাসের সময়সীমা ৩০ শতাংশ কমে আসবে এবং মধ্যস্বত্বভোগী ব্যয় উল্লেখযোগ্যভাবে কমবে বলে আশা করা হচ্ছে।',
    ],
    imageUrl: globalSummitImg,
    imageAlt: 'আন্তর্জাতিক কূনৈতিক সম্মেলন কক্ষের মঞ্চ ও মাইক্রোফোন',
    captionBn: 'জেনেভায় বহুপাক্ষিক বাণিজ্য নিরাপত্তা ও ডিজিটাল শুল্ক অধিবেশনের মূল কক্ষ।',
    photoCredit: 'Geneva Trade Wire · সিসি বাই ৪.০',
    aspectRatio: '3:2',
    imageWidth: 1200,
    imageHeight: 800,
    publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ১ ঘণ্টা আগে',
    readMinutes: '৩ মিনিট পড়া',
    audioDurationSec: 72,
    audioDurationLabel: '০১:১২',
    anchorScriptBn:
      'জেনেভায় আন্তর্জাতিক বাণিজ্য সম্মেলনে ডিজিটাল শুল্ক ও সরবরাহ নিরাপত্তা চুক্তিতে বিয়াল্লিশটি দেশ একমত হয়েছে। এর ফলে বন্দর থেকে পণ্য খালাস প্রক্রিয়া আরও দ্রুত হবে।',
    sourceName: 'Geneva Trade Wire',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/geneva-trade',
    isBreaking: false,
    screenLabelBn: 'আর্কাইভ ফুটেজ',
  },
  {
    id: 'edge-ai-bangla-newsroom-2026',
    slug: 'low-latency-bangla-edge-ai',
    category: 'প্রযুক্তি',
    headline: 'বাংলা ভাষা ও সংবাদ প্রক্রিয়াকরণে লো-ল্যাটেন্সি এজ এআই অবকাঠামো চালু',
    deck: 'স্থানীয় ডেটা সেন্টারে ভয়েস সিন্থেসিস ও রিয়েল-টাইম ফ্যাক্ট-চেকিং মডেল যুক্ত হওয়ায় ব্রডকাস্ট গতি দ্বিগুণ হয়েছে।',
    bodyParagraphs: [
      'বাংলা ভাষার যুক্তবর্ণ, সংখ্যা ও তারিখ স্বাভাবিকীকরণের জন্য বিশেষায়িত এজ কম্পিউটিং ও অডিও সিন্থেসিস পাইপলাইন চালু করা হয়েছে।',
      'স্বয়ংক্রিয় প্রি-পাবলিশ যাচাইকরণ গেটের মাধ্যমে প্রতিটি খবরের সূত্র, ছবি এবং ভয়েস স্ক্রিপ্ট সম্প্রচারের আগেই পরীক্ষা করা সম্ভব হচ্ছে।',
    ],
    imageUrl: aiLabImg,
    imageAlt: 'আধুনিক ক্লাউড ডেটা সেন্টারের সার্ভার র‍্যাক করিডোর',
    captionBn: 'স্বয়ংক্রিয় বাংলা সংবাদ ও অডিও সিন্থেসিসের জন্য ব্যবহৃত লো-ল্যাটেন্সি ডেটা সেন্টার।',
    photoCredit: 'South Asia Tech Desk · প্রতীকী চিত্র',
    aspectRatio: '3:2',
    imageWidth: 1200,
    imageHeight: 800,
    publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ২ ঘণ্টা আগে',
    readMinutes: '৫ মিনিট পড়া',
    audioDurationSec: 94,
    audioDurationLabel: '০১:৩৪',
    anchorScriptBn:
      'বাংলা ভাষায় স্বয়ংক্রিয় সংবাদ প্রক্রিয়াকরণ ও অডিও সিন্থেসিসের জন্য নতুন লো-ল্যাটেন্সি অবকাঠামো চালু হয়েছে। এতে ব্রডকাস্ট উৎপাদন গতি দ্বিগুণ হয়েছে।',
    sourceName: 'South Asia Tech Desk',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/tech-desk',
    isBreaking: false,
    screenLabelBn: 'প্রতীকী ছবি',
  },
  {
    id: 'chittagong-port-record-2026',
    slug: 'chittagong-port-container-record',
    category: 'বাণিজ্য',
    headline: 'চট্টগ্রাম বন্দরে অটোমেটেড কনটেইনার হ্যান্ডলিংয়ে নতুন দৈনিক রেকর্ড',
    deck: 'নতুন গ্যান্ট্রি ক্রেন ও ডিজিটাল ইয়ার্ড ম্যানেজমেন্ট চালুর পর জাহাজের গড় অবস্থানকাল ২৪ ঘণ্টার নিচে নেমেছে।',
    bodyParagraphs: [
      'চট্টগ্রাম সমুদ্রবন্দরের নিউমুরিং টার্মিনালে স্বয়ংক্রিয় ইয়ার্ড ট্র্যাকিং ও অতিরিক্ত গ্যান্ট্রি ক্রেন যুক্ত হওয়ায় দৈনিক কনটেইনার হ্যান্ডলিং সক্ষমতা বেড়েছে।',
      'বন্দর কর্তৃপক্ষ জানিয়েছে, রপ্তানিমুখী তৈরি পোশাক ও শিল্প কাঁচামালের চালান এখন নির্ধারিত সময়ের আগেই জাহাজীকরণ করা সম্ভব হচ্ছে।',
    ],
    imageUrl: chittagongPortImg,
    imageAlt: 'ভোরের কুয়াশায় চট্টগ্রাম বন্দরের কনটেইনার ও গ্যান্ট্রি ক্রেন',
    captionBn: 'ভোরের আলোয় চট্টগ্রাম বন্দরের কনটেইনার টার্মিনালে স্বয়ংক্রিয় গ্যান্ট্রি ক্রেন কার্যক্রম।',
    photoCredit: 'Maritime Logistics Bulletin · আর্কাইভ',
    aspectRatio: '3:2',
    imageWidth: 1200,
    imageHeight: 800,
    publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ৩ ঘণ্টা আগে',
    readMinutes: '৩ মিনিট পড়া',
    audioDurationSec: 68,
    audioDurationLabel: '০১:০৮',
    anchorScriptBn:
      'চট্টগ্রাম বন্দরে স্বয়ংক্রিয় কনটেইনার ব্যবস্থাপনার ফলে জাহাজের গড় অবস্থানকাল চব্বিশ ঘণ্টার নিচে নেমে এসেছে এবং রপ্তানি কার্যক্রম আরও গতিশীল হয়েছে।',
    sourceName: 'Maritime Logistics Bulletin',
    sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/port-bulletin',
    isBreaking: false,
    screenLabelBn: 'আর্কাইভ ফুটেজ',
  },
];

export const PIPELINE_STAGES: PipelineStageSpec[] = [
  {
    step: '01',
    title: 'Wire Retrieval & 72h Episodic Memory Gate',
    owner: 'Module 1 · Retriever & Dedup',
    summary:
      'Fetches verified HTTPS wire feeds and grounded search citations in parallel, then enforces SHA-256 and Jaccard similarity deduplication against the 72-hour tenant episodic memory ledger.',
    guardrails: [
      'Multi-provider AI failover across Gemini, Groq, OpenRouter, Meta Llama, and Agnes AI.',
      '72-hour tenant-isolated episodic dedup rejects repeat coverage unless explicitly overridden.',
      'Requires at least one verifiable HTTPS source citation before editorial synthesis.',
    ],
    codeLabel: 'server/pipeline.ts · checkEpisodicDuplicate72h',
    codeSnippet: `const dupCheck = checkEpisodicDuplicate72h(
  dedupHash,
  editorial.topic_normalized_en || params.topicQuery,
  editorial.headline_bn,
  tenantId,
);`,
  },
  {
    step: '02',
    title: '7-Tier Visual Forensics, pHash & TASL Lock',
    owner: 'Module 2 · Visual Verification',
    summary:
      'Acquires copyright-safe imagery via Wikimedia Commons, Internet Archive, Pexels, or editorial studio graphics cards while inspecting EXIF metadata, C2PA manifests, and 64-bit perceptual hashes.',
    guardrails: [
      'Rejects unverified images when block_unverified_assets kill-switch is active.',
      'Attaches 4-part TASL credit (Title | Author | Source | License) to every frame.',
      'Mandates Bengali on-screen label (আর্কাইভ ফুটেজ / প্রতীকী ছবি / পুনর্নির্মিত দৃশ্য) for non-exact footage.',
    ],
    codeLabel: 'server/visualForensics.ts · acquireAndVerifyVisual',
    codeSnippet: `const visualResult = await acquireAndVerifyVisual({
  packageId,
  searchQuery: editorial.visual_search_query_en,
  headlineBn: editorial.screen_headline_bn,
  accentColor,
});`,
  },
  {
    step: '03',
    title: '149 WPM Spoken-Bangla TTS Normalizer & Voice',
    owner: 'Module 3 · Normalizer & Audio',
    summary:
      'Expands Bengali and ASCII digits, dates, percentages, currencies, and acronyms into spoken Bengali words via tenant semantic entities before locking scripts to 40–45 seconds at 149 WPM.',
    guardrails: [
      'Zero leftover ASCII/Bengali digits, %, ৳, $, markdown, or raw URLs in TTS output.',
      'Enforces 95–112 word duration budget with automated AI re-pacing when out of bounds.',
      'Synthesizes broadcast WAV narration via Gemini, Azure bn-BD, or GCP Chirp3 HD.',
    ],
    codeLabel: 'server/normalizer.ts · normalizeBanglaBroadcastScript',
    codeSnippet: `const normalized = normalizeBanglaBroadcastScript(
  editorial.broadcast_script_bn,
  tenantId,
);`,
  },
  {
    step: '04',
    title: '3-Layer FFmpeg Render, Pre-Publish QC & Multi-Tenant Mirror',
    owner: 'Module 4 · Render & RLS Publish',
    summary:
      'Composites the 1280×720 broadcast card, renders H.264/AAC +faststart MP4, validates all 8 Pre-Publish QC gates, mirrors artifacts to S3/R2, and syncs tenant-scoped rows to PostgreSQL RLS.',
    guardrails: [
      'Composite PNG signature check + atomic H.264 yuv420p MP4 encoding.',
      'Strict tenant_id isolation across SQLite cache and Supabase PostgreSQL RLS.',
      'Automatic portal, TV 10-foot playout, E-Paper edition, and social dispatch logging.',
    ],
    codeLabel: 'server/memory.ts · saveBroadcastPackage',
    codeSnippet: `saveBroadcastPackage({
  id: packageId,
  tenantId,
  contract: strictContract,
  cardImagePath: broadcastCardPath,
  videoPath,
});`,
  },
];

export const OPS_OPPORTUNITIES: OpsOpportunitySpec[] = [
  {
    rank: 1,
    title: 'Multi-Provider AI Failover & Encrypted AES-256-GCM Vault',
    impact: 'High',
    ease: 'Ready',
    risk: 'Low',
    timeSaved: '99.9% uptime',
    roi: 'Prevents single-provider outages by cascading automatically through Gemini, Groq, OpenRouter, Meta, and Agnes AI.',
    toolsNeeded: 'server/aiRouter.ts, admin_ai_provider_keys',
    mcpApps: ['Gemini Interactions', 'Groq', 'OpenRouter'],
    whatCouldGoWrong: 'All 5 providers lack valid keys or return rate-limit HTTP 429 simultaneously.',
    humanReview: 'Admin Vault logs sanitized ProviderAttemptTrace diagnostics for rapid rotation.',
    easiestTest: 'npx tsx --test server/*.test.ts',
    setupSteps: 'Configure a provider API credential or store backup provider keys in Admin > AI Key Vault.',
  },
  {
    rank: 2,
    title: '72-Hour Episodic Dedup & 64-Bit pHash Visual Guard',
    impact: 'High',
    ease: 'Automatic',
    risk: 'Low',
    timeSaved: '2.5h / day',
    roi: 'Stops repetitive headlines and recycled imagery across 24/7 14-minute and peak-hour schedules.',
    toolsNeeded: 'server/memory.ts, visual_phash_memory',
    mcpApps: ['SQLite WAL', 'PostgreSQL RLS'],
    whatCouldGoWrong: 'Developing breaking updates on the same story may require editorial override.',
    humanReview: 'Producers can toggle "Override 72h dedup guard" in Studio Pane 2.',
    easiestTest: 'Run Studio Produce twice on an identical topic query.',
    setupSteps: 'Active by default per tenant via tenant_id scoped episodic_memory and visual_phash_memory.',
  },
  {
    rank: 3,
    title: '149 WPM Spoken-Bangla Normalization & Pre-Publish QC',
    impact: 'High',
    ease: 'Deterministic',
    risk: 'Low',
    timeSaved: '45m / bulletin',
    roi: 'Eliminates TTS mispronunciation of dates, taka amounts, and English acronyms while blocking URL leaks.',
    toolsNeeded: 'server/normalizerCore.ts, server/qcGate.ts',
    mcpApps: ['Semantic Entity Memory', 'Pre-Publish QC'],
    whatCouldGoWrong: 'Unregistered rare organization acronyms stay untransliterated until added.',
    humanReview: 'Editors manage canonical Bengali pronunciations in Admin > Agent Memory Desk.',
    easiestTest: 'POST /api/normalizer/preview with Bengali digits and dates.',
    setupSteps: 'Seeded automatically on startup; customizable per tenant.',
  },
  {
    rank: 4,
    title: 'Multi-Tenant RLS Isolation & S3/R2 Media Mirroring',
    impact: 'Critical',
    ease: 'Schema-Enforced',
    risk: 'Low',
    timeSaved: 'Zero data bleed',
    roi: 'Isolates newsroom outlets at both application query level and Postgres Row-Level Security policies.',
    toolsNeeded: 'supabase/schema.sql, server/db.ts, server/objectStorage.ts',
    mcpApps: ['Supabase RLS', 'Cloudflare R2 / S3'],
    whatCouldGoWrong: 'Missing vault or object-storage credentials leaves uploads on ephemeral local disk.',
    humanReview: 'Verify readiness matrix via GET /api/health and Admin Governance diagnostics.',
    easiestTest: 'Run cross-tenant isolation tests in server/bvaiCore.test.ts.',
    setupSteps: 'Apply supabase/schema.sql + supabase/saas_multitenant_migration.sql and set env vars.',
  },
];
