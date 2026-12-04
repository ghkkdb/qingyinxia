import { configureMediaRequests, expandShortUrl, getCollectionTracks, getVideoParts, getVideoTitle } from './bilibili.js';
import { isBilibiliShortUrl, parseBilibiliCollectionLink, parseTrackLink } from './playlist.js';
import { addUrlsToPlaylist, createPlaylist, deletePlaylist, exportBackup, getCatalog, importBackup, moveTrack, playlistTracks, removeTrack, removeTracks, renamePlaylist, renameTrack, reorderTrack, saveTrack, saveTracks, sortPlaylist, usePlaylist } from './library.js';
import { audioQualities, defaultMode, playbackModes, shuffleMode, sleepDurations, sleepEndOfTrack } from './playback-modes.js';
import { adjacentTrack, canAutoSkipOnError, idleReleaseMs } from './playback-policy.js';
import { shuffleStep } from './shuffle.js';

const playerPath = 'player.html';
const playerUrl = chrome.runtime.getURL(playerPath);
const sleepAlarm = 'music-sleep';
const idleReleaseAlarm = 'music-idle-release';
const maxFailedTrackUrls = 100;
let creatingPlayer;
let configuredMedia;
let playbackCommand = Promise.resolve();
let stateWrite = Promise.resolve();

function prepareMedia() {
  configuredMedia ??= configureMediaRequests().catch(error => {
    configuredMedia = undefined;
    throw error;
  });
  return configuredMedia;
}

async function playerExists() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [playerUrl] });
  return contexts.length > 0;
}

async function ensurePlayer() {
  creatingPlayer ??= (async () => {
    if (await playerExists()) return;
    await chrome.offscreen.createDocument({
      url: playerPath,
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Keep audio playing when the toolbar popup is closed.',
    });
  })().finally(() => { creatingPlayer = undefined; });
  await creatingPlayer;
}

function sendToPlayer(action, data = {}) {
  return chrome.runtime.sendMessage({ target: 'player', action, ...data });
}

async function scheduleIdleRelease(delayMs = idleReleaseMs) {
  const idleReleaseAt = Date.now() + delayMs;
  await chrome.alarms.create(idleReleaseAlarm, { when: idleReleaseAt });
  await chrome.storage.session.set({ idleReleaseAt });
}

async function clearIdleRelease() {
  await chrome.alarms.clear(idleReleaseAlarm);
  await chrome.storage.session.remove('idleReleaseAt');
}

async function getPlaybackMeta() {
  const { playbackMeta } = await chrome.storage.session.get('playbackMeta');
  return playbackMeta ?? { startReason: 'manual', autoErrorStreak: 0 };
}

async function setPlaybackMeta(meta) {
  await chrome.storage.session.set({ playbackMeta: meta });
}

function syncActionTitle(state) {
  const title = state?.track?.title;
  let label = '轻音匣';
  if (title && state.phase === 'playing') label = `轻音匣 · 正在播放：${title}`;
  else if (title && state.phase === 'paused') label = `轻音匣 · 已暂停：${title}`;
  else if (title && state.phase === 'loading') label = `轻音匣 · 正在加载：${title}`;
  chrome.action?.setTitle({ title: label }).catch(() => {});
}

async function markFailedTrack(url, failed) {
  if (!url) return;
  const { failedTrackUrls = [] } = await chrome.storage.session.get('failedTrackUrls');
  const next = failedTrackUrls.filter(entry => entry !== url);
  if (failed) next.push(url);
  if (next.length > maxFailedTrackUrls) next.splice(0, next.length - maxFailedTrackUrls);
  if (next.length !== failedTrackUrls.length || failed) {
    await chrome.storage.session.set({ failedTrackUrls: next });
  }
}

async function getState() {
  if (await playerExists()) {
    try {
      const state = await sendToPlayer('state');
      if (state) return state;
    } catch (error) {
      if (await playerExists()) throw error;
    }
  }
  const { playback } = await chrome.storage.session.get('playback');
  if (playback?.phase === 'playing' || playback?.phase === 'loading') {
    return { ...playback, phase: 'paused', advancing: false };
  }
  return playback ?? { phase: 'idle', currentTime: 0, duration: 0 };
}

function savePlayback(state) {
  const write = stateWrite.then(async () => {
    const { playback } = await chrome.storage.session.get('playback');
    if (state.sampledAt < (playback?.sampledAt ?? 0)) return false;
    await chrome.storage.session.set({ playback: state });
    return true;
  });
  stateWrite = write.catch(() => {});
  return write;
}

