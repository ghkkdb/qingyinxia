import { parseTrackLink, presetTracks } from './playlist.js';
import { audioQualities, defaultMode, defaultQuality, playbackModes } from './playback-modes.js';

export const allTracksId = 'all';
export const backupFormat = 'qingyinxia-backup';
export const backupVersion = 1;
const key = 'musicLibrary';
const validThemes = new Set(['light', 'dark', 'system']);
let pendingWrite = Promise.resolve();

async function readLibrary() {
  const { musicLibrary, userTracks = [] } = await chrome.storage.local.get([key, 'userTracks']);
  return musicLibrary ?? { userTracks, playlists: [], activeId: allTracksId };
}

function updateLibrary(update) {
  const next = pendingWrite.then(async () => {
    const library = await readLibrary();
    const result = update(library);
    await chrome.storage.local.set({ [key]: library });
    return result;
  });
  pendingWrite = next.catch(() => {});
  return next;
}

function getPlaylist(library, id) {
  const playlist = library.playlists.find(entry => entry.id === id);
  if (!playlist) throw new Error('找不到这个歌单。');
  return playlist;
}

function cleanName(library, value, exclude) {
  const name = typeof value === 'string' ? value.trim().slice(0, 50) : '';
  if (!name) throw new Error('请输入歌单名称。');
  if (name === '全部歌曲' || library.playlists.some(entry => entry.name === name && entry.id !== exclude)) {
    throw new Error('这个歌单名称已被使用。');
  }
  return name;
}

export async function getCatalog() {
  const [library, { volume = 0.8, mode = defaultMode, quality = defaultQuality }] = await Promise.all([
    readLibrary(), chrome.storage.local.get(['volume', 'mode', 'quality']),
  ]);
  return { tracks: libraryTracks(library), playlists: library.playlists, activeId: library.activeId, volume, mode, quality };
}

function libraryTracks(library) {
  const removed = new Set(library.removedPresets);
  const presets = presetTracks
    .filter(track => !removed.has(track.url))
    .map(track => ({ ...track, title: library.presetTitles?.[track.url] ?? track.title }));
  const tracks = [...presets, ...library.userTracks];
  if (!library.allOrder?.length) return tracks;
  const positions = new Map(library.allOrder.map((url, index) => [url, index]));
  return tracks.sort((a, b) => (positions.get(a.url) ?? tracks.length) - (positions.get(b.url) ?? tracks.length));
}

export function playlistTracks(catalog, id = catalog.activeId) {
  if (id === allTracksId) return catalog.tracks;
  const tracksByUrl = new Map(catalog.tracks.map(track => [track.url, track]));
  return (catalog.playlists.find(entry => entry.id === id)?.urls ?? []).map(url => tracksByUrl.get(url)).filter(Boolean);
}

export function saveTracks(tracks, playlistId = allTracksId) {
  return updateLibrary(library => {
    const playlist = playlistId === allTracksId ? null : getPlaylist(library, playlistId);
    const byUrl = new Map(libraryTracks(library).map(track => [track.url, track]));
    const included = new Set(playlist?.urls);
    return tracks.map(track => {
      const existing = byUrl.get(track.url);
      if (existing && (!playlist || included.has(track.url))) return null;
      if (!existing) {
        library.userTracks.push(track);
        byUrl.set(track.url, track);
      }
      if (playlist) {
        playlist.urls.push(track.url);
        included.add(track.url);
      }
      return existing ?? track;
    });
  });
}

export async function saveTrack(track, playlistId) {
  const [saved] = await saveTracks([track], playlistId);
  if (!saved) throw new Error('这首歌已经在歌单里了。');
  return saved;
}

export function renameTrack(url, value) {
  return updateLibrary(library => {
    const title = typeof value === 'string' ? value.trim() : '';
    if (!title) throw new Error('请输入曲名。');
    const track = library.userTracks.find(entry => entry.url === url);
    if (track) track.title = title;
    else if (presetTracks.some(entry => entry.url === url) && !library.removedPresets?.includes(url)) {
      library.presetTitles ??= {};
      library.presetTitles[url] = title;
    } else throw new Error('找不到这首歌曲。');
    return title;
  });
}

export function createPlaylist(value) {
  return updateLibrary(library => {
    const playlist = { id: crypto.randomUUID(), name: cleanName(library, value), urls: [] };
    library.playlists.push(playlist);
    return playlist;
  });
}

export function renamePlaylist(id, value) {
  return updateLibrary(library => { getPlaylist(library, id).name = cleanName(library, value, id); });
}

