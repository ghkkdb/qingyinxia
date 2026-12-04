import { request } from './extension-api.js';
import { allTracksId, playlistTracks, trackSource } from './library.js';
import { defaultMode, playbackModes, shuffleMode, sleepDurations, sleepEndOfTrack } from './playback-modes.js';
import { adjacentTrack } from './playback-policy.js';
import { extractQuickAddCandidate } from './playlist.js';

const ui = Object.fromEntries([
  'track-title', 'status', 'progress', 'elapsed', 'duration', 'previous', 'toggle', 'next', 'volume', 'mute',
  'source', 'playlist', 'count', 'show-form', 'toggle-search', 'popup-search', 'quick-add', 'quick-add-title', 'add-dialog', 'add-form', 'song-url', 'song-title', 'import-all-parts', 'save-track', 'cancel-add',
  'form-status', 'playlist-status', 'shortcut', 'open-options', 'active-list', 'empty-list', 'mode', 'stop', 'sleep', 'sleep-time',
].map(id => [id, document.getElementById(id)]));

let tracks = [];
let activeId = allTracksId;
let mode = defaultMode;
let state = { phase: 'idle', currentTime: 0, duration: 0 };
let selectedUrl;
let scrubbing = false;
let busy = false;
let feedback = '';
let progressTimer;
let shuffleQueue;
let lastNonZeroVolume = 0.8;
let titleOverflow = 0;
let activeTabInfo = null;
let quickAddCandidate = null;
let sleepUntil;
let sleepAfterTrack = false;
let searchTimer;
const titleFrame = ui['track-title'];
const titleText = titleFrame.firstElementChild;
ui.mode.replaceChildren(...Object.entries(playbackModes).map(([value, label]) => new Option(label, value)));
ui.sleep.append(
  new Option('播完本首', sleepEndOfTrack),
  ...sleepDurations.filter(Boolean).map(minutes => new Option(`${minutes} 分钟`, minutes)),
);

function syncTitleScrolling() {
  titleFrame.classList.toggle('is-scrolling', state.phase === 'playing' && titleOverflow > 1);
}

function measureTitleScroll() {
  titleOverflow = Math.ceil(Math.max(0, titleText.scrollWidth - titleFrame.clientWidth));
  titleFrame.style.setProperty('--scroll-distance', `${-titleOverflow}px`);
  titleFrame.style.setProperty('--scroll-duration', `${Math.max(3, titleOverflow / 44)}s`);
  syncTitleScrolling();
}

new ResizeObserver(measureTitleScroll).observe(titleFrame);

