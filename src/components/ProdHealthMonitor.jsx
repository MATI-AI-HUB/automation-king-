import { useState } from "react";

export default function ProdHealthMonitor({ defaultTarget = "studio" }) {
  const [target, setTarget] = useState(defaultTarget);
  const [strategy, setStrategy] = useState("mobile");
  const [data, setData] = useState(null);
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
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ border: "1px solid #333", borderRadius: "10px", padding: "16px", maxWidth: "520px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <strong>Production Health Monitor</strong>
        <div style={{ display: "flex", gap: "6px" }}>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="studio">Studio App</option>
            <option value="admin">Admin Console</option>
          </select>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            <option value="mobile">Mobile</option>
            <option value="desktop">Desktop</option>
          </select>
          <button onClick={runCheck} disabled={loading}>
            {loading ? "Checking..." : "Check Live"}
          </button>
        </div>
      </div>

      {error && <p style={{ color: "red", marginTop: "10px" }}>{error}</p>}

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
