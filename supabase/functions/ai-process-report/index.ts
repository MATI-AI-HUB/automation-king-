// =============================================================================
// ai-process-report — 24/7 AI pipeline & completeness gate for one field report.
// -----------------------------------------------------------------------------
// Trigger: pg_net trigger `trg_field_reports_invoke_ai` on public.field_reports
// (INSERT or UPDATE of status -> 'pending_review'), or manual/staff POST.
//
// Steps (NEVER rewrites reporter's original `title` or `description`):
//   1. Pull the report row (+ media_urls) via service role
//   2. Transcribe first audio/video with Whisper (OpenAI) — Bangla
//   3. bn <-> en translate the description
//   4. Fact-check -> ai_score 0-100
//   5. 3-bullet AI সারাংশ (ai_summary)
//   6. Duplicate check against recent 48h reports -> ai_duplicate_of
//   7. Completeness gate (Who / What / When / Location / Media / Credit):
//      - Missing critical info -> status = 'needs_info', ai_missing_fields,
//        concise Bengali ai_feedback_bn, needs_info_at = now(), notify reporter
//      - Complete -> status = 'ready_for_approval', notify Studio + Admin queues
// =============================================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import { handleCors, json } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { persistSession: false },
});

const STAFF_ROLES = ["admin", "chief_editor", "desk_editor"];
const WHISPER_MAX_BYTES = 24 * 1024 * 1024; // OpenAI Whisper hard limit is 25 MB
const SENSITIVE_CONTENT_RE =
  /(মৃত্যু|নিহত|হত্যা|ধর্ষণ|অপহরণ|আত্মহত্যা|বিস্ফোরণ|জঙ্গি|হামলা|সংঘর্ষ|মামলা|গ্রেপ্তার|অভিযোগ|দুর্নীতি|ব্যাংক ডাকাতি|\b(killed|murder|rape|suicide|bomb|terror|attack|clash|arrest|fraud|scam|lawsuit|defamation)\b)/i;

type AutonomyTier = "assisted_hitl" | "policy_fast_track";

interface AgentConfig {
  autonomyTier: AutonomyTier;
  fastTrackMinScore: number;
  maxRetryAttempts: number;
}

interface CompletenessResult {
  missingFields: string[];
  feedbackBn: string;
  isComplete: boolean;
}

const MISSING_FIELD_LABELS_BN: Record<string, string> = {
  who: "কে/কারা জড়িত (Who)",
  what: "কী ঘটেছে — বিস্তারিত বিবরণ (What)",
  when: "কখন ঘটেছে — সময়/তারিখ (When)",
  location: "ঘটনাস্থল/লোকেশন (Location)",
  media: "কমপক্ষে ১টি ছবি বা ভিডিও প্রমাণ (Media)",
  credit: "ছবি/ভিডিওর ক্রেডিট বা সূত্র (Credit/Attribution)",
};