export function deletePlaylist(id) {
  return updateLibrary(library => {
    getPlaylist(library, id);
    library.playlists = library.playlists.filter(entry => entry.id !== id);
    if (library.activeId === id) library.activeId = allTracksId;
  });
}

export function usePlaylist(id) {
  return updateLibrary(library => {
    if (id !== allTracksId) getPlaylist(library, id);
    library.activeId = id;
  });
}

export function moveTrack(id, url, direction) {
  if (direction !== -1 && direction !== 1) throw new Error('无效的移动方向。');
  return updateLibrary(library => {
    const playlist = id === allTracksId ? null : getPlaylist(library, id);
    const urls = playlist?.urls ?? libraryTracks(library).map(track => track.url);
    const from = urls.indexOf(url);
    if (from < 0) throw new Error('歌单里找不到这首歌。');
    const to = from + direction;
    if (to < 0 || to >= urls.length) return;
    [urls[from], urls[to]] = [urls[to], urls[from]];
    if (!playlist) library.allOrder = urls;
  });
}

export function reorderTrack(id, url, toIndex) {
  if (!Number.isSafeInteger(toIndex) || toIndex < 0) throw new Error('无效的目标位置。');
  return updateLibrary(library => {
    const playlist = id === allTracksId ? null : getPlaylist(library, id);
    const urls = playlist ? [...playlist.urls] : libraryTracks(library).map(track => track.url);
    const from = urls.indexOf(url);
    if (from < 0) throw new Error('歌单里找不到这首歌。');
    const target = Math.min(urls.length - 1, toIndex);
    if (from === target) return;
    urls.splice(from, 1);
    urls.splice(target, 0, url);
    if (playlist) playlist.urls = urls;
    else library.allOrder = urls;
  });
}

export async function exportBackup() {
  const [library, { volume = 0.8, mode = defaultMode, quality = defaultQuality, theme = 'light' }] = await Promise.all([
    readLibrary(),
    chrome.storage.local.get(['volume', 'mode', 'quality', 'theme']),
  ]);
  return {
    format: backupFormat,
    version: backupVersion,
    exportedAt: new Date().toISOString(),
    library: {
      userTracks: library.userTracks ?? [],
      playlists: library.playlists ?? [],
      activeId: library.activeId ?? allTracksId,
      allOrder: library.allOrder ?? [],
      presetTitles: library.presetTitles ?? {},
      removedPresets: library.removedPresets ?? [],
    },
    settings: { volume, mode, quality, theme },
  };
}

export async function importBackup(payload) {
  if (!payload || payload.format !== backupFormat || payload.version !== backupVersion || !payload.library || typeof payload.library !== 'object') {
    throw new Error('无效的轻音匣整库备份文件。');
  }
  const source = payload.library;
  const stats = await updateLibrary(library => {
    let addedTracks = 0;
    let addedPlaylists = 0;
    let updatedPlaylists = 0;
    let skippedInvalid = 0;
    const byUrl = new Map(libraryTracks(library).map(track => [track.url, track]));

    if (Array.isArray(source.userTracks)) {
      for (const entry of source.userTracks) {
        if (!entry || typeof entry.url !== 'string') { skippedInvalid++; continue; }
        let link;
        try { link = parseTrackLink(entry.url); } catch { skippedInvalid++; continue; }
        if (byUrl.has(link.url)) continue;
        const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : link.fallbackTitle;
        const track = { url: link.url, title };
        library.userTracks.push(track);
        byUrl.set(link.url, track);
        addedTracks++;
      }
    }

    if (source.presetTitles && typeof source.presetTitles === 'object') {
      for (const [url, title] of Object.entries(source.presetTitles)) {
        if (typeof title === 'string' && title.trim() && presetTracks.some(preset => preset.url === url)) {
          library.presetTitles ??= {};
          library.presetTitles[url] ??= title.trim();
        }
      }
    }

    if (Array.isArray(source.playlists)) {
      for (const entry of source.playlists) {
        const name = typeof entry?.name === 'string' ? entry.name.trim().slice(0, 50) : '';
        if (!name || name === '全部歌曲') continue;
        const validUrls = [];
        const seen = new Set();
        for (const rawUrl of Array.isArray(entry.urls) ? entry.urls : []) {
          if (typeof rawUrl !== 'string') continue;
          let link;
          try { link = parseTrackLink(rawUrl); } catch { continue; }
          if (seen.has(link.url)) continue;
          seen.add(link.url);
          if (!byUrl.has(link.url)) {
            const track = { url: link.url, title: link.fallbackTitle };
            library.userTracks.push(track);
            byUrl.set(link.url, track);
            addedTracks++;
          }
          validUrls.push(link.url);
        }
        const existing = library.playlists.find(list => list.name === name);
        if (existing) {
          const existingSet = new Set(existing.urls);
          let changed = false;
          for (const url of validUrls) {
            if (!existingSet.has(url)) {
              existing.urls.push(url);
              existingSet.add(url);
              changed = true;
            }
          }
          if (changed) updatedPlaylists++;
        } else {
          library.playlists.push({ id: crypto.randomUUID(), name, urls: validUrls });
          addedPlaylists++;
        }
      }
    }
    return { addedTracks, addedPlaylists, updatedPlaylists, skippedInvalid };
  });

  const nextSettings = {};
  const settings = payload.settings;
  if (settings && typeof settings === 'object') {
    if (Number.isFinite(settings.volume) && settings.volume >= 0 && settings.volume <= 1) nextSettings.volume = settings.volume;
    if (Object.hasOwn(playbackModes, settings.mode)) nextSettings.mode = settings.mode;
    if (Object.hasOwn(audioQualities, settings.quality)) nextSettings.quality = settings.quality;
    if (validThemes.has(settings.theme)) nextSettings.theme = settings.theme;
  }
  if (Object.keys(nextSettings).length) await chrome.storage.local.set(nextSettings);
  return stats;
}

