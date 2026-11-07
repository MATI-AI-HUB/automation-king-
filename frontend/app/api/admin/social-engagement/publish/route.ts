import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

function admin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('server_not_configured')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function actor() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return null
  const cookieStore = await cookies()
  const sessionClient = createServerClient(url, anonKey, {
    cookies: {
      getAll() { return cookieStore.getAll() },
      setAll() { /* Middleware owns session cookie refresh. */ },
    },
  })
  const { data } = await sessionClient.auth.getUser()
  return data.user?.id || null
}

async function vaultSecret(supabase: ReturnType<typeof admin>, name: string) {
  const { data: row } = await supabase.from('api_vault').select('key_encrypted')
    .eq('service_name', name).eq('environment', 'prod').eq('is_active', true).maybeSingle()
  if (!row?.key_encrypted) return null
  const { data } = await supabase.rpc('decrypt_vault_secret', { p_secret_id: row.key_encrypted })
  return typeof data === 'string' && data.length ? data : null
}

export async function POST(request: Request) {
  let supabase: ReturnType<typeof admin>
  try { supabase = admin() } catch {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 503 })
  }
  const userId = await actor()
  if (!userId) return NextResponse.json({ error: 'authenticated_actor_required' }, { status: 401 })
  const body = await request.json().catch(() => ({}))
  if (typeof body.id !== 'string') return NextResponse.json({ error: 'invalid_id' }, { status: 400 })

  const { data: draft, error: readError } = await supabase.from('social_engagement_drafts')
    .select('id,target_post_id,comment_body,status')
    .eq('id', body.id).maybeSingle()
  if (readError || !draft) return NextResponse.json({ error: 'draft_not_found' }, { status: 404 })
  if (draft.status !== 'approved') return NextResponse.json({ error: 'editorial_approval_required' }, { status: 409 })

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count: duplicateCount, error: duplicateError } = await supabase.from('social_engagement_drafts')
    .select('id', { count: 'exact', head: true }).eq('target_post_id', draft.target_post_id)
    .eq('status', 'published').gte('published_at', since)
  if (duplicateError) return NextResponse.json({ error: 'rate_limit_check_unavailable' }, { status: 503 })
  if ((duplicateCount || 0) > 0) return NextResponse.json({ error: 'target_recently_commented' }, { status: 429 })

  const dayStart = new Date()
  dayStart.setUTCHours(0, 0, 0, 0)
  const { count: dailyCount, error: dailyError } = await supabase.from('social_engagement_drafts')
    .select('id', { count: 'exact', head: true }).eq('status', 'published')
    .gte('published_at', dayStart.toISOString())
  if (dailyError) return NextResponse.json({ error: 'daily_limit_check_unavailable' }, { status: 503 })
  if ((dailyCount || 0) >= 5) return NextResponse.json({ error: 'daily_comment_limit_reached' }, { status: 429 })

  // Atomic compare-and-set: only one request can claim an approved draft.
  const { data: claimed, error: claimError } = await supabase.from('social_engagement_drafts')
    .update({ status: 'publishing', updated_at: new Date().toISOString() })
    .eq('id', draft.id).eq('status', 'approved').select('id').maybeSingle()
  if (claimError || !claimed) return NextResponse.json({ error: 'draft_already_claimed_or_not_approved' }, { status: 409 })

  const token = await vaultSecret(supabase, 'SOCIAL_FACEBOOK_PAGE_TOKEN')
  if (!token) {
    await supabase.from('social_engagement_drafts').update({
      status: 'failed', error_code: 'facebook_token_unavailable', updated_at: new Date().toISOString(),
    }).eq('id', draft.id).eq('status', 'publishing')
    return NextResponse.json({ error: 'facebook_page_token_unavailable' }, { status: 503 })
  }

  let response: Response
  let result: any
  try {
    response = await fetch(`https://graph.facebook.com/v26.0/${draft.target_post_id}/comments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: draft.comment_body, access_token: token }),
      signal: AbortSignal.timeout(20_000),
    })
    result = await response.json().catch(() => ({}))
  } catch {
    await supabase.from('social_engagement_drafts').update({
      status: 'failed', error_code: 'provider_network_error', error_message: 'Facebook request did not complete',
      updated_at: new Date().toISOString(),
    }).eq('id', draft.id).eq('status', 'publishing')
    return NextResponse.json({ error: 'facebook_request_failed' }, { status: 502 })
  }

  if (!response.ok || typeof result?.id !== 'string') {
    await supabase.from('social_engagement_drafts').update({
      status: 'failed', error_code: String(result?.error?.code || 'provider_error'),
      error_message: String(result?.error?.message || 'Facebook rejected the comment').slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq('id', draft.id).eq('status', 'publishing')
    return NextResponse.json({ error: 'facebook_comment_rejected', provider_code: result?.error?.code || null }, { status: 502 })
  }

  const { data: updated, error: updateError } = await supabase.from('social_engagement_drafts').update({
    status: 'published', provider_comment_id: result.id, published_by: userId,
    published_at: new Date().toISOString(), error_code: null, error_message: null,
    updated_at: new Date().toISOString(),
  }).eq('id', draft.id).eq('status', 'publishing')
    .select('id,status,published_at,provider_comment_id').maybeSingle()
  if (updateError || !updated) return NextResponse.json({
    error: 'provider_posted_but_audit_update_failed', provider_comment_id: result.id,
  }, { status: 502 })
  return NextResponse.json({ ok: true, item: updated })
}