async function releasePlayer(state) {
  await clearIdleRelease();
  if (await playerExists()) {
    try { await chrome.offscreen.closeDocument(); }
    catch (error) { if (await playerExists()) throw error; }
  }
  const nextState = { ...state, advancing: false, sampledAt: Date.now() };
  await savePlayback(nextState);
  syncActionTitle(nextState);
}

async function stopPlayback(sleep = false) {
  const state = await getState();
  await setPlaybackMeta({ startReason: 'manual', autoErrorStreak: 0 });
  await releasePlayer({
    ...state, phase: 'stopped', currentTime: sleep ? state.currentTime : 0,
    message: sleep ? '睡眠定时已停止播放' : '',
  });
  await setSleepTimer(0);
}

async function setSleepTimer(minutes) {
  if (minutes === sleepEndOfTrack) {
    await chrome.alarms.clear(sleepAlarm);
    await chrome.storage.session.remove('sleepUntil');
    await chrome.storage.session.set({ sleepAfterTrack: true });
    if (await playerExists()) await sendToPlayer('stop-after-track', { enabled: true });
    return;
  }
  if (!sleepDurations.includes(minutes)) throw new Error('无效的睡眠定时。');
  await chrome.storage.session.remove('sleepAfterTrack');
  if (await playerExists()) await sendToPlayer('stop-after-track', { enabled: false });
  if (!minutes) {
    await chrome.alarms.clear(sleepAlarm);
    await chrome.storage.session.remove('sleepUntil');
    return;
  }
  const sleepUntil = Date.now() + minutes * 60000;
  await chrome.alarms.create(sleepAlarm, { when: sleepUntil });
  await chrome.storage.session.set({ sleepUntil });
}

function queuePlayback(command) {
  const result = playbackCommand.then(command);
  playbackCommand = result.catch(() => {});
  return result;
}

async function normalizeInputUrl(rawUrl) {
  if (isBilibiliShortUrl(rawUrl)) return expandShortUrl(rawUrl);
  return rawUrl;
}

async function resolveTrack({ url, title }, existingTracks) {
  const normalizedUrl = await normalizeInputUrl(url);
  const link = parseTrackLink(normalizedUrl);
  if (title != null && typeof title !== 'string') throw new Error('曲名须为文本。');
  const existing = existingTracks.get(link.url);
  if (existing) return existing;

  let trackTitle = title?.trim();
  if (!trackTitle && link.kind === 'bilibili') {
    try {
      await prepareMedia();
      trackTitle = (await getVideoTitle(link.url))?.trim();
    } catch { trackTitle = link.fallbackTitle; }
  }
  return { url: link.url, title: trackTitle || link.fallbackTitle };
}

async function catalogByUrl() {
  return new Map((await getCatalog()).tracks.map(track => [track.url, track]));
}

async function addTrack(entry) {
  return saveTrack(await resolveTrack(entry, await catalogByUrl()), entry.playlistId);
}

