export const presetTracks = [
  {
    title: '花海 - 周杰伦',
    url: 'https://www.bilibili.com/video/BV1E23n6QEBs/',
  },
];

const audioExtension = /\.(mp3|m4a|aac|ogg|opus|wav|flac|oga|weba)$/i;
const bareBvidPattern = /^(BV[\dA-Za-z]+)(?:\?p=(\d+))?$/;

function canonicalBilibiliLink(bvid, pageParam) {
  if (pageParam !== null && pageParam !== undefined && (!/^\d+$/.test(pageParam) || !Number.isSafeInteger(Number(pageParam)) || Number(pageParam) < 1)) {
    throw new Error('B 站视频的分集编号无效。');
  }
  const canonical = new URL(`https://www.bilibili.com/video/${bvid}/`);
  if (Number(pageParam) > 1) canonical.searchParams.set('p', String(Number(pageParam)));
  return { kind: 'bilibili', url: canonical.href, fallbackTitle: bvid };
}

export function isBilibiliShortUrl(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const url = trimmed && URL.parse(trimmed);
  return url?.protocol === 'https:' && !url.username && !url.password &&
    url.hostname === 'b23.tv' && /^\/[\dA-Za-z_-]{4,32}\/?$/.test(url.pathname);
}

export function parseBilibiliCollectionLink(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const url = trimmed && URL.parse(trimmed);
  if (url?.protocol !== 'https:' || url.username || url.password || url.hostname !== 'space.bilibili.com') {
    return null;
  }
  const listsMatch = /^\/(\d+)\/lists\/(\d+)\/?$/.exec(url.pathname);
  if (listsMatch) {
    const type = url.searchParams.get('type') === 'series' ? 'series' : 'season';
    return { kind: type, mid: listsMatch[1], id: listsMatch[2], url: url.href };
  }
  const detailMatch = /^\/(\d+)\/channel\/(collectiondetail|seriesdetail)\/?$/.exec(url.pathname);
  const sid = url.searchParams.get('sid');
  if (detailMatch && sid && /^\d+$/.test(sid)) {
    return {
      kind: detailMatch[2] === 'seriesdetail' ? 'series' : 'season',
      mid: detailMatch[1],
      id: sid,
      url: url.href,
    };
  }
  const favMatch = /^\/(\d+)\/favlist\/?$/.exec(url.pathname);
  const fid = url.searchParams.get('fid');
  if (favMatch && fid && /^\d+$/.test(fid)) {
    return { kind: 'favlist', mid: favMatch[1], id: fid, url: url.href };
  }
  return null;
}

export function parseTrackLink(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const bareMatch = bareBvidPattern.exec(trimmed);
  if (bareMatch) {
    return canonicalBilibiliLink(bareMatch[1], bareMatch[2]);
  }
  const url = trimmed && URL.parse(trimmed);
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error('请输入有效的 HTTPS 音乐链接、b23.tv 短链或 B 站 BV 号。');
  }
  const bvid = /^\/video\/(BV[\dA-Za-z]+)\/?$/.exec(url.pathname)?.[1];
  if (bvid && ['bilibili.com', 'www.bilibili.com', 'm.bilibili.com'].includes(url.hostname)) {
    return canonicalBilibiliLink(bvid, url.searchParams.get('p'));
  }
  if (['bilibili.com', 'www.bilibili.com', 'm.bilibili.com'].includes(url.hostname) && url.pathname.startsWith('/bangumi/')) {
    throw new Error('暂不支持 B 站番剧 / 影视链接，请使用普通投稿视频链接（BV 号）或音频直链。');
  }
  if (parseBilibiliCollectionLink(trimmed)) {
    throw new Error('检测到 B 站合集或收藏夹链接，请勾选「导入全部分集或公开合集」后添加。');
  }
  if (!audioExtension.test(url.pathname)) {
    throw new Error('请粘贴 B 站视频链接 / BV 号 / b23.tv 短链，或以 MP3、M4A、FLAC 等格式结尾的音频直链。');
  }
  url.hash = '';
  const fileName = url.pathname.split('/').at(-1);
  let title = fileName;
  try { title = decodeURIComponent(fileName); } catch { /* Keep the original filename. */ }
  return { kind: 'audio', url: url.href, fallbackTitle: title.replace(audioExtension, '').trim() || '未命名音频' };
}

export function cleanTabTitle(rawTitle, kind) {
  if (typeof rawTitle !== 'string') return '';
  let title = rawTitle.trim();
  if (kind === 'bilibili') {
    title = title.replace(/(?:_哔哩哔哩_bilibili|\s*[-_]\s*哔哩哔哩)\s*$/i, '').trim();
  }
  return title;
}

export function extractQuickAddCandidate(tab, existingUrls) {
  if (!tab || typeof tab.url !== 'string') return null;
  let link;
  try {
    link = parseTrackLink(tab.url);
  } catch {
    return null;
  }
  if (existingUrls?.has(link.url)) return null;
  const title = cleanTabTitle(tab.title, link.kind) || link.fallbackTitle;
  return { url: link.url, title, kind: link.kind };
}
