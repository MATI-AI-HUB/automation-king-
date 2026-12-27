import { useState } from "react";

interface AuditResult {
  target: string;
  strategy: string;
  checkedAt: string;
  scores: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
  };
  vitals: {
    fcp: string;
    lcp: string;
    tbt: string;
    cls: string;
  };
}

export default function ProdHealthMonitor({ defaultTarget = "studio" }: { defaultTarget?: "studio" | "admin" }) {
  const [target, setTarget] = useState<"studio" | "admin">(defaultTarget);
  const [strategy, setStrategy] = useState<"mobile" | "desktop">("mobile");
  const [data, setData] = useState<AuditResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const runCheck = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/pagespeed?target=${target}&strategy=${strategy}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to fetch");
      setData(json);
    } catch (e: any) {
      setError(e.message || "Error running audit");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ border: "1px solid #334155", borderRadius: "10px", padding: "16px", marginTop: "16px", background: "rgba(15, 23, 42, 0.6)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <strong>Production Health Monitor</strong>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <select value={target} onChange={(e) => setTarget(e.target.value as "studio" | "admin")} style={{ padding: "4px 8px", borderRadius: "6px" }}>
            <option value="studio">Studio App</option>
            <option value="admin">Admin Console</option>
          </select>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as "mobile" | "desktop")} style={{ padding: "4px 8px", borderRadius: "6px" }}>
            <option value="mobile">Mobile</option>
            <option value="desktop">Desktop</option>
          </select>
          <button onClick={runCheck} disabled={loading} style={{ padding: "4px 12px", borderRadius: "6px", cursor: "pointer" }}>
            {loading ? "Checking..." : "Check Live"}
          </button>
        </div>
      </div>

      {error && <p style={{ color: "#f87171", marginTop: "10px", fontSize: "14px" }}>{error}</p>}

      {data && (
        <div style={{ marginTop: "14px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", textAlign: "center" }}>
            <div><small>Perf</small><div><b>{data.scores.performance}</b></div></div>
            <div><small>Access</small><div><b>{data.scores.accessibility}</b></div></div>
            <div><small>Best</small><div><b>{data.scores.bestPractices}</b></div></div>
            <div><small>SEO</small><div><b>{data.scores.seo}</b></div></div>
          </div>
          <p style={{ fontSize: "13px", marginTop: "10px", opacity: 0.85 }}>
            FCP: {data.vitals.fcp} | LCP: {data.vitals.lcp} | TBT: {data.vitals.tbt} | CLS: {data.vitals.cls}
          </p>
        </div>
      )}
    </div>
  );
}
