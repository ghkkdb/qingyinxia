import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjacentTrack,
  canAutoSkipOnError,
  canRefreshBilibiliSource,
  maxConsecutiveAutoSkips,
  minBilibiliRefreshIntervalMs,
} from '../playback-policy.js';
import { defaultMode, shuffleMode } from '../playback-modes.js';

const sampleTracks = [
  { url: 'https://example.com/1.mp3', title: 'One' },
  { url: 'https://example.com/2.mp3', title: 'Two' },
  { url: 'https://example.com/3.mp3', title: 'Three' },
];

test('adjacentTrack wraps in loop-list and stops at ends in single/loop-track', () => {
  assert.equal(adjacentTrack(sampleTracks, sampleTracks[2].url, defaultMode, 1)?.url, sampleTracks[0].url);
  assert.equal(adjacentTrack(sampleTracks, sampleTracks[0].url, defaultMode, -1)?.url, sampleTracks[2].url);
  assert.equal(adjacentTrack(sampleTracks, sampleTracks[2].url, 'loop-track', 1), undefined);
  assert.equal(adjacentTrack(sampleTracks, sampleTracks[0].url, 'single', -1), undefined);
  assert.equal(adjacentTrack(sampleTracks, 'https://example.com/missing.mp3', defaultMode, 1)?.url, sampleTracks[0].url);
  assert.equal(adjacentTrack(sampleTracks, 'https://example.com/missing.mp3', defaultMode, -1), undefined);
  assert.equal(adjacentTrack([], sampleTracks[0].url, defaultMode, 1), undefined);
});

test('canAutoSkipOnError only skips auto-advanced tracks in list modes up to circuit-breaker cap', () => {
  assert.equal(canAutoSkipOnError({ mode: defaultMode, trackCount: 10, errorStreak: 0, startReason: 'manual' }), false);
  assert.equal(canAutoSkipOnError({ mode: 'loop-track', trackCount: 10, errorStreak: 0, startReason: 'auto' }), false);
  assert.equal(canAutoSkipOnError({ mode: 'single', trackCount: 10, errorStreak: 0, startReason: 'auto' }), false);
  assert.equal(canAutoSkipOnError({ mode: defaultMode, trackCount: 1, errorStreak: 0, startReason: 'auto' }), false);
  assert.equal(canAutoSkipOnError({ mode: defaultMode, trackCount: 3, errorStreak: 1, startReason: 'auto' }), true);
  assert.equal(canAutoSkipOnError({ mode: defaultMode, trackCount: 3, errorStreak: 2, startReason: 'auto' }), false);
  assert.equal(canAutoSkipOnError({ mode: shuffleMode, trackCount: 20, errorStreak: maxConsecutiveAutoSkips - 1, startReason: 'auto' }), true);
  assert.equal(canAutoSkipOnError({ mode: shuffleMode, trackCount: 20, errorStreak: maxConsecutiveAutoSkips, startReason: 'auto' }), false);
});

test('canRefreshBilibiliSource guards against tight loops while refreshing expired links', () => {
  const now = 1_000_000;
  assert.equal(canRefreshBilibiliSource({ kind: 'audio', refreshed: false, hasPlayed: true, fetchedAt: 0, now }), false);
  assert.equal(canRefreshBilibiliSource({ kind: 'bilibili', refreshed: true, hasPlayed: true, fetchedAt: 0, now }), false);
  assert.equal(canRefreshBilibiliSource({ kind: 'bilibili', refreshed: false, hasPlayed: false, fetchedAt: now - 500, now }), false);
  assert.equal(canRefreshBilibiliSource({ kind: 'bilibili', refreshed: false, hasPlayed: true, fetchedAt: now - 500, now }), false);
  assert.equal(canRefreshBilibiliSource({ kind: 'bilibili', refreshed: false, hasPlayed: true, fetchedAt: now - 2000, now }), true);
  assert.equal(canRefreshBilibiliSource({ kind: 'bilibili', refreshed: false, hasPlayed: false, fetchedAt: now - minBilibiliRefreshIntervalMs, now }), true);
});
