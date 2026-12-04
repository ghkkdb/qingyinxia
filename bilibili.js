import { isBilibiliShortUrl, parseBilibiliCollectionLink, parseTrackLink } from './playlist.js';

const apiOrigin = 'https://api.bilibili.com';
const videoOrigin = 'https://www.bilibili.com';
const mediaDomains = ['bilivideo.com', 'bilivideo.cn', 'edge.mountaintoys.cn'];
const cidCacheKey = 'biliCidCache';
const maxCidCacheEntries = 500;
const maxCollectionTracks = 200;
let cidCache;

async function ensureCidCache() {
  if (cidCache) return cidCache;
  cidCache = new Map();
  try {
    const saved = await globalThis.chrome?.storage?.session?.get(cidCacheKey);
    const entries = saved?.[cidCacheKey];
    if (entries && typeof entries === 'object') {
      for (const [key, value] of Object.entries(entries)) {
        if (Number.isSafeInteger(value) && value > 0) cidCache.set(key, value);
      }
    }
  } catch { /* Fallback to in-memory cache when session storage is unavailable. */ }
  return cidCache;
}

async function persistCidCache(cache) {
  try {
    await globalThis.chrome?.storage?.session?.set({ [cidCacheKey]: Object.fromEntries(cache) });
  } catch { /* Ignore non-critical cache persistence failures. */ }
}

async function readCid(bvid, page) {
  const cache = await ensureCidCache();
  const key = `${bvid}:${page}`;
  const value = cache.get(key);
  if (value !== undefined) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
}

async function writeCids(pairs) {
  if (!pairs.length) return;
  const cache = await ensureCidCache();
  for (const [key, cid] of pairs) {
    if (!Number.isSafeInteger(cid) || cid <= 0) continue;
    cache.delete(key);
    cache.set(key, cid);
  }
  while (cache.size > maxCidCacheEntries) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  await persistCidCache(cache);
}

async function evictCid(bvid, page) {
  const cache = await ensureCidCache();
  if (cache.delete(`${bvid}:${page}`)) await persistCidCache(cache);
}

export function clearCidCache() {
  cidCache = undefined;
}

