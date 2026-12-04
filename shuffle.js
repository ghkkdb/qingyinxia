function shuffled(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const choice = Math.floor(random() * (index + 1));
    [result[index], result[choice]] = [result[choice], result[index]];
  }
  return result;
}

export function shuffleStep({ urls, playlistId, saved, currentUrl, direction = 1, targetUrl, random = Math.random }) {
  const available = new Set(urls);
  if (!available.size || (targetUrl && !available.has(targetUrl))) return null;

  const continuing = saved?.playlistId === playlistId && available.has(currentUrl) && saved.history[saved.cursor] === currentUrl;
  const history = continuing ? saved.history.filter(url => available.has(url)) : (available.has(currentUrl) ? [currentUrl] : []);
  let cursor = history.indexOf(currentUrl);
  const seen = new Set(history);
  let pending = continuing ? saved.pending.filter(url => available.has(url) && !seen.has(url)) : [];
  const queued = new Set(pending);
  pending.push(...shuffled(urls.filter(url => !seen.has(url) && !queued.has(url)), random));

  if (targetUrl) {
    const visited = history.indexOf(targetUrl);
    if (visited !== -1) history.splice(visited, 1);
    history.push(targetUrl);
    pending = pending.filter(url => url !== targetUrl);
    cursor = history.length - 1;
  } else if (direction < 0) {
    if (cursor <= 0) return null;
    cursor--;
  } else if (cursor < history.length - 1) {
    cursor++;
  } else {
    if (!pending.length) {
      // A new round includes every track, with a different first song when possible.
      pending = shuffled(urls, random);
      if (pending.length > 1 && pending[0] === currentUrl) {
        const choice = 1 + Math.floor(random() * (pending.length - 1));
        [pending[0], pending[choice]] = [pending[choice], pending[0]];
      }
      history.length = 0;
    }
    history.push(pending.shift());
    cursor = history.length - 1;
  }

  return { url: history[cursor], queue: { playlistId, history, cursor, pending } };
}
