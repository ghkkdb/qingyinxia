import { request } from './extension-api.js';
import { allTracksId, backupFormat, playlistTracks, trackSource } from './library.js';
import { audioQualities } from './playback-modes.js';

const $ = id => document.getElementById(id);
const defaults = { tracks: [], playlists: [], activeId: allTracksId };
let catalog = defaults;
let selectedId = allTracksId;
let dialogTask;
let dialogTrigger;
let importListId;
let searchTimer;
let syncTimer;
let playingUrl;
let failedUrls = new Set();
let selectedUrls = new Set();
let visibleUrls = [];
let dragUrl = null;
$('quality').replaceChildren(...Object.entries(audioQualities).map(([value, label]) => new Option(label, value)));

function button(label, action, className = 'button') {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  if (action) element.addEventListener('click', action);
  return element;
}

function notice(text, error = false) {
  $('notice').dataset.error = String(error);
  $('notice').textContent = text;
}

async function refresh() {
  clearTimeout(syncTimer);
  catalog = await request('catalog');
  if (selectedId !== allTracksId && !catalog.playlists.some(list => list.id === selectedId)) selectedId = allTracksId;
  render();
}

function selectList(id) {
  selectedId = id;
  selectedUrls.clear();
  clearTimeout(searchTimer);
  $('track-search').value = '';
  notice('');
  render();
  $('lists').querySelector('[aria-current="page"]')?.focus();
}

function renderSidebar() {
  const entries = [{ id: allTracksId, name: '全部歌曲' }, ...catalog.playlists];
  $('lists').replaceChildren(...entries.map(entry => {
    const control = button('', () => selectList(entry.id), 'list-link');
    if (entry.id === selectedId) control.setAttribute('aria-current', 'page');
    const label = document.createElement('span');
    label.textContent = entry.name;
    const count = document.createElement('span');
    count.textContent = entry.urls?.length ?? catalog.tracks.length;
    control.append(label, count);
    return control;
  }));
}

function syncBatchBar() {
  const count = selectedUrls.size;
  $('batch-bar').hidden = count === 0;
  $('batch-count').textContent = `已选 ${count} 首`;
  const all = selectedId === allTracksId;
  $('batch-remove').textContent = all ? '批量删除' : '批量移出';
  const targets = catalog.playlists.filter(list => list.id !== selectedId);
  const currentTarget = $('batch-target').value;
  $('batch-target').replaceChildren(
    ...(targets.length ? targets.map(list => new Option(list.name, list.id)) : [new Option('先新建歌单', '')]),
  );
  if (targets.some(list => list.id === currentTarget)) $('batch-target').value = currentTarget;
  $('batch-target').disabled = $('batch-add').disabled = !targets.length;

  const selectedVisible = visibleUrls.filter(url => selectedUrls.has(url)).length;
  const selectAll = $('select-all');
  selectAll.disabled = !visibleUrls.length;
  selectAll.checked = Boolean(visibleUrls.length) && selectedVisible === visibleUrls.length;
  selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleUrls.length;
}

