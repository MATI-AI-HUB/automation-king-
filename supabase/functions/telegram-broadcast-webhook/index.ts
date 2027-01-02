// Supabase Edge Function: telegram-broadcast-webhook
// Newsroom control room for Banglar Voice HQ Studio broadcasts:
//   - /status          -> 24h article count, active broadcast locks, next BDT slot
//   - /render_now      -> triggers .github/workflows/bv-hq-studio-video.yml via GitHub API
//   - approve:<slot>   -> sets YouTube video public, links articles.youtube_16x9_id, marks published
//   - reject:<slot>    -> marks job failed and dispatches a fresh re-render

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const HQ_SLOTS_BDT = ["08:00", "12:00", "16:00", "19:00", "22:00"];
const SITE_URL = "https://www.banglarvoice24news.com";

function env(name: string, fallback = ""): string {
  return (Deno.env.get(name) ?? fallback).trim();
}

function getNextBdtSlot(now = new Date()): string {
  const bdtMs = now.getTime() + 6 * 3600 * 1000;
  const bdt = new Date(bdtMs);
  const hhmm = `${String(bdt.getUTCHours()).padStart(2, "0")}:${String(bdt.getUTCMinutes()).padStart(2, "0")}`;
  const upcoming = HQ_SLOTS_BDT.find((s) => s > hhmm);
  return upcoming ? `Today ${upcoming} BDT` : `Tomorrow ${HQ_SLOTS_BDT[0]} BDT`;
}

async function tgCall(method: string, body: Record<string, unknown>) {
  const token = env("TELEGRAM_BOT_TOKEN") || env("SOCIAL_TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN missing");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json().catch(() => ({}));
}

let cachedResolvedAdminId = "";

async function resolveAdminChatId(): Promise<string> {
  const explicit = env("TELEGRAM_ADMIN_CHAT_ID");
  if (/^\d+$/.test(explicit) && Number(explicit) > 0) return explicit;
  if (cachedResolvedAdminId) return cachedResolvedAdminId;

  const channelId = env("TELEGRAM_CHANNEL_ID") || env("SOCIAL_TELEGRAM_CHANNEL_ID", "@banglarvoice");
  const token = env("TELEGRAM_BOT_TOKEN") || env("SOCIAL_TELEGRAM_BOT_TOKEN");
  if (!token || !channelId) return "";

  try {
    const res = await tgCall("getChatAdministrators", { chat_id: channelId });
    const admins = Array.isArray(res?.result) ? res.result : [];
    let fallbackAdminId = "";
    for (const entry of admins) {
      const user = entry?.user;
      if (!user || user.is_bot) continue;
      const uid = String(user.id ?? "").trim();
      if (!/^\d+$/.test(uid) || Number(uid) <= 0) continue;
      if (entry?.status === "creator") {
        cachedResolvedAdminId = uid;
        return uid;
      }
      if (!fallbackAdminId) fallbackAdminId = uid;
    }
    if (fallbackAdminId) cachedResolvedAdminId = fallbackAdminId;
    return fallbackAdminId;
  } catch {
    return "";
  }
}

async function dispatchGithubWorkflow(): Promise<{ ok: boolean; status: number; detail: string }> {
  const repo = env("GITHUB_DISPATCH_REPO", "MATI-AI-HUB/automation-king-");
  const ghToken = env("GITHUB_DISPATCH_TOKEN");
  if (!ghToken) return { ok: false, status: 500, detail: "GITHUB_DISPATCH_TOKEN not set" };
  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/bv-hq-studio-video.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: "main", inputs: { mode: "publish", privacy: "public" } }),
    },
  );
  return { ok: res.ok, status: res.status, detail: res.ok ? "dispatched" : await res.text() };
}

async function setYoutubePublic(videoId: string): Promise<boolean> {
  const clientId = env("YOUTUBE_CLIENT_ID");
  const clientSecret = env("YOUTUBE_CLIENT_SECRET");
  const refreshToken = env("YOUTUBE_REFRESH_TOKEN");
  if (!videoId || !clientId || !clientSecret || !refreshToken) return false;

  const tokRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const tokJson = await tokRes.json().catch(() => ({}));
  const accessToken = tokJson.access_token;
  if (!accessToken) return false;

  const upd = await fetch("https://www.googleapis.com/youtube/v3/videos?part=status", {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: videoId,
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
    }),
  });
  return upd.ok;
}

