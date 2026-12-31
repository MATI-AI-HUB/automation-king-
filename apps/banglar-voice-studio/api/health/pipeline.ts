// Vercel Serverless Endpoint: GET /api/health/pipeline
// Reports live 24h article cadence (14-min ingest cron), active broadcast locks,
// and latest HQ Studio GitHub Actions broadcast status.

export default async function handler(
  _req: unknown,
  res: {
    setHeader: (k: string, v: string) => void;
    status: (code: number) => { json: (body: Record<string, unknown>) => void };
  },
) {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');

  if (!supabaseUrl || !serviceKey) {
    return res.status(200).json({
      ok: false,
      reason: 'SUPABASE credentials not configured',
      articles24h: 0,
      activeLocks: 0,
      lastBroadcastStatus: 'unconfigured',
      lastBroadcastSlot: null,
    });
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
  const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  try {
    const [artRes, lockRes, lastRes] = await Promise.all([
      fetch(
        `${supabaseUrl}/rest/v1/articles?status=eq.published&published_at=gte.${encodeURIComponent(since24h)}&select=id`,
        { headers: { ...headers, Prefer: 'count=exact' } },
      ),
      fetch(
        `${supabaseUrl}/rest/v1/broadcast_jobs?status=in.(claimed,rendering,qa_passed,awaiting_approval)&select=slot_key,status`,
        { headers },
      ),
      fetch(
        `${supabaseUrl}/rest/v1/broadcast_jobs?select=slot_key,status,youtube_16x9_id,updated_at&order=updated_at.desc&limit=1`,
        { headers },
      ),
    ]);

    const rangeHeader = artRes.headers.get('content-range') ?? '';
    const countMatch = rangeHeader.match(/\/(\d+)$/);
    const articles24h = countMatch ? Number(countMatch[1]) : 0;

    const activeJobs = lockRes.ok ? await lockRes.json() : [];
    const lastJobs = lastRes.ok ? await lastRes.json() : [];
    const last = Array.isArray(lastJobs) && lastJobs.length > 0 ? lastJobs[0] : null;

    return res.status(200).json({
      ok: true,
      articles24h,
      activeLocks: Array.isArray(activeJobs) ? activeJobs.length : 0,
      lastBroadcastStatus: last?.status ?? 'idle',
      lastBroadcastSlot: last?.slot_key ?? null,
      lastYoutube16x9Id: last?.youtube_16x9_id ?? null,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(200).json({
      ok: false,
      error: err instanceof Error ? err.message : 'pipeline check failed',
      articles24h: 0,
      activeLocks: 0,
      lastBroadcastStatus: 'error',
      lastBroadcastSlot: null,
    });
  }
}
