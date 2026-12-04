const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const minute = 60000;
const duration = Number(process.argv[2] ?? 30) * minute;
const root = path.resolve(__dirname, '..');
const chromeExe = process.env.MUSIC_PROFILE_CHROME || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe');
const preset = 'https://www.bilibili.com/video/BV1E23n6QEBs/';
const directAudio = 'https://www.w3schools.com/html/horse.ogg';

function devTools(browser) {
  let nextId = 0;
  let buffer = Buffer.alloc(0);
  const pending = new Map();
  browser.stdio[3].on('error', () => {});
  browser.stdio[4].on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    let end;
    while ((end = buffer.indexOf(0)) >= 0) {
      const message = JSON.parse(buffer.subarray(0, end).toString('utf8'));
      buffer = buffer.subarray(end + 1);
      pending.get(message.id)?.(message);
    }
  });
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, 10000);
    pending.set(id, ({ result, error }) => {
      pending.delete(id);
      clearTimeout(timeout);
      if (error) reject(new Error(`${method}: ${error.message}`));
      else resolve(result);
    });
    browser.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
}

async function until(read, description) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = await read();
    if (value) return value;
    await delay(400);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function privateMemory(processes) {
  const ids = processes.map(process => process.id).join(',');
  const command = `$pids = @(${ids}); Get-Process | Where-Object { $pids -contains $_.Id } | Select-Object Id,PrivateMemorySize64 | ConvertTo-Json -Compress`;
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  return Math.round([JSON.parse(output)].flat().reduce((sum, entry) => sum + entry.PrivateMemorySize64, 0) / 1048576);
}

async function main() {
  assert(process.platform === 'win32' && Number.isFinite(duration) && duration > 0, 'Use Windows and pass a positive duration in minutes.');
  const temp = await realpath(tmpdir());
  const profile = await mkdtemp(path.join(temp, 'music-profile-'));
  const browser = spawn(chromeExe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let browserError = '';
  browser.on('error', error => { browserError = error.message; });
  browser.stderr.on('data', chunk => { browserError = (browserError + chunk).slice(-1000); });
  const send = devTools(browser);

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async (expression, userGesture = false) => {
      const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, sessionId);
      if (response.exceptionDetails) throw new Error(response.result.description);
      return response.result.value;
    };
    return { sessionId, evaluate };
  }

  try {
    const { product } = await send('Browser.getVersion');
    const { id } = await send('Extensions.loadUnpacked', { path: root });
    const origin = `chrome-extension://${id}/`;
    console.log(JSON.stringify({ product, playbackMinutes: duration / minute }));

    async function sample(stage, expectPlaying = false) {
      const { targetInfos } = await send('Target.getTargets');
      const extensionTargets = targetInfos.filter(target => target.url.startsWith(origin));
      const player = extensionTargets.find(target => target.url === `${origin}player.html`);
      const { processInfo } = await send('SystemInfo.getProcessInfo');
      const privateMiB = privateMemory(processInfo);
      let audio;
      if (expectPlaying) {
        assert(player, 'Offscreen playback disappeared during the soak.');
        const { sessionId, evaluate } = await attach(player.targetId);
        audio = await until(() => evaluate(`(async () => {
          const audio = document.querySelector('audio');
          const before = audio.currentTime;
          await new Promise(resolve => setTimeout(resolve, 300));
          return !audio.paused && audio.currentTime !== before ? { time: audio.currentTime } : null;
        })()`), 'active audio at sample');
        await send('Target.detachFromTarget', { sessionId });
      }
      console.log(JSON.stringify({ stage, privateMiB, audio, extensionTargets: extensionTargets.map(target => target.url.slice(origin.length)) }));
      return player;
    }

    async function openPopup() {
      const { targetId } = await send('Target.createTarget', { url: `${origin}popup.html` });
      const { evaluate } = await attach(targetId);
      await until(() => evaluate('document.querySelectorAll("#playlist button").length'), 'popup');
      const request = (action, data) => evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ target: 'background', action, ...data })}).then(r=>{if(!r.ok)throw Error(r.error);return r.data ?? true})`, true);
      async function close() {
        await send('Target.closeTarget', { targetId });
        await until(async () => {
          const { targetInfos } = await send('Target.getTargets');
          return !targetInfos.some(target => target.targetId === targetId);
        }, 'closed popup');
      }
      return { request, close };
    }

    async function play(popup, url) {
      await popup.request('play', { url });
      await until(async () => {
        const state = await popup.request('state');
        if (state.phase === 'error') throw new Error(state.message);
        return state.track?.url === url && state.phase === 'playing' && state.currentTime > 0;
      }, 'advancing audio');
    }

    await delay(33000);
    assert.equal(await sample('idle'), undefined);
    let popup = await openPopup();
    await play(popup, preset);
    await popup.close();
    const start = Date.now();
    await sample('play-start', true);
    for (let point = Math.min(5 * minute, duration); ; point = Math.min(point + 5 * minute, duration)) {
      await delay(Math.max(0, start + point - Date.now()));
      await sample(`play-${point / minute}min`, true);
      if (point >= duration) break;
    }

    popup = await openPopup();
    await popup.request('add', { url: directAudio });
    for (let index = 0; index < 10; index++) await play(popup, index % 2 === 0 ? directAudio : preset);
    await popup.close();
    await sample('after-10-switches', true);
    popup = await openPopup();
    await popup.request('stop');
    await popup.close();
    assert.equal(await sample('stop-immediate'), undefined);
    await delay(33000);
    assert.equal(await sample('stop-33s'), undefined);
  } catch (error) {
    if (browserError) console.error(browserError);
    throw error;
  } finally {
    browser.kill();
    await delay(650);
    const resolved = await realpath(profile);
    if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('music-profile-')) {
      await rm(resolved, { recursive: true, force: true }).catch(error => console.warn(`Temporary profile: ${error.message}`));
    }
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
