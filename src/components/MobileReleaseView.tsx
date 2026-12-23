import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { CodeBlock } from './CodeBlock.tsx';
import { DEFAULT_FLUTTER_APPS, buildFlutterWorkflowYaml } from '../data/blueprints.ts';
import type { FlutterAppConfig } from '../types.ts';

export function MobileReleaseView() {
  const [apps, setApps] = useState<FlutterAppConfig[]>(DEFAULT_FLUTTER_APPS);

  function updateApp(id: string, patch: Partial<FlutterAppConfig>) {
    setApps((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }

  const validation = useMemo(() => {
    const idCounts = new Map<string, number>();
    for (const app of apps) {
      const normalized = app.applicationId.trim().toLowerCase();
      idCounts.set(normalized, (idCounts.get(normalized) || 0) + 1);
    }

    const issues: string[] = [];
    for (const app of apps) {
      if ((idCounts.get(app.applicationId.trim().toLowerCase()) || 0) > 1) {
        issues.push(`Duplicate applicationId detected: ${app.applicationId}`);
      }
      if (!app.apiBaseUrl.startsWith('https://') || /localhost|127\.0\.0\.1/i.test(app.apiBaseUrl)) {
        issues.push(`${app.label} must use an HTTPS production API URL.`);
      }
      if (app.targetSdk < 35) {
        issues.push(`${app.label} targetSdk (${app.targetSdk}) should be >= 35 for Play Store compliance.`);
      }
    }

    return {
      ok: issues.length === 0,
      issues: Array.from(new Set(issues)),
    };
  }, [apps]);

  const workflowYaml = useMemo(() => buildFlutterWorkflowYaml(apps), [apps]);

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          5 Signed Flutter APKs & Play Store Matrix
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Configure all 5 flavors, verify unique <span className="font-mono">applicationId</span> values and HTTPS production URLs, and export the GitHub Actions matrix workflow that signs release <span className="font-mono">.aab</span> and <span className="font-mono">.apk</span> artifacts without committing keystores.
        </p>
      </div>

      {/* Validation Summary */}
      <div
        className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border text-xs ${
          validation.ok
            ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
            : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300'
        }`}
      >
        {validation.ok ? (
          <>
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              All 5 flavors pass preflight checks: unique package IDs, HTTPS production endpoints, and targetSdk &gt;= 35.
            </span>
          </>
        ) : (
          <>
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              {validation.issues.map((msg) => (
                <div key={msg}>{msg}</div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Editable Matrix Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 text-left font-medium text-slate-500 dark:text-slate-400">
                <th className="px-4 py-3">Flavor</th>
                <th className="px-4 py-3">Application ID</th>
                <th className="px-4 py-3">API Base URL</th>
                <th className="px-4 py-3 w-28">Target SDK</th>
                <th className="px-4 py-3 w-36">Play Track</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {apps.map((app) => (
                <tr key={app.id}>
                  <td className="px-4 py-3">
                    <input
                      type="text"
                      value={app.flavor}
                      onChange={(e) => updateApp(app.id, { flavor: e.target.value })}
                      className="w-28 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="text"
                      value={app.applicationId}
                      onChange={(e) => updateApp(app.id, { applicationId: e.target.value })}
                      className="w-full min-w-[210px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="text"
                      value={app.apiBaseUrl}
                      onChange={(e) => updateApp(app.id, { apiBaseUrl: e.target.value })}
                      className="w-full min-w-[260px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      min={31}
                      max={36}
                      value={app.targetSdk}
                      onChange={(e) => updateApp(app.id, { targetSdk: Number(e.target.value) || 35 })}
                      className="w-20 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={app.playTrack}
                      onChange={(e) =>
                        updateApp(app.id, {
                          playTrack: e.target.value as FlutterAppConfig['playTrack'],
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="internal">internal</option>
                      <option value="alpha">alpha</option>
                      <option value="production">production</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <CodeBlock
        title=".github/workflows/build-flutter-apps.yml"
        subtitle="Builds signed release .aab and .apk artifacts on free public-repo Linux runners and deletes keystore after job"
        filename="build-flutter-apps.yml"
        code={workflowYaml}
      />
    </div>
  );
}
