import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTabTitle, extractQuickAddCandidate, isBilibiliShortUrl, parseBilibiliCollectionLink, parseTrackLink, presetTracks } from '../playlist.js';
import { shuffleStep } from '../shuffle.js';

function createChromeStorageMock(initial = {}) {
  const store = structuredClone(initial);
  return {
    store,
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: structuredClone(store[keys]) };
          const list = Array.isArray(keys) ? keys : Object.keys(keys);
          const out = {};
          for (const key of list) {
            if (store[key] !== undefined) out[key] = structuredClone(store[key]);
          }
          return out;
        },
        async set(values) {
          for (const [key, value] of Object.entries(values)) {
            store[key] = structuredClone(value);
          }
        },
      },
    },
  };
}

test('parseTrackLink normalizes Bilibili and direct HTTPS audio links and rejects unsafe URLs', () => {
  const b1 = parseTrackLink('https://www.bilibili.com/video/BV1E23n6QEBs/?spm_id_from=123&p=1');
  assert.deepEqual(b1, { kind: 'bilibili', url: 'https://www.bilibili.com/video/BV1E23n6QEBs/', fallbackTitle: 'BV1E23n6QEBs' });

  const b2 = parseTrackLink('https://m.bilibili.com/video/BV1E23n6QEBs?p=3');
  assert.equal(b2.url, 'https://www.bilibili.com/video/BV1E23n6QEBs/?p=3');

  const bare1 = parseTrackLink('BV1E23n6QEBs');
  assert.deepEqual(bare1, { kind: 'bilibili', url: 'https://www.bilibili.com/video/BV1E23n6QEBs/', fallbackTitle: 'BV1E23n6QEBs' });

  const bare2 = parseTrackLink('BV1E23n6QEBs?p=2');
  assert.equal(bare2.url, 'https://www.bilibili.com/video/BV1E23n6QEBs/?p=2');
  assert.throws(() => parseTrackLink('BV1E23n6QEBs?p=0'), /分集/);

  const direct = parseTrackLink('https://cdn.example.com/audio/%E6%B5%8B%E8%AF%95.flac#frag');
  assert.deepEqual(direct, { kind: 'audio', url: 'https://cdn.example.com/audio/%E6%B5%8B%E8%AF%95.flac', fallbackTitle: '测试' });

  assert.throws(() => parseTrackLink('http://example.com/a.mp3'), /HTTPS/);
  assert.throws(() => parseTrackLink('https://www.bilibili.com/video/BV1E23n6QEBs/?p=0'), /分集/);
  assert.throws(() => parseTrackLink('https://www.bilibili.com/bangumi/play/ep12345'), /番剧/);
  assert.throws(() => parseTrackLink('https://space.bilibili.com/12345/lists/67890?type=season'), /合集/);
  assert.throws(() => parseTrackLink('https://example.com/page.html'), /音频直链/);

  assert.equal(isBilibiliShortUrl('https://b23.tv/AbCd123'), true);
  assert.equal(isBilibiliShortUrl('http://b23.tv/AbCd123'), false);
  assert.equal(isBilibiliShortUrl('https://example.com/AbCd123'), false);

  assert.deepEqual(parseBilibiliCollectionLink('https://space.bilibili.com/100/lists/200?type=season'), {
    kind: 'season', mid: '100', id: '200', url: 'https://space.bilibili.com/100/lists/200?type=season',
  });
  assert.equal(parseBilibiliCollectionLink('https://space.bilibili.com/100/lists/200?type=series')?.kind, 'series');
  assert.equal(parseBilibiliCollectionLink('https://space.bilibili.com/100/channel/collectiondetail?sid=300')?.id, '300');
  assert.equal(parseBilibiliCollectionLink('https://space.bilibili.com/100/favlist?fid=400')?.kind, 'favlist');
  assert.equal(parseBilibiliCollectionLink('https://www.bilibili.com/video/BV1E23n6QEBs/'), null);
});

