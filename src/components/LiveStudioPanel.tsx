import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Languages, AudioLines, Send, BookmarkPlus } from 'lucide-react';
import { Pcm24kPlayer, float32ToPcm16Base64 } from '../lib/livePcmAudio';

interface TranscriptEntry {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
}

interface LiveStudioPanelProps {
  mode: 'translate' | 'voice';
  activeNoteContext?: string;
  isOnline: boolean;
  onBeforeAiAction?: () => boolean;
  onSaveTranscriptAsNote: (payload: {
    title: string;
    content: string;
    tags: string[];
  }) => Promise<void>;
}

const TRANSLATION_LANGUAGES = [
  { code: 'es', label: 'Spanish (Espanol)' },
  { code: 'fr', label: 'French (Francais)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'ja', label: 'Japanese (Nihongo)' },
  { code: 'ko', label: 'Korean (Hangugeo)' },
  { code: 'zh', label: 'Mandarin Chinese' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ar', label: 'Arabic' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'it', label: 'Italian' },
  { code: 'ru', label: 'Russian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'th', label: 'Thai' },
  { code: 'id', label: 'Indonesian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'bn', label: 'Bengali' },
  { code: 'ta', label: 'Tamil' },
  { code: 'en', label: 'English' },
];

const VOICE_OPTIONS = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir'] as const;

export const LiveStudioPanel: React.FC<LiveStudioPanelProps> = ({
  mode,
  activeNoteContext,
  isOnline,
  onBeforeAiAction,
  onSaveTranscriptAsNote,
}) => {
  const [targetLanguage, setTargetLanguage] = useState('es');
  const [voiceName, setVoiceName] = useState<(typeof VOICE_OPTIONS)[number]>('Zephyr');
  const [useNoteContext, setUseNoteContext] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [textMessage, setTextMessage] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const playerRef = useRef<Pcm24kPlayer | null>(null);
  const statusRef = useRef<'idle' | 'connecting' | 'live'>('idle');
  statusRef.current = status;

  const stopSession = () => {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (inputCtxRef.current) {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    if (playerRef.current) {
      playerRef.current.close();
      playerRef.current = null;
    }

    setStatus('idle');
  };

  useEffect(() => {
    return () => stopSession();
  }, [mode]);

  const appendTranscript = (role: 'user' | 'model', chunk: string) => {
    if (!chunk.trim()) return;
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          text: `${last.text} ${chunk.trim()}`.replace(/\s+/g, ' '),
        };
        return updated;
      }
      return [
        ...prev,
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: chunk.trim(),
          timestamp: new Date().toLocaleTimeString(),
        },
      ];
    });
  };

  const startSession = async () => {
    if (!isOnline) {
      setError('Live audio requires an active internet connection.');
      return;
    }
    if (onBeforeAiAction && !onBeforeAiAction()) {
      return;
    }

    setError('');
    setSavedNotice(false);
    setStatus('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const player = new Pcm24kPlayer();
      player.ensureContext();
      playerRef.current = player;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const query =
        mode === 'translate'
          ? `target=${encodeURIComponent(targetLanguage)}`
          : `voice=${encodeURIComponent(voiceName)}${
              useNoteContext && activeNoteContext
                ? `&context=${encodeURIComponent(activeNoteContext.slice(0, 1200))}`
                : ''
            }`;
      const wsPath = mode === 'translate' ? '/ws/live-translate' : '/ws/live-voice';
      const ws = new WebSocket(`${protocol}//${window.location.host}${wsPath}?${query}`);
      wsRef.current = ws;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      inputCtxRef.current = inputCtx;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (e) => {
          if (ws.readyState !== WebSocket.OPEN || statusRef.current !== 'live') return;
          const pcmBase64 = float32ToPcm16Base64(e.inputBuffer.getChannelData(0));
          ws.send(JSON.stringify({ audio: pcmBase64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}')) as {
            ready?: boolean;
            audio?: string;
            inputTranscript?: string;
            outputTranscript?: string;
            interrupted?: boolean;
            error?: string;
            closed?: boolean;
          };
          if (msg.ready) {
            setStatus('live');
          }
          if (msg.audio && playerRef.current) {
            playerRef.current.enqueue(msg.audio);
          }
          if (msg.inputTranscript) {
            appendTranscript('user', msg.inputTranscript);
          }
          if (msg.outputTranscript) {
            appendTranscript('model', msg.outputTranscript);
          }
          if (msg.interrupted && playerRef.current) {
            playerRef.current.interrupt();
          }
          if (msg.error) {
            setError(msg.error);
          }
          if (msg.closed) {
            stopSession();
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setError('Live WebSocket connection error.');
        stopSession();
      };

      ws.onclose = () => {
        if (statusRef.current !== 'idle') {
          stopSession();
        }
      };
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Microphone access or Live session setup failed.'
      );
      stopSession();
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode !== 'voice' || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    const trimmed = textMessage.trim();
    if (!trimmed) return;
    wsRef.current.send(JSON.stringify({ text: trimmed }));
    appendTranscript('user', trimmed);
    setTextMessage('');
  };

  const handleSaveTranscript = async () => {
    if (entries.length === 0) return;
    const formatted = entries
      .map((e) => {
        const speaker =
          e.role === 'user'
            ? mode === 'translate'
              ? 'Source Speech'
              : 'You'
            : mode === 'translate'
              ? `Translation (${targetLanguage})`
              : 'Voice Assistant';
        return `**${speaker}** (${e.timestamp}):\n${e.text}`;
      })
      .join('\n\n');

    await onSaveTranscriptAsNote({
      title:
        mode === 'translate'
          ? `Live Translation (${targetLanguage.toUpperCase()})`
          : `Voice Study Session (${voiceName})`,
      content: formatted,
      tags: mode === 'translate' ? ['live-translation', targetLanguage] : ['voice-session'],
    });
    setSavedNotice(true);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Controls */}
      <div className="lg:col-span-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            {mode === 'translate' ? <Languages className="w-5 h-5" /> : <AudioLines className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="font-display text-xl font-semibold">
              {mode === 'translate' ? 'Live Speech Translation' : 'Real-Time Voice Assistant'}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              {mode === 'translate'
                ? 'Speak naturally into your microphone for real-time speech-to-speech translation with live bilingual transcripts.'
                : 'Have a natural, interruptible spoken conversation about your notes, concepts, or study plans.'}
            </p>
          </div>
        </div>

        {mode === 'translate' ? (
          <div className="space-y-1.5 pt-2 border-t border-[var(--border-hairline)]">
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Target Spoken Language
            </label>
            <select
              disabled={status !== 'idle'}
              value={targetLanguage}
              onChange={(e) => setTargetLanguage(e.target.value)}
              className="w-full text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 disabled:opacity-60"
            >
              {TRANSLATION_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                Assistant Voice
              </label>
              <select
                disabled={status !== 'idle'}
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value as (typeof VOICE_OPTIONS)[number])}
                className="w-full text-xs rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 disabled:opacity-60"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            {activeNoteContext && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={status !== 'idle'}
                  checked={useNoteContext}
                  onChange={(e) => setUseNoteContext(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Ground conversation in my active handwritten note</span>
              </label>
            )}
          </div>
        )}

        <div className="space-y-2">
          {status === 'idle' ? (
            <button
              type="button"
              onClick={() => void startSession()}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90"
            >
              <Mic className="w-4 h-4" />
              <span>
                {mode === 'translate' ? 'Start Live Translation' : 'Start Voice Conversation'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopSession}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700"
            >
              <MicOff className="w-4 h-4" />
              <span>
                {status === 'connecting' ? 'Connecting Mic...' : 'End Live Session'}
              </span>
            </button>
          )}

          <div className="text-center text-[11px] font-mono text-[var(--text-muted)]">
            {status === 'live'
              ? 'Microphone streaming at 16 kHz · Playback at 24 kHz'
              : status === 'connecting'
                ? 'Opening Gemini Live session...'
                : 'Ready to connect'}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Right: Live Transcript Feed */}
      <div className="lg:col-span-7 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 flex flex-col min-h-[420px]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
          <div className="text-xs font-semibold">
            {mode === 'translate' ? 'Live Bilingual Transcript' : 'Conversation Transcript'}
          </div>
          <div className="flex items-center gap-2">
            {entries.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setEntries([])}
                  className="px-2.5 py-1 rounded-md text-xs border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveTranscript()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>{savedNotice ? 'Saved' : 'Save to Notes'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 py-4 space-y-3 overflow-y-auto max-h-[380px]">
          {entries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center py-12 text-xs text-[var(--text-muted)]">
              {mode === 'translate'
                ? 'Start speaking after clicking Start Live Translation to see and hear real-time translations.'
                : 'Click Start Voice Conversation and speak naturally—you can interrupt or ask follow-up questions anytime.'}
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                className={`p-3 rounded-xl border text-sm ${
                  entry.role === 'user'
                    ? 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                    : 'border-[var(--accent)]/40 bg-[var(--accent-soft)]/50'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] mb-1">
                  <span>
                    {entry.role === 'user'
                      ? mode === 'translate'
                        ? 'Source Speech'
                        : 'You'
                      : mode === 'translate'
                        ? `Translated (${targetLanguage.toUpperCase()})`
                        : voiceName}
                  </span>
                  <span>{entry.timestamp}</span>
                </div>
                <p className="leading-relaxed">{entry.text}</p>
              </div>
            ))
          )}
        </div>

        {mode === 'voice' && status === 'live' && (
          <form onSubmit={handleSendText} className="pt-3 border-t border-[var(--border-hairline)] flex gap-2">
            <input
              type="text"
              value={textMessage}
              onChange={(e) => setTextMessage(e.target.value)}
              placeholder="Or type a message to the voice assistant..."
              className="flex-1 text-xs px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)]"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
