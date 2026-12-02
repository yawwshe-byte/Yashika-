import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  SlidersHorizontal,
  RotateCw,
  Eye,
  PenTool,
  Sparkles,
  Trash2,
  X,
  Check,
} from 'lucide-react';
import { getPresetAdjustments, processImageForOcr } from '../lib/imageProcessor';
import type {
  CorrectionItem,
  EnhancementPreset,
  ImageAdjustments,
  NoteContextMode,
} from '../types';

export interface TranscriptionOutput {
  title: string;
  rawTranscript: string;
  correctedTranscript: string;
  summary: string;
  tags: string[];
  corrections: CorrectionItem[];
  confidenceScore: number;
  thumbnailDataUrl: string;
  fullEnhancedDataUrl: string;
  enhancementPreset: EnhancementPreset;
}

interface HandwritingStudioProps {
  onTranscribed: (output: TranscriptionOutput) => Promise<void>;
  onBeforeAiAction?: () => boolean;
  isOnline: boolean;
}

const SAMPLES = [
  {
    id: 'bio',
    label: 'Biology Lecture Notes',
    subtitle: 'Diagrams & cursive terms',
    src: '/src/assets/images/sample_study_notes_1796194357264.jpg',
  },
  {
    id: 'meeting',
    label: 'Q3 Launch Action Items',
    subtitle: 'Checkboxes & circled tags',
    src: '/src/assets/images/sample_meeting_notes_1796194358814.jpg',
  },
];

