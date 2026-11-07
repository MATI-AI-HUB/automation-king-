import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function admin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('server_not_configured')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function actor(_request: Request, _supabase: ReturnType<typeof admin>) {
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
const targetUrl = (value: unknown) =>
  typeof value === 'string' && /^https:\/\/(www\.)?facebook\.com\//i.test(value) && value.length <= 2048

const targetId = (value: unknown) =>
  typeof value === 'string' && /^[0-9]+_[0-9]+$/.test(value)

export async function GET(request: Request) {
  try {
    const supabase = admin()
    const userId = await actor(request, supabase)
    if (!userId) return NextResponse.json({ error: 'authenticated_actor_required' }, { status: 401 })
    const status = new URL(request.url).searchParams.get('status')
    let query = supabase.from('social_engagement_drafts')
      .select('id,platform,target_post_url,target_post_id,target_page_name,article_id,comment_body,status,created_at,approved_at,published_at,error_code')
      .order('created_at', { ascending: false }).limit(100)
    if (status && ['draft','approved','published','rejected','failed'].includes(status)) query = query.eq('status', status)
    const { data, error } = await query
    if (error) throw error
    return NextResponse.json({ ok: true, items: data || [] }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'social_engagement_unavailable' }, { status: 503 })
  }
}

export async function POST(request: Request) {
  try {
    const supabase = admin()
    const userId = await actor(request, supabase)
    if (!userId) return NextResponse.json({ error: 'authenticated_actor_required' }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    if (body.action === 'approve' || body.action === 'reject') {
      if (typeof body.id !== 'string') return NextResponse.json({ error: 'invalid_id' }, { status: 400 })
      const nextStatus = body.action === 'approve' ? 'approved' : 'rejected'
      const { data, error } = await supabase.from('social_engagement_drafts')
        .update({ status: nextStatus, approved_by: nextStatus === 'approved' ? userId : null,
          approved_at: nextStatus === 'approved' ? new Date().toISOString() : null,
          updated_at: new Date().toISOString() })
        .eq('id', body.id).eq('status', 'draft')
        .select('id,status').maybeSingle()
      if (error) throw error
      if (!data) return NextResponse.json({ error: 'draft_not_found_or_already_reviewed' }, { status: 409 })
      return NextResponse.json({ ok: true, item: data })
    }

    const { target_post_url, target_post_id, target_page_name, article_id, comment_body } = body
    if (!targetUrl(target_post_url) || !targetId(target_post_id) ||
        typeof comment_body !== 'string' || comment_body.trim().length < 8 ||
        comment_body.trim().length > 2000) {
      return NextResponse.json({ error: 'invalid_target_or_comment' }, { status: 400 })
    }
    const { data, error } = await supabase.from('social_engagement_drafts').insert({
      platform: 'facebook', target_post_url, target_post_id, target_page_name:
        typeof target_page_name === 'string' ? target_page_name.slice(0, 160) : null,
      article_id: typeof article_id === 'string' ? article_id : null,
      comment_body: comment_body.trim(), created_by: userId, status: 'draft',
    }).select('id,status,target_post_url,target_post_id,comment_body,created_at').single()
    if (error) throw error
    return NextResponse.json({ ok: true, item: data }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'social_engagement_save_failed' }, { status: 503 })
  }
}