function evaluateCompleteness(report: Record<string, unknown>, effectiveText: string): CompletenessResult {
  const missing: string[] = [];
  const title = String(report.title ?? "").trim();
  const description = String(report.description ?? "").trim();
  const location = String(report.location ?? "").trim();
  const credit = String(report.credit_attribution ?? "").trim();
  const media = Array.isArray(report.media_urls) ? (report.media_urls as string[]).filter(Boolean) : [];
  const combined = `${title} ${description} ${effectiveText}`.trim();

  // What: substantive event description (minimum 20 chars or 5 words)
  if (combined.length < 20 || combined.split(/\s+/).filter(Boolean).length < 5) {
    missing.push("what");
  }

  // Who: check actor/subject cues in Bangla or English (person, org, authority, etc.)
  const hasWho = /(জন|পুলিশ|কর্তৃপক্ষ|মন্ত্রী|সরকার|প্রশাসন|ছাত্র|শ্রমিক|ডাক্তার|নাগরিক|ব্যাংক|আদালত|সংস্থা|দল|পরিবার|ব্যক্তি|মানুষ|নিহত|আহত|কর্তৃক|জানিয়েছেন|বলেছেন|পুলিশের|\b(police|minister|govt|government|official|authority|court|bank|people|resident|witness|said|told|reported)\b)/i.test(combined);
  if (!hasWho && title.length < 18) {
    missing.push("who");
  }

  // When: explicit captured_at OR date/time cue in text
  const hasWhen = Boolean(report.captured_at) ||
    /(আজ|গতকাল|ভোরে|সকালে|দুপুরে|বিকেলে|সন্ধ্যায়|রাতে|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার|রবিবার|\d{1,2}[:.]\d{2}|\d{1,2}\/\d{1,2}|২০২\d|202\d|\b(today|yesterday|morning|afternoon|evening|night|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b)/i.test(combined);
  if (!hasWhen) {
    missing.push("when");
  }

  // Location: GPS/label required
  if (location.length < 3) {
    missing.push("location");
  }

  // Media: at least one photo/video evidence URL or video storage path
  const hasVideo = Boolean(report.video_url || report.video_storage_path || report.media_kind === "video");
  if (media.length === 0 && !hasVideo) {
    missing.push("media");
  }

  // Credit: attribution required when media is attached
  if ((media.length > 0 || hasVideo) && credit.length < 3) {
    missing.push("credit");
  }

  if (missing.length === 0) {
    return { missingFields: [], feedbackBn: "", isComplete: true };
  }

  const labelList = missing.map((k) => `• ${MISSING_FIELD_LABELS_BN[k] ?? k}`).join("\n");
  const feedbackBn = `আপনার রিপোর্টটি যাচাইয়ের জন্য অনুগ্রহ করে নিচের অনুপস্থিত তথ্যগুলো যোগ করে পুনরায় পাঠান:\n${labelList}`;
  return { missingFields: missing, feedbackBn, isComplete: false };
}

async function loadAgentConfig(): Promise<AgentConfig> {
  try {
    const { data } = await supabase
      .from("ai_agent_config")
      .select("autonomy_tier, fast_track_min_score, max_retry_attempts")
      .eq("key", "default")
      .maybeSingle();
    if (!data) {
      return { autonomyTier: "assisted_hitl", fastTrackMinScore: 92, maxRetryAttempts: 3 };
    }
    return {
      autonomyTier: data.autonomy_tier === "policy_fast_track" ? "policy_fast_track" : "assisted_hitl",
      fastTrackMinScore: Number(data.fast_track_min_score) || 92,
      maxRetryAttempts: Number(data.max_retry_attempts) || 3,
    };
  } catch {
    return { autonomyTier: "assisted_hitl", fastTrackMinScore: 92, maxRetryAttempts: 3 };
  }
}

async function resolvePrivateMediaSignedUrl(rawPathOrUrl: string): Promise<string | null> {
  if (!rawPathOrUrl) return null;
  try {
    if (rawPathOrUrl.startsWith("https://")) {
      const parsed = new URL(rawPathOrUrl);
      if (parsed.origin === new URL(SUPABASE_URL).origin && parsed.pathname.startsWith("/storage/v1/object/")) {
        return rawPathOrUrl;
      }
      return null;
    }
    // Private field-media storage path -> short-lived signed URL (5 min)
    const cleanPath = rawPathOrUrl.replace(/^field-media\//, "").replace(/^\/+/, "");
    const { data, error } = await supabase.storage
      .from("field-media")
      .createSignedUrl(cleanPath, 300);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

// --- vault: decrypt a stored key through pgsodium ----------------------------
async function vaultKey(serviceName: string): Promise<string | null> {
  const { data: vaultRow } = await supabase
    .from("api_vault")
    .select("key_encrypted")
    .eq("service_name", serviceName)
    .eq("is_active", true)
    .maybeSingle();
  if (!vaultRow?.key_encrypted) return null;

  const { data: decrypted, error } = await supabase.rpc("decrypt_vault_secret", {
    p_secret_id: vaultRow.key_encrypted,
  });
  if (error || !decrypted) return null;
  return typeof decrypted === "string" ? decrypted : null;
}

// --- whisper: audio/video -> Bangla text (with strict 24 MB memory guard) ----
async function transcribe(mediaUrl: string, openaiKey: string): Promise<{ text: string; skippedReason?: string }> {
  const mu = new URL(mediaUrl);
  if (mu.origin !== new URL(SUPABASE_URL).origin || !mu.pathname.startsWith("/storage/v1/object/")) {
    throw new Error("media url not allowed");
  }
  const headRes = await fetch(mediaUrl, { method: "HEAD" }).catch(() => null);
  const contentLen = Number(headRes?.headers.get("content-length") ?? "0");
  if (contentLen > WHISPER_MAX_BYTES) {
    return { text: "", skippedReason: `size_limit_${Math.round(contentLen / (1024 * 1024))}mb` };
  }
  const bytes = await fetch(mediaUrl).then((r) => r.arrayBuffer());
  if (bytes.byteLength > WHISPER_MAX_BYTES) {
    return { text: "", skippedReason: `size_limit_${Math.round(bytes.byteLength / (1024 * 1024))}mb` };
  }
  const form = new FormData();
  form.append("file", new Blob([bytes]), "field-report-media");
  form.append("model", "whisper-1");
  form.append("language", "bn");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}` },
    body: form,
  });
  if (!res.ok) throw new Error(`whisper ${res.status}`);
  const data = await res.json();
  return { text: data.text ?? "" };
}

// --- chat helper for translate / fact-check / summary -------------------------
async function chat(openaiKey: string, system: string, user: string): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openaiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`chat ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

Deno.serve(async (req: Request) => {
  const cors = handleCors(req);
  if (cors) return cors;

  const startedAt = Date.now();
  let runIdempotencyKey = "";
  let currentAttempt = 1;
  let maxRetries = 3;

  try {
    const body = await req.json();
    const { report_id, idempotency_key } = body;
    if (!report_id) return json({ error: "report_id required" }, 400);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "unauthorized" }, 401);
    const internal = token === SERVICE_ROLE;
    let callerId = "";
    if (!internal) {
      const { data: { user }, error: uErr } = await supabase.auth.getUser(token);
      if (uErr || !user) return json({ error: "unauthorized" }, 401);
      callerId = user.id;
    }

    const { data: report, error: fetchErr } = await supabase
      .from("field_reports")
      .select("*")
      .eq("id", report_id)
      .maybeSingle();
    if (fetchErr || !report) return json({ error: "report not found" }, 404);
    if (!internal && report.reporter_id !== callerId) {
      const { data: me } = await supabase.from("profiles").select("role").eq("id", callerId).maybeSingle();
      if (!STAFF_ROLES.includes(me?.role ?? "")) return json({ error: "forbidden" }, 403);
    }

    const agentCfg = await loadAgentConfig();
    maxRetries = agentCfg.maxRetryAttempts;
    runIdempotencyKey = String(
      idempotency_key ||
        `ai:${report.id}:${report.update_seq ?? 1}:${report.updated_at ?? report.created_at ?? "v1"}`,
    );

    // Idempotency guard: skip duplicate webhook deliveries if already completed
    try {
      const { data: existingRun } = await supabase
        .from("ai_agent_runs")
        .select("id, status, attempt_count, decision")
        .eq("idempotency_key", runIdempotencyKey)
        .maybeSingle();
      if (existingRun?.status === "completed") {
        return json({
          ok: true,
          skipped: true,
          reason: "idempotent_duplicate",
          id: report.id,
          decision: existingRun.decision,
        });
      }
      if (existingRun) {
        currentAttempt = (Number(existingRun.attempt_count) || 1) + 1;
        await supabase
          .from("ai_agent_runs")
          .update({ status: "running", attempt_count: currentAttempt, updated_at: new Date().toISOString() })
          .eq("id", existingRun.id);
      } else {
        await supabase.from("ai_agent_runs").insert({
          idempotency_key: runIdempotencyKey,
          report_id: report.id,
          trigger_source: internal ? "pg_net" : "manual_staff",
          autonomy_tier: agentCfg.autonomyTier,
          status: "running",
          attempt_count: 1,
        });
      }
    } catch {
      // Gracefully continue if ai_agent_runs migration is pending
    }

    const openaiKey = await vaultKey("OPENAI_API_KEY");
    const patch: Record<string, unknown> = {};
    let transcript = report.ai_transcript ?? "";
    let summary = report.ai_summary ?? "";
    let score: number | null = report.ai_score;
    let duplicateOf: string | null = report.ai_duplicate_of;
    let translated = report.ai_translation_en ?? "";

    // Always run 48h duplicate check (even without OpenAI key)
    const rawSourceText = transcript || report.description || report.title || "";
    const { data: recent } = await supabase
      .from("field_reports")
      .select("id, title, description, ai_summary")
      .gte("created_at", new Date(Date.now() - 48 * 3600_000).toISOString())
      .neq("id", report.id);
    const norm = (s: string) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const nSource = norm(rawSourceText).slice(0, 120);
    if (nSource.length > 40) {
      const hit = (recent ?? []).find(
        (r) => norm(r.title).slice(0, 80) === nSource.slice(0, 80)
          || (norm(r.ai_summary).length > 0 && norm(r.ai_summary).slice(0, 80) === nSource.slice(0, 80)),
      );
      if (hit) duplicateOf = hit.id;
    }

    let transcriptSkippedReason: string | null = null;
    if (openaiKey) {
      // 1) Transcribe (prefer private signed video_storage_path, then first audio/video in media_urls)
      const media = (report.media_urls ?? []) as string[];
      const avCandidate =
        String(report.video_storage_path ?? "").trim() ||
        media.find((m) => /\.(mp3|mp4|m4a|wav|mov|webm|mpeg)(\?|$)/i.test(m)) ||
        "";
      const sizeBytes = Number(report.video_size_bytes ?? 0);
      if (avCandidate && !transcript) {
        if (sizeBytes > WHISPER_MAX_BYTES) {
          transcriptSkippedReason = `size_limit_${Math.round(sizeBytes / (1024 * 1024))}mb`;
        } else {
          try {
            const signedUrl = await resolvePrivateMediaSignedUrl(avCandidate);
            if (signedUrl) {
              const tRes = await transcribe(signedUrl, openaiKey);
              transcript = tRes.text;
              transcriptSkippedReason = tRes.skippedReason ?? null;
            } else {
              transcriptSkippedReason = "unresolvable_media_url";
            }
          } catch {
            transcript = "";
            transcriptSkippedReason = "whisper_error";
          }
        }
      }

      const sourceText = transcript || report.description || report.title;

      // 2) Translate bn <-> en (never mutates original title/description)
      const isBn = /[\u0980-\u09FF]/.test(sourceText);
      translated = await chat(
        openaiKey,
        isBn
          ? "You are a news translator. Translate Bangla to natural English news text. Reply with ONLY the translation."
          : "You are a news translator. Translate English to natural Bangla (Bengali) news text. Reply with ONLY the translation.",
        sourceText.slice(0, 4000),
      );

      // 3) Fact-check score 0-100
      const scored = await chat(
        openaiKey,
        "You are a news fact-checker. Given a short field report, return ONLY an integer 0-100 where 100 = fully verifiable/corroborated, 50 = plausible but unverified, 0 = clearly false or hoax. No explanation.",
        sourceText.slice(0, 2000),
      );
      score = Math.max(0, Math.min(100, parseInt(scored.replace(/\D/g, ""), 10) || 50));

      // 4) 3-bullet Bangla summary
      summary = await chat(
        openaiKey,
        "তুমি একজন বাংলা সংবাদ সারাংশকারী। নিচের রিপোর্টের ৩টি বুলেট-পয়েন্ট বাংলা সারাংশ দাও, প্রতিটি ১৫ শব্দের মধ্যে। শুধু বুলেট দিন।",
        sourceText.slice(0, 3000),
      );
    } else {
      score = score ?? 0;
    }

    // 5) Completeness Gate: Who / What / When / Location / Media / Credit
    const gate = evaluateCompleteness(report, transcript || rawSourceText);
    const isBreaking = Boolean(report.is_breaking);
    const updateSeq = Number(report.update_seq) || 1;
    const parentRef = report.parent_ref ? String(report.parent_ref) : null;
    const isSensitive = SENSITIVE_CONTENT_RE.test(`${report.title ?? ""} ${report.description ?? ""} ${transcript}`);
    const channelsPlanned: string[] = ["web", "card", "telegram"];
    if (report.media_kind === "video" || report.video_storage_path || report.video_url) {
      channelsPlanned.push("video_queue");
    }
    if (isBreaking) {
      channelsPlanned.push("tv_breaking_banner");
    }

    // Autonomy decision: default is strictly assisted_hitl (human approval required).
    // policy_fast_track only marks recommendation metadata; HITL remains locked for breaking/sensitive/dupes.
    const fastTrackEligible =
      agentCfg.autonomyTier === "policy_fast_track" &&
      gate.isComplete &&
      !isBreaking &&
      !isSensitive &&
      !duplicateOf &&
      (score ?? 0) >= agentCfg.fastTrackMinScore;

    const fastTrackAuditReason =
      agentCfg.autonomyTier !== "policy_fast_track"
        ? "assisted_hitl_default"
        : !gate.isComplete
          ? "blocked_needs_info"
          : isBreaking
            ? "blocked_breaking_requires_hitl"
            : isSensitive
              ? "blocked_sensitive_requires_hitl"
              : duplicateOf
                ? "blocked_duplicate_requires_hitl"
                : (score ?? 0) < agentCfg.fastTrackMinScore
                  ? "blocked_below_min_score"
                  : "eligible_non_sensitive_high_confidence";

    const agentDecision = {
      tier: agentCfg.autonomyTier,
      fast_track_eligible: fastTrackEligible,
      fast_track_audit_reason: fastTrackAuditReason,
      articles_uncapped: true,
      video_quota_enforced: channelsPlanned.includes("video_queue"),
      is_breaking: isBreaking,
      is_sensitive: isSensitive,
      update_seq: updateSeq,
      parent_ref: parentRef,
      duplicate_of: duplicateOf,
      transcript_skipped_reason: transcriptSkippedReason,
      channels_planned: channelsPlanned,
      evaluated_at: new Date().toISOString(),
    };

    const nextStatus = gate.isComplete ? "ready_for_approval" : "needs_info";

    patch.ai_transcript = transcript;
    patch.ai_summary = summary;
    patch.ai_score = score;
    patch.ai_duplicate_of = duplicateOf;
    patch.ai_translation_en = translated;
    patch.ai_missing_fields = gate.missingFields;
    patch.ai_feedback_bn = gate.feedbackBn;
    patch.needs_info_at = gate.isComplete ? null : new Date().toISOString();
    patch.status = nextStatus;
    patch.agent_autonomy_tier = agentCfg.autonomyTier;
    patch.agent_decision_json = agentDecision;

    const { error: updErr } = await supabase
      .from("field_reports")
      .update(patch)
      .eq("id", report.id);
    if (updErr) throw updErr;

    // Notify reporter if needs_info, or broadcast prioritized alert to Studio + Admin + Telegram
    if (!gate.isComplete) {
      await supabase.from("notifications").insert({
        user_id: report.reporter_id ?? null,
        type: "needs_info",
        payload: {
          field_report_id: report.id,
          status: "needs_info",
          missing_fields: gate.missingFields,
          feedback_bn: gate.feedbackBn,
          ai_score: score,
          is_breaking: isBreaking,
          update_seq: updateSeq,
          parent_ref: parentRef,
        },
      }).maybeSingle();
    } else {
      await supabase.from("notifications").insert({
        user_id: null,
        type: isBreaking ? "breaking" : "ready_for_approval",
        payload: {
          field_report_id: report.id,
          status: "ready_for_approval",
          ai_score: score,
          ai_duplicate_of: duplicateOf,
          is_breaking: isBreaking,
          update_seq: updateSeq,
          parent_ref: parentRef,
          media_kind: report.media_kind ?? "image",
          channels_planned: channelsPlanned,
          fast_track_eligible: fastTrackEligible,
        },
      }).maybeSingle();
    }

    // Finalize idempotent agent audit run
    try {
      await supabase
        .from("ai_agent_runs")
        .update({
          status: "completed",
          decision: nextStatus,
          channels_json: channelsPlanned,
          duration_ms: Date.now() - startedAt,
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", runIdempotencyKey);
      await supabase.rpc("record_channel_outcome", { p_channel: "supabase", p_ok: true });
    } catch {
      // Non-fatal if migration pending
    }

    return json({
      ok: true,
      id: report.id,
      status: nextStatus,
      ai_score: score,
      ai_summary: summary,
      ai_duplicate_of: duplicateOf,
      ai_missing_fields: gate.missingFields,
      ai_feedback_bn: gate.feedbackBn,
      agent_decision: agentDecision,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("ai-process-report", e);
    if (runIdempotencyKey) {
      try {
        const shouldDlq = currentAttempt >= maxRetries;
        const backoffSec = Math.min(900, 30 * Math.pow(2, currentAttempt - 1));
        await supabase
          .from("ai_agent_runs")
          .update({
            status: shouldDlq ? "failed_dlq" : "retry_scheduled",
            last_error: message.slice(0, 500),
            next_retry_at: shouldDlq ? null : new Date(Date.now() + backoffSec * 1000).toISOString(),
            duration_ms: Date.now() - startedAt,
            updated_at: new Date().toISOString(),
          })
          .eq("idempotency_key", runIdempotencyKey);
        await supabase.rpc("record_channel_outcome", {
          p_channel: "supabase",
          p_ok: false,
          p_error: message.slice(0, 200),
        });
      } catch {
        // Non-fatal
      }
    }
    return json({ error: message }, 500);
  }
});
