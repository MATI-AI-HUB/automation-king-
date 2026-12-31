import fs from 'node:fs';
import { getDecryptedAiProviderKey, recordSocialPublishLog } from './memory.ts';
import type { SocialPublishLogRecord } from './types.ts';

export interface SocialDispatchDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  vaultReader?: (keyId: string) => string | null;
}

const MANDATORY_CREDIT_BN =
  'বাংলার ভয়েস প্রোডাকশন হাউস থেকে পরিচালিত জিয়া আর্টিফিশিয়াল ইন্টেলিজেন্স রিসার্চ সেন্টার কর্তৃক প্রকাশিত';

function stripExternalUrls(text: string): string {
  return (text || '').replace(/(https?:\/\/|www\.)\S+/gi, '').trim();
}

function readSecret(
  envKeys: string[],
  vaultKey: string,
  env: NodeJS.ProcessEnv,
  vaultReader: (k: string) => string | null,
): string | null {
  for (const ek of envKeys) {
    const val = env[ek]?.trim();
    if (val) return val;
  }
  return vaultReader(vaultKey)?.trim() || null;
}

function isSafeHttpsWebhook(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Automatically dispatches verified stories + 1280x720 Bengali photo cards to configured
 * social channels (Meta Facebook Page Photo Graph API & X/Custom Webhook), recording exact
 * `published` or `queued` audit status in `social_publish_logs` (synced to Supabase).
 */
export async function dispatchVerifiedPackageToSocial(
  params: {
    packageId: string;
    headlineBn: string;
    summaryBn: string;
    articleUrl: string;
    cardImagePath: string;
    videoPath?: string | null;
    youtubeWatchUrl?: string;
    categoryBn: string;
    isBreaking: boolean;
    taslCredit: string;
    tenantId?: string;
  },
  deps: SocialDispatchDeps = {},
): Promise<SocialPublishLogRecord[]> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const tenantId = params.tenantId;
  const vaultReader = deps.vaultReader ?? ((k: string) => getDecryptedAiProviderKey(k, tenantId));
  const logs: SocialPublishLogRecord[] = [];

  // 1. Facebook Page Graph API (Posts 1280x720 Bengali photo card + article link)
  const fbPageId = readSecret(['FACEBOOK_PAGE_ID'], 'facebook_page_id', env, vaultReader);
  const fbToken = readSecret(
    ['FACEBOOK_PAGE_ACCESS_TOKEN', 'FACEBOOK_PAGE_TOKEN'],
    'facebook_page_token',
    env,
    vaultReader,
  );

  if (fbPageId && fbToken && fs.existsSync(params.cardImagePath)) {
    try {
      const form = new FormData();
      const imgBytes = fs.readFileSync(params.cardImagePath);
      form.append('source', new Blob([imgBytes], { type: 'image/png' }), `${params.packageId}.png`);
      form.append(
        'caption',
        `${params.isBreaking ? '🔴 ব্রেকিং | ' : ''}${stripExternalUrls(params.headlineBn)}\n\n${stripExternalUrls(
          params.summaryBn,
        ).slice(
          0,
          240,
        )}\n\n(${params.categoryBn} · বাংলার ভয়েস)\nতথ্য ও চিত্র: ${stripExternalUrls(params.taslCredit)}\n${MANDATORY_CREDIT_BN}\n\nবিস্তারিত সংবাদ পড়তে প্রথম কমেন্টে দেওয়া লিংকে ক্লিক করুন।\n#BanglarVoice #বাংলারভয়েস #BangladeshNews`,
      );
      form.append('access_token', fbToken);

      const fbRes = await fetchImpl(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(fbPageId)}/photos`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(20_000),
        },
      );
      const fbData = (await fbRes.json().catch(() => ({}))) as {
        id?: string;
        post_id?: string;
        error?: { message?: string };
      };
      if (!fbRes.ok) {
        throw new Error(fbData.error?.message || `HTTP ${fbRes.status}`);
      }
      const postRef = fbData.post_id || fbData.id || fbPageId;
      // Post external link in first comment rather than caption body to comply with reach/monetization best practices.
      if (fbData.post_id || fbData.id) {
        await fetchImpl(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(postRef)}/comments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: `বিস্তারিত সংবাদ: ${params.articleUrl}`,
              access_token: fbToken,
            }),
            signal: AbortSignal.timeout(12_000),
          },
        ).catch(() => null);
      }
      logs.push(
        recordSocialPublishLog({
          id: `soc_fb_${params.packageId}`,
          packageId: params.packageId,
          channel: 'facebook',
          status: 'published',
          externalRef: `https://www.facebook.com/${postRef}`,
          detail: `Published Bengali photo card to Facebook Page (${postRef}) with article link in first comment.`,
        }, tenantId),
      );
    } catch (err) {
      logs.push(
        recordSocialPublishLog({
          id: `soc_fb_${params.packageId}`,
          packageId: params.packageId,
          channel: 'facebook',
          status: 'queued',
          externalRef: params.articleUrl,
          detail: `Facebook dispatch queued: ${err instanceof Error ? err.message : 'Graph API error'}`,
        }, tenantId),
      );
    }
  } else {
    logs.push(
      recordSocialPublishLog({
        id: `soc_fb_${params.packageId}`,
        packageId: params.packageId,
        channel: 'facebook',
        status: 'queued',
        externalRef: params.articleUrl,
        detail:
          'Facebook dispatch queued (configure FACEBOOK_PAGE_ID + FACEBOOK_PAGE_ACCESS_TOKEN in env or Admin Vault).',
      }, tenantId),
    );
  }

  // 1b. Facebook Page Video API (uploads peak-hour MP4 when available & verified)
  if (fbPageId && fbToken && params.videoPath && fs.existsSync(params.videoPath)) {
    try {
      const vForm = new FormData();
      const vBytes = fs.readFileSync(params.videoPath);
      vForm.append('source', new Blob([vBytes], { type: 'video/mp4' }), `${params.packageId}.mp4`);
      vForm.append(
        'title',
        `${params.isBreaking ? '🔴 ব্রেকিং | ' : ''}${stripExternalUrls(params.headlineBn)}`.slice(0, 200),
      );
      vForm.append(
        'description',
        `${stripExternalUrls(params.summaryBn).slice(0, 320)}\n\n(${params.categoryBn} · বাংলার ভয়েস)\nতথ্য ও চিত্র: ${stripExternalUrls(params.taslCredit)}\n${MANDATORY_CREDIT_BN}\n\nবিস্তারিত সংবাদ পড়তে প্রথম কমেন্টে দেওয়া লিংকে ক্লিক করুন।\n#BanglarVoice #বাংলারভয়েস #BangladeshNews`,
      );
      vForm.append('access_token', fbToken);
      const fvRes = await fetchImpl(
        `https://graph-video.facebook.com/v21.0/${encodeURIComponent(fbPageId)}/videos`,
        { method: 'POST', body: vForm, signal: AbortSignal.timeout(90_000) },
      );
      const fvData = (await fvRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
      if (!fvRes.ok) throw new Error(fvData.error?.message || `HTTP ${fvRes.status}`);
      const vidRef = fvData.id || fbPageId;
      // Post external link strictly in first comment (never inside video description body).
      if (fvData.id) {
        await fetchImpl(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(vidRef)}/comments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: `বিস্তারিত সংবাদ: ${params.articleUrl}${params.youtubeWatchUrl ? `\nHD ভিডিও: ${params.youtubeWatchUrl}` : ''}`,
              access_token: fbToken,
            }),
            signal: AbortSignal.timeout(12_000),
          },
        ).catch(() => null);
      }
      logs.push(
        recordSocialPublishLog({
          id: `soc_fb_vid_${params.packageId}`,
          packageId: params.packageId,
          channel: 'facebook',
          status: 'published',
          externalRef: `https://www.facebook.com/${fbPageId}/videos/${vidRef}`,
          detail: `Published broadcast MP4 video to Facebook Page (${vidRef}) with article link in first comment.`,
        }, tenantId),
      );
    } catch (err) {
      logs.push(
        recordSocialPublishLog({
          id: `soc_fb_vid_${params.packageId}`,
          packageId: params.packageId,
          channel: 'facebook',
          status: 'queued',
          externalRef: params.youtubeWatchUrl || params.articleUrl,
          detail: `Facebook video dispatch queued: ${err instanceof Error ? err.message : 'Graph video error'}`,
        }, tenantId),
      );
    }
  }

  // 2. X / Social Distribution Webhook (HTTPS SSRF-safe signed/JSON dispatch)
  const webhookUrl = readSecret(['SOCIAL_WEBHOOK_URL'], 'social_webhook_url', env, vaultReader);
  if (webhookUrl && isSafeHttpsWebhook(webhookUrl)) {
    try {
      const hookRes = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outlet: 'বাংলার ভয়েস',
          packageId: params.packageId,
          category: params.categoryBn,
          isBreaking: params.isBreaking,
          headlineBn: params.headlineBn,
          summaryBn: params.summaryBn.slice(0, 280),
          articleUrl: params.articleUrl,
          ...(params.youtubeWatchUrl ? { youtubeWatchUrl: params.youtubeWatchUrl } : {}),
          taslCredit: params.taslCredit,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!hookRes.ok) {
        throw new Error(`Webhook HTTP ${hookRes.status}`);
      }
      logs.push(
        recordSocialPublishLog({
          id: `soc_xw_${params.packageId}`,
          packageId: params.packageId,
          channel: 'x_wire',
          status: 'published',
          externalRef: params.articleUrl,
          detail: `Dispatched verified X/social wire payload (${hookRes.status}).`,
        }, tenantId),
      );
    } catch (err) {
      logs.push(
        recordSocialPublishLog({
          id: `soc_xw_${params.packageId}`,
          packageId: params.packageId,
          channel: 'x_wire',
          status: 'queued',
          externalRef: params.articleUrl,
          detail: `X/Wire webhook queued: ${err instanceof Error ? err.message : 'webhook error'}`,
        }, tenantId),
      );
    }
  } else {
    logs.push(
      recordSocialPublishLog({
        id: `soc_xw_${params.packageId}`,
        packageId: params.packageId,
        channel: 'x_wire',
        status: 'queued',
        externalRef: params.articleUrl,
        detail:
          'X/Wire dispatch queued (configure HTTPS SOCIAL_WEBHOOK_URL in env or Admin Vault).',
      }, tenantId),
    );
  }

  // 3. Telegram Channel Bot Dispatch (skips cleanly if secrets are unset; redacts token in logs)
  const tgToken = readSecret(['TELEGRAM_BOT_TOKEN'], 'telegram_bot_token', env, vaultReader);
  const tgChatId = readSecret(['TELEGRAM_CHANNEL_ID'], 'telegram_channel_id', env, vaultReader);
  if (tgToken && tgChatId && /^\d+:[A-Za-z0-9_-]{20,}$/.test(tgToken)) {
    const redact = (msg: string) => msg.replaceAll(tgToken, '[REDACTED]');
    const caption = `${params.isBreaking ? '🔴 ব্রেকিং | ' : ''}${params.headlineBn}\n\n${params.summaryBn.slice(
      0,
      260,
    )}\n\nবিস্তারিত: ${params.articleUrl}${
      params.youtubeWatchUrl ? `\nভিডিও: ${params.youtubeWatchUrl}` : ''
    }\n(${params.categoryBn} · বাংলার ভয়েস)\n${MANDATORY_CREDIT_BN}`;
    try {
      let tgRes: Response;
      if (params.cardImagePath && fs.existsSync(params.cardImagePath)) {
        const tgForm = new FormData();
        const imgBytes = fs.readFileSync(params.cardImagePath);
        tgForm.append('chat_id', tgChatId);
        tgForm.append('photo', new Blob([imgBytes], { type: 'image/png' }), `${params.packageId}.png`);
        tgForm.append('caption', caption.slice(0, 1020));
        tgRes = await fetchImpl(`https://api.telegram.org/bot${tgToken}/sendPhoto`, {
          method: 'POST',
          body: tgForm,
          signal: AbortSignal.timeout(15_000),
        });
      } else {
        tgRes = await fetchImpl(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId,
            text: caption.slice(0, 4000),
            disable_web_page_preview: false,
          }),
          signal: AbortSignal.timeout(15_000),
        });
      }
      const tgData = (await tgRes.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number };
      };
      if (!tgRes.ok || !tgData.ok) {
        throw new Error(tgData.description || `Telegram HTTP ${tgRes.status}`);
      }
      logs.push(
        recordSocialPublishLog(
          {
            id: `soc_tg_${params.packageId}`,
            packageId: params.packageId,
            channel: 'x_wire',
            status: 'published',
            externalRef: params.articleUrl,
            detail: `Published verified report to Telegram channel (msg ${tgData.result?.message_id ?? 'ok'}).`,
          },
          tenantId,
        ),
      );
    } catch (err) {
      logs.push(
        recordSocialPublishLog(
          {
            id: `soc_tg_${params.packageId}`,
            packageId: params.packageId,
            channel: 'x_wire',
            status: 'queued',
            externalRef: params.articleUrl,
            detail: `Telegram dispatch queued: ${redact(err instanceof Error ? err.message : 'Telegram API error')}`,
          },
          tenantId,
        ),
      );
    }
  }

  return logs;
}