async function addBilibiliParts({ url, title, playlistId }) {
  const normalizedUrl = await normalizeInputUrl(url);
  if (parseBilibiliCollectionLink(normalizedUrl)) {
    await prepareMedia();
    const collection = await getCollectionTracks(normalizedUrl);
    const saved = await saveTracks(collection.tracks, playlistId);
    const tracks = saved.filter(Boolean);
    const added = tracks.length;
    const skipped = saved.length - added;
    if (!added) throw new Error('合集里的曲目都已经在这个歌单里了。');
    return { tracks, added, skipped, total: collection.tracks.length, title: collection.title };
  }
  const link = parseTrackLink(normalizedUrl);
  if (link.kind !== 'bilibili') {
    const saved = await addTrack({ url: normalizedUrl, title, playlistId });
    return { tracks: [saved], added: 1, skipped: 0, total: 1, title: saved.title };
  }
  await prepareMedia();
  const info = await getVideoParts(link.url);
  if (!info.pages.length) throw new Error('找不到可导入的视频分集。');
  const entries = info.pages.length === 1 && typeof title === 'string' && title.trim()
    ? [{ url: info.pages[0].url, title: title.trim() }]
    : info.pages.map(part => ({ url: part.url, title: part.title }));
  const saved = await saveTracks(entries, playlistId);
  const tracks = saved.filter(Boolean);
  const added = tracks.length;
  const skipped = saved.length - added;
  if (!added) throw new Error('这些分集都已经在这个歌单里了。');
  return { tracks, added, skipped, total: entries.length, title: info.title };
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function importTracks({ entries, playlistId }) {
  if (!Array.isArray(entries)) throw new Error('歌单须为 JSON 数组。');
  const existing = await catalogByUrl();
  const resolved = await mapWithConcurrency(entries, 4, async entry => {
    if (!entry || typeof entry.url !== 'string' || !entry.url.trim()) return { error: '缺少链接（url）。' };
    try {
      return { track: await resolveTrack(entry, existing) };
    } catch (error) {
      return { error: error.message || '无法读取曲目。' };
    }
  });
  const valid = resolved.flatMap(entry => entry.track ? [entry.track] : []);
  const saved = valid.length ? await saveTracks(valid, playlistId) : [];
  let index = 0;
  return resolved.map(entry => entry.error ? { status: 'error', error: entry.error } : { status: saved[index++] ? 'added' : 'duplicate' });
}

async function startTrack(track, position, { volume, mode, quality }, { reason = 'manual', autoErrorStreak = 0 } = {}) {
  await clearIdleRelease();
  await setPlaybackMeta({ startReason: reason, autoErrorStreak });
  const { sleepAfterTrack } = await chrome.storage.session.get('sleepAfterTrack');
  if (parseTrackLink(track.url).kind === 'bilibili') await prepareMedia();
  await ensurePlayer();
  await sendToPlayer('play', { track, position, volume, mode, quality, stopAfterTrack: Boolean(sleepAfterTrack) });
}

async function selectShuffledTrack(catalog, currentUrl, { direction, targetUrl } = {}) {
  const tracks = playlistTracks(catalog);
  const { shuffleQueue } = await chrome.storage.session.get('shuffleQueue');
  const action = shuffleStep({
    urls: tracks.map(track => track.url), playlistId: catalog.activeId,
    saved: shuffleQueue, currentUrl, direction, targetUrl,
  });
  if (!action) return undefined;
  await chrome.storage.session.set({ shuffleQueue: action.queue });
  return tracks.find(track => track.url === action.url);
}

async function stepTrack(direction) {
  if (direction !== -1 && direction !== 1) return;
  const catalog = await getCatalog();
  const state = await getState();
  const track = catalog.mode === shuffleMode
    ? await selectShuffledTrack(catalog, state.track?.url, { direction })
    : adjacentTrack(playlistTracks(catalog), state.track?.url, catalog.mode, direction);
  if (track) return startTrack(track, 0, catalog);
}

async function togglePlayback() {
  const catalog = await getCatalog();
  const state = await getState();
  if (state.track && await playerExists()) {
    await sendToPlayer('toggle');
    return;
  }
  const track = state.track ?? (catalog.mode === shuffleMode ? await selectShuffledTrack(catalog) : playlistTracks(catalog)[0]);
  if (track) await startTrack(track, state.phase === 'ended' ? 0 : state.currentTime, catalog);
}

async function advanceAfterEnd(url) {
  const catalog = await getCatalog();
  const state = await getState();
  if (state.phase !== 'ended' || state.track?.url !== url) return;
  const { sleepAfterTrack } = await chrome.storage.session.get('sleepAfterTrack');
  if (sleepAfterTrack) {
    await chrome.storage.session.remove('sleepAfterTrack');
    await setPlaybackMeta({ startReason: 'manual', autoErrorStreak: 0 });
    return releasePlayer({ ...state, phase: 'stopped', currentTime: 0, message: '本首播完后已停止播放' });
  }
  const tracks = playlistTracks(catalog);
  if (![defaultMode, shuffleMode].includes(catalog.mode) || !tracks.length) return releasePlayer(state);
  const index = tracks.findIndex(track => track.url === url);
  try {
    const next = catalog.mode === shuffleMode
      ? await selectShuffledTrack(catalog, url)
      : tracks[(index + 1) % tracks.length];
    if (!next) return releasePlayer(state);
    if (next.url === url && await playerExists()) {
      await setPlaybackMeta({ startReason: 'auto', autoErrorStreak: 0 });
      await sendToPlayer('toggle');
    } else {
      await startTrack(next, 0, catalog, { reason: 'auto', autoErrorStreak: 0 });
    }
  } catch (error) {
    await releasePlayer({ ...state, phase: 'error', message: error.message || '无法播放下一首。' });
  }
}

async function releaseAfterError(url) {
  const state = await getState();
  if (state.phase !== 'error' || state.track?.url !== url) return;
  await markFailedTrack(url, true);
  const catalog = await getCatalog();
  const tracks = playlistTracks(catalog);
  const meta = await getPlaybackMeta();
  if (canAutoSkipOnError({ mode: catalog.mode, trackCount: tracks.length, errorStreak: meta.autoErrorStreak, startReason: meta.startReason })) {
    const nextStreak = meta.autoErrorStreak + 1;
    try {
      const next = catalog.mode === shuffleMode
        ? await selectShuffledTrack(catalog, url)
        : adjacentTrack(tracks, url, catalog.mode, 1);
      if (next && next.url !== url) {
        await startTrack(next, 0, catalog, { reason: 'auto', autoErrorStreak: nextStreak });
        return;
      }
    } catch (error) {
      await setPlaybackMeta({ startReason: 'manual', autoErrorStreak: 0 });
      await releasePlayer({ ...state, phase: 'error', message: error.message || '无法播放下一首。' });
      return;
    }
  }
  const message = meta.startReason === 'auto' && meta.autoErrorStreak > 0
    ? `连续 ${meta.autoErrorStreak + 1} 首加载失败，已停止播放。`
    : state.message;
  await setPlaybackMeta({ startReason: 'manual', autoErrorStreak: 0 });
  await releasePlayer({ ...state, message });
}

async function handleCheckpoint(state) {
  const applied = await savePlayback(state);
  if (!applied) return;
  syncActionTitle(state);
  if (state.phase === 'playing') {
    await clearIdleRelease();
    await markFailedTrack(state.track?.url, false);
    const meta = await getPlaybackMeta();
    if (meta.autoErrorStreak > 0) await setPlaybackMeta({ ...meta, autoErrorStreak: 0 });
  } else if (state.phase === 'paused') {
    if (await playerExists()) await scheduleIdleRelease();
  } else if (state.phase !== 'loading') {
    await clearIdleRelease();
  }
}

async function setMode(mode) {
  if (!Object.hasOwn(playbackModes, mode)) throw new Error('未知的播放模式。');
  const settings = await chrome.storage.local.get('mode');
  if ((settings.mode ?? defaultMode) !== mode) await chrome.storage.session.remove('shuffleQueue');
  await chrome.storage.local.set({ mode });
  if (await playerExists()) await sendToPlayer('mode', { mode });
}

async function updateTrackTitle({ url, title }) {
  const name = await renameTrack(url, title);
  if (await playerExists()) await sendToPlayer('rename', { url, title: name });
  const { playback } = await chrome.storage.session.get('playback');
  if (playback?.track?.url === url && playback.track.title !== name) {
    await savePlayback({ ...playback, track: { ...playback.track, title: name } });
  }
}

async function handleMessage(message) {
  switch (message.action) {
    case 'state': return getState();
    case 'catalog': return getCatalog();
    case 'add': return addTrack(message);
    case 'add-parts': return addBilibiliParts(message);
    case 'import-tracks': return importTracks(message);
    case 'rename-track': return queuePlayback(() => updateTrackTitle(message));
    case 'set-mode': return queuePlayback(() => setMode(message.mode));
    case 'set-quality': return queuePlayback(async () => {
      if (!Object.hasOwn(audioQualities, message.quality)) throw new Error('未知的音质设置。');
      await chrome.storage.local.set({ quality: message.quality });
      if (await playerExists()) await sendToPlayer('quality', { quality: message.quality });
    });
    case 'stop': return queuePlayback(() => stopPlayback());
    case 'set-sleep': return queuePlayback(() => setSleepTimer(message.minutes));
    case 'create-playlist': return createPlaylist(message.name);
    case 'rename-playlist': return renamePlaylist(message.playlistId, message.name);
    case 'delete-playlist': return deletePlaylist(message.playlistId);
    case 'use-playlist': return usePlaylist(message.playlistId);
    case 'remove-track':
      await removeTrack(message.playlistId, message.url);
      if (message.playlistId === 'all') await markFailedTrack(message.url, false);
      return;
    case 'remove-tracks': {
      const result = await removeTracks(message.playlistId, message.urls);
      if (message.playlistId === 'all' && Array.isArray(message.urls)) {
        for (const url of message.urls) await markFailedTrack(url, false);
      }
      return result;
    }
    case 'add-to-playlist': return addUrlsToPlaylist(message.playlistId, message.urls);
    case 'sort-playlist': return sortPlaylist(message.playlistId, message.criterion);
    case 'move-track': return moveTrack(message.playlistId, message.url, message.direction);
    case 'reorder-track': return reorderTrack(message.playlistId, message.url, message.toIndex);
    case 'export-backup': return exportBackup();
    case 'import-backup': return importBackup(message.backup);
    case 'toggle': return queuePlayback(togglePlayback);
    case 'step-track': return queuePlayback(() => stepTrack(message.direction));
    case 'shuffle-step': return queuePlayback(async () => {
      const catalog = await getCatalog();
      if (catalog.mode !== shuffleMode || ![-1, 1].includes(message.direction)) return;
      return stepTrack(message.direction);
    });
    case 'play': return queuePlayback(async () => {
      const catalog = await getCatalog();
      const track = catalog.tracks.find(entry => entry.url === message.url);
      if (!track) throw new Error('歌单里找不到这首歌。');
      if (catalog.mode === shuffleMode) {
        const state = await getState();
        await selectShuffledTrack(catalog, state.track?.url, { targetUrl: track.url });
      }
      return startTrack(track, 0, catalog);
    });
    case 'seek': {
      if (!Number.isFinite(message.position)) return;
      if (await playerExists()) {
        await sendToPlayer('seek', { position: message.position });
      } else {
        const { playback } = await chrome.storage.session.get('playback');
        if (playback?.track && playback.duration > 0) {
          const currentTime = Math.max(0, Math.min(playback.duration, message.position));
          await savePlayback({ ...playback, currentTime, phase: 'paused', message: '', advancing: false, sampledAt: Date.now() });
        }
      }
      return;
    }
    case 'volume': {
      const volume = Math.max(0, Math.min(1, message.volume));
      if (!Number.isFinite(volume)) return;
      if (message.persist !== false) await chrome.storage.local.set({ volume });
      if (await playerExists()) await sendToPlayer('volume', { volume });
      return;
    }
    default: throw new Error('不支持的播放器操作。');
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'background' || sender.id !== chrome.runtime.id) return;
  let operation;
  if (sender.url === playerUrl && message.action === 'checkpoint') {
    operation = handleCheckpoint(message.state);
  } else if (sender.url === playerUrl && message.action === 'track-ended') {
    operation = queuePlayback(() => advanceAfterEnd(message.url));
  } else if (sender.url === playerUrl && message.action === 'track-error') {
    operation = queuePlayback(() => releaseAfterError(message.url));
  } else {
    operation = handleMessage(message);
  }
  operation.then(data => respond({ ok: true, data }), error => respond({
    ok: false, error: error.name === 'TimeoutError' ? '请求超时，请重试。' : (error.message || '播放器暂时不可用。'),
  }));
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === sleepAlarm) {
    queuePlayback(async () => {
      const { sleepUntil } = await chrome.storage.session.get('sleepUntil');
      if (sleepUntil && sleepUntil <= Date.now()) await stopPlayback(true);
    }).catch(error => console.warn('轻音匣睡眠定时无法停止播放', error));
    return;
  }
  if (alarm.name === idleReleaseAlarm) {
    queuePlayback(async () => {
      const { idleReleaseAt } = await chrome.storage.session.get('idleReleaseAt');
      if (!idleReleaseAt || idleReleaseAt > Date.now()) return;
      if (!(await playerExists())) {
        await clearIdleRelease();
        return;
      }
      const state = await getState();
      if (state.phase === 'paused') await releasePlayer(state);
      else await clearIdleRelease();
    }).catch(error => console.warn('轻音匣暂停空闲释放失败', error));
  }
});

chrome.commands.onCommand.addListener(command => {
  if (command === 'toggle-playback') {
    queuePlayback(togglePlayback).catch(error => console.warn('轻音匣无法切换播放状态', error));
  } else if (command === 'next-track') {
    queuePlayback(() => stepTrack(1)).catch(error => console.warn('轻音匣无法切换下一首', error));
  } else if (command === 'previous-track') {
    queuePlayback(() => stepTrack(-1)).catch(error => console.warn('轻音匣无法切换上一首', error));
  }
});
