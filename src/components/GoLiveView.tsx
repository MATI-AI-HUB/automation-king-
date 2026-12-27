import ProdHealthMonitor from "./ProdHealthMonitor";
import { useEffect, useMemo, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { CodeBlock } from './CodeBlock.tsx';
import {
  COPILOT_PROMPT_SECTIONS,
  GO_LIVE_CHECKLIST,
  SECRET_INVENTORY,
  assembleCopilotPrompt,
} from '../data/blueprints.ts';

const STORAGE_KEY = 'bv_golive_checklist_v1';

export function GoLiveView() {
  const [checkedIds, setCheckedIds] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) {
          return parsed.filter((x): x is string => typeof x === 'string');
        }
      }
    } catch {
      return [];
    }
    return [];
  });

  const [selectedPromptSections, setSelectedPromptSections] = useState<Set<string>>(
    () => new Set(COPILOT_PROMPT_SECTIONS.map((s) => s.id)),
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(checkedIds));
    } catch {
      // Ignore storage quota issues
    }
  }, [checkedIds]);

  function toggleChecklist(id: string) {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function togglePromptSection(id: string) {
    setSelectedPromptSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  const completedCount = checkedIds.length;
  const totalCount = GO_LIVE_CHECKLIST.length;
  const progressPct = Math.round((completedCount / totalCount) * 100);

  const copilotPrompt = useMemo(
    () => assembleCopilotPrompt(selectedPromptSections),
    [selectedPromptSections],
  );

  function exportChecklistMarkdown() {
    const lines = [
      '# Banglar Voice Go-Live Verification Checklist',
      '',
      `Progress: ${completedCount}/${totalCount} (${progressPct}%)`,
      '',
      ...GO_LIVE_CHECKLIST.map(
        (item) =>
          `- [${checkedIds.includes(item.id) ? 'x' : ' '}] **${item.area}: ${item.title}** — ${item.detail}`,
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'GO_LIVE_VERIFICATION.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Go-Live Checklist & Copilot Master Prompt
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Track final production verification steps locally in your browser, review required secret names across platforms, and export a tailored prompt for GitHub Copilot Coding Agent.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCheckedIds([])}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset
          </button>
          <button
            type="button"
            onClick={exportChecklistMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Markdown
          </button>
        </div>
      </div>

      {/* Checklist */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4 text-xs">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            01. 10-Point Production Sign-Off
          </h2>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {completedCount} / {totalCount} verified ({progressPct}%)
          </span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-transform duration-200 origin-left"
            style={{ transform: `scaleX(${completedCount / totalCount})` }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          {GO_LIVE_CHECKLIST.map((item) => {
            const checked = checkedIds.includes(item.id);
            return (
              <label
                key={item.id}
                className="flex items-start gap-3 px-4 py-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleChecklist(item.id)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-medium text-slate-500 dark:text-slate-400">{item.area}</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span
                      className={`font-semibold ${
                        checked
                          ? 'text-slate-400 dark:text-slate-500 line-through'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.title}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>

      {/* Secret Names Inventory */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          02. Required Environment & Secret Names (Zero Values Stored)
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {SECRET_INVENTORY.map((group) => (
            <div
              key={group.scope}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
            >
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {group.scope}
              </div>
              <div className="flex flex-col gap-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                {group.names.map((name) => (
                  <span key={name} className="truncate">
                    {name}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Copilot Coding Agent Prompt Builder */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            03. GitHub Copilot Coding Agent Master Prompt
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Select the sections to include, then copy or download the prompt to execute inside <span className="font-mono">MATI-AI-HUB/automation-king-</span>.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {COPILOT_PROMPT_SECTIONS.map((section) => (
            <label
              key={section.id}
              className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer py-1"
            >
              <input
                type="checkbox"
                checked={selectedPromptSections.has(section.id)}
                onChange={() => togglePromptSection(section.id)}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>{section.label}</span>
            </label>
          ))}
        </div>

        <CodeBlock
          title="Master Prompt (Markdown)"
          subtitle={`${selectedPromptSections.size} of ${COPILOT_PROMPT_SECTIONS.length} engineering workstreams included`}
          filename="COPILOT_MASTER_PROMPT.md"
          code={copilotPrompt}
        />
      </section>
      <ProdHealthMonitor defaultTarget="admin" />
    </div>
  );
}