export const HandwritingStudio: React.FC<HandwritingStudioProps> = ({
  onTranscribed,
  onBeforeAiAction,
  isOnline,
}) => {
  const [sourceImage, setSourceImage] = useState<string>('');
  const [enhancedPreview, setEnhancedPreview] = useState<string>('');
  const [thumbnailPreview, setThumbnailPreview] = useState<string>('');
  const [showOriginal, setShowOriginal] = useState(false);
  const [adjustments, setAdjustments] = useState<ImageAdjustments>(() =>
    getPresetAdjustments('auto')
  );
  const [contextMode, setContextMode] = useState<NoteContextMode>('academic');
  const [languageHint, setLanguageHint] = useState('Auto-detect');
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState('');

  // Camera & Ink Sketchpad modes
  const [cameraOpen, setCameraOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sketchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const runEnhancement = useCallback(async (src: string, adj: ImageAdjustments) => {
    if (!src) return;
    setIsProcessingImage(true);
    try {
      const res = await processImageForOcr(src, adj);
      setEnhancedPreview(res.enhancedDataUrl);
      setThumbnailPreview(res.thumbnailDataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enhance image.');
    } finally {
      setIsProcessingImage(false);
    }
  }, []);

  useEffect(() => {
    if (!sourceImage) return;
    const timer = window.setTimeout(() => {
      void runEnhancement(sourceImage, adjustments);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [sourceImage, adjustments, runEnhancement]);

  // Clipboard paste handler
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                setError('');
                setSourceImage(reader.result);
              }
            };
            reader.readAsDataURL(blob);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const openCamera = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      setError('Camera access was denied or unavailable on this device.');
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setSourceImage(canvas.toDataURL('image/jpeg', 0.92));
    stopCamera();
  };

  const handleFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Please select a PNG, JPEG, or WebP image.');
      return;
    }
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Digital Ink Sketchpad initialization
  useEffect(() => {
    if (!sketchOpen || !sketchCanvasRef.current) return;
    const c = sketchCanvasRef.current;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, c.width, c.height);
    }
  }, [sketchOpen]);

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sketchCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sketchCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pos = getPointerPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const ctx = sketchCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
  };

  const applySketchpad = () => {
    if (!sketchCanvasRef.current) return;
    setSourceImage(sketchCanvasRef.current.toDataURL('image/png'));
    setSketchOpen(false);
  };

  const handleTranscribe = async () => {
    const imageToSend = enhancedPreview || sourceImage;
    if (!imageToSend) return;
    if (!isOnline) {
      setError('You are currently offline. Reconnect to run cloud handwriting transcription.');
      return;
    }
    if (onBeforeAiAction && !onBeforeAiAction()) {
      return;
    }

    setError('');
    setIsTranscribing(true);
    try {
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: imageToSend,
          mode: contextMode,
          languageHint,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Transcription failed.');
      }

      await onTranscribed({
        title: String(data.title || 'Handwritten Note'),
        rawTranscript: String(data.rawTranscript || ''),
        correctedTranscript: String(data.correctedTranscript || data.rawTranscript || ''),
        summary: String(data.summary || ''),
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
        corrections: Array.isArray(data.corrections) ? data.corrections : [],
        confidenceScore: Number(data.confidenceScore || 90),
        thumbnailDataUrl: thumbnailPreview,
        fullEnhancedDataUrl: imageToSend,
        enhancementPreset: adjustments.preset,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transcription error.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const presetList: { id: EnhancementPreset; label: string }[] = [
    { id: 'auto', label: 'Auto Enhance' },
    { id: 'high_contrast', label: 'High Contrast' },
    { id: 'ink_only', label: 'Ink Isolation' },
    { id: 'invert', label: 'Invert Dark' },
    { id: 'original', label: 'Original' },
  ];

  return (
    <div className="space-y-6">
      {!sourceImage ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) handleFile(file);
            }}
            className="lg:col-span-7 rounded-2xl border-2 border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 flex flex-col items-center justify-center text-center min-h-[380px] transition-colors hover:border-[var(--accent)]"
          >
            <div className="w-12 h-12 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center mb-4">
              <Upload className="w-6 h-6" />
            </div>
            <h2 className="font-display text-2xl font-semibold text-balance">
              Drop a handwritten page to transcribe
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-md mt-2">
              Upload a photo, paste from clipboard, scan with your camera, or write on the ink pad. High-contrast enhancement sharpens faint pencil and ink automatically.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />

            <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                <span>Choose Image</span>
              </button>
              <button
                type="button"
                onClick={openCamera}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap"
              >
                <Camera className="w-4 h-4" />
                <span>Scan Camera</span>
              </button>
              <button
                type="button"
                onClick={() => setSketchOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap"
              >
                <PenTool className="w-4 h-4" />
                <span>Write on Ink Pad</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 flex flex-col justify-between">
            <div>
              <h3 className="font-display text-lg font-semibold">Try a Sample Notebook Page</h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Test high-contrast pre-processing and mistake correction right away.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 mt-4">
                {SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      setError('');
                      setSourceImage(sample.src);
                    }}
                    className="group flex items-center gap-3 p-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] text-left transition-colors"
                  >
                    <div className="w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                      <img
                        src={sample.src}
                        alt={sample.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate group-hover:text-[var(--accent)] transition-colors">
                        {sample.label}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5">
                        {sample.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-[var(--border-hairline)] text-xs text-[var(--text-muted)] space-y-1">
              <p className="font-medium text-[var(--text-primary)]">Enhancement Pipeline</p>
              <p>Adaptive contrast · Unsharp ink edge boost · Smart spelling & cursive repair</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: High-Contrast Image Viewport */}
          <div className="lg:col-span-7 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <span className="font-medium text-[var(--text-primary)]">
                  {showOriginal ? 'Original Capture' : 'High-Contrast Enhanced'}
                </span>
                <span aria-hidden="true">&middot;</span>
                <span>{isProcessingImage ? 'Enhancing...' : 'Ready for OCR'}</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOriginal((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{showOriginal ? 'View Enhanced' : 'Compare Original'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAdjustments((prev) => ({
                      ...prev,
                      rotation: (prev.rotation + 90) % 360,
                    }))
                  }
                  aria-label="Rotate image 90 degrees"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Rotate</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceImage('');
                    setEnhancedPreview('');
                    setThumbnailPreview('');
                    setError('');
                  }}
                  aria-label="Clear image"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <div className="bg-[var(--bg-subtle)] p-4 flex items-center justify-center min-h-[420px] max-h-[620px] overflow-auto">
              <img
                src={showOriginal ? sourceImage : enhancedPreview || sourceImage}
                alt="Handwritten note preview"
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[560px] object-contain rounded-lg shadow-sm"
              />
            </div>
          </div>

          {/* Right: Enhancement Controls & OCR Trigger */}
          <div className="lg:col-span-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="font-display text-lg font-semibold">Contrast & Clarity Studio</h3>
            </div>

            <div>
              <span className="block text-xs font-medium text-[var(--text-muted)] mb-2">
                Enhancement Preset
              </span>
              <div className="flex flex-wrap gap-1.5">
                {presetList.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setAdjustments((prev) => ({
                        ...getPresetAdjustments(p.id),
                        rotation: prev.rotation,
                      }))
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      adjustments.preset === p.id
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
              <SliderControl
                label="Contrast"
                value={adjustments.contrast}
                min={-40}
                max={100}
                onChange={(v) => setAdjustments((prev) => ({ ...prev, contrast: v }))}
              />
              <SliderControl
                label="Brightness"
                value={adjustments.brightness}
                min={-50}
                max={50}
                onChange={(v) => setAdjustments((prev) => ({ ...prev, brightness: v }))}
              />
              <SliderControl
                label="Sharpness"
                value={adjustments.sharpness}
                min={0}
                max={100}
                onChange={(v) => setAdjustments((prev) => ({ ...prev, sharpness: v }))}
              />
              <SliderControl
                label="Ink Threshold (0 = Off)"
                value={adjustments.threshold}
                min={0}
                max={210}
                onChange={(v) => setAdjustments((prev) => ({ ...prev, threshold: v }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--border-hairline)]">
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                  Note Type
                </label>
                <select
                  value={contextMode}
                  onChange={(e) => setContextMode(e.target.value as NoteContextMode)}
                  className="w-full text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] px-2.5 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <option value="academic">Academic / Study</option>
                  <option value="meeting">Meeting / Tasks</option>
                  <option value="journal">Journal / Essay</option>
                  <option value="math">Math / Formulas</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                  Language Hint
                </label>
                <input
                  type="text"
                  value={languageHint}
                  onChange={(e) => setLanguageHint(e.target.value)}
                  placeholder="Auto-detect"
                  className="w-full text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] px-2.5 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={isTranscribing || isProcessingImage}
              onClick={handleTranscribe}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              <Sparkles className="w-4 h-4" />
              <span>
                {isTranscribing
                  ? 'Transcribing & Correcting Mistakes...'
                  : 'Convert Handwriting to Text'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Camera Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">Capture Handwritten Page</h3>
              <button
                type="button"
                onClick={stopCamera}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              className="w-full rounded-xl bg-black aspect-video object-cover"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={stopCamera}
                className="px-4 py-2 text-sm rounded-lg border border-[var(--border-hairline)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={capturePhoto}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-fg)]"
              >
                Capture Page
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Digital Ink Sketchpad Modal */}
      {sketchOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-semibold">Handwriting Ink Pad</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Write directly with your mouse, trackpad, or stylus.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSketchOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <canvas
              ref={sketchCanvasRef}
              width={900}
              height={480}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              className="w-full aspect-[15/8] rounded-xl border border-[var(--border-hairline)] bg-white touch-none cursor-crosshair"
            />

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  const c = sketchCanvasRef.current;
                  const ctx = c?.getContext('2d');
                  if (c && ctx) {
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, c.width, c.height);
                  }
                }}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
              >
                Clear Canvas
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSketchOpen(false)}
                  className="px-4 py-2 text-sm rounded-lg border border-[var(--border-hairline)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applySketchpad}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-fg)]"
                >
                  <Check className="w-4 h-4" />
                  <span>Use Handwriting</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  min,
  max,
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-xs">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="font-mono font-medium">{value}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-[var(--accent)] cursor-pointer"
    />
  </div>
);
