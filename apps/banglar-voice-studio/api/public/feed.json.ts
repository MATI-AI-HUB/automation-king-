type VercelRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
};
type VercelResponse = {
  status(code: number): VercelResponse;
  setHeader(name: string, value: string): VercelResponse;
  end(body?: string): void;
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end("Method Not Allowed");
  }
  const base = process.env.SUPABASE_PUBLIC_FEED_URL ||
    "https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/public-feed";
  const target = new URL(base);
  for (const key of ["limit", "offset"]) {
    const value = req.query?.[key];
    if (typeof value === "string") target.searchParams.set(key, value);
    else if (Array.isArray(value) && value[0]) target.searchParams.set(key, value[0]);
  }
  const etag = req.headers["if-none-match"];
  const headers: Record<string, string> = {};
  if (typeof etag === "string") headers["if-none-match"] = etag;
  try {
    const upstream = await fetch(target, { method: req.method, headers, signal: AbortSignal.timeout(12_000) });
    for (const name of ["cache-control", "etag", "content-type", "vary"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    const body = req.method === "HEAD" || upstream.status === 304 ? "" : await upstream.text();
    return res.status(upstream.status).end(body);
  } catch (error) {
    console.error("[vercel-public-feed] upstream unavailable", error instanceof Error ? error.message : "unknown");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(503).end(JSON.stringify({ error: "public_feed_temporarily_unavailable" }));
  }
}