test('cleanTabTitle and extractQuickAddCandidate handle Bilibili tabs, deduping, and non-media pages', () => {
  assert.equal(cleanTabTitle('花海 - 周杰伦_哔哩哔哩_bilibili', 'bilibili'), '花海 - 周杰伦');
  assert.equal(cleanTabTitle('夜曲 - 哔哩哔哩', 'bilibili'), '夜曲');

  const tab = {
    url: 'https://www.bilibili.com/video/BV1E23n6QEBs/?spm_id_from=333.1007',
    title: '花海 - 周杰伦_哔哩哔哩_bilibili',
  };
  const candidate = extractQuickAddCandidate(tab, new Set());
  assert.deepEqual(candidate, {
    url: 'https://www.bilibili.com/video/BV1E23n6QEBs/',
    title: '花海 - 周杰伦',
    kind: 'bilibili',
  });

  assert.equal(extractQuickAddCandidate(tab, new Set(['https://www.bilibili.com/video/BV1E23n6QEBs/'])), null);
  assert.equal(extractQuickAddCandidate({ url: 'https://github.com/ghkkdb/indie-dev-blueprint', title: 'GitHub' }, new Set()), null);
  assert.equal(extractQuickAddCandidate({ url: 'chrome://extensions/', title: 'Extensions' }, new Set()), null);
});

test('shuffleStep visits every track once per round and supports history stepping', () => {
  const urls = ['u1', 'u2', 'u3'];
  const first = shuffleStep({ urls, playlistId: 'all', random: () => 0 });
  const second = shuffleStep({ urls, playlistId: 'all', saved: first.queue, currentUrl: first.url, random: () => 0 });
  const third = shuffleStep({ urls, playlistId: 'all', saved: second.queue, currentUrl: second.url, random: () => 0 });
  assert.equal(new Set([first.url, second.url, third.url]).size, 3);

  const back = shuffleStep({ urls, playlistId: 'all', saved: third.queue, currentUrl: third.url, direction: -1 });
  assert.equal(back.url, second.url);

  const nextRound = shuffleStep({ urls, playlistId: 'all', saved: third.queue, currentUrl: third.url, random: () => 0 });
  assert.notEqual(nextRound.url, third.url);
});

test('library supports deleting and re-adding preset tracks while preserving legacy compatibility', async () => {
  const mock = createChromeStorageMock({
    userTracks: [{ url: 'https://example.com/legacy.mp3', title: 'Legacy' }],
  });
  globalThis.chrome = { storage: mock.storage };

  const lib = await import('../library.js');
  const presetUrl = presetTracks[0].url;

  const initial = await lib.getCatalog();
  assert.equal(initial.tracks.some(track => track.url === presetUrl), true);
  assert.equal(initial.tracks.some(track => track.url === 'https://example.com/legacy.mp3'), true);

  await lib.removeTrack(lib.allTracksId, presetUrl);
  const afterRemove = await lib.getCatalog();
  assert.equal(afterRemove.tracks.some(track => track.url === presetUrl), false);
  await assert.rejects(() => lib.renameTrack(presetUrl, 'Should Fail'), /找不到/);

  await lib.saveTrack({ url: presetUrl, title: 'Re-added Preset' }, lib.allTracksId);
  const afterReAdd = await lib.getCatalog();
  assert.equal(afterReAdd.tracks.find(track => track.url === presetUrl)?.title, 'Re-added Preset');

  await lib.removeTrack(lib.allTracksId, presetUrl);
  const afterSecondRemove = await lib.getCatalog();
  assert.equal(afterSecondRemove.tracks.some(track => track.url === presetUrl), false);
});