function renderTracks(tracks) {
  const trackUrlSet = new Set(tracks.map(track => track.url));
  for (const url of selectedUrls) {
    if (!trackUrlSet.has(url)) selectedUrls.delete(url);
  }
  const query = $('track-search').value.trim().toLocaleLowerCase();
  const rows = query ? tracks.filter(track => track.title.toLocaleLowerCase().includes(query)) : tracks;
  visibleUrls = rows.map(track => track.url);
  $('track-search-status').textContent = query ? `找到 ${rows.length} 首。清空搜索后可调整顺序。` : '';
  $('sort-select').disabled = tracks.length < 2;
  $('tracks').hidden = !rows.length;
  $('empty').hidden = Boolean(rows.length);
  $('empty').textContent = query ? '当前歌单里没有匹配的歌曲。' : '这个歌单还没有歌曲。可以添加链接，或从全部歌曲选入。';
  const all = selectedId === allTracksId;
  const fragment = document.createDocumentFragment();
  rows.forEach((track, index) => {
    const row = document.createElement('tr');
    row.dataset.url = track.url;
    row.dataset.index = String(index);
    row.draggable = !query;
    if (track.url === playingUrl) row.dataset.playing = 'true';

    const selectCell = row.insertCell();
    selectCell.className = 'col-select';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'row-check';
    check.dataset.url = track.url;
    check.checked = selectedUrls.has(track.url);
    check.setAttribute('aria-label', `选择 ${track.title}`);
    selectCell.append(check);

    const titleWrap = document.createElement('div');
    titleWrap.className = 'row-title-wrap';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = title.title = track.title;
    titleWrap.append(title);
    if (failedUrls.has(track.url)) {
      const badge = document.createElement('span');
      badge.className = 'track-badge';
      badge.textContent = '加载失败';
      badge.title = '本次会话曾加载失败，可点开来源排查或删除';
      titleWrap.append(badge);
    }
    row.insertCell().append(titleWrap);
    const sourceCell = row.insertCell();
    const source = document.createElement('a');
    source.className = 'source-link';
    source.textContent = `${trackSource(track)} ↗`;
    source.href = track.url;
    source.target = '_blank';
    source.rel = 'noopener';
    source.title = `在新标签页打开来源：${track.title}`;
    source.setAttribute('aria-label', `打开 ${track.title} 的歌曲来源（${trackSource(track)}）`);
    sourceCell.append(source);

    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const play = button(track.url === playingUrl ? '播放中' : '播放', null, 'button row-play');
    play.dataset.action = 'play';
    play.dataset.url = track.url;
    play.setAttribute('aria-label', `播放 ${track.title}`);
    actions.append(play);
    const rename = button('改名', null, 'button row-ghost');
    rename.dataset.action = 'rename';
    rename.dataset.url = track.url;
    rename.setAttribute('aria-label', `修改曲名 ${track.title}`);
    actions.append(rename);
    const remove = button(all ? '删除' : '移除', null, 'button row-ghost danger');
    remove.dataset.action = 'remove';
    remove.dataset.url = track.url;
    remove.setAttribute('aria-label', `${all ? '删除' : '移除'} ${track.title}`);
    actions.append(remove);

    const orderGroup = document.createElement('span');
    orderGroup.className = 'row-order';
    const top = button('⤒', null, 'button move');
    top.dataset.action = 'top';
    top.dataset.url = track.url;
    top.setAttribute('aria-label', `置顶 ${track.title}`);
    top.title = '置顶';
    top.disabled = Boolean(query) || index === 0;
    orderGroup.append(top);
    for (const direction of [-1, 1]) {
      const label = direction < 0 ? '上移' : '下移';
      const move = button(direction < 0 ? '↑' : '↓', null, 'button move');
      move.setAttribute('aria-label', `${label} ${track.title}`);
      move.title = label;
      move.dataset.action = 'move';
      move.dataset.url = track.url;
      move.dataset.direction = direction;
      move.disabled = Boolean(query) || index + direction < 0 || index + direction >= tracks.length;
      orderGroup.append(move);
    }
    actions.append(orderGroup);
    row.insertCell().append(actions);
    fragment.append(row);
  });
  const focused = document.activeElement?.closest?.('#track-rows button[data-action]');
  const focusKey = focused ? {
    action: focused.dataset.action,
    url: focused.dataset.url,
    direction: focused.dataset.direction,
  } : null;
  $('track-rows').replaceChildren(fragment);
  syncBatchBar();
  if (focusKey) {
    const candidates = [...$('track-rows').querySelectorAll('button[data-action]')]
      .filter(control => control.dataset.url === focusKey.url && !control.disabled);
    const target = candidates.find(control => control.dataset.action === focusKey.action && control.dataset.direction === focusKey.direction)
      ?? candidates.find(control => control.dataset.action === focusKey.action)
      ?? candidates[0];
    target?.focus();
  }
}

$('track-rows').addEventListener('click', event => {
  const control = event.target.closest('button[data-action]');
  if (!control || control.disabled) return;
  const { action, url } = control.dataset;
  const track = catalog.tracks.find(entry => entry.url === url);
  if (!track) return;
  if (action === 'play') {
    request('play', { url: track.url })
      .then(() => notice(`正在播放《${track.title}》…`))
      .catch(error => notice(error.message, true));
  } else if (action === 'rename') {
    showDialog(control, {
      title: '修改曲名', submit: '保存', name: track.title, maxLength: null,
      label: '曲名',
      run: name => request('rename-track', { url: track.url, title: name }),
    });
  } else if (action === 'remove') {
    const all = selectedId === allTracksId;
    const listId = selectedId;
    showDialog(control, {
      title: all ? '删除歌曲' : '移出歌单',
      description: all ? `从全部歌曲及自建歌单中删除《${track.title}》？` : `从此歌单移除《${track.title}》？歌曲仍保留在全部歌曲。`,
      submit: all ? '删除' : '移除',
      run: async () => { await request('remove-track', { playlistId: listId, url: track.url }); },
    });
  } else if (action === 'top') {
    void reorderTo(track.url, 0);
  } else if (action === 'move') {
    void shiftTrack(track.url, Number(control.dataset.direction));
  }
});

