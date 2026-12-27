export default async function handler(req, res) {
  const apiKey = process.env.PAGESPEED_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "PAGESPEED_API_KEY is missing on server" });
  }

  const base = "https://banglar-voice-studio.vercel.app";
  const target = req.query.target === "admin" ? `${base}/admin` : base;
  const strategy = req.query.strategy === "desktop" ? "desktop" : "mobile";

  const url = new URL("/pagespeedonline/v5/runPagespeed", "https://googleapis.com");
  url.searchParams.set("url", target);
  url.searchParams.set("strategy", strategy);
  url.searchParams.set("key", apiKey);
  ["performance", "accessibility", "best-practices", "seo"].forEach((c) =>
    url.searchParams.append("category", c)
  );

  try {
    const response = await fetch(url.toString());
    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({ error: data.error?.message || "Audit failed" });
    }

    const cats = data.lighthouseResult.categories;
    const audits = data.lighthouseResult.audits;

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate");
    return res.status(200).json({
      target,
      strategy,
      checkedAt: new Date().toISOString(),
      scores: {
        performance: Math.round(cats.performance.score * 100),
        accessibility: Math.round(cats.accessibility.score * 100),
        bestPractices: Math.round(cats["best-practices"].score * 100),
        seo: Math.round(cats.seo.score * 100),
      },
      vitals: {
        fcp: audits["first-contentful-paint"]?.displayValue || "N/A",
        lcp: audits["largest-contentful-paint"]?.displayValue || "N/A",
        tbt: audits["total-blocking-time"]?.displayValue || "N/A",
        cls: audits["cumulative-layout-shift"]?.displayValue || "N/A",
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