async function requestData(path, params, signal) {
  const url = new URL(path, apiOrigin);
  url.search = new URLSearchParams(params);
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(url, {
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    throw new Error(`B 站请求失败（HTTP ${response.status}）。`);
  }
  const result = await response.json();
  if (result.code !== 0 || !result.data) {
    throw new Error(result.message || 'B 站暂时无法提供这首歌。');
  }
  return result.data;
}

function isMediaUrl(value) {
  const url = typeof value === 'string' && URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password &&
    mediaDomains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
}

function extractBvidPage(videoUrl) {
  const link = parseTrackLink(videoUrl);
  if (link.kind !== 'bilibili') throw new Error('B 站视频链接无效。');
  const url = new URL(link.url);
  return {
    bvid: url.pathname.split('/')[2],
    page: Number(url.searchParams.get('p') || 1),
    canonicalUrl: link.url,
  };
}

export async function expandShortUrl(shortUrl, signal) {
  if (!isBilibiliShortUrl(shortUrl)) return shortUrl;
  const trimmed = shortUrl.trim();
  const timeout = AbortSignal.timeout(8000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response = await fetch(trimmed, { method: 'HEAD', redirect: 'follow', credentials: 'omit', signal: combined });
  if (response.status === 405 || response.status === 403 || response.url === trimmed) {
    response = await fetch(trimmed, { method: 'GET', redirect: 'follow', credentials: 'omit', signal: combined });
    await response.body?.cancel().catch(() => {});
  }
  const resolved = response.url;
  const parsed = resolved && URL.parse(resolved);
  if (parsed?.protocol !== 'https:' || parsed.hostname === 'b23.tv') {
    throw new Error('无法展开这个 b23.tv 短链，请改用完整视频链接。');
  }
  return resolved;
}

export async function getCollectionTracks(collectionUrl, signal) {
  const collection = parseBilibiliCollectionLink(collectionUrl);
  if (!collection) throw new Error('无效的 B 站合集或收藏夹链接。');

  const items = [];
  let title = '';
  let page = 1;
  const maxPages = collection.kind === 'favlist' ? 10 : 2;

  while (items.length < maxCollectionTracks && page <= maxPages) {
    let data;
    try {
      if (collection.kind === 'season') {
        data = await requestData('/x/polymer/web-space/seasons_archives_list', {
          mid: collection.mid,
          season_id: collection.id,
          page_num: page,
          page_size: 100,
        }, signal);
        title ||= data.meta?.name || 'B 站合集';
        const batch = Array.isArray(data.archives) ? data.archives : [];
        for (const entry of batch) {
          if (entry?.bvid) items.push({ url: `https://www.bilibili.com/video/${entry.bvid}/`, title: entry.title?.trim() || entry.bvid });
        }
        if (batch.length < 100) break;
      } else if (collection.kind === 'series') {
        data = await requestData('/x/series/archives', {
          mid: collection.mid,
          series_id: collection.id,
          pn: page,
          ps: 100,
        }, signal);
        title ||= 'B 站列表';
        const batch = Array.isArray(data.archives) ? data.archives : [];
        for (const entry of batch) {
          if (entry?.bvid) items.push({ url: `https://www.bilibili.com/video/${entry.bvid}/`, title: entry.title?.trim() || entry.bvid });
        }
        if (batch.length < 100) break;
      } else {
        data = await requestData('/x/v3/fav/resource/list', {
          media_id: collection.id,
          pn: page,
          ps: 20,
        }, signal);
        title ||= data.info?.title || 'B 站收藏夹';
        const batch = Array.isArray(data.medias) ? data.medias : [];
        for (const entry of batch) {
          const bvid = entry?.bvid || entry?.bv_id;
          if (bvid && entry.attr !== 9) {
            items.push({ url: `https://www.bilibili.com/video/${bvid}/`, title: entry.title?.trim() || bvid });
          }
        }
        if (!data.has_more || batch.length < 20) break;
      }
    } catch {
      if (items.length) break;
      throw new Error('该合集或收藏夹暂不可公开读取，请确认已设为公开或改用单曲链接 / JSON 导入。');
    }
    page++;
  }

  const deduped = [];
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    deduped.push(item);
    if (deduped.length >= maxCollectionTracks) break;
  }
  if (!deduped.length) {
    throw new Error('该合集或收藏夹暂无可公开导入的视频曲目。');
  }
  return { title: title || 'B 站合集', tracks: deduped };
}

export async function getVideoParts(videoUrl, signal) {
  const { bvid, page } = extractBvidPage(videoUrl);
  const video = await requestData('/x/web-interface/view', { bvid }, signal);
  const rawPages = Array.isArray(video.pages) && video.pages.length
    ? video.pages
    : (video.cid ? [{ page: 1, cid: video.cid, part: video.title }] : []);
  const pages = rawPages
    .filter(entry => Number.isSafeInteger(entry.page) && entry.page >= 1 && Number.isSafeInteger(entry.cid) && entry.cid > 0)
    .map(entry => {
      const canonical = new URL(`https://www.bilibili.com/video/${bvid}/`);
      if (entry.page > 1) canonical.searchParams.set('p', String(entry.page));
      const title = rawPages.length > 1
        ? (entry.part?.trim() || `${video.title} (P${entry.page})`)
        : video.title;
      return { page: entry.page, cid: entry.cid, url: canonical.href, title: title || bvid };
    });
  await writeCids(pages.map(entry => [`${bvid}:${entry.page}`, entry.cid]));
  return { bvid, title: video.title || bvid, currentPage: page, pages };
}

async function getVideoPart(videoUrl, signal) {
  const { bvid, currentPage, pages } = await getVideoParts(videoUrl, signal);
  const part = pages.find(entry => entry.page === currentPage);
  if (!part) throw new Error('找不到这个视频分集。');
  return { bvid, cid: part.cid, title: part.title };
}

export async function getVideoTitle(videoUrl) {
  return (await getVideoPart(videoUrl)).title;
}

async function fetchAudioUrls(bvid, cid, signal, quality) {
  const playback = await requestData('/x/player/playurl', { bvid, cid, fnval: 16 }, signal);
  const tracks = (playback.dash?.audio ?? [])
    .filter(track => track.codecs?.startsWith('mp4a.'))
    .sort((a, b) => quality === 'saver' ? a.bandwidth - b.bandwidth : b.bandwidth - a.bandwidth);
  const urls = tracks.flatMap(track => [track.baseUrl, ...(track.backupUrl ?? [])]);
  const usableUrls = [...new Set(urls.filter(isMediaUrl))];
  if (!usableUrls.length) {
    throw new Error('这个视频暂时没有可直接播放的音轨。');
  }
  return usableUrls;
}

export async function getAudioUrls(videoUrl, signal, quality) {
  const { bvid, page } = extractBvidPage(videoUrl);
  let cid = await readCid(bvid, page);
  const fromCache = Boolean(cid);
  if (!cid) cid = (await getVideoPart(videoUrl, signal)).cid;
  try {
    return await fetchAudioUrls(bvid, cid, signal, quality);
  } catch (error) {
    if (!fromCache || signal?.aborted || error.name === 'AbortError') throw error;
    await evictCid(bvid, page);
    const freshCid = (await getVideoPart(videoUrl, signal)).cid;
    if (freshCid === cid) throw error;
    return fetchAudioUrls(bvid, freshCid, signal, quality);
  }
}

export async function configureMediaRequests() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'Referer', operation: 'set', value: `${videoOrigin}/` }],
      },
      condition: {
        initiatorDomains: [chrome.runtime.id],
        requestDomains: ['api.bilibili.com', ...mediaDomains],
        resourceTypes: ['media', 'xmlhttprequest'],
      },
    }],
  });
}