async function reorderTo(url, toIndex) {
  try {
    await request('reorder-track', { playlistId: selectedId, url, toIndex });
    await refresh();
  } catch (error) { notice(error.message, true); }
}

$('track-rows').addEventListener('dragstart', event => {
  const row = event.target.closest('tr[draggable="true"]');
  if (!row?.dataset.url) return;
  dragUrl = row.dataset.url;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragUrl);
  }
});
$('track-rows').addEventListener('dragover', event => {
  if (!dragUrl) return;
  const row = event.target.closest('tr[data-url]');
  if (!row || row.dataset.url === dragUrl) return;
  event.preventDefault();
  for (const other of $('track-rows').querySelectorAll('.is-drag-over')) {
    if (other !== row) other.classList.remove('is-drag-over');
  }
  row.classList.add('is-drag-over');
});
$('track-rows').addEventListener('dragleave', event => {
  event.target.closest('tr.is-drag-over')?.classList.remove('is-drag-over');
});
$('track-rows').addEventListener('dragend', () => {
  dragUrl = null;
  for (const row of $('track-rows').querySelectorAll('.is-drag-over')) row.classList.remove('is-drag-over');
});
$('track-rows').addEventListener('drop', event => {
  if (!dragUrl) return;
  event.preventDefault();
  const row = event.target.closest('tr[data-url]');
  const sourceUrl = dragUrl;
  dragUrl = null;
  for (const el of $('track-rows').querySelectorAll('.is-drag-over')) el.classList.remove('is-drag-over');
  if (!row || row.dataset.url === sourceUrl) return;
  const targetIndex = Number(row.dataset.index);
  if (Number.isSafeInteger(targetIndex)) void reorderTo(sourceUrl, targetIndex);
});

async function shiftTrack(url, direction) {
  try {
    await request('move-track', { playlistId: selectedId, url, direction });
    await refresh();
    const controls = [...$('track-rows').querySelectorAll('.move')].filter(control => control.dataset.url === url && !control.disabled);
    (controls.find(control => Number(control.dataset.direction) === direction) ?? controls[0])?.focus();
  } catch (error) { notice(error.message, true); }
}

function render() {
  const list = catalog.playlists.find(entry => entry.id === selectedId);
  const tracks = playlistTracks(catalog, selectedId);
  const active = catalog.activeId === selectedId;
  $('quality').value = catalog.quality;
  $('list-title').textContent = list?.name ?? '全部歌曲';
  $('list-meta').textContent = `${tracks.length} 首歌曲${active ? ' · 弹窗当前歌单' : ''}`;
  $('activate').disabled = active;
  $('export').disabled = !tracks.length;
  $('activate').textContent = active ? '弹窗正在使用' : '在弹窗使用';
  $('rename').hidden = $('delete').hidden = !list;
  $('existing-form').hidden = !list;
  const included = new Set(list?.urls);
  const available = catalog.tracks.filter(track => !included.has(track.url));
  $('existing').replaceChildren(...available.map(track => new Option(track.title, track.url)));
  if (!available.length) $('existing').append(new Option('没有可添加的歌曲', ''));
  $('existing').disabled = $('add-existing').disabled = !available.length;
  renderSidebar();
  renderTracks(tracks);
}

$('track-rows').addEventListener('change', event => {
  const check = event.target.closest('input.row-check');
  if (!check?.dataset.url) return;
  if (check.checked) selectedUrls.add(check.dataset.url);
  else selectedUrls.delete(check.dataset.url);
  syncBatchBar();
});

$('select-all').addEventListener('change', () => {
  const checked = $('select-all').checked;
  for (const url of visibleUrls) {
    if (checked) selectedUrls.add(url);
    else selectedUrls.delete(url);
  }
  for (const check of $('track-rows').querySelectorAll('input.row-check')) {
    check.checked = checked;
  }
  syncBatchBar();
});

$('batch-clear').addEventListener('click', () => {
  selectedUrls.clear();
  for (const check of $('track-rows').querySelectorAll('input.row-check')) check.checked = false;
  syncBatchBar();
});