async function postFacebookFirstComment(objectId: string, slug: string): Promise<boolean> {
  const fbToken = env("FACEBOOK_PAGE_TOKEN");
  if (!objectId || !slug || !fbToken) return false;
  const ver = env("FB_GRAPH_VERSION", "v21.0");
  const res = await fetch(`https://graph.facebook.com/${ver}/${objectId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${fbToken}` },
    body: JSON.stringify({ message: `বিস্তারিত সংবাদ: ${SITE_URL}/news/${encodeURIComponent(slug)}` }),
  });
  return res.ok;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("OK", { status: 200 });

  const expectedSecret = env("TELEGRAM_WEBHOOK_SECRET");
  if (expectedSecret) {
    const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (got !== expectedSecret) return new Response("Unauthorized", { status: 401 });
  }

  const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });

  const update = await req.json().catch(() => ({}));
  const adminChat = await resolveAdminChatId();

  // 1. Handle slash commands (/status, /render_now)
  const msg = update?.message;
  if (msg?.text && msg?.chat?.id) {
    const chatId = String(msg.chat.id);
    const senderId = String(msg?.from?.id ?? chatId);
    if (adminChat && chatId !== adminChat && senderId !== adminChat) {
      return new Response("Ignored", { status: 200 });
    }
    const cmd = String(msg.text).trim().split(/\s+/)[0].toLowerCase();

    if (cmd.startsWith("/status")) {
      const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const [{ count: artCount }, { data: activeJobs }, { data: lastPub }] = await Promise.all([
        supabase.from("articles").select("id", { count: "exact", head: true })
          .eq("status", "published").gte("published_at", since24h),
        supabase.from("broadcast_jobs").select("slot_key,status,worker_id")
          .in("status", ["claimed", "rendering", "qa_passed", "awaiting_approval"])
          .order("updated_at", { ascending: false }).limit(5),
        supabase.from("broadcast_jobs").select("slot_key,youtube_16x9_id,updated_at")
          .eq("status", "published").order("updated_at", { ascending: false }).limit(1),
      ]);
      const locksTxt = (activeJobs ?? []).length
        ? (activeJobs ?? []).map((j) => `• ${j.slot_key} [${j.status}]`).join("\n")
        : "None (queue idle)";
      const lastTxt = lastPub?.[0]
        ? `${lastPub[0].slot_key} (${lastPub[0].youtube_16x9_id ? `https://youtu.be/${lastPub[0].youtube_16x9_id}` : "no yt"})`
        : "No published HQ broadcasts yet";
      await tgCall("sendMessage", {
        chat_id: chatId,
        text: [
          "📡 Banglar Voice Broadcast Control Room",
          `Articles (24h): ${artCount ?? 0}`,
          `Next BDT slot: ${getNextBdtSlot()}`,
          `Last published: ${lastTxt}`,
          `Active locks:\n${locksTxt}`,
        ].join("\n"),
      });
      return new Response("OK", { status: 200 });
    }

    if (cmd.startsWith("/render_now")) {
      const res = await dispatchGithubWorkflow();
      await tgCall("sendMessage", {
        chat_id: chatId,
        text: res.ok
          ? "🚀 Triggered bv-hq-studio-video.yml on GitHub Actions (7GB RAM runner). Preview card will arrive after QA."
          : `⚠️ Dispatch failed (${res.status}): ${res.detail.slice(0, 200)}`,
      });
      return new Response("OK", { status: 200 });
    }
  }

  // 2. Handle inline button callbacks (approve:<slot_key> | reject:<slot_key>)
  const cb = update?.callback_query;
  if (cb?.data && cb?.message?.chat?.id) {
    const chatId = String(cb.message.chat.id);
    const senderId = String(cb?.from?.id ?? chatId);
    if (adminChat && chatId !== adminChat && senderId !== adminChat) {
      await tgCall("answerCallbackQuery", { callback_query_id: cb.id, text: "Unauthorized", show_alert: true });
      return new Response("OK", { status: 200 });
    }
    const [action, slotKey] = String(cb.data).split(":", 2);
    if (!slotKey) return new Response("OK", { status: 200 });

    const { data: job } = await supabase
      .from("broadcast_jobs")
      .select("*")
      .eq("slot_key", slotKey)
      .maybeSingle();

    if (!job) {
      await tgCall("answerCallbackQuery", { callback_query_id: cb.id, text: `Slot not found: ${slotKey}` });
      return new Response("OK", { status: 200 });
    }

    if (action === "approve") {
      const ytOk = job.youtube_16x9_id ? await setYoutubePublic(job.youtube_16x9_id) : false;
      if (job.youtube_9x16_id) await setYoutubePublic(job.youtube_9x16_id);

      let slug = "";
      if (job.article_id) {
        const { data: art } = await supabase.from("articles").select("slug").eq("id", job.article_id).maybeSingle();
        slug = art?.slug ?? "";
        await supabase.from("articles").update({
          youtube_16x9_id: job.youtube_16x9_id,
          youtube_9x16_id: job.youtube_9x16_id,
          facebook_reel_id: job.facebook_reel_id,
        }).eq("id", job.article_id);
      }

      if (job.facebook_reel_id && slug) {
        await postFacebookFirstComment(job.facebook_reel_id, slug);
      }

      await supabase.from("broadcast_jobs").update({ status: "published", error_log: null }).eq("id", job.id);
      await tgCall("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: ytOk ? "Published public!" : "Marked published (check YouTube creds)",
      });
      await tgCall("sendMessage", {
        chat_id: chatId,
        text: `✅ Approved & Published: ${slotKey}\nYouTube public: ${ytOk ? "yes" : "pending"}\nArticle linked: ${job.article_id ? "yes" : "none"}`,
      });
    } else if (action === "reject") {
      await supabase.from("broadcast_jobs").update({
        status: "failed",
        error_log: "Rejected via Telegram one-tap control — queued for re-render",
      }).eq("id", job.id);
      const disp = await dispatchGithubWorkflow();
      await tgCall("answerCallbackQuery", { callback_query_id: cb.id, text: "Rejected; re-render dispatched" });
      await tgCall("sendMessage", {
        chat_id: chatId,
        text: `❌ Rejected ${slotKey}. Re-render dispatch: ${disp.ok ? "started" : disp.detail.slice(0, 120)}`,
      });
    }
  }

  return new Response("OK", { status: 200 });
});
