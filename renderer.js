function mountVniteMusicBox({ styles, channels, instanceKey, baseUrl }) {
  window[instanceKey]?.();
  const ipc = window.electron?.ipcRenderer;
  if (!ipc) return;

  const styleEl = document.createElement('style');
  styleEl.id = 'vmb-styles';
  styleEl.textContent = styles;
  document.head.append(styleEl);

  const audio = new Audio();
  audio.preload = 'auto';

  const state = {
    open: false,
    games: [],
    selectedGameId: '',
    playingGameId: '',
    playingTrack: null,
    playlist: [],
    kindFilter: '0',
    gameQuery: '',
    trackQuery: '',
    onlyWithMusic: true,
    showMiniPlayer: true,
    includeVoiceAndSe: false,
    enableMinDurationFilter: false,
    minDurationMinutes: 1,
    volume: 0.75,
    playMode: 'list', // 'list' | 'single' | 'shuffle'
    scanningGameId: '',
    scanProgress: null,
    loadingTrackId: '',
    errorMsg: ''
  };
  audio.volume = state.volume;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgIcon(pathD, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  const ICONS = {
    music: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    prev: 'M6 6h2v12H6zm3.5 6l8.5 6V6z',
    next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
    loopList: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    loopOne: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z',
    shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    mute: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    refresh: 'M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z'
  };

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '0:00';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function coverUrl(gameId) {
    return gameId ? `${baseUrl}/cover?gameId=${encodeURIComponent(gameId)}` : '';
  }

  // Build Sidebar Button
  const navBtn = el('button', 'vmb-nav-btn');
  navBtn.type = 'button';
  navBtn.title = '音乐盒 (Music Box)';
  navBtn.setAttribute('aria-label', '音乐盒');
  navBtn.appendChild(svgIcon(ICONS.music, 20));
  navBtn.addEventListener('click', () => {
    setOverlayOpen(!state.open);
  });

  // Build Overlay
  const overlay = el('section', 'vmb-overlay');
  overlay.setAttribute('aria-label', '音乐盒');

  const header = el('div', 'vmb-header');
  const hLeft = el('div', 'vmb-header-left');
  const hTitle = el('h2', 'vmb-title', '音乐盒 · Music Box');
  const statsBadge = el('span', 'vmb-badge', '0 首 BGM');
  hLeft.append(hTitle, statsBadge);

  const hActions = el('div', 'vmb-header-actions');
  const scanAllBtn = el('button', 'vmb-btn vmb-btn-primary', '扫描全部游戏');
  scanAllBtn.type = 'button';
  const closeBtn = el('button', 'vmb-btn', '收起');
  closeBtn.type = 'button';
  hActions.append(scanAllBtn, closeBtn);
  header.append(hLeft, hActions);

  const body = el('div', 'vmb-body');

  // Left: Games list
  const gamesPane = el('aside', 'vmb-games-pane');
  const gamesToolbar = el('div', 'vmb-pane-toolbar');
  const gameSearch = el('input', 'vmb-input');
  gameSearch.placeholder = '搜索游戏...';
  const filterRow = el('label', 'vmb-check-row');
  const onlyMusicCb = document.createElement('input');
  onlyMusicCb.type = 'checkbox';
  onlyMusicCb.checked = true;
  filterRow.append(onlyMusicCb, document.createTextNode('仅显示已扫出音轨的游戏'));

  const minDurRow = el('div', 'vmb-min-dur-row');
  const minDurLabel = el('label', 'vmb-check-row');
  const minDurCb = document.createElement('input');
  minDurCb.type = 'checkbox';
  minDurLabel.append(minDurCb, document.createTextNode('最低时长过滤'));
  const minDurCtrl = el('div', 'vmb-min-dur-ctrl');
  const minDurInput = document.createElement('input');
  minDurInput.type = 'number';
  minDurInput.className = 'vmb-min-input';
  minDurInput.min = '0.1';
  minDurInput.max = '60';
  minDurInput.step = '0.5';
  minDurInput.value = String(state.minDurationMinutes);
  minDurInput.disabled = !state.enableMinDurationFilter;
  minDurCtrl.append(minDurInput, el('span', '', '分钟'));
  minDurRow.append(minDurLabel, minDurCtrl);

  gamesToolbar.append(gameSearch, filterRow, minDurRow);
  const gamesList = el('div', 'vmb-games-list');
  gamesPane.append(gamesToolbar, gamesList);

  // Right: Tracks pane
  const tracksPane = el('div', 'vmb-tracks-pane');
  const tracksTop = el('div', 'vmb-tracks-top');
  const selectedGameTitle = el('div', '');
  selectedGameTitle.style.cssText = 'font-size:15px;font-weight:700;min-width:140px;';
  const tabsWrap = el('div', 'vmb-tabs');
  const kindTabs = [
    { id: '0', label: 'BGM' },
    { id: 'all', label: '全部' },
    { id: '1', label: '语音' },
    { id: '2', label: '音效' }
  ];
  const tabBtns = new Map();
  for (const t of kindTabs) {
    const b = el('button', 'vmb-tab', t.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      state.kindFilter = t.id;
      renderTracks();
    });
    tabBtns.set(t.id, b);
    tabsWrap.appendChild(b);
  }

  const rightTools = el('div', '');
  rightTools.style.cssText = 'display:flex;align-items:center;gap:8px;';
  const trackSearch = el('input', 'vmb-input');
  trackSearch.placeholder = '筛选曲目...';
  trackSearch.style.width = '160px';
  const rescanBtn = el('button', 'vmb-btn', '重新扫描');
  rescanBtn.type = 'button';
  const openDirBtn = el('button', 'vmb-btn', '打开目录');
  openDirBtn.type = 'button';
  rightTools.append(trackSearch, rescanBtn, openDirBtn);
  tracksTop.append(selectedGameTitle, tabsWrap, rightTools);

  const tracksScroll = el('div', 'vmb-tracks-scroll');
  tracksPane.append(tracksTop, tracksScroll);
  body.append(gamesPane, tracksPane);

  function createPlayerBar(isMini) {
    const bar = el('div', isMini ? 'vmb-player-bar vmb-mini-bar' : 'vmb-player-bar');
    const nowInfo = el('div', 'vmb-now-info');
    const cover = el('img', 'vmb-now-cover');
    cover.alt = '';
    cover.addEventListener('click', () => setOverlayOpen(true));
    const nowText = el('div', 'vmb-now-text');
    const nowTitle = el('div', 'vmb-now-title', '未选择曲目');
    const nowSub = el('div', 'vmb-now-sub', '点击左侧游戏开始聆听');
    nowText.append(nowTitle, nowSub);
    nowInfo.append(cover, nowText);

    const ctrlCol = el('div', 'vmb-controls-col');
    const btns = el('div', 'vmb-controls-btns');
    const modeBtn = el('button', 'vmb-icon-btn');
    modeBtn.type = 'button';
    modeBtn.title = '切换播放模式';
    const prevBtn = el('button', 'vmb-icon-btn');
    prevBtn.type = 'button';
    prevBtn.title = '上一首';
    prevBtn.appendChild(svgIcon(ICONS.prev, 18));
    const playBtn = el('button', 'vmb-icon-btn is-main');
    playBtn.type = 'button';
    playBtn.title = '播放 / 暂停';
    const nextBtn = el('button', 'vmb-icon-btn');
    nextBtn.type = 'button';
    nextBtn.title = '下一首';
    nextBtn.appendChild(svgIcon(ICONS.next, 18));
    btns.append(modeBtn, prevBtn, playBtn, nextBtn);

    const progRow = el('div', 'vmb-progress-row');
    const curTimeEl = el('span', '', '0:00');
    const seekInput = document.createElement('input');
    seekInput.type = 'range';
    seekInput.className = 'vmb-range';
    seekInput.min = '0';
    seekInput.max = '1000';
    seekInput.value = '0';
    const totTimeEl = el('span', '', '0:00');
    progRow.append(curTimeEl, seekInput, totTimeEl);
    ctrlCol.append(btns, progRow);

    const rightCol = el('div', 'vmb-right-col');
    const muteBtn = el('button', 'vmb-icon-btn');
    muteBtn.type = 'button';
    muteBtn.title = '静音';
    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.className = 'vmb-vol-range';
    volInput.min = '0';
    volInput.max = '1';
    volInput.step = '0.02';
    volInput.value = String(state.volume);
    rightCol.append(muteBtn, volInput);

    if (isMini) {
      const expandBtn = el('button', 'vmb-btn', '展开');
      expandBtn.type = 'button';
      expandBtn.style.height = '26px';
      expandBtn.addEventListener('click', () => setOverlayOpen(true));
      const hideMiniBtn = el('button', 'vmb-icon-btn');
      hideMiniBtn.type = 'button';
      hideMiniBtn.title = '停止并关闭迷你条';
      hideMiniBtn.appendChild(svgIcon(ICONS.close, 15));
      hideMiniBtn.addEventListener('click', () => {
        audio.pause();
        state.playingTrack = null;
        renderBars();
      });
      rightCol.append(expandBtn, hideMiniBtn);
    }

    bar.append(nowInfo, ctrlCol, rightCol);

    modeBtn.addEventListener('click', cyclePlayMode);
    prevBtn.addEventListener('click', () => playAdjacent(-1));
    nextBtn.addEventListener('click', () => playAdjacent(1));
    playBtn.addEventListener('click', togglePlayPause);
    muteBtn.addEventListener('click', () => {
      audio.muted = !audio.muted;
      renderBars();
    });
    volInput.addEventListener('input', () => {
      state.volume = Number(volInput.value);
      audio.volume = state.volume;
      audio.muted = false;
      renderBars();
      ipc.invoke(channels.SAVE_PREFS, { volume: state.volume }).catch(() => {});
    });
    seekInput.addEventListener('input', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = (Number(seekInput.value) / 1000) * audio.duration;
      }
    });

    return { bar, cover, nowTitle, nowSub, modeBtn, playBtn, curTimeEl, seekInput, totTimeEl, muteBtn, volInput };
  }

  const overlayBar = createPlayerBar(false);
  const miniBar = createPlayerBar(true);

  overlay.append(header, body, overlayBar.bar);
  document.body.append(overlay, miniBar.bar);

  function setOverlayOpen(next) {
    state.open = next;
    overlay.classList.toggle('is-open', next);
    navBtn.classList.toggle('is-active', next);
    if (next) {
      ipc.invoke(channels.STATE).then(applySnapshot).catch(() => {});
    }
    renderBars();
  }

  function getSelectedGame() {
    return state.games.find((g) => g.id === state.selectedGameId) || null;
  }

  function effectiveKind(track) {
    if (
      state.enableMinDurationFilter &&
      track.Kind === 0 &&
      track.DurationSeconds > 0 &&
      track.DurationSeconds < state.minDurationMinutes * 60
    ) {
      return 2;
    }
    return track.Kind;
  }

  function filteredTracksFor(game) {
    if (!game) return [];
    const q = state.trackQuery.trim().toLowerCase();
    return game.tracks.filter((t) => {
      const k = effectiveKind(t);
      if (state.kindFilter !== 'all' && String(k) !== state.kindFilter) return false;
      if (q) {
        const hay = `${t.Title} ${t.FileName} ${t.Container} ${t.ArchiveName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderStats() {
    const totalBgm = state.games.reduce((acc, g) => acc + g.tracks.filter((t) => effectiveKind(t) === 0).length, 0);
    const gamesWithBgm = state.games.filter((g) => g.tracks.some((t) => state.includeVoiceAndSe || effectiveKind(t) === 0)).length;
    if (state.scanProgress?.total > 0) {
      statsBadge.textContent = `扫描中 ${state.scanProgress.done}/${state.scanProgress.total}: ${state.scanProgress.current}`;
      scanAllBtn.disabled = true;
    } else {
      statsBadge.textContent = `${gamesWithBgm} 部游戏 · ${totalBgm} 首 BGM`;
      scanAllBtn.disabled = false;
    }
  }

  function renderGames() {
    gamesList.textContent = '';
    const q = state.gameQuery.trim().toLowerCase();
    const list = state.games.filter((g) => {
      const hasDisplayable = g.tracks.some((t) => state.includeVoiceAndSe || effectiveKind(t) === 0);
      if (state.onlyWithMusic && !hasDisplayable && g.id !== state.selectedGameId) return false;
      if (q) {
        const hay = `${g.name} ${g.originalName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (list.length === 0) {
      gamesList.appendChild(el('div', 'vmb-empty', '暂无匹配的游戏，点击右上角「扫描全部游戏」即可检索本地曲库。'));
      return;
    }

    for (const g of list) {
      const btn = el('button', 'vmb-game-item' + (g.id === state.selectedGameId ? ' is-selected' : ''));
      btn.type = 'button';
      const img = el('img', 'vmb-game-thumb');
      img.src = coverUrl(g.id);
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = () => { img.style.visibility = 'hidden'; };
      const meta = el('div', 'vmb-game-meta');
      meta.appendChild(el('div', 'vmb-game-name', g.name));
      const bgmCount = g.tracks.filter((t) => effectiveKind(t) === 0).length;
      const subText = g.tracks.length > 0 ? `${bgmCount} 首 BGM` : (g.hasLocalDir ? '未扫描 / 无曲目' : '无本地目录');
      meta.appendChild(el('div', 'vmb-game-sub', subText));
      btn.append(img, meta);
      btn.addEventListener('click', () => {
        state.selectedGameId = g.id;
        renderGames();
        renderTracks();
      });
      gamesList.appendChild(btn);
    }
  }

  function renderTracks() {
    for (const [id, b] of tabBtns) {
      b.classList.toggle('is-active', state.kindFilter === id);
    }
    const game = getSelectedGame();
    tracksScroll.textContent = '';
    if (!game) {
      selectedGameTitle.textContent = '请选择游戏';
      rescanBtn.disabled = true;
      openDirBtn.disabled = true;
      tracksScroll.appendChild(el('div', 'vmb-empty', '从左侧选择一部游戏查看它的 BGM / 音轨列表。'));
      return;
    }

    selectedGameTitle.textContent = game.name;
    rescanBtn.disabled = !game.hasLocalDir || state.scanningGameId === game.id;
    rescanBtn.textContent = state.scanningGameId === game.id ? '扫描中...' : '重新扫描';
    openDirBtn.disabled = !game.hasLocalDir;

    const list = filteredTracksFor(game);
    if (list.length === 0) {
      const msg = game.tracks.length === 0
        ? (game.hasLocalDir ? '尚未扫描或未发现音频，点击上方「重新扫描」试试。' : '该游戏没有绑定本地目录。')
        : '当前筛选分类下没有曲目，可切换「全部」标签查看。';
      tracksScroll.appendChild(el('div', 'vmb-empty', msg));
      return;
    }

    list.forEach((track, idx) => {
      const isPlaying = state.playingTrack?.Id === track.Id;
      const row = el('div', 'vmb-track-row' + (isPlaying ? ' is-playing' : ''));
      row.appendChild(el('div', 'vmb-track-idx', state.loadingTrackId === track.Id ? '…' : String(idx + 1)));
      row.appendChild(el('div', 'vmb-track-title', track.Title || track.FileName));
      row.appendChild(el('div', 'vmb-track-fmt', track.Container || 'AUDIO'));
      row.appendChild(el('div', 'vmb-track-archive', track.ArchiveName || track.RelativeFolder || '本地文件'));
      row.appendChild(el('div', 'vmb-track-dur', track.DurationSeconds > 0 ? fmtTime(track.DurationSeconds) : '--:--'));
      row.addEventListener('click', () => playTrack(game, track, list));
      tracksScroll.appendChild(row);
    });
  }

  function renderBars() {
    const playing = !audio.paused && !audio.ended && Boolean(audio.src);
    navBtn.classList.toggle('is-playing', playing);
    const showMini = state.showMiniPlayer && !state.open && Boolean(state.playingTrack);
    miniBar.bar.classList.toggle('is-visible', showMini);

    const playingGame = state.games.find((g) => g.id === state.playingGameId);
    const modeIcon = state.playMode === 'single' ? ICONS.loopOne : (state.playMode === 'shuffle' ? ICONS.shuffle : ICONS.loopList);
    const modeTitle = state.playMode === 'single' ? '单曲循环' : (state.playMode === 'shuffle' ? '随机播放' : '列表循环');

    for (const bar of [overlayBar, miniBar]) {
      if (state.playingTrack) {
        bar.cover.src = coverUrl(state.playingGameId);
        bar.cover.style.visibility = 'visible';
        bar.nowTitle.textContent = state.playingTrack.Title || state.playingTrack.FileName;
        bar.nowSub.textContent = state.errorMsg || (playingGame ? playingGame.name : '');
      } else {
        bar.cover.removeAttribute('src');
        bar.cover.style.visibility = 'hidden';
        bar.nowTitle.textContent = '未选择曲目';
        bar.nowSub.textContent = state.errorMsg || '点击曲目开始播放';
      }

      bar.playBtn.textContent = '';
      bar.playBtn.appendChild(svgIcon(playing ? ICONS.pause : ICONS.play, 18));

      bar.modeBtn.textContent = '';
      bar.modeBtn.appendChild(svgIcon(modeIcon, 16));
      bar.modeBtn.title = modeTitle;

      bar.muteBtn.textContent = '';
      bar.muteBtn.appendChild(svgIcon(audio.muted || audio.volume === 0 ? ICONS.mute : ICONS.volume, 16));
      bar.volInput.value = String(audio.muted ? 0 : state.volume);

      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (state.playingTrack?.DurationSeconds || 0);
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      bar.curTimeEl.textContent = fmtTime(cur);
      bar.totTimeEl.textContent = fmtTime(dur);
      bar.seekInput.value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : '0';
    }
  }

  async function playTrack(game, track, list) {
    state.errorMsg = '';
    state.loadingTrackId = track.Id;
    state.playingGameId = game.id;
    state.playingTrack = track;
    if (Array.isArray(list) && list.length > 0) state.playlist = list;
    renderTracks();
    renderBars();

    try {
      const { streamUrl } = await ipc.invoke(channels.PREPARE_TRACK, track);
      if (state.playingTrack?.Id !== track.Id) return;
      audio.src = streamUrl;
      await audio.play();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.Title || track.FileName,
          artist: game.name,
          album: 'Vnite Music Box',
          artwork: [{ src: coverUrl(game.id), sizes: '256x256', type: 'image/webp' }]
        });
      }
      ipc.invoke(channels.SAVE_PREFS, { lastGameId: game.id, lastTrackId: track.Id }).catch(() => {});
    } catch (err) {
      state.errorMsg = `播放失败: ${err?.message || err}`;
    } finally {
      state.loadingTrackId = '';
      renderTracks();
      renderBars();
    }
  }

  function togglePlayPause() {
    if (!state.playingTrack) {
      const g = getSelectedGame();
      const list = filteredTracksFor(g);
      if (g && list.length > 0) playTrack(g, list[0], list);
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
    renderBars();
  }

  function playAdjacent(delta) {
    const list = state.playlist.length > 0 ? state.playlist : filteredTracksFor(getSelectedGame());
    if (!list.length) return;
    const game = state.games.find((g) => g.id === state.playingGameId) || getSelectedGame();
    if (!game) return;
    if (state.playMode === 'shuffle' && list.length > 1) {
      const idx = Math.floor(Math.random() * list.length);
      playTrack(game, list[idx], list);
      return;
    }
    const curIdx = list.findIndex((t) => t.Id === state.playingTrack?.Id);
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
    playTrack(game, list[nextIdx], list);
  }

  function cyclePlayMode() {
    const order = ['list', 'single', 'shuffle'];
    const next = order[(order.indexOf(state.playMode) + 1) % order.length];
    state.playMode = next;
    renderBars();
    ipc.invoke(channels.SAVE_PREFS, { playMode: next }).catch(() => {});
  }

  audio.addEventListener('timeupdate', renderBars);
  audio.addEventListener('play', renderBars);
  audio.addEventListener('pause', renderBars);
  audio.addEventListener('loadedmetadata', renderBars);
  audio.addEventListener('ended', () => {
    if (state.playMode === 'single') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    playAdjacent(1);
  });

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', () => audio.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => audio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => playAdjacent(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playAdjacent(1));
    } catch {}
  }

  // Wire UI Events
  closeBtn.addEventListener('click', () => setOverlayOpen(false));
  gameSearch.addEventListener('input', () => {
    state.gameQuery = gameSearch.value;
    renderGames();
  });
  onlyMusicCb.addEventListener('change', () => {
    state.onlyWithMusic = onlyMusicCb.checked;
    renderGames();
  });
  minDurCb.addEventListener('change', () => {
    state.enableMinDurationFilter = minDurCb.checked;
    minDurInput.disabled = !state.enableMinDurationFilter;
    ipc.invoke(channels.SAVE_PREFS, { enableMinDurationFilter: state.enableMinDurationFilter }).catch(() => {});
    renderStats();
    renderGames();
    renderTracks();
  });
  const commitMinDuration = () => {
    const parsed = Number(minDurInput.value);
    const clamped = Number.isFinite(parsed) ? Math.min(60, Math.max(0.1, Math.round(parsed * 100) / 100)) : 1;
    state.minDurationMinutes = clamped;
    minDurInput.value = String(clamped);
    ipc.invoke(channels.SAVE_PREFS, { minDurationMinutes: clamped }).catch(() => {});
    if (state.enableMinDurationFilter) {
      renderStats();
      renderGames();
      renderTracks();
    }
  };
  minDurInput.addEventListener('change', commitMinDuration);
  trackSearch.addEventListener('input', () => {
    state.trackQuery = trackSearch.value;
    renderTracks();
  });

  rescanBtn.addEventListener('click', async () => {
    const game = getSelectedGame();
    if (!game) return;
    state.scanningGameId = game.id;
    renderTracks();
    try {
      const res = await ipc.invoke(channels.SCAN_GAME, game.id);
      if (res && Array.isArray(res.Tracks)) {
        game.tracks = res.Tracks;
      }
    } catch (err) {
      state.errorMsg = `扫描失败: ${err?.message || err}`;
    } finally {
      state.scanningGameId = '';
      renderStats();
      renderGames();
      renderTracks();
      renderBars();
    }
  });

  openDirBtn.addEventListener('click', () => {
    const game = getSelectedGame();
    if (game?.rootDir) ipc.invoke(channels.OPEN_FOLDER, game.rootDir).catch(() => {});
  });

  scanAllBtn.addEventListener('click', async () => {
    try {
      const snap = await ipc.invoke(channels.SCAN_ALL);
      if (snap?.games) applySnapshot(snap);
    } catch (err) {
      state.errorMsg = `全库扫描失败: ${err?.message || err}`;
      renderBars();
    }
  });

  const onProgress = (_ev, data) => {
    state.scanProgress = data;
    renderStats();
  };
  const offProgress = ipc.on(channels.PROGRESS, onProgress);

  function applySnapshot(snap) {
    state.games = snap.games || [];
    if (snap.prefs) {
      state.showMiniPlayer = snap.prefs.showMiniPlayer ?? true;
      state.includeVoiceAndSe = Boolean(snap.prefs.includeVoiceAndSe ?? false);
      state.enableMinDurationFilter = Boolean(snap.prefs.enableMinDurationFilter ?? false);
      state.minDurationMinutes = typeof snap.prefs.minDurationMinutes === 'number' && Number.isFinite(snap.prefs.minDurationMinutes)
        ? Math.min(60, Math.max(0.1, snap.prefs.minDurationMinutes))
        : 1;
      minDurCb.checked = state.enableMinDurationFilter;
      minDurInput.value = String(state.minDurationMinutes);
      minDurInput.disabled = !state.enableMinDurationFilter;
      state.volume = typeof snap.prefs.volume === 'number' ? snap.prefs.volume : 0.75;
      audio.volume = state.volume;
      state.playMode = snap.prefs.playMode || 'list';
    }
    if (!state.selectedGameId && state.games.length > 0) {
      const preferred = state.games.find((g) => g.id === snap.prefs?.lastGameId) || state.games[0];
      state.selectedGameId = preferred.id;
    }
    renderStats();
    renderGames();
    renderTracks();
    renderBars();
  }

  // Mount button inside Vnite left Sidebar (stop observing DOM once mounted to keep scrolling 60fps+)
  let mountObserver = null;
  function ensureSidebarButton() {
    if (navBtn.isConnected) {
      if (mountObserver) {
        mountObserver.disconnect();
        mountObserver = null;
      }
      return true;
    }
    const sidebar = document.querySelector('div[class*="w-[56px]"]');
    const topGroup = sidebar?.firstElementChild;
    if (topGroup && topGroup !== navBtn) {
      topGroup.appendChild(navBtn);
      if (mountObserver) {
        mountObserver.disconnect();
        mountObserver = null;
      }
      return true;
    }
    return false;
  }

  let raf = 0;
  mountObserver = new MutationObserver(() => {
    if (navBtn.isConnected) {
      mountObserver?.disconnect();
      mountObserver = null;
      return;
    }
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      ensureSidebarButton();
    });
  });
  if (!ensureSidebarButton()) {
    mountObserver.observe(document.body, { childList: true, subtree: true });
  }
  const onRouteEnsure = () => {
    if (!navBtn.isConnected) ensureSidebarButton();
  };
  window.addEventListener('hashchange', onRouteEnsure);
  window.addEventListener('popstate', onRouteEnsure);

  ipc.invoke(channels.STATE).then(applySnapshot).catch(() => {});

  window[instanceKey] = () => {
    mountObserver?.disconnect();
    window.removeEventListener('hashchange', onRouteEnsure);
    window.removeEventListener('popstate', onRouteEnsure);
    if (raf) cancelAnimationFrame(raf);
    if (typeof offProgress === 'function') offProgress();
    else ipc.removeAllListeners?.(channels.PROGRESS);
    audio.pause();
    audio.removeAttribute('src');
    navBtn.remove();
    overlay.remove();
    miniBar.bar.remove();
    styleEl.remove();
    delete window[instanceKey];
  };
}