$('batch-add').addEventListener('click', async () => {
  const targetId = $('batch-target').value;
  const urls = [...selectedUrls];
  if (!targetId || !urls.length) return;
  $('batch-add').disabled = true;
  try {
    const { added, skipped } = await request('add-to-playlist', { playlistId: targetId, urls });
    const targetName = catalog.playlists.find(list => list.id === targetId)?.name ?? '目标歌单';
    selectedUrls.clear();
    await refresh();
    notice(`已加入「${targetName}」${added} 首${skipped ? `，跳过重复 ${skipped} 首` : ''}。`);
  } catch (error) {
    notice(error.message, true);
  } finally {
    syncBatchBar();
  }
});

$('batch-remove').addEventListener('click', event => {
  const urls = [...selectedUrls];
  if (!urls.length) return;
  const all = selectedId === allTracksId;
  const listId = selectedId;
  showDialog(event.currentTarget, {
    title: all ? '批量删除歌曲' : '批量移出歌单',
    description: all
      ? `从全部歌曲及所有自建歌单中删除已选的 ${urls.length} 首歌曲？`
      : `从此歌单移出已选的 ${urls.length} 首歌曲？歌曲仍保留在全部歌曲。`,
    submit: all ? '删除' : '移出',
    run: async () => {
      await request('remove-tracks', { playlistId: listId, urls });
      selectedUrls.clear();
    },
  });
});

$('sort-select').addEventListener('change', async () => {
  const criterion = $('sort-select').value;
  if (!criterion) return;
  $('sort-select').disabled = true;
  try {
    await request('sort-playlist', { playlistId: selectedId, criterion });
    await refresh();
    notice('已按所选方式重新排序。');
  } catch (error) {
    notice(error.message, true);
  } finally {
    $('sort-select').value = '';
    $('sort-select').disabled = playlistTracks(catalog, selectedId).length < 2;
  }
});

$('track-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => renderTracks(playlistTracks(catalog, selectedId)), 120);
});
$('quality').addEventListener('change', async () => {
  const quality = $('quality').value;
  try {
    await request('set-quality', { quality });
    catalog.quality = quality;
  } catch (error) {
    $('quality').value = catalog.quality;
    notice(error.message, true);
  }
});

function showDialog(trigger, task) {
  dialogTrigger = trigger;
  dialogTask = task;
  const naming = task.name !== undefined;
  $('dialog-title').textContent = task.title;
  $('dialog-description').textContent = task.description ?? '';
  $('name-label').hidden = $('name').hidden = !naming;
  $('name').required = naming;
  $('name-label').textContent = task.label ?? '歌单名称';
  if (task.maxLength === null) $('name').removeAttribute('maxlength');
  else $('name').maxLength = 50;
  $('name').value = task.name ?? '';
  $('dialog-error').textContent = '';
  $('confirm').textContent = task.submit;
  $('dialog').showModal();
  (naming ? $('name') : $('cancel')).focus();
  if (naming) $('name').select();
}

$('create').addEventListener('click', event => showDialog(event.currentTarget, {
  title: '新建歌单', submit: '创建', name: '',
  run: async name => { selectedId = (await request('create-playlist', { name })).id; },
}));
$('rename').addEventListener('click', event => {
  const list = catalog.playlists.find(entry => entry.id === selectedId);
  showDialog(event.currentTarget, {
    title: '歌单改名', submit: '保存', name: list.name,
    run: name => request('rename-playlist', { playlistId: list.id, name }),
  });
});
$('delete').addEventListener('click', event => {
  const list = catalog.playlists.find(entry => entry.id === selectedId);
  showDialog(event.currentTarget, {
    title: '删除歌单', description: `删除「${list.name}」？其中的歌曲仍保留在全部歌曲。`, submit: '删除',
    run: async () => {
      await request('delete-playlist', { playlistId: list.id });
      selectedId = allTracksId;
    },
  });
});
$('cancel').addEventListener('click', () => $('dialog').close());
$('dialog').addEventListener('cancel', event => { if ($('confirm').disabled) event.preventDefault(); });
$('dialog').addEventListener('close', () => {
  if (dialogTrigger?.isConnected && !dialogTrigger.hidden) dialogTrigger.focus();
  else $('lists').querySelector('[aria-current="page"]')?.focus();
});
$('dialog-form').addEventListener('submit', async event => {
  event.preventDefault();
  $('confirm').disabled = $('cancel').disabled = true;
  try {
    await dialogTask.run($('name').value);
    await refresh();
    notice('已保存。');
    $('dialog').close();
  } catch (error) {
    $('dialog-error').textContent = error.message;
  } finally {
    $('confirm').disabled = $('cancel').disabled = false;
  }
});