export function removeTrack(id, url) {
  return removeTracks(id, [url]);
}

export function removeTracks(id, urls) {
  const targets = new Set(Array.isArray(urls) ? urls.filter(url => typeof url === 'string' && url) : []);
  if (!targets.size) return Promise.resolve({ removed: 0 });
  return updateLibrary(library => {
    if (id !== allTracksId) {
      const playlist = getPlaylist(library, id);
      const before = playlist.urls.length;
      playlist.urls = playlist.urls.filter(entry => !targets.has(entry));
      return { removed: before - playlist.urls.length };
    }
    const before = libraryTracks(library).length;
    for (const preset of presetTracks) {
      if (targets.has(preset.url)) {
        library.removedPresets = [...new Set([...(library.removedPresets ?? []), preset.url])];
        if (library.presetTitles) delete library.presetTitles[preset.url];
      }
    }
    library.userTracks = library.userTracks.filter(track => !targets.has(track.url));
    if (library.allOrder) library.allOrder = library.allOrder.filter(entry => !targets.has(entry));
    for (const playlist of library.playlists) playlist.urls = playlist.urls.filter(entry => !targets.has(entry));
    return { removed: before - libraryTracks(library).length };
  });
}

export function addUrlsToPlaylist(playlistId, urls) {
  if (playlistId === allTracksId) throw new Error('请选择一个自建歌单。');
  const list = Array.isArray(urls) ? urls.filter(url => typeof url === 'string' && url) : [];
  if (!list.length) return Promise.resolve({ added: 0, skipped: 0 });
  return updateLibrary(library => {
    const playlist = getPlaylist(library, playlistId);
    const known = new Set(libraryTracks(library).map(track => track.url));
    const included = new Set(playlist.urls);
    let added = 0;
    let skipped = 0;
    for (const url of list) {
      if (!known.has(url) || included.has(url)) {
        skipped++;
        continue;
      }
      playlist.urls.push(url);
      included.add(url);
      added++;
    }
    return { added, skipped };
  });
}

const titleCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function sortPlaylist(id, criterion) {
  if (!['title-asc', 'title-desc', 'reverse'].includes(criterion)) throw new Error('无效的排序方式。');
  return updateLibrary(library => {
    const playlist = id === allTracksId ? null : getPlaylist(library, id);
    const all = libraryTracks(library);
    const byUrl = new Map(all.map(track => [track.url, track]));
    const current = playlist
      ? playlist.urls.filter(url => byUrl.has(url))
      : all.map(track => track.url);
    if (current.length < 2) return;
    let next;
    if (criterion === 'reverse') {
      next = [...current].reverse();
    } else {
      const sign = criterion === 'title-desc' ? -1 : 1;
      next = [...current].sort((a, b) => sign * titleCollator.compare(byUrl.get(a)?.title ?? '', byUrl.get(b)?.title ?? ''));
    }
    if (playlist) playlist.urls = next;
    else library.allOrder = next;
  });
}

export function trackSource(track) {
  const url = track?.url ?? '';
  if (url.startsWith('https://www.bilibili.com/video/')) return 'B 站';
  if (!url.includes('bilibili.com/video/')) return '音频直链';
  return parseTrackLink(url).kind === 'bilibili' ? 'B 站' : '音频直链';
}
