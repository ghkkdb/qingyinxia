import { getAudioUrls } from './bilibili.js';
import { parseTrackLink } from './playlist.js';
import { defaultMode, defaultQuality } from './playback-modes.js';
import { canRefreshBilibiliSource } from './playback-policy.js';

const audio = document.querySelector('audio');
let current;
let phase = 'idle';
let message = '';
let playbackMode = defaultMode;
let qualityPreference = defaultQuality;
let stopAfterTrack = false;
let advancing = false;

function snapshot() {
  return {
    phase,
    message,
    track: current?.track,
    currentTime: current?.pendingPosition ?? audio.currentTime,
    duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    advancing,
    sampledAt: Date.now(),
  };
}

function syncPositionState() {
  if (!navigator.mediaSession?.setPositionState) return;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.max(0, Math.min(audio.duration, audio.currentTime || 0)),
    });
  } catch { /* Ignore transient MediaSession state errors. */ }
}

function checkpoint() {
  chrome.runtime.sendMessage({ target: 'background', action: 'checkpoint', state: snapshot() })
    .catch(error => console.warn('轻音匣无法保存播放位置', error));
}

function setPhase(next, detail = '') {
  phase = next;
  message = detail;
  advancing = next === 'playing';
  if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = next === 'playing' ? 'playing' : 'paused';
  }
  syncPositionState();
  checkpoint();
  if (next === 'ended' || next === 'error') {
    const action = next === 'ended' ? 'track-ended' : 'track-error';
    chrome.runtime.sendMessage({ target: 'background', action, url: current?.track.url })
      .catch(error => console.warn('轻音匣无法结束当前播放', error));
  }
}

function seek(position) {
  if (current && Number.isFinite(position) && Number.isFinite(audio.duration)) {
    audio.currentTime = Math.max(0, Math.min(audio.duration, position));
    syncPositionState();
    if (phase === 'paused') checkpoint();
  }
}

function resetAudio() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

async function playSources(selection) {
  if (phase !== 'loading') setPhase('loading');
  while (true) {
    while (selection.urls.length) {
      if (current !== selection || selection.controller.signal.aborted) return;
      audio.src = selection.urls[0];
      try {
        await audio.play();
        return;
      } catch (error) {
        if (current !== selection || selection.controller.signal.aborted) return;
        if (error.name === 'NotAllowedError') {
          setPhase('paused', '浏览器拦截了自动播放，请再按一次播放。');
          return;
        }
      }
      selection.urls.shift();
    }
    if (!canRefreshBilibiliSource(selection)) break;
    selection.refreshed = true;
    try {
      selection.urls = await getAudioUrls(selection.track.url, selection.controller.signal, qualityPreference);
      selection.fetchedAt = Date.now();
    } catch (error) {
      if (current !== selection || selection.controller.signal.aborted) return;
      setPhase('error', error.name === 'TimeoutError' ? '刷新音轨超时，请重试。' : (error.message || '音轨刷新失败。'));
      return;
    }
  }
  setPhase('error', '音轨加载失败。请重试，或打开歌曲来源。');
}

function syncLoop() {
  audio.loop = playbackMode === 'loop-track' && !stopAfterTrack;
}

function setMode(mode) {
  playbackMode = mode;
  syncLoop();
}

function setStopAfterTrack(enabled) {
  stopAfterTrack = Boolean(enabled);
  syncLoop();
}

function setMediaTitle(title) {
  if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title, artist: '轻音匣' });
}

async function start({ track, position = 0, volume = audio.volume, mode = playbackMode, quality = qualityPreference, stopAfterTrack: stopAfter = stopAfterTrack }) {
  current?.controller.abort();
  const kind = parseTrackLink(track.url).kind;
  const selection = {
    track,
    kind,
    pendingPosition: position,
    controller: new AbortController(),
    urls: [],
    refreshed: false,
    hasPlayed: false,
    fetchedAt: 0,
  };
  current = selection;
  resetAudio();
  audio.volume = volume;
  stopAfterTrack = Boolean(stopAfter);
  setMode(mode);
  qualityPreference = quality;
  setMediaTitle(track.title);
  setPhase('loading');
  try {
    selection.urls = kind === 'bilibili'
      ? await getAudioUrls(track.url, selection.controller.signal, quality)
      : [track.url];
    selection.fetchedAt = Date.now();
    if (current === selection && !selection.controller.signal.aborted) await playSources(selection);
  } catch (error) {
    if (current === selection && !selection.controller.signal.aborted) {
      setPhase('error', error.name === 'TimeoutError' ? '读取音轨超时，请重试。' : (error.message || '无法播放这首歌。'));
    }
  }
}