function formatTime(value) {
  const seconds = Math.max(0, Math.floor(value || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function locateCurrentTrack(smooth = false, clearSearch = false) {
  if (!state.track?.url) return false;
  if (clearSearch && ui['popup-search'].value) {
    ui['popup-search'].value = '';
    renderPlaylist();
  }
  const activeButton = [...ui.playlist.querySelectorAll('button.song')].find(button => button.dataset.url === state.track.url);
  if (!activeButton) return false;
  activeButton.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  return true;
}

function updateSelection() {
  if (selectedUrl === state.track?.url) return;
  selectedUrl = state.track?.url;
  for (const button of ui.playlist.querySelectorAll('button')) {
    if (button.dataset.url === selectedUrl) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function estimatedPosition() {
  const { duration, currentTime, sampledAt, advancing } = state;
  const elapsed = advancing && sampledAt ? Math.max(0, (Date.now() - sampledAt) / 1000) : 0;
  return mode === 'loop-track' && advancing && duration > 0
    ? (currentTime + elapsed) % duration
    : Math.min(duration, currentTime + elapsed);
}

function renderProgress() {
  if (scrubbing) return;
  const { duration } = state;
  const position = estimatedPosition();
  ui.progress.value = position;
  ui.progress.style.setProperty('--filled', `${duration ? (position / duration) * 100 : 0}%`);
  ui.progress.setAttribute('aria-valuetext', `${formatTime(position)} / ${formatTime(duration)}`);
  ui.elapsed.textContent = formatTime(position);
}

function syncProgressTimer() {
  const run = state.advancing && !document.hidden;
  if (run && !progressTimer) progressTimer = setInterval(renderProgress, 500);
  else if (!run && progressTimer) {
    clearInterval(progressTimer);
    progressTimer = undefined;
  }
}

function renderState() {
  const { phase, track, duration } = state;
  const active = phase === 'playing' || phase === 'loading';
  const label = active ? '暂停' : '播放';
  const statusText = { idle: '等待播放', loading: '正在加载…', playing: '正在播放', paused: '已暂停', stopped: '已停止', ended: '播放完毕', error: '无法播放' };
  const title = track?.title ?? '选择一首歌';
  if (titleText.textContent !== title) {
    titleText.textContent = title;
    titleFrame.title = track ? `${title}（点击定位到歌单）` : title;
    measureTitleScroll();
  } else {
    syncTitleScrolling();
  }
  titleFrame.dataset.locatable = String(Boolean(track));
  const status = feedback || state.message || statusText[phase];
  if (ui.status.textContent !== status) {
    ui.status.textContent = status;
    ui.status.title = status;
  }
  ui.toggle.setAttribute('aria-label', label);
  ui.toggle.title = label;
  ui.toggle.dataset.playing = String(active);
  ui.status.dataset.phase = phase;
  ui.toggle.disabled = busy || (!tracks.length && !track);
  ui.stop.disabled = busy || !['playing', 'loading', 'paused'].includes(phase);
  ui.previous.disabled = busy || !canStep(-1);
  ui.next.disabled = busy || !canStep(1);
  ui.progress.disabled = !duration;
  ui.progress.max = duration;
  renderProgress();
  syncProgressTimer();
  ui.duration.textContent = formatTime(duration);
  ui.source.hidden = !track;
  if (track) ui.source.href = track.url;
  updateSelection();
}

async function refreshState() {
  applyState(await request('state'));
}

function applyState(next) {
  if ((next.sampledAt ?? 0) < (state.sampledAt ?? 0)) return;
  state = next;
  renderState();
}

function showSleep(until = sleepUntil, afterTrack = sleepAfterTrack) {
  sleepUntil = until;
  sleepAfterTrack = Boolean(afterTrack);
  const active = Boolean(sleepUntil || sleepAfterTrack);
  ui.sleep.value = '';
  ui.sleep.options[0].text = active ? '已设置' : '未设置';
  ui.sleep.options[1].disabled = !active;
  ui['sleep-time'].textContent = sleepAfterTrack
    ? '播完当前曲目后停止'
    : (sleepUntil ? `预计 ${new Date(sleepUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 停止` : '');
}

function renderQuickAdd() {
  quickAddCandidate = extractQuickAddCandidate(activeTabInfo, new Set(tracks.map(track => track.url)));
  ui['quick-add'].hidden = !quickAddCandidate;
  if (quickAddCandidate) {
    ui['quick-add-title'].textContent = quickAddCandidate.title;
    ui['quick-add'].title = `一键收录《${quickAddCandidate.title}》到当前歌单`;
    ui['quick-add'].setAttribute('aria-label', `一键收录当前页：${quickAddCandidate.title}`);
  }
}

function renderPlaylist() {
  const query = ui['popup-search'].value.trim().toLocaleLowerCase();
  const visible = query ? tracks.filter(track => track.title.toLocaleLowerCase().includes(query)) : tracks;
  ui.count.textContent = query ? `找到 ${visible.length} / ${tracks.length} 首` : `${tracks.length} 首`;
  ui['empty-list'].textContent = query ? '当前歌单里没有匹配的歌曲。' : '歌单为空。可在首页添加歌曲。';
  ui['empty-list'].hidden = Boolean(visible.length);
  const fragment = document.createDocumentFragment();
  for (const track of visible) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'song';
    button.type = 'button';
    button.dataset.url = track.url;
    button.title = track.title;

    const icon = document.createElement('span');
    icon.className = 'song-icon';
    icon.textContent = '♪';
    icon.setAttribute('aria-hidden', 'true');
    const title = document.createElement('span');
    title.className = 'song-title';
    title.textContent = track.title;
    const source = document.createElement('span');
    source.className = 'song-source';
    source.textContent = trackSource(track);
    button.append(icon, title, source);
    item.append(button);
    fragment.append(item);
  }
  ui.playlist.replaceChildren(fragment);
  selectedUrl = undefined;
  renderQuickAdd();
  renderState();
}

ui.playlist.addEventListener('click', event => {
  const button = event.target.closest('button.song');
  if (button?.dataset.url) void control('play', { url: button.dataset.url });
});

function syncVolumeUi(value) {
  const volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.8;
  if (volume > 0) lastNonZeroVolume = volume;
  ui.volume.value = volume;
  const muted = volume === 0;
  ui.mute.textContent = muted ? '已静音' : '音量';
  ui.mute.setAttribute('aria-pressed', String(muted));
  const label = muted ? '取消静音' : '静音';
  ui.mute.setAttribute('aria-label', label);
  ui.mute.title = `点击${label}`;
}

async function refreshCatalog() {
  const catalog = await request('catalog');
  tracks = playlistTracks(catalog);
  activeId = catalog.activeId;
  mode = catalog.mode;
  ui.mode.value = mode;
  syncVolumeUi(catalog.volume);
  ui['active-list'].replaceChildren(new Option('全部歌曲', allTracksId), ...catalog.playlists.map(list => new Option(list.name, list.id)));
  ui['active-list'].value = activeId;
  renderPlaylist();
}

async function control(action, data) {
  if (busy) return;
  busy = true;
  feedback = '';
  renderState();
  try {
    await request(action, data);
    await refreshState();
  } catch (error) {
    feedback = error.message;
  } finally {
    busy = false;
    renderState();
  }
}

function canStep(direction) {
  if (mode !== shuffleMode) return Boolean(adjacentTrack(tracks, state.track?.url, mode, direction));
  if (direction > 0) return tracks.length > 1 || (tracks.length === 1 && tracks[0].url !== state.track?.url);
  return shuffleQueue?.playlistId === activeId && shuffleQueue.history[shuffleQueue.cursor] === state.track?.url &&
    shuffleQueue.history.slice(0, shuffleQueue.cursor).some(url => tracks.some(track => track.url === url));
}

function skip(offset) {
  if (mode === shuffleMode) return control('shuffle-step', { direction: offset });
  const track = adjacentTrack(tracks, state.track?.url, mode, offset);
  if (track) void control('play', { url: track.url });
}

ui['show-form'].addEventListener('click', () => {
  ui['add-dialog'].showModal();
  ui['show-form'].setAttribute('aria-expanded', 'true');
});
ui['add-dialog'].addEventListener('close', () => ui['show-form'].setAttribute('aria-expanded', 'false'));
ui['add-dialog'].addEventListener('cancel', event => {
  if (ui['save-track'].disabled) event.preventDefault();
});
ui['cancel-add'].addEventListener('click', () => ui['add-dialog'].close());
ui['open-options'].addEventListener('click', async () => {
  try {
    await chrome.runtime.openOptionsPage();
  } catch (error) {
    feedback = error.message;
    renderState();
  }
});
function setSearchOpen(open) {
  ui['popup-search'].hidden = !open;
  ui['toggle-search'].setAttribute('aria-expanded', String(open));
  if (open) {
    ui['popup-search'].focus();
  } else if (ui['popup-search'].value) {
    clearTimeout(searchTimer);
    ui['popup-search'].value = '';
    renderPlaylist();
  }
}

titleFrame.addEventListener('click', () => { locateCurrentTrack(true, true); });
ui['toggle-search'].addEventListener('click', () => setSearchOpen(ui['popup-search'].hidden));
ui['popup-search'].addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderPlaylist, 100);
});
ui['popup-search'].addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    setSearchOpen(false);
    ui['toggle-search'].focus();
  }
});
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (ui['add-dialog'].open) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (event.key === '/') {
    event.preventDefault();
    setSearchOpen(true);
    return;
  }
  if (event.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') {
    if (!ui.toggle.disabled) {
      event.preventDefault();
      void control('toggle');
    }
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (state.duration > 0) {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 5 : -5;
      const position = Math.max(0, Math.min(state.duration, estimatedPosition() + delta));
      void control('seek', { position });
    }
    return;
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault();
    const delta = event.key === 'ArrowUp' ? 0.05 : -0.05;
    const next = Math.round(Math.max(0, Math.min(1, ui.volume.valueAsNumber + delta)) * 100) / 100;
    syncVolumeUi(next);
    request('volume', { volume: next, persist: true }).catch(error => {
      feedback = error.message;
      renderState();
    });
    return;
  }
  if (event.key === 'm' || event.key === 'M') {
    event.preventDefault();
    ui.mute.click();
  }
});

