import React, { useState } from 'react';
import { Headphones, Play, Pause, Volume2, SkipBack, SkipForward } from 'lucide-react';
import { FOCUS_TRACKS, focusAudio, type FocusTrackId } from '../lib/focusAudio';

export const FocusAudioBar: React.FC = () => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [track, setTrack] = useState<FocusTrackId>('rainy_cafe');
  const [volume, setVolume] = useState(0.38);

  const currentIdx = FOCUS_TRACKS.findIndex((t) => t.id === track);
  const currentInfo = FOCUS_TRACKS[currentIdx] ?? FOCUS_TRACKS[0];

  const togglePlay = () => {
    if (isPlaying) {
      focusAudio.stop();
      setIsPlaying(false);
    } else {
      focusAudio.start(track);
      setIsPlaying(true);
    }
  };

  const handleTrackChange = (next: FocusTrackId) => {
    setTrack(next);
    focusAudio.setTrack(next);
  };

  const stepTrack = (delta: number) => {
    const nextIdx = (currentIdx + delta + FOCUS_TRACKS.length) % FOCUS_TRACKS.length;
    const nextTrack = FOCUS_TRACKS[nextIdx].id;
    setTrack(nextTrack);
    if (isPlaying) {
      focusAudio.setTrack(nextTrack);
    } else {
      focusAudio.start(nextTrack);
      setIsPlaying(true);
    }
  };

  const handleVolumeChange = (val: number) => {
    setVolume(val);
    focusAudio.setVolume(val);
  };

  return (
    <div
      title={currentInfo.subtitle}
      className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm"
    >
      <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
        <Headphones className="w-4 h-4 shrink-0 text-[var(--accent)]" />
        <span className="text-xs font-medium whitespace-nowrap hidden sm:inline">Cozy Music</span>
      </div>

      <button
        type="button"
        onClick={() => stepTrack(-1)}
        aria-label="Previous cozy track"
        className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
      >
        <SkipBack className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? 'Pause cozy music' : 'Play cozy music'}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85 transition-opacity whitespace-nowrap shrink-0"
      >
        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        <span>{isPlaying ? 'Pause' : 'Play'}</span>
      </button>

      <button
        type="button"
        onClick={() => stepTrack(1)}
        aria-label="Next cozy track"
        className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
      >
        <SkipForward className="w-3.5 h-3.5" />
      </button>

      <select
        aria-label="Select cozy music track"
        value={track}
        onChange={(e) => handleTrackChange(e.target.value as FocusTrackId)}
        className="text-xs bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] rounded-md px-2 py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {FOCUS_TRACKS.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1.5">
        <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <input
          type="range"
          aria-label="Cozy music volume"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => handleVolumeChange(Number(e.target.value))}
          className="w-16 accent-[var(--accent)] cursor-pointer"
        />
      </div>
    </div>
  );
};
