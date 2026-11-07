'use client'

import { useCallback, useEffect, useState } from 'react'

type Item = {
  id: string
  target_post_url: string
  target_post_id: string
  target_page_name: string | null
  comment_body: string
  status: string
  created_at: string
  published_at?: string | null
}

export default function SocialEngagementPage() {
  const [items, setItems] = useState<Item[]>([])
  const [url, setUrl] = useState('')
  const [postId, setPostId] = useState('')
  const [pageName, setPageName] = useState('')
  const [comment, setComment] = useState('')
  const [filter, setFilter] = useState('draft')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/social-engagement?status=' + filter, { cache: 'no-store' })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || 'তথ্য লোড করা যায়নি')
    setItems(payload.items || [])
  }, [filter])

  useEffect(() => { load().catch(error => setNotice(error.message)) }, [load])

  async function submit(action: string, payload: Record<string, string>) {
    setBusy(true); setNotice('')
    try {
      const response = await fetch(action === 'publish' ? '/api/admin/social-engagement/publish' : '/api/admin/social-engagement', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'অনুরোধ ব্যর্থ হয়েছে')
      setNotice(action === 'publish' ? 'কমেন্ট প্রকাশ সম্পন্ন হয়েছে।' : action === 'approve' ? 'সম্পাদকীয় অনুমোদন সম্পন্ন।' : action === 'reject' ? 'খসড়া বাতিল করা হয়েছে।' : 'কমেন্টের খসড়া সংরক্ষিত হয়েছে।')
      if (action === 'draft') { setUrl(''); setPostId(''); setPageName(''); setComment('') }
      await load()
    } catch (error) { setNotice(error instanceof Error ? error.message : 'অনুরোধ ব্যর্থ হয়েছে') }
    finally { setBusy(false) }
  }

  return <main className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
    <header><p className="text-sm font-semibold text-sky-700">BANGLAR VOICE · MARKETING</p><h1 className="mt-2 text-3xl font-bold">Social Engagement Desk</h1><p className="mt-2 text-sm text-slate-600">বড় Facebook পেইজের প্রাসঙ্গিক পোস্টে উত্তর/আলোচনার জন্য খসড়া তৈরি, সম্পাদকীয় অনুমোদন এবং এককভাবে প্রকাশ।</p></header>
    <section className="rounded-xl border bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">নতুন কমেন্টের খসড়া</h2>
      <p className="mt-1 text-sm text-slate-500">টার্গেট পোস্টের URL ও Graph API Post ID দিন। প্রকাশের আগে অনুমোদন বাধ্যতামূলক।</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-sm">Facebook পোস্ট URL<input value={url} onChange={e=>setUrl(e.target.value)} className="mt-1 w-full rounded-lg border p-3" placeholder="https://www.facebook.com/..." /></label>
        <label className="text-sm">Graph API Post ID<input value={postId} onChange={e=>setPostId(e.target.value)} className="mt-1 w-full rounded-lg border p-3" placeholder="123456789_987654321" /></label>
        <label className="text-sm md:col-span-2">পেইজের নাম (ঐচ্ছিক)<input value={pageName} onChange={e=>setPageName(e.target.value)} className="mt-1 w-full rounded-lg border p-3" /></label>
        <label className="text-sm md:col-span-2">প্রাসঙ্গিক বাংলা কমেন্ট<textarea value={comment} onChange={e=>setComment(e.target.value)} rows={4} maxLength={2000} className="mt-1 w-full rounded-lg border p-3" placeholder="তথ্যভিত্তিক, ভদ্র ও আলোচনার সঙ্গে প্রাসঙ্গিক মন্তব্য লিখুন…" /></label>
      </div>
      <button disabled={busy || !url || !postId || comment.trim().length<8} onClick={()=>submit('draft',{target_post_url:url,target_post_id:postId,target_page_name:pageName,comment_body:comment})} className="mt-4 rounded-lg bg-slate-900 px-5 py-3 font-semibold text-white disabled:opacity-40">খসড়া সংরক্ষণ</button>
    </section>
    <section className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Engagement Queue</h2><select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border p-2"><option value="draft">অনুমোদনের অপেক্ষায়</option><option value="approved">অনুমোদিত</option><option value="published">প্রকাশিত</option><option value="failed">ব্যর্থ</option><option value="rejected">বাতিল</option></select></div>
      {notice && <p role="status" className="my-3 rounded-lg bg-slate-100 p-3 text-sm">{notice}</p>}
      <div className="mt-4 space-y-3">{items.map(item=><article key={item.id} className="rounded-lg border p-4">
        <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500"><span>{item.target_page_name || 'Facebook Page'}</span><span>{item.status} · {new Date(item.created_at).toLocaleString('bn-BD')}</span></div>
        <a href={item.target_post_url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-sky-700 underline">টার্গেট পোস্ট দেখুন</a>
        <p className="my-3 whitespace-pre-wrap text-sm">{item.comment_body}</p>
        {item.status==='draft' && <div className="flex gap-2"><button disabled={busy} onClick={()=>submit('approve',{action:'approve',id:item.id})} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white">অনুমোদন</button><button disabled={busy} onClick={()=>submit('reject',{action:'reject',id:item.id})} className="rounded-lg border px-4 py-2 text-sm">বাতিল</button></div>}
        {item.status==='approved' && <button disabled={busy} onClick={()=>submit('publish',{id:item.id})} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">একবারে একটি কমেন্ট প্রকাশ</button>}
      </article>)}</div>
      {!items.length && <p className="py-8 text-center text-sm text-slate-500">এই ফিল্টারে কোনো কমেন্ট নেই।</p>}
    </section>
    <p className="text-xs text-slate-500">সুরক্ষা: এক টার্গেটে ২৪ ঘণ্টায় একটির বেশি কমেন্ট নয়; দিনে সর্বোচ্চ ৫টি। Facebook API অনুমতি না দিলে প্রকাশ হবে না। অপ্রাসঙ্গিক, পুনরাবৃত্ত বা bulk কমেন্ট সমর্থিত নয়।</p>
  </main>
}