ui['active-list'].addEventListener('change', async () => {
  try {
    await request('use-playlist', { playlistId: ui['active-list'].value });
    setSearchOpen(false);
    await refreshCatalog();
  } catch (error) {
    ui['active-list'].value = activeId;
    feedback = error.message;
    renderState();
  }
});
ui['quick-add'].addEventListener('click', async () => {
  if (!quickAddCandidate || ui['quick-add'].disabled) return;
  const candidate = quickAddCandidate;
  ui['quick-add'].disabled = true;
  feedback = '';
  try {
    const track = await request('add', { url: candidate.url, title: candidate.title, playlistId: activeId });
    await refreshCatalog();
    ui['playlist-status'].textContent = `已收录《${track.title}》。`;
  } catch (error) {
    feedback = error.message;
    renderState();
  } finally {
    ui['quick-add'].disabled = false;
  }
});

ui['add-form'].addEventListener('submit', async event => {
  event.preventDefault();
  ui['save-track'].disabled = true;
  ui['cancel-add'].disabled = true;
  ui['form-status'].dataset.error = 'false';
  const includeAllParts = ui['import-all-parts'].checked;
  ui['form-status'].textContent = includeAllParts ? '正在解析并导入分集…' : '正在添加…';
  try {
    let focusUrl;
    if (includeAllParts) {
      const result = await request('add-parts', { url: ui['song-url'].value, title: ui['song-title'].value, playlistId: activeId });
      await refreshCatalog();
      focusUrl = result.tracks[0]?.url;
      ui['playlist-status'].textContent = result.total > 1
        ? `已导入《${result.title}》共 ${result.added} 个分集${result.skipped ? `，跳过重复 ${result.skipped} 个` : ''}。`
        : `已添加《${result.tracks[0]?.title ?? result.title}》。`;
    } else {
      const track = await request('add', { url: ui['song-url'].value, title: ui['song-title'].value, playlistId: activeId });
      await refreshCatalog();
      focusUrl = track.url;
      ui['playlist-status'].textContent = `已添加《${track.title}》。`;
    }
    ui['add-form'].reset();
    ui['form-status'].textContent = '';
    ui['add-dialog'].close();
    if (focusUrl) [...ui.playlist.querySelectorAll('button')].find(button => button.dataset.url === focusUrl)?.focus();
  } catch (error) {
    ui['form-status'].dataset.error = 'true';
    ui['form-status'].textContent = error.message;
  } finally {
    ui['save-track'].disabled = false;
    ui['cancel-add'].disabled = false;
  }
});

