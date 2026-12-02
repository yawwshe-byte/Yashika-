import React, { useRef, useState } from 'react';
import { FileUp, FileText, Send, BookmarkPlus, Trash2 } from 'lucide-react';

interface StructuredField {
  label: string;
  value: string;
}

export interface DocAnalysisResult {
  suggestedTitle: string;
  summary: string;
  keyPoints: string[];
  structuredData: StructuredField[];
  answer: string;
  tags: string[];
}

interface DocAnalyzerPanelProps {
  isOnline: boolean;
  onBeforeAiAction?: () => boolean;
  onSaveAsNote: (payload: {
    title: string;
    content: string;
    summary: string;
    tags: string[];
  }) => Promise<void>;
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const DocAnalyzerPanel: React.FC<DocAnalyzerPanelProps> = ({
  isOnline,
  onBeforeAiAction,
  onSaveAsNote,
}) => {
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    mimeType: string;
    size: number;
    base64: string;
  } | null>(null);
  const [question, setQuestion] = useState('');
  const [analysis, setAnalysis] = useState<DocAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFilePick = (file: File) => {
    setError('');
    setSavedNotice(false);
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const mimeType = file.type && Object.values(MIME_BY_EXT).includes(file.type)
      ? file.type
      : MIME_BY_EXT[ext] || '';

    if (!mimeType) {
      setError('Please upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) file.');
      return;
    }

    if (file.size > 16 * 1024 * 1024) {
      setError('File size exceeds the 16 MB upload limit.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      setSelectedFile({
        name: file.name,
        mimeType,
        size: file.size,
        base64,
      });
      setAnalysis(null);
    };
    reader.readAsDataURL(file);
  };

  const runAnalysis = async (customQuestion?: string) => {
    if (!selectedFile) return;
    if (!isOnline) {
      setError('Reconnect to analyze uploaded documents.');
      return;
    }
    if (onBeforeAiAction && !onBeforeAiAction()) {
      return;
    }

    setError('');
    setSavedNotice(false);
    setLoading(true);
    try {
      const res = await fetch('/api/analyze-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: selectedFile.base64,
          mimeType: selectedFile.mimeType,
          fileName: selectedFile.name,
          question: customQuestion ?? question,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Document analysis failed.');
      }
      setAnalysis(data as DocAnalysisResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze document.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveToNotes = async () => {
    if (!analysis) return;
    const sections = [
      `## Summary\n${analysis.summary}`,
      analysis.keyPoints.length
        ? `## Key Points\n${analysis.keyPoints.map((p) => `- ${p}`).join('\n')}`
        : '',
      analysis.structuredData.length
        ? `## Extracted Structured Data\n${analysis.structuredData
            .map((row) => `- **${row.label}:** ${row.value}`)
            .join('\n')}`
        : '',
      analysis.answer ? `## Detailed Analysis\n${analysis.answer}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    await onSaveAsNote({
      title: analysis.suggestedTitle || selectedFile?.name || 'Document Analysis',
      content: sections,
      summary: analysis.summary,
      tags: analysis.tags,
    });
    setSavedNotice(true);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Upload & Question Input */}
      <div className="lg:col-span-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div>
          <h2 className="font-display text-xl font-semibold">Analyze Documents &amp; Files</h2>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Upload PDF, Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) files to summarize key points, extract structured data, and ask grounded questions.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFilePick(f);
          }}
        />

        {!selectedFile ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleFilePick(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            className="rounded-xl border-2 border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-8 text-center cursor-pointer hover:border-[var(--accent)] transition-colors space-y-2"
          >
            <div className="w-10 h-10 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center mx-auto">
              <FileUp className="w-5 h-5" />
            </div>
            <div className="text-sm font-medium">Drop or choose PDF, DOCX, XLSX, PPTX</div>
            <div className="text-xs text-[var(--text-muted)] font-mono">Max 16 MB</div>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <FileText className="w-5 h-5 text-[var(--accent)] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{selectedFile.name}</div>
                <div className="text-[11px] text-[var(--text-muted)] font-mono">
                  {(selectedFile.size / 1024).toFixed(1)} KB
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                setAnalysis(null);
                setQuestion('');
              }}
              aria-label="Remove uploaded document"
              className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runAnalysis();
          }}
          className="space-y-3 pt-2 border-t border-[var(--border-hairline)]"
        >
          <label className="block text-xs font-medium text-[var(--text-muted)]">
            Ask a grounded question (optional)
          </label>
          <textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., Extract all quarterly figures, deadlines, or summarize Chapter 3..."
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          />

          <button
            type="submit"
            disabled={!selectedFile || loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{loading ? 'Analyzing Document...' : analysis ? 'Ask Follow-Up / Re-Analyze' : 'Analyze Document'}</span>
          </button>
        </form>

        {error && (
          <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Right: Grounded Analysis Output */}
      <div className="lg:col-span-7 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 min-h-[380px]">
        {!analysis ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16 space-y-2">
            <FileText className="w-8 h-8 text-[var(--text-muted)]" />
            <h3 className="font-display text-lg font-semibold">Document Intelligence</h3>
            <p className="text-xs text-[var(--text-muted)] max-w-md">
              Upload a PDF, Word, Excel, or PowerPoint file and click Analyze Document to generate a structured summary, key points, extracted fields, and grounded answers.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
              <div>
                <h3 className="font-display text-xl font-semibold">{analysis.suggestedTitle}</h3>
                {analysis.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-1 text-xs font-mono text-[var(--text-muted)]">
                    {analysis.tags.map((t) => (
                      <span key={t}>#{t}</span>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveToNotes()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85 whitespace-nowrap"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>{savedNotice ? 'Saved to Notes' : 'Save to Notes'}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-muted)]">Summary</div>
              <p className="text-sm leading-relaxed">{analysis.summary}</p>
            </div>

            {analysis.answer && (
              <div className="rounded-xl bg-[var(--bg-subtle)] p-4 space-y-1.5">
                <div className="text-xs font-semibold text-[var(--accent)]">
                  Grounded Answer &amp; Breakdown
                </div>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{analysis.answer}</p>
              </div>
            )}

            {analysis.keyPoints.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-muted)]">Key Points</div>
                <ul className="space-y-1.5 text-sm list-disc pl-5">
                  {analysis.keyPoints.map((pt, i) => (
                    <li key={i} className="leading-relaxed">
                      {pt}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {analysis.structuredData.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                <div className="text-xs font-semibold text-[var(--text-muted)]">
                  Extracted Structured Data
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {analysis.structuredData.map((row, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                    >
                      <div className="text-[var(--text-muted)]">{row.label}</div>
                      <div className="font-mono font-medium mt-0.5 break-words">{row.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
