import { defaultMode, shuffleMode } from './playback-modes.js';

export const idleReleaseMs = 3 * 60 * 1000;
export const maxConsecutiveAutoSkips = 5;
export const minBilibiliRefreshIntervalMs = 30 * 1000;

export function adjacentTrack(tracks, currentUrl, mode, offset) {
  if (!tracks.length || (offset !== -1 && offset !== 1)) return undefined;
  const index = tracks.findIndex(track => track.url === currentUrl);
  if (index < 0) return offset > 0 ? tracks[0] : undefined;
  if (mode === defaultMode && tracks.length > 1) {
    return tracks[(index + offset + tracks.length) % tracks.length];
  }
  return tracks[index + offset];
}

export function canAutoSkipOnError({ mode, trackCount, errorStreak, startReason }) {
  if (startReason !== 'auto') return false;
  if (![defaultMode, shuffleMode].includes(mode)) return false;
  const limit = Math.min(maxConsecutiveAutoSkips, Math.max(0, trackCount - 1));
  return errorStreak < limit;
}

export function canRefreshBilibiliSource({ kind, refreshed, hasPlayed, fetchedAt, now = Date.now() }) {
  if (kind !== 'bilibili' || refreshed) return false;
  const age = Number.isFinite(fetchedAt) ? Math.max(0, now - fetchedAt) : 0;
  return age >= minBilibiliRefreshIntervalMs || (hasPlayed && age >= 1000);
}
