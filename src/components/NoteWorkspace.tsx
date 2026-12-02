import React, { useState } from 'react';
import {
  FileText,
  Download,
  Wand2,
  Pin,
  Trash2,
  Copy,
  Check,
  ExternalLink,
  Plus,
  X,
  Image as ImageIcon,
  RotateCcw,
} from 'lucide-react';
import type { HandwrittenNote } from '../types';
import {
  buildMarkdownContent,
  buildNoteHtmlSnippet,
  buildObsidianUri,
  exportNoteAsDocx,
  exportNoteAsEvernoteEnex,
  exportNoteAsHtml,
  exportNoteAsMarkdown,
  exportNoteAsPdf,
  exportNoteAsTxt,
} from '../lib/exportUtils';

interface NoteWorkspaceProps {
  note: HandwrittenNote;
  onUpdate: (updated: HandwrittenNote) => Promise<void>;
  onTogglePin: (note: HandwrittenNote) => Promise<void>;
  onDelete: (noteId: string) => Promise<void>;
  isOnline: boolean;
}

export const NoteWorkspace: React.FC<NoteWorkspaceProps> = ({
  note,
  onUpdate,
  onTogglePin,
  onDelete,
  isOnline,
}) => {
  const [viewMode, setViewMode] = useState<'corrected' | 'raw'>('corrected');
  const [showImageRef, setShowImageRef] = useState(Boolean(note.fullEnhancedDataUrl || note.thumbnailDataUrl));
  const [newTag, setNewTag] = useState('');
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState('');
  const [error, setError] = useState('');

  const activeText = viewMode === 'corrected' ? note.correctedTranscript : note.rawTranscript;
  const wordCount = activeText.trim() ? activeText.trim().split(/\s+/).length : 0;

  const handleTextChange = (value: string) => {
    if (viewMode === 'corrected') {
      void onUpdate({
        ...note,
        correctedTranscript: value,
        updatedAt: new Date().toISOString(),
      });
    } else {
      void onUpdate({
        ...note,
        rawTranscript: value,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleTitleChange = (title: string) => {
    void onUpdate({
      ...note,
      title,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTag.trim().toLowerCase().replace(/^#/, '');
    if (!cleaned || note.tags.includes(cleaned) || note.tags.length >= 15) return;
    void onUpdate({
      ...note,
      tags: [...note.tags, cleaned],
      updatedAt: new Date().toISOString(),
    });
    setNewTag('');
  };

  const handleRemoveTag = (tag: string) => {
    void onUpdate({
      ...note,
      tags: note.tags.filter((t) => t !== tag),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleRunMistakeCorrection = async () => {
    if (!isOnline) {
      setError('Reconnect to run mistake correction.');
      return;
    }
    setError('');
    setIsCorrecting(true);
    try {
      const response = await fetch('/api/correct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: activeText,
          context: note.title,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Correction request failed.');

      const corrections = Array.isArray(data.corrections) ? data.corrections : [];
      const mergedTags = Array.from(
        new Set([...note.tags, ...(Array.isArray(data.tags) ? data.tags.map(String) : [])])
      ).slice(0, 15);

      await onUpdate({
        ...note,
        correctedTranscript: String(data.correctedTranscript || activeText),
        summary: String(data.summary || note.summary),
        tags: mergedTags,
        corrections,
        correctionsCount: corrections.length,
        updatedAt: new Date().toISOString(),
      });
      setViewMode('corrected');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mistake correction failed.');
    } finally {
      setIsCorrecting(false);
    }
  };

  const handleRevertCorrection = (original: string, corrected: string) => {
    if (!corrected) return;
    const nextText = note.correctedTranscript.replace(corrected, original);
    void onUpdate({
      ...note,
      correctedTranscript: nextText,
      corrections: note.corrections.filter(
        (c) => !(c.original === original && c.corrected === corrected)
      ),
      correctionsCount: Math.max(0, note.correctionsCount - 1),
      updatedAt: new Date().toISOString(),
    });
  };

  const copyWithFeedback = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLabel(label);
      window.setTimeout(() => setCopiedLabel(''), 1800);
    } catch {
      setError('Clipboard permission denied.');
    }
  };

  const previewSrc = note.fullEnhancedDataUrl || note.thumbnailDataUrl;

  return (
    <div className="space-y-5">
      {/* Header & Action Bar */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex-1 min-w-[240px]">
            <input
              type="text"
              value={note.title}
              onChange={(e) => handleTitleChange(e.target.value)}
              aria-label="Note title"
              className="w-full font-display text-2xl font-semibold bg-transparent border-b border-transparent focus:border-[var(--accent)] focus:outline-none pb-1"
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] mt-1.5 font-mono">
              <span>{new Date(note.updatedAt).toLocaleString()}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{wordCount} words</span>
              <span aria-hidden="true">&middot;</span>
              <span>{Math.round(note.confidenceScore)}% confidence</span>
              <span aria-hidden="true">&middot;</span>
              <span>{note.correctionsCount} fixes applied</span>
              {note.isEncrypted && (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span>Encrypted</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onTogglePin(note)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                note.isPinned
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{note.isPinned ? 'Pinned' : 'Pin'}</span>
            </button>

            {previewSrc && (
              <button
                type="button"
                onClick={() => setShowImageRef((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{showImageRef ? 'Hide Scan' : 'Show Scan'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void onDelete(note.id)}
              aria-label="Delete note"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 border border-[var(--border-hairline)] hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>

        {/* Tags row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
          <span className="text-xs font-medium text-[var(--text-muted)]">Tags:</span>
          {note.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 text-xs font-mono text-[var(--text-primary)] bg-[var(--bg-subtle)] px-2 py-0.5 rounded-md"
            >
              <span>#{tag}</span>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => handleRemoveTag(tag)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
            <input
              type="text"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder="Add tag..."
              className="w-24 text-xs px-2 py-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
            />
            <button
              type="submit"
              aria-label="Add tag"
              className="p-1 rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
            >
              <Plus className="w-3 h-3" />
            </button>
          </form>
        </div>

        {/* Export & Integrations Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-muted)] mr-1">Export:</span>
            <button
              type="button"
              onClick={() => exportNoteAsPdf(note)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => void exportNoteAsDocx(note)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Word (.docx)</span>
            </button>
            <button
              type="button"
              onClick={() => exportNoteAsMarkdown(note)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <span>Markdown (.md)</span>
            </button>
            <button
              type="button"
              onClick={() => exportNoteAsTxt(note)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <span>TXT</span>
            </button>
            <button
              type="button"
              onClick={() => exportNoteAsHtml(note)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <span>Webpage (.html)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-muted)] mr-1">Send to:</span>
            <button
              type="button"
              onClick={() => void copyWithFeedback(buildNoteHtmlSnippet(note), 'html')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              {copiedLabel === 'html' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLabel === 'html' ? 'Copied HTML' : 'Copy HTML'}</span>
            </button>
            <button
              type="button"
              onClick={() => void copyWithFeedback(buildMarkdownContent(note), 'notion')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              {copiedLabel === 'notion' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLabel === 'notion' ? 'Copied for Notion' : 'Notion Markdown'}</span>
            </button>
            <a
              href={buildObsidianUri(note)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Obsidian</span>
            </a>
            <button
              type="button"
              onClick={() => exportNoteAsEvernoteEnex(note)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <span>Evernote (.enex)</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Editor + Optional Side-by-Side Image Reference */}
      <div className={`grid grid-cols-1 ${showImageRef && previewSrc ? 'lg:grid-cols-12' : ''} gap-5`}>
        {showImageRef && previewSrc && (
          <div className="lg:col-span-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-col">
            <div className="text-xs font-medium text-[var(--text-muted)] mb-2">
              Enhanced Handwritten Reference
            </div>
            <div className="flex-1 rounded-xl bg-[var(--bg-subtle)] p-2 flex items-center justify-center max-h-[540px] overflow-auto">
              <img
                src={previewSrc}
                alt={note.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[500px] object-contain rounded-lg"
              />
            </div>
          </div>
        )}

        <div className={`${showImageRef && previewSrc ? 'lg:col-span-7' : ''} rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-subtle)]">
              <button
                type="button"
                onClick={() => setViewMode('corrected')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  viewMode === 'corrected'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Mistake-Corrected Text
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  viewMode === 'raw'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Verbatim OCR
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isCorrecting}
                onClick={handleRunMistakeCorrection}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85 disabled:opacity-50 whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{isCorrecting ? 'Correcting...' : 'Run Mistake Correction'}</span>
              </button>
              <button
                type="button"
                onClick={() => void copyWithFeedback(activeText, 'plain')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
              >
                {copiedLabel === 'plain' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLabel === 'plain' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {note.summary && (
            <div className="rounded-xl bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
              <span className="font-semibold text-[var(--text-primary)] mr-1.5">Summary:</span>
              {note.summary}
            </div>
          )}

          <textarea
            value={activeText}
            onChange={(e) => handleTextChange(e.target.value)}
            rows={15}
            aria-label="Note transcription editor"
            className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[15px] leading-relaxed text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] resize-y"
          />

          {note.corrections && note.corrections.length > 0 && (
            <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Accuracy & Mistake Corrections ({note.corrections.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {note.corrections.map((c, idx) => (
                  <div
                    key={`${c.original}-${idx}`}
                    className="flex items-start justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono">
                        <span className="line-through text-[var(--text-muted)]">{c.original}</span>
                        <span className="mx-1.5 text-[var(--text-muted)]">&rarr;</span>
                        <span className="font-medium text-[var(--accent)]">{c.corrected}</span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{c.reason}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevertCorrection(c.original, c.corrected)}
                      title="Revert to original OCR word"
                      className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
