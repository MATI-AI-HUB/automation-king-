import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { DEFAULT_TARGETS } from '../data/blueprints.ts';
import { getCopy } from '../i18n.ts';
import type { Lang, WorkspaceTargets } from '../types.ts';

interface TargetsModalProps {
  open: boolean;
  lang: Lang;
  targets: WorkspaceTargets;
  onClose: () => void;
  onSave: (next: WorkspaceTargets) => void;
}

export function TargetsModal({ open, lang, targets, onClose, onSave }: TargetsModalProps) {
  const t = getCopy(lang).targets;
  const [draft, setDraft] = useState<WorkspaceTargets>(targets);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(targets);
      setValidationError(null);
    }
  }, [open, targets]);

  if (!open) return null;

  function handleSave() {
    const owner = draft.repoOwner.trim();
    const repo = draft.repoName.trim().replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      setValidationError('GitHub owner and repo must contain only letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    for (const field of [draft.vercelUrl, draft.renderBaseUrl, draft.feedUrl, draft.supabaseUrl]) {
      try {
        const parsed = new URL(field.trim());
        if (parsed.protocol !== 'https:') {
          setValidationError('All endpoint URLs must start with https://');
          return;
        }
      } catch {
        setValidationError(`Invalid HTTPS URL: ${field}`);
        return;
      }
    }
    setValidationError(null);
    onSave({
      repoOwner: owner,
      repoName: repo,
      vercelUrl: draft.vercelUrl.trim(),
      renderBaseUrl: draft.renderBaseUrl.trim().replace(/\/+$/, ''),
      feedUrl: draft.feedUrl.trim(),
      supabaseUrl: draft.supabaseUrl.trim().replace(/\/+$/, ''),
    });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="targets-modal-title"
        className="relative w-full max-w-xl rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="targets-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.title}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {t.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {validationError && (
          <div className="px-3 py-2 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {validationError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.repoOwner}</span>
            <input
              type="text"
              value={draft.repoOwner}
              onChange={(e) => setDraft({ ...draft, repoOwner: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.repoName}</span>
            <input
              type="text"
              value={draft.repoName}
              onChange={(e) => setDraft({ ...draft, repoName: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.vercelUrl}</span>
            <input
              type="text"
              value={draft.vercelUrl}
              onChange={(e) => setDraft({ ...draft, vercelUrl: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.renderBaseUrl}</span>
            <input
              type="text"
              value={draft.renderBaseUrl}
              onChange={(e) => setDraft({ ...draft, renderBaseUrl: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.feedUrl}</span>
            <input
              type="text"
              value={draft.feedUrl}
              onChange={(e) => setDraft({ ...draft, feedUrl: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">{t.supabaseUrl}</span>
            <input
              type="text"
              value={draft.supabaseUrl}
              onChange={(e) => setDraft({ ...draft, supabaseUrl: e.target.value })}
              className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setDraft(DEFAULT_TARGETS);
              setValidationError(null);
            }}
            className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            {t.reset}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-blue-700 hover:bg-blue-800 text-white cursor-pointer"
            >
              {t.save}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