function pause() {
  if (phase === 'loading' && current) {
    current.controller.abort();
    resetAudio();
  } else {
    audio.pause();
  }
  setPhase('paused');
}

function recoverPlayback(selection, position) {
  if (current !== selection || selection.controller.signal.aborted || phase === 'loading') return;
  selection.pendingPosition = position;
  selection.urls.shift();
  void playSources(selection);
}

function resume() {
  if (!current) return;
  if (current.controller.signal.aborted || phase === 'error' || !audio.getAttribute('src')) {
    void start({ track: current.track, position: snapshot().currentTime });
    return;
  }
  const fromEnd = audio.ended || phase === 'ended';
  if (fromEnd) audio.currentTime = 0;
  const selection = current;
  void audio.play().catch(error => {
    if (current !== selection || selection.controller.signal.aborted) return;
    if (error.name === 'NotAllowedError') {
      setPhase('paused', '浏览器拦截了自动播放，请再按一次播放。');
    } else if (error.name !== 'AbortError') {
      recoverPlayback(selection, fromEnd ? 0 : audio.currentTime);
    }
  });
}

audio.addEventListener('loadedmetadata', () => {
  if (!current) return;
  if (current.pendingPosition !== undefined) {
    seek(current.pendingPosition);
    current.pendingPosition = undefined;
  }
  syncPositionState();
});
audio.addEventListener('playing', () => {
  if (!audio.paused && current && !current.controller.signal.aborted) {
    current.hasPlayed = true;
    current.refreshed = false;
    setPhase('playing');
  }
});
function suspendProgress() {
  if (phase !== 'playing' || !advancing) return;
  advancing = false;
  checkpoint();
}
audio.addEventListener('waiting', suspendProgress);
audio.addEventListener('seeking', suspendProgress);
audio.addEventListener('seeked', () => {
  if (!current) return;
  advancing = phase === 'playing' && !audio.paused && audio.readyState >= 3;
  syncPositionState();
  checkpoint();
});
audio.addEventListener('pause', () => {
  if (phase === 'playing' && audio.paused && !audio.ended) setPhase('paused');
});
audio.addEventListener('ended', () => {
  if (!audio.ended || !current) return;
  setPhase('ended');
});
audio.addEventListener('error', () => {
  if (!current || !audio.error || !['playing', 'paused', 'ended'].includes(phase)) return;
  recoverPlayback(current, phase === 'ended' ? 0 : audio.currentTime);
});

if (navigator.mediaSession) {
  navigator.mediaSession.setActionHandler('play', resume);
  navigator.mediaSession.setActionHandler('pause', pause);
  navigator.mediaSession.setActionHandler('seekto', ({ seekTime }) => seek(seekTime));
  navigator.mediaSession.setActionHandler('previoustrack', () => {
    chrome.runtime.sendMessage({ target: 'background', action: 'step-track', direction: -1 })
      .catch(error => console.warn('轻音匣无法切换上一首', error));
  });
  navigator.mediaSession.setActionHandler('nexttrack', () => {
    chrome.runtime.sendMessage({ target: 'background', action: 'step-track', direction: 1 })
      .catch(error => console.warn('轻音匣无法切换下一首', error));
  });
  navigator.mediaSession.setActionHandler('stop', () => {
    chrome.runtime.sendMessage({ target: 'background', action: 'stop' })
      .catch(error => console.warn('轻音匣无法停止播放', error));
  });
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request?.target !== 'player' || sender.id !== chrome.runtime.id) return;
  switch (request.action) {
    case 'play': void start(request); break;
    case 'toggle':
      if (phase === 'playing' || phase === 'loading') pause();
      else resume();
      break;
    case 'seek': seek(request.position); break;
    case 'volume': audio.volume = request.volume; break;
    case 'mode': setMode(request.mode); break;
    case 'stop-after-track': setStopAfterTrack(request.enabled); break;
    case 'quality': qualityPreference = request.quality; break;
    case 'rename':
      if (current?.track.url === request.url) {
        current.track = { ...current.track, title: request.title };
        setMediaTitle(request.title);
        checkpoint();
      }
      break;
  }
  respond(snapshot());
});