$('activate').addEventListener('click', async () => {
  try {
    await request('use-playlist', { playlistId: selectedId });
    await refresh();
    notice('弹窗已切换到此歌单。');
  } catch (error) { notice(error.message, true); }
});

async function addSong(data, submit, form, includeAllParts = false) {
  const playlistId = selectedId;
  submit.disabled = true;
  notice(includeAllParts ? '正在解析并导入分集…' : '正在添加…');
  try {
    if (includeAllParts) {
      const result = await request('add-parts', { ...data, playlistId });
      form.reset();
      await refresh();
      if (selectedId === playlistId) {
        notice(result.total > 1
          ? `已导入《${result.title}》共 ${result.added} 个分集${result.skipped ? `，跳过重复 ${result.skipped} 个` : ''}。`
          : `已添加《${result.tracks[0]?.title ?? result.title}》。`);
      }
    } else {
      const track = await request('add', { ...data, playlistId });
      form.reset();
      await refresh();
      if (selectedId === playlistId) notice(`已添加《${track.title}》。`);
    }
  } catch (error) {
    notice(error.message, true);
  } finally {
    if (submit !== $('add-existing') || !$('existing').disabled) submit.disabled = false;
  }
}

$('add-form').addEventListener('submit', event => {
  event.preventDefault();
  void addSong(
    { url: $('song-url').value, title: $('song-title').value },
    $('add'),
    event.currentTarget,
    $('import-all-parts').checked,
  );
});
$('existing-form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('existing').value) void addSong({ url: $('existing').value }, $('add-existing'), event.currentTarget);
});

$('export').addEventListener('click', () => {
  const tracks = playlistTracks(catalog, selectedId);
  if (!tracks.length) return;
  const entries = tracks.map(({ url, title }) => ({ url, title }));
  const file = new Blob([`${JSON.stringify(entries, null, 2)}\n`], { type: 'application/json' });
  const link = document.createElement('a');
  const name = $('list-title').textContent.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  link.download = `歌单-${name}.json`;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  notice(`已开始导出 ${entries.length} 首歌曲。`);
});

function openImportDialog(targetLabel) {
  importListId = selectedId;
  $('import-form').reset();
  $('import-target').textContent = targetLabel;
  $('import-status').textContent = '';
  $('import-errors').replaceChildren();
  $('import-errors').hidden = true;
  $('import-dialog').showModal();
  $('import-text').focus();
}

