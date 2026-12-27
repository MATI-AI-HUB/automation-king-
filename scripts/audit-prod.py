#!/usr/bin/env python3
import os, sys, json, urllib.request, urllib.parse, urllib.error

api_key = os.environ.get("PAGESPEED_API_KEY")
if not api_key:
    raise SystemExit("Error: PAGESPEED_API_KEY is not set.")

BASE_URL = "https://banglar-voice-studio.vercel.app"
TARGETS = {
    "studio": BASE_URL,
    "admin": f"{BASE_URL}/admin",
}

arg = sys.argv[1].lower() if len(sys.argv) > 1 else "all"
strategy = sys.argv[2].lower() if len(sys.argv) > 2 else "mobile"

if arg in TARGETS:
    urls = [(arg.upper(), TARGETS[arg])]
elif arg.startswith("http"):
    urls = [("CUSTOM", arg)]
else:
    urls = [(k.upper(), v) for k, v in TARGETS.items()]

def run_audit(label, site):
    query = urllib.parse.urlencode({
        "url": site,
        "strategy": strategy,
        "category": ["performance", "accessibility", "best-practices", "seo"],
        "key": api_key,
    }, doseq=True)
    url = urllib.parse.urlunparse((
        "https", "www.googleapis.com", "/pagespeedonline/v5/runPagespeed", "", query, ""
    ))
    print(f"\n[{label} - {strategy.upper()}] Auditing: {site}")
    try:
        with urllib.request.urlopen(url, timeout=60) as resp:
            data = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code} Error:", e.read().decode())
        return

    lh = data["lighthouseResult"]
    scores = " | ".join(
        f"{lh['categories'][k]['title']}: {int(lh['categories'][k]['score'] * 100)}"
        for k in ["performance", "accessibility", "best-practices", "seo"]
    )
    print("SCORES ->", scores)
    vitals = [
        ("FCP", "first-contentful-paint"),
        ("LCP", "largest-contentful-paint"),
        ("TBT", "total-blocking-time"),
        ("CLS", "cumulative-layout-shift"),
    ]
    print("VITALS ->", " | ".join(f"{name}: {lh['audits'][m].get('displayValue', 'N/A')}" for name, m in vitals))

for label, site in urls:
    run_audit(label, site)
