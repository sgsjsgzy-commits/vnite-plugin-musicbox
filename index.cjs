'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { execFile } = require('node:child_process');
const { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { id: pluginId } = require('./manifest.json');
const { parseMinMinutes } = require('./preferences.cjs');
const { withKnownTitles } = require('./track-titles.cjs');

const CHANNELS = {
  STATE: 'vnite-musicbox:get-state',
  SCAN_GAME: 'vnite-musicbox:scan-game',
  SCAN_ALL: 'vnite-musicbox:scan-all',
  PREPARE_TRACK: 'vnite-musicbox:prepare-track',
  SAVE_PREFS: 'vnite-musicbox:save-prefs',
  SET_TRACK_TITLE: 'vnite-musicbox:set-track-title',
  OPEN_FOLDER: 'vnite-musicbox:open-folder',
  PROGRESS: 'vnite-musicbox:scan-progress'
};

const INSTANCE_KEY = '__vniteMusicBoxCleanup';
const WORKER_EXE = path.join(__dirname, 'worker', 'bin', 'Release', 'net8.0-windows', 'MusicBoxWorker.exe');
const SCAN_CACHE_DIR = path.join(__dirname, 'cache');
const AUDIO_CACHE_DIR = path.join(os.tmpdir(), 'vnite-musicbox-audio-cache');
const MAX_AUDIO_CACHE_BYTES = 512 * 1024 * 1024;

let disposePlugin = null;

function runWorker(args) {
  return new Promise((resolve, reject) => {
    execFile(WORKER_EXE, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.trim() || err.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function pruneAudioCache() {
  try {
    if (!existsSync(AUDIO_CACHE_DIR)) return;
    const files = readdirSync(AUDIO_CACHE_DIR)
      .map((name) => {
        const full = path.join(AUDIO_CACHE_DIR, name);
        try {
          const st = statSync(full);
          return st.isFile() ? { full, size: st.size, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    let total = files.reduce((s, f) => s + f.size, 0);
    if (total <= MAX_AUDIO_CACHE_BYTES) return;
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const f of files) {
      if (total <= MAX_AUDIO_CACHE_BYTES * 0.75) break;
      try {
        unlinkSync(f.full);
        total -= f.size;
      } catch {}
    }
  } catch {}
}

function readGameScanCache(gameId) {
  const file = path.join(SCAN_CACHE_DIR, `${gameId}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

async function scanSingleGame(gameName, gameDir, gameId, includeVoice) {
  mkdirSync(SCAN_CACHE_DIR, { recursive: true });
  const outFile = path.join(SCAN_CACHE_DIR, `${gameId}.json`);
  const args = ['scan', gameName || 'Game', gameDir, outFile];
  if (includeVoice) args.push('--include-voice');
  // Keep the base categories in the cache. The renderer can then apply and undo any cutoff.
  await runWorker(args);
  return readGameScanCache(gameId);
}

function getGameRootDir(localDoc) {
  const gp = localDoc?.path?.gamePath || '';
  const root = localDoc?.utils?.rootPath || (gp ? path.dirname(gp) : '') || localDoc?.utils?.markPath || '';
  if (!root) return '';
  try {
    if (existsSync(root) && statSync(root).isFile()) return path.dirname(root);
  } catch {}
  return root;
}

async function activate(api) {
  if (disposePlugin) return;
  mkdirSync(SCAN_CACHE_DIR, { recursive: true });
  mkdirSync(AUDIO_CACHE_DIR, { recursive: true });

  await api.PluginDB.getValue('#all', {});
  const rendererFile = path.join(app.getAppPath(), 'out', 'renderer', 'index.html');
  const mountSource = readFileSync(path.join(__dirname, 'renderer.js'), 'utf8').trim();
  const styles = readFileSync(path.join(__dirname, 'musicbox.css'), 'utf8');

  const extractedMap = new Map(); // trackId -> { path, mime }
  const pendingExtracts = new Map();
  let isScanningAll = false;

  // Local HTTP server for smooth <audio> seeking + cover image serving
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/cover') {
        const gameId = reqUrl.searchParams.get('gameId') || '';
        if (!gameId) {
          res.writeHead(404);
          res.end();
          return;
        }
        try {
          const background = reqUrl.searchParams.get('variant') === 'wide'
            ? await api.GameDB.getGameImage(gameId, 'background', 'buffer').catch(() => null)
            : null;
          const buf = background?.length ? background : await api.GameDB.getGameImage(gameId, 'cover', 'buffer');
          if (buf && buf.length) {
            res.writeHead(200, {
              'Content-Type': 'image/webp',
              'Content-Length': buf.length,
              'Cache-Control': 'max-age=3600'
            });
            res.end(buf);
            return;
          }
        } catch {}
        res.writeHead(404);
        res.end();
        return;
      }

      if (reqUrl.pathname === '/stream') {
        const trackId = reqUrl.searchParams.get('trackId') || '';
        const info = extractedMap.get(trackId);
        if (!info || !existsSync(info.path)) {
          res.writeHead(404);
          res.end('Track not ready');
          return;
        }
        const stat = statSync(info.path);
        const total = stat.size;
        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (m) {
            const start = m[1] ? parseInt(m[1], 10) : 0;
            const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
            if (start >= total || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${total}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': end - start + 1,
              'Content-Type': info.mime
            });
            createReadStream(info.path, { start, end }).pipe(res);
            return;
          }
        }
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': total,
          'Content-Type': info.mime
        });
        createReadStream(info.path).pipe(res);
        return;
      }

      res.writeHead(404);
      res.end();
    } catch {
      res.writeHead(500);
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const payload = `(${mountSource})(${JSON.stringify({
    styles,
    channels: CHANNELS,
    instanceKey: INSTANCE_KEY,
    pluginId,
    baseUrl
  })}, ${parseMinMinutes.toString()})`;

  const windows = new Map();
  const pendingScans = new Map();
  let titleUpdates = Promise.resolve();

  function scanGame(id, name, rootDir, includeVoice) {
    if (!pendingScans.has(id)) {
      const job = scanSingleGame(name, rootDir, id, includeVoice)
        .finally(() => pendingScans.delete(id));
      pendingScans.set(id, job);
    }
    return pendingScans.get(id);
  }

  function isRenderer(rawUrl) {
    try {
      const url = new URL(rawUrl);
      return !path.relative(rendererFile, fileURLToPath(url));
    } catch {
      return false;
    }
  }

  function checkSender(event) {
    const state = windows.get(event.sender);
    if (!state || event.senderFrame !== event.sender.mainFrame || !isRenderer(event.senderFrame.url)) {
      throw new Error('Unauthorized renderer frame');
    }
  }

  function broadcastProgress(data) {
    for (const [contents] of windows) {
      if (!contents.isDestroyed()) {
        contents.send(CHANNELS.PROGRESS, data);
      }
    }
  }

  async function buildLibrarySnapshot() {
    const [gamesDoc, localsDoc, prefs] = await Promise.all([
      api.GameDB.getAllGames(),
      api.GameDB.getAllGamesLocal(),
      api.PluginDB.getValue('#all', {})
    ]);
    const games = [];
    for (const [id, doc] of Object.entries(gamesDoc || {})) {
      if (!doc || id.startsWith('_') || doc._deleted || !doc.metadata?.name) continue;
      const local = localsDoc?.[id];
      const rootDir = getGameRootDir(local);
      const cached = readGameScanCache(id);
      const tracks = withKnownTitles([doc.metadata.name, doc.metadata.originalName, cached?.GameName], cached?.Tracks);
      games.push({
        id,
        name: doc.metadata.name,
        originalName: doc.metadata.originalName || '',
        rootDir,
        hasLocalDir: Boolean(rootDir && existsSync(rootDir)),
        scannedAt: cached?.ScannedAt || '',
        legacyCutoff: cached?.MinMusicMinutes > 0,
        tracks
      });
    }
    games.sort((a, b) => b.tracks.length - a.tracks.length || a.name.localeCompare(b.name, 'zh-CN'));
    return {
      games,
      prefs: {
        showMiniPlayer: prefs?.showMiniPlayer ?? true,
        includeVoiceAndSe: prefs?.includeVoiceAndSe ?? false,
        enableMinDurationFilter: Boolean(prefs?.enableMinDurationFilter ?? false),
        minDurationMinutes: parseMinMinutes(prefs?.minDurationMinutes) ?? 1,
        trackTitles: prefs?.trackTitles && typeof prefs.trackTitles === 'object' ? prefs.trackTitles : {},
        volume: typeof prefs?.volume === 'number' ? prefs.volume : 0.75,
        playMode: prefs?.playMode || 'list',
        lastGameId: prefs?.lastGameId || '',
        lastTrackId: prefs?.lastTrackId || ''
      },
      isScanningAll
    };
  }

  function watchWindow(win) {
    const contents = win.webContents;
    if (windows.has(contents) || contents.isDestroyed()) return;
    const state = { pending: null };
    const install = () => {
      if (!isRenderer(contents.getURL())) return;
      state.pending = contents.executeJavaScript(payload).catch((err) => {
        if (!contents.isDestroyed()) console.warn('[MusicBox] UI inject failed:', err);
      });
    };
    const forget = () => windows.delete(contents);
    state.detach = () => {
      contents.removeListener('did-finish-load', install);
      contents.removeListener('destroyed', forget);
    };
    windows.set(contents, state);
    contents.on('did-finish-load', install);
    contents.once('destroyed', forget);
    if (!contents.isLoadingMainFrame()) install();
  }

  ipcMain.handle(CHANNELS.STATE, async (event) => {
    checkSender(event);
    return await buildLibrarySnapshot();
  });

  ipcMain.handle(CHANNELS.SCAN_GAME, async (event, gameId) => {
    checkSender(event);
    const [doc, local, prefs] = await Promise.all([
      api.GameDB.getGame(gameId),
      api.GameDB.getGameLocal(gameId),
      api.PluginDB.getValue('#all', {})
    ]);
    const rootDir = getGameRootDir(local);
    if (!rootDir || !existsSync(rootDir)) {
      throw new Error('该游戏本地目录不存在，无法扫描。');
    }
    const result = await scanGame(
      gameId,
      doc?.metadata?.name || gameId,
      rootDir,
      Boolean(prefs?.includeVoiceAndSe)
    );
    for (const track of result?.Tracks || []) {
      if (track?.Id) extractedMap.delete(track.Id);
    }
    return {
      ...result,
      Tracks: withKnownTitles([doc?.metadata?.name, doc?.metadata?.originalName], result?.Tracks)
    };
  });

  ipcMain.handle(CHANNELS.SCAN_ALL, async (event) => {
    checkSender(event);
    if (isScanningAll) return { busy: true };
    isScanningAll = true;
    try {
      const [gamesDoc, localsDoc, prefs] = await Promise.all([
        api.GameDB.getAllGames(),
        api.GameDB.getAllGamesLocal(),
        api.PluginDB.getValue('#all', {})
      ]);
      const includeVoice = Boolean(prefs?.includeVoiceAndSe);
      const targets = Object.entries(gamesDoc || {})
        .filter(([id, doc]) => doc && !id.startsWith('_') && !doc._deleted && doc.metadata?.name)
        .map(([id, doc]) => ({ id, name: doc.metadata.name, rootDir: getGameRootDir(localsDoc?.[id]) }))
        .filter((g) => g.rootDir && existsSync(g.rootDir));

      let done = 0;
      const concurrency = 2;
      let cursor = 0;
      const workers = Array.from({ length: concurrency }, async () => {
        while (cursor < targets.length) {
          const item = targets[cursor++];
          try {
            await scanGame(item.id, item.name, item.rootDir, includeVoice);
          } catch (err) {
            console.warn(`[MusicBox] Scan failed for ${item.name}:`, err.message);
          }
          done++;
          broadcastProgress({ done, total: targets.length, current: item.name });
        }
      });
      await Promise.all(workers);
      extractedMap.clear();
      return { ...(await buildLibrarySnapshot()), isScanningAll: false };
    } finally {
      isScanningAll = false;
      broadcastProgress({ done: 0, total: 0, current: '' });
    }
  });

  ipcMain.handle(CHANNELS.PREPARE_TRACK, async (event, track) => {
    checkSender(event);
    if (!track?.Id) throw new Error('Invalid track');
    const cached = extractedMap.get(track.Id);
    if (cached && existsSync(cached.path)) {
      return { streamUrl: `${baseUrl}/stream?trackId=${encodeURIComponent(track.Id)}&t=${Date.now()}`, mime: cached.mime };
    }
    if (pendingExtracts.has(track.Id)) {
      return await pendingExtracts.get(track.Id);
    }
    const job = (async () => {
      const trackJson = path.join(AUDIO_CACHE_DIR, `${track.Id}.track.json`);
      writeFileSync(trackJson, JSON.stringify(track), 'utf8');
      const stdout = await runWorker(['extract', trackJson, AUDIO_CACHE_DIR]);
      try { unlinkSync(trackJson); } catch {}
      const info = JSON.parse(stdout);
      extractedMap.set(track.Id, { path: info.path, mime: info.mime });
      pruneAudioCache();
      return { streamUrl: `${baseUrl}/stream?trackId=${encodeURIComponent(track.Id)}&t=${Date.now()}`, mime: info.mime };
    })().finally(() => pendingExtracts.delete(track.Id));
    pendingExtracts.set(track.Id, job);
    return await job;
  });

  ipcMain.handle(CHANNELS.SAVE_PREFS, async (event, patch) => {
    checkSender(event);
    if (!patch || typeof patch !== 'object') return;
    for (const [k, v] of Object.entries(patch)) {
      if (['volume', 'playMode', 'lastGameId', 'lastTrackId'].includes(k)) {
        await api.PluginDB.setValue(k, v);
      } else if (k === 'enableMinDurationFilter') {
        await api.PluginDB.setValue(k, Boolean(v));
      } else if (k === 'minDurationMinutes') {
        const minutes = parseMinMinutes(v);
        if (minutes !== null) await api.PluginDB.setValue(k, String(minutes));
      }
    }
  });

  ipcMain.handle(CHANNELS.SET_TRACK_TITLE, async (event, id, title) => {
    checkSender(event);
    if (typeof id !== 'string' || !/^[a-f0-9]{20}$/.test(id) || typeof title !== 'string') return;
    const name = title.trim().replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 180);
    const update = titleUpdates.then(async () => {
      const titles = { ...(await api.PluginDB.getValue('trackTitles', {})) };
      if (name) titles[id] = name;
      else delete titles[id];
      await api.PluginDB.setValue('trackTitles', titles);
    });
    titleUpdates = update.catch(() => {});
    await update;
  });

  ipcMain.handle(CHANNELS.OPEN_FOLDER, async (event, dirPath) => {
    checkSender(event);
    if (dirPath && existsSync(dirPath)) {
      await shell.openPath(dirPath);
    }
  });

  const onCreated = (_ev, win) => watchWindow(win);
  app.on('browser-window-created', onCreated);
  BrowserWindow.getAllWindows().forEach(watchWindow);

  disposePlugin = async () => {
    app.removeListener('browser-window-created', onCreated);
    Object.values(CHANNELS).forEach((ch) => ipcMain.removeHandler(ch));
    const entries = Array.from(windows);
    entries.forEach(([, st]) => st.detach());
    windows.clear();
    await Promise.allSettled(
      entries.map(async ([contents, st]) => {
        await st.pending;
        if (!contents.isDestroyed() && isRenderer(contents.getURL())) {
          await contents.executeJavaScript(`window[${JSON.stringify(INSTANCE_KEY)}]?.()`);
        }
      })
    );
    await new Promise((resolve) => server.close(resolve));
  };
}

async function deactivate() {
  if (!disposePlugin) return;
  const fn = disposePlugin;
  disposePlugin = null;
  await fn();
}

module.exports = { activate, deactivate };