$('open-import').addEventListener('click', () => openImportDialog(`导入到「${$('list-title').textContent}」（整库备份会自动恢复全部歌单）`));
$('backup-import').addEventListener('click', () => openImportDialog('恢复整库备份（或导入单歌单 JSON 数组）'));
$('backup-export').addEventListener('click', async () => {
  try {
    const backup = await request('export-backup');
    const file = new Blob([`${JSON.stringify(backup, null, 2)}\n`], { type: 'application/json' });
    const link = document.createElement('a');
    link.download = `轻音匣-整库备份-${new Date().toISOString().slice(0, 10)}.json`;
    link.href = URL.createObjectURL(file);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    notice(`已开始导出整库备份（${backup.library.userTracks.length} 首自添歌曲、${backup.library.playlists.length} 个歌单）。`);
  } catch (error) {
    notice(error.message, true);
  }
});
$('close-import').addEventListener('click', () => $('import-dialog').close());
$('import-dialog').addEventListener('cancel', event => { if ($('submit-import').disabled) event.preventDefault(); });
$('import-file').addEventListener('change', async () => {
  const file = $('import-file').files[0];
  if (!file) return;
  try {
    $('import-text').value = await file.text();
  } catch (error) {
    $('import-status').dataset.error = 'true';
    $('import-status').textContent = error.message;
  }
});
$('import-form').addEventListener('submit', async event => {
  event.preventDefault();
  const status = $('import-status');
  const errors = $('import-errors');
  const controls = [$('submit-import'), $('close-import'), $('import-file')];
  errors.replaceChildren();
  errors.hidden = true;
  let parsed;
  try {
    parsed = JSON.parse($('import-text').value.trim());
  } catch (error) {
    status.dataset.error = 'true';
    status.textContent = error instanceof SyntaxError ? 'JSON 格式无效，请检查引号、逗号和方括号。' : error.message;
    return;
  }

  if (parsed && !Array.isArray(parsed) && parsed.format === backupFormat) {
    for (const control of controls) control.disabled = true;
    $('import-text').readOnly = true;
    status.dataset.error = 'false';
    status.textContent = '正在恢复整库备份…';
    try {
      const result = await request('import-backup', { backup: parsed });
      status.textContent = `已合并 ${result.addedTracks} 首歌曲、新建 ${result.addedPlaylists} 个歌单、更新 ${result.updatedPlaylists} 个歌单${result.skippedInvalid ? `，忽略无效条目 ${result.skippedInvalid} 条` : ''}。`;
    } catch (error) {
      status.dataset.error = 'true';
      status.textContent = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
      $('import-text').readOnly = false;
      await refresh().catch(error => notice(error.message, true));
    }
    return;
  }

  const entries = parsed;
  if (!Array.isArray(entries) || !entries.length) {
    status.dataset.error = 'true';
    status.textContent = '请输入包含歌曲的 JSON 数组，或选择轻音匣整库备份文件。';
    return;
  }

  for (const control of controls) control.disabled = true;
  $('import-text').readOnly = true;
  status.dataset.error = 'false';
  let added = 0;
  let skipped = 0;
  let failed = 0;
  const needsRemoteTitle = entries.some(entry =>
    entry && typeof entry.url === 'string' && (
      /b23\.tv\//i.test(entry.url.trim()) ||
      (!(typeof entry.title === 'string' && entry.title.trim()) &&
        /(?:bilibili\.com\/video\/|^BV[\dA-Za-z]+)/i.test(entry.url.trim()))
    ),
  );
  const batchSize = needsRemoteTitle ? 10 : 500;
  try {
    for (let offset = 0; offset < entries.length; offset += batchSize) {
      status.textContent = `正在处理 ${offset + 1}–${Math.min(entries.length, offset + batchSize)} / ${entries.length} 首。`;
      const results = await request('import-tracks', { playlistId: importListId, entries: entries.slice(offset, offset + batchSize) });
      results.forEach((result, index) => {
        if (result.status === 'added') added++;
        else if (result.status === 'duplicate') skipped++;
        else {
          failed++;
          const item = document.createElement('li');
          item.textContent = `第 ${offset + index + 1} 条：${result.error}`;
          errors.append(item);
        }
      });
    }
    status.textContent = `已导入 ${added} 首，跳过重复 ${skipped} 首，失败 ${failed} 首。`;
  } catch (error) {
    status.dataset.error = 'true';
    status.textContent = `导入中断，已保存 ${added} 首。${error.message}`;
  } finally {
    errors.hidden = !errors.children.length;
    for (const control of controls) control.disabled = false;
    $('import-text').readOnly = false;
    await refresh().catch(error => notice(error.message, true));
  }
});

try {
  const [loadedCatalog, sessionValues] = await Promise.all([
    request('catalog'),
    chrome.storage.session.get(['playback', 'failedTrackUrls']),
  ]);
  catalog = loadedCatalog;
  selectedId = catalog.activeId;
  playingUrl = sessionValues.playback?.phase === 'playing' || sessionValues.playback?.phase === 'loading'
    ? sessionValues.playback.track?.url
    : undefined;
  failedUrls = new Set(sessionValues.failedTrackUrls ?? []);
  render();
} catch (error) { notice(error.message, true); }
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.musicLibrary) {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => refresh().catch(error => notice(error.message, true)), 60);
    } else if (changes.quality) {
      catalog.quality = changes.quality.newValue ?? catalog.quality;
      $('quality').value = catalog.quality;
    }
  } else if (area === 'session') {
    let shouldRerender = false;
    if (changes.playback) {
      const next = changes.playback.newValue;
      const nextUrl = next?.phase === 'playing' || next?.phase === 'loading' ? next.track?.url : undefined;
      if (nextUrl !== playingUrl) {
        playingUrl = nextUrl;
        shouldRerender = true;
      }
    }
    if (changes.failedTrackUrls) {
      failedUrls = new Set(changes.failedTrackUrls.newValue ?? []);
      shouldRerender = true;
    }
    if (shouldRerender) renderTracks(playlistTracks(catalog, selectedId));
  }
});