test('library reorderTrack and exportBackup/importBackup merge safely and reject unsafe URLs', async () => {
  const mock = createChromeStorageMock({
    volume: 0.65,
    mode: 'shuffle-list',
    quality: 'saver',
    theme: 'system',
  });
  globalThis.chrome = { storage: mock.storage };
  const lib = await import('../library.js');

  await lib.saveTracks([
    { url: 'https://example.com/a.mp3', title: 'A' },
    { url: 'https://example.com/b.mp3', title: 'B' },
    { url: 'https://example.com/c.mp3', title: 'C' },
  ], lib.allTracksId);

  await lib.reorderTrack(lib.allTracksId, 'https://example.com/c.mp3', 0);
  const reordered = await lib.getCatalog();
  assert.equal(reordered.tracks[0].url, 'https://example.com/c.mp3');

  const pl = await lib.createPlaylist('工作歌单');
  await lib.saveTracks([
    { url: 'https://example.com/a.mp3', title: 'A' },
    { url: 'https://example.com/b.mp3', title: 'B' },
  ], pl.id);
  await lib.reorderTrack(pl.id, 'https://example.com/b.mp3', 0);
  const afterPlReorder = await lib.getCatalog();
  assert.deepEqual(afterPlReorder.playlists[0].urls, ['https://example.com/b.mp3', 'https://example.com/a.mp3']);

  const backup = await lib.exportBackup();
  assert.equal(backup.format, lib.backupFormat);
  assert.equal(backup.settings.theme, 'system');

  // Inject an extra valid track, an extra playlist, and malicious/invalid URLs into backup payload
  backup.library.userTracks.push(
    { url: 'https://example.com/d.flac', title: 'D' },
    { url: 'javascript:alert(1)', title: 'Bad' },
    { url: 'http://insecure.example.com/x.mp3', title: 'Insecure' },
  );
  backup.library.playlists.push({ name: '夜间歌单', urls: ['https://example.com/d.flac', 'http://bad.example.com/x.mp3'] });

  const stats = await lib.importBackup(backup);
  assert.equal(stats.addedTracks, 1);
  assert.equal(stats.addedPlaylists, 1);
  assert.equal(stats.skippedInvalid, 2);

  const afterImport = await lib.getCatalog();
  assert.equal(afterImport.tracks.some(track => track.url === 'https://example.com/d.flac'), true);
  assert.equal(afterImport.tracks.some(track => track.url.startsWith('javascript:')), false);
  assert.equal(afterImport.playlists.some(list => list.name === '夜间歌单'), true);

  await assert.rejects(() => lib.importBackup({ format: 'wrong', version: 1 }), /无效/);
});

test('library batch addUrlsToPlaylist, removeTracks, and sortPlaylist work atomically', async () => {
  const mock = createChromeStorageMock();
  globalThis.chrome = { storage: mock.storage };
  const lib = await import('../library.js');

  await lib.saveTracks([
    { url: 'https://example.com/c.mp3', title: 'C Song' },
    { url: 'https://example.com/a.mp3', title: 'A Song' },
    { url: 'https://example.com/b.mp3', title: 'B Song' },
  ], lib.allTracksId);

  const pl = await lib.createPlaylist('整理歌单');
  const addRes = await lib.addUrlsToPlaylist(pl.id, ['https://example.com/c.mp3', 'https://example.com/a.mp3', 'https://example.com/b.mp3', 'https://example.com/a.mp3']);
  assert.deepEqual(addRes, { added: 3, skipped: 1 });

  await lib.sortPlaylist(pl.id, 'title-asc');
  let cat = await lib.getCatalog();
  assert.deepEqual(cat.playlists[0].urls, [
    'https://example.com/a.mp3',
    'https://example.com/b.mp3',
    'https://example.com/c.mp3',
  ]);

  await lib.sortPlaylist(pl.id, 'reverse');
  cat = await lib.getCatalog();
  assert.deepEqual(cat.playlists[0].urls, [
    'https://example.com/c.mp3',
    'https://example.com/b.mp3',
    'https://example.com/a.mp3',
  ]);

  const remPl = await lib.removeTracks(pl.id, ['https://example.com/c.mp3', 'https://example.com/a.mp3']);
  assert.equal(remPl.removed, 2);
  cat = await lib.getCatalog();
  assert.deepEqual(cat.playlists[0].urls, ['https://example.com/b.mp3']);

  const remAll = await lib.removeTracks(lib.allTracksId, ['https://example.com/b.mp3', presetTracks[0].url]);
  assert.equal(remAll.removed, 2);
  cat = await lib.getCatalog();
  assert.equal(cat.tracks.some(t => t.url === 'https://example.com/b.mp3'), false);
  assert.equal(cat.playlists[0].urls.length, 0);
});