ui.toggle.addEventListener('click', () => control('toggle'));
ui.stop.addEventListener('click', () => control('stop'));
ui.previous.addEventListener('click', () => skip(-1));
ui.next.addEventListener('click', () => skip(1));
ui.mode.addEventListener('change', async () => {
  try {
    await request('set-mode', { mode: ui.mode.value });
    mode = ui.mode.value;
    renderState();
  } catch (error) {
    ui.mode.value = mode;
    feedback = error.message;
    renderState();
  }
});
ui.progress.addEventListener('pointerdown', () => { scrubbing = true; });
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  window.addEventListener(event, () => { scrubbing = false; });
}
ui.progress.addEventListener('input', () => {
  ui.progress.style.setProperty('--filled', `${ui.progress.valueAsNumber / Number(ui.progress.max) * 100}%`);
  ui.elapsed.textContent = formatTime(ui.progress.valueAsNumber);
});
ui.progress.addEventListener('change', () => control('seek', { position: ui.progress.valueAsNumber }));
ui.sleep.addEventListener('change', async () => {
  if (ui.sleep.value === '') return;
  const value = ui.sleep.value === sleepEndOfTrack ? sleepEndOfTrack : Number(ui.sleep.value);
  ui.sleep.disabled = true;
  try {
    await request('set-sleep', { minutes: value });
  } catch (error) {
    ui.sleep.value = '';
    feedback = error.message;
    renderState();
  } finally {
    ui.sleep.disabled = false;
  }
});
ui.volume.addEventListener('input', () => {
  const volume = ui.volume.valueAsNumber;
  syncVolumeUi(volume);
  void request('volume', { volume, persist: false }).catch(() => {});
});
ui.volume.addEventListener('change', () => {
  const volume = ui.volume.valueAsNumber;
  syncVolumeUi(volume);
  request('volume', { volume, persist: true }).catch(error => {
    feedback = error.message;
    renderState();
  });
});
ui.mute.addEventListener('click', () => {
  const volume = ui.volume.valueAsNumber > 0 ? 0 : (lastNonZeroVolume || 0.8);
  syncVolumeUi(volume);
  request('volume', { volume, persist: true }).catch(error => {
    feedback = error.message;
    renderState();
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.musicLibrary) {
      refreshCatalog().catch(error => { feedback = error.message; renderState(); });
    }
    if (changes.mode) {
      mode = changes.mode.newValue ?? defaultMode;
      ui.mode.value = mode;
      renderState();
    }
    if (changes.volume) syncVolumeUi(changes.volume.newValue);
  }
  if (area === 'session') {
    if (changes.playback?.newValue) applyState(changes.playback.newValue);
    if (changes.sleepUntil || changes.sleepAfterTrack) {
      showSleep(
        changes.sleepUntil ? changes.sleepUntil.newValue : sleepUntil,
        changes.sleepAfterTrack ? changes.sleepAfterTrack.newValue : sleepAfterTrack,
      );
    }
    if (changes.shuffleQueue) {
      shuffleQueue = changes.shuffleQueue.newValue;
      renderState();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  syncProgressTimer();
  if (!document.hidden) refreshState().catch(error => { feedback = error.message; renderState(); });
});
try {
  await Promise.all([
    chrome.tabs?.query({ active: true, currentWindow: true })
      .then(([tab]) => { activeTabInfo = tab ? { url: tab.url, title: tab.title } : null; })
      .catch(() => {}),
    refreshCatalog(),
    refreshState(),
    chrome.storage.session.get(['sleepUntil', 'sleepAfterTrack', 'shuffleQueue']).then(values => {
      shuffleQueue = values.shuffleQueue;
      showSleep(values.sleepUntil, values.sleepAfterTrack);
      renderState();
    }),
  ]);
  renderQuickAdd();
  locateCurrentTrack(false);
} catch (error) {
  feedback = error.message;
  renderState();
}
const toggleCommand = (await chrome.commands.getAll()).find(command => command.name === 'toggle-playback');
if (toggleCommand?.shortcut) {
  ui.shortcut.textContent = `${toggleCommand.shortcut} 播放 / 暂停`;
  ui.shortcut.title = '弹窗内快捷键：Space 播放/暂停 · ←/→ 快退/快进 5 秒 · ↑/↓ 音量 · M 静音 · / 筛选';
  ui.shortcut.hidden = false;
}
