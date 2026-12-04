import test from 'node:test';
import assert from 'node:assert/strict';
import { clearCidCache, expandShortUrl, getAudioUrls, getCollectionTracks, getVideoParts } from '../bilibili.js';

function jsonResponse(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('getVideoParts extracts multi-part canonical URLs and populates cid cache', async () => {
  clearCidCache();
  const originalFetch = globalThis.fetch;
  let viewCalls = 0;
  let playCalls = 0;
  const sessionStore = {};
  globalThis.chrome = {
    storage: {
      session: {
        async get(key) { return { [key]: sessionStore[key] }; },
        async set(values) { Object.assign(sessionStore, values); },
      },
    },
  };
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes('/x/web-interface/view')) {
      viewCalls++;
      return jsonResponse({
        code: 0,
        data: {
          title: '合集标题',
          cid: 101,
          pages: [
            { page: 1, cid: 101, part: '第一首' },
            { page: 2, cid: 202, part: '第二首' },
          ],
        },
      });
    }
    if (href.includes('/x/player/playurl')) {
      playCalls++;
      const parsed = new URL(href);
      const cid = parsed.searchParams.get('cid');
      return jsonResponse({
        code: 0,
        data: {
          dash: {
            audio: [
              { codecs: 'mp4a.40.2', bandwidth: 64000, baseUrl: `https://upos.bilivideo.com/${cid}-low.m4s` },
              { codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: `https://upos.bilivideo.com/${cid}-high.m4s` },
            ],
          },
        },
      });
    }
    throw new Error(`Unexpected URL: ${href}`);
  };

  try {
    const info = await getVideoParts('BV1E23n6QEBs');
    assert.equal(info.pages.length, 2);
    assert.equal(info.pages[0].url, 'https://www.bilibili.com/video/BV1E23n6QEBs/');
    assert.equal(info.pages[1].url, 'https://www.bilibili.com/video/BV1E23n6QEBs/?p=2');
    assert.equal(viewCalls, 1);

    // Subsequent getAudioUrls for both P1 and P2 should hit cid cache and skip /view!
    const highUrls = await getAudioUrls('https://www.bilibili.com/video/BV1E23n6QEBs/?p=2', undefined, 'high');
    assert.equal(highUrls[0], 'https://upos.bilivideo.com/202-high.m4s');
    const saverUrls = await getAudioUrls('BV1E23n6QEBs', undefined, 'saver');
    assert.equal(saverUrls[0], 'https://upos.bilivideo.com/101-low.m4s');
    assert.equal(viewCalls, 1, 'cached cids should avoid redundant /view calls');
    assert.equal(playCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    clearCidCache();
  }
});

test('getAudioUrls evicts stale cached cid and self-heals on playurl error', async () => {
  clearCidCache();
  const originalFetch = globalThis.fetch;
  const sessionStore = { biliCidCache: { 'BV1E23n6QEBs:1': 999 } };
  let viewCalls = 0;
  let playCids = [];
  globalThis.chrome = {
    storage: {
      session: {
        async get(key) { return { [key]: sessionStore[key] }; },
        async set(values) { Object.assign(sessionStore, values); },
      },
    },
  };
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes('/x/web-interface/view')) {
      viewCalls++;
      return jsonResponse({ code: 0, data: { title: 'Fresh', cid: 777, pages: [{ page: 1, cid: 777, part: 'Fresh' }] } });
    }
    if (href.includes('/x/player/playurl')) {
      const cid = Number(new URL(href).searchParams.get('cid'));
      playCids.push(cid);
      if (cid === 999) {
        return jsonResponse({ code: -404, message: 'cid invalid' });
      }
      return jsonResponse({
        code: 0,
        data: { dash: { audio: [{ codecs: 'mp4a.40.2', bandwidth: 128000, baseUrl: 'https://upos.bilivideo.com/777.m4s' }] } },
      });
    }
    throw new Error(`Unexpected URL: ${href}`);
  };

  try {
    const urls = await getAudioUrls('BV1E23n6QEBs', undefined, 'high');
    assert.deepEqual(urls, ['https://upos.bilivideo.com/777.m4s']);
    assert.deepEqual(playCids, [999, 777]);
    assert.equal(viewCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearCidCache();
  }
});

test('expandShortUrl resolves b23.tv redirect and getCollectionTracks parses public season', async () => {
  const originalFetch = globalThis.fetch;
  const methods = [];
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    if (href.startsWith('https://b23.tv/')) {
      methods.push(options.method);
      if (options.method === 'HEAD') {
        return { status: 405, url: href, ok: false };
      }
      return {
        status: 200,
        ok: true,
        url: 'https://www.bilibili.com/video/BV1E23n6QEBs/?p=1&share_source=copy',
        body: { async cancel() {} },
      };
    }
    if (href.includes('/x/polymer/web-space/seasons_archives_list')) {
      return jsonResponse({
        code: 0,
        data: {
          meta: { name: '经典合集' },
          archives: [
            { bvid: 'BV1aa41117a1', title: '第一首' },
            { bvid: 'BV1bb41117b2', title: '第二首' },
            { bvid: 'BV1aa41117a1', title: '重复首' },
          ],
        },
      });
    }
    throw new Error(`Unexpected URL: ${href}`);
  };

  try {
    const resolved = await expandShortUrl('https://b23.tv/testShort');
    assert.equal(resolved, 'https://www.bilibili.com/video/BV1E23n6QEBs/?p=1&share_source=copy');
    assert.deepEqual(methods, ['HEAD', 'GET']);

    const col = await getCollectionTracks('https://space.bilibili.com/123/lists/456?type=season');
    assert.equal(col.title, '经典合集');
    assert.equal(col.tracks.length, 2);
    assert.equal(col.tracks[0].url, 'https://www.bilibili.com/video/BV1aa41117a1/');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
