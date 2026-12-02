async function mountVniteMusicBox({ styles, channels, instanceKey, baseUrl }, parseMinMinutes) {
  await window[instanceKey]?.();
  const ipc = window.electron?.ipcRenderer;
  const appRoot = document.getElementById('root');
  const router = window.__TSR_ROUTER__;
  const rootRoute = router?.routeTree;
  const Route = router?.routesById?.['/plugin']?.constructor;
  const pagePath = '/musicbox';
  if (!ipc || !appRoot || !Route || !Array.isArray(rootRoute?.children) ||
    typeof router.buildRouteTree !== 'function' || router.routesByPath?.[pagePath]) return;

  const state = {
    open: false, ready: false, games: [], selectedGameId: '', playingGameId: '',
    playingTrack: null, playlist: [], kind: '0', gameQuery: '', trackQuery: '',
    onlyWithMusic: true, showMiniPlayer: true, includeVoiceAndSe: false,
    enableMinDurationFilter: false, minDurationMinutes: 1, trackTitles: {},
    volume: 0.75, playMode: 'list', scanningGameId: '', scanningAll: false,
    scanProgress: null, loadingTrackId: '', errorMsg: '', scanError: ''
  };
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.volume = state.volume;

  const icons = {
    music: 'M11 4v11.3a4.2 4.2 0 0 0-2-.5c-2.3 0-4 1.3-4 3s1.7 3 4 3 4-1.3 4-3V8l7-1.7v8a4.2 4.2 0 0 0-2-.5c-2.3 0-4 1.3-4 3s1.7 3 4 3 4-1.3 4-3V1L11 4Z',
    play: 'M8 5v14l11-7z', pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    prev: 'M6 6h2v12H6zM10 12l8-6v12z', next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
    loopList: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    loopOne: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z',
    shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    mute: 'M3 9v6h4l5 5V4L7 9H3Zm12.3-.3L18 11.4l2.7-2.7 1.3 1.3-2.7 2.7 2.7 2.7-1.3 1.3-2.7-2.7-2.7 2.7-1.3-1.3 2.7-2.7-2.7-2.7z',
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    refresh: 'M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z',
    folder: 'M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2Zm10 14H4V8h16z',
    search: 'M10 3a7 7 0 1 0 4.17 12.62l4.6 4.6 1.45-1.45-4.6-4.6A7 7 0 0 0 10 3Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z',
    expand: 'M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z',
    edit: 'M16.6 3.4a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L9 19l-6 2 2-6L16.6 3.4ZM8 17.3l9.4-9.4-1.3-1.3-9.4 9.4-.7 2z',
    equalizer: 'M4 10h3v9H4zm6.5-6h3v15h-3zM17 7h3v12h-3z',
    albums: 'M3 5h3v14H3zm6 0h3v14H9zm5.3 1.1 3.1-1.1 4.6 13-3.1 1.1z'
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function icon(name, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', icons[name]);
    svg.append(path);
    return svg;
  }

  function labelButton(btn, text) {
    btn.title = text;
    btn.setAttribute('aria-label', text);
  }

  function setButtonIcon(btn, name, size = 18) {
    if (btn.dataset.icon !== name) {
      btn.dataset.icon = name;
      btn.replaceChildren(icon(name, size));
    }
  }

  function button(className, text, iconName) {
    const btn = el('button', className);
    btn.type = 'button';
    if (iconName) btn.append(icon(iconName, 16));
    if (text) btn.append(el('span', '', text));
    return btn;
  }

  function iconButton(name, label, className = 'vmb-icon-btn') {
    const btn = button(className);
    labelButton(btn, label);
    setButtonIcon(btn, name);
    return btn;
  }

  function setText(node, text) {
    const s = String(text ?? '');
    if (node.textContent !== s) node.textContent = s;
  }

  function setTitle(node, title) {
    setText(node, title);
    node.title = title || '';
    if (/[\u3040-\u30ff]/.test(title || '')) node.lang = 'ja';
    else node.removeAttribute('lang');
  }

  function formatTime(seconds) {
    const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    return String(Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');
  }

  function coverUrl(gameId) {
    return baseUrl + '/cover?gameId=' + encodeURIComponent(gameId);
  }

  function createArtwork(className, lazy = false) {
    const frame = el('span', 'vmb-art ' + className);
    const img = el('img');
    img.alt = '';
    img.decoding = 'async';
    if (lazy) img.loading = 'lazy';
    img.addEventListener('load', () => frame.classList.add('has-image'));
    img.addEventListener('error', () => frame.classList.remove('has-image'));
    frame.append(icon('music', 22), img);
    return { frame, img, id: '' };
  }

  function setArtwork(art, gameId) {
    if (art.id === gameId) return;
    art.id = gameId;
    art.frame.classList.remove('has-image');
    if (gameId) art.img.src = coverUrl(gameId);
    else art.img.removeAttribute('src');
  }

  function searchBox(label, hint) {
    const field = el('label', 'vmb-search');
    const input = el('input', 'vmb-input');
    input.type = 'search';
    input.placeholder = hint;
    input.setAttribute('aria-label', label);
    field.append(icon('search', 16), input);
    return { field, input };
  }

  const styleEl = el('style');
  styleEl.id = 'vmb-styles';
  styleEl.textContent = styles;
  document.head.append(styleEl);

  const navLink = el('a', 'vmb-nav-link non-draggable');
  navLink.href = router.history.createHref(pagePath);
  labelButton(navLink, '音乐盒');
  navLink.append(icon('music', 19));
  navLink.addEventListener('click', (event) => {
    event.preventDefault();
    openMusicBox();
  });

  const page = el('section', 'vmb-page');
  page.setAttribute('aria-labelledby', 'vmb-title');
  const header = el('header', 'vmb-header');
  const heading = el('div', 'vmb-heading');
  const title = el('h1', 'vmb-title', '音乐盒');
  title.id = 'vmb-title';
  const statsBadge = el('span', 'vmb-stats', '正在载入曲库…');
  statsBadge.setAttribute('role', 'status');
  heading.append(title, statsBadge);
  const scanAllBtn = button('vmb-btn vmb-btn-primary', '扫描曲库', 'refresh');
  header.append(heading, scanAllBtn);

  const body = el('div', 'vmb-body');
  const gamesPane = el('aside', 'vmb-games-pane');
  gamesPane.setAttribute('aria-label', '作品曲库');
  const gamesHeading = el('div', 'vmb-games-heading');
  const gamesCount = el('span', 'vmb-games-count');
  gamesHeading.append(icon('albums', 17), el('h2', '', '作品曲库'), gamesCount);
  const gameSearch = searchBox('搜索作品', '搜索作品');
  const onlyMusicCb = el('input');
  onlyMusicCb.type = 'checkbox';
  onlyMusicCb.checked = true;
  const onlyMusicLabel = el('label', 'vmb-check');
  onlyMusicLabel.append(onlyMusicCb, el('span', '', '只看有曲目的作品'));
  const gamesTools = el('div', 'vmb-games-tools');
  gamesTools.append(gamesHeading, gameSearch.field, onlyMusicLabel);
  const gamesList = el('div', 'vmb-games-list');

  const filter = el('div', 'vmb-filter');
  const minDurCb = el('input');
  minDurCb.type = 'checkbox';
  const minDurLabel = el('label', 'vmb-check vmb-filter-label');
  minDurLabel.append(minDurCb, el('span', '', '最低时长'));
  const minDurInput = el('input', 'vmb-duration-input');
  minDurInput.id = 'vmb-min-duration';
  minDurInput.type = 'text';
  minDurInput.inputMode = 'decimal';
  minDurInput.maxLength = 10;
  minDurInput.autocomplete = 'off';
  minDurInput.spellcheck = false;
  minDurInput.value = '1';
  minDurInput.disabled = true;
  minDurInput.setAttribute('aria-label', '最低时长（分钟）');
  minDurInput.setAttribute('aria-describedby', 'vmb-duration-hint');
  const durationField = el('div', 'vmb-duration-field');
  durationField.append(minDurInput, el('span', 'vmb-duration-unit', '分钟'));
  const filterRow = el('div', 'vmb-filter-row');
  filterRow.append(minDurLabel, durationField);
  const durationHint = el('div', 'vmb-duration-hint', '0 不限 · 0.5 分钟 = 30 秒');
  durationHint.id = 'vmb-duration-hint';
  durationHint.setAttribute('aria-live', 'polite');
  filter.append(filterRow, durationHint);
  gamesPane.append(gamesTools, gamesList, filter);

  const main = el('div', 'vmb-tracks-pane');
  const hero = el('div', 'vmb-hero');
  const heroArt = createArtwork('vmb-hero-cover');
  const heroInfo = el('div', 'vmb-hero-info');
  const albumTitle = el('h2', 'vmb-album-title', '选一部作品');
  const albumSub = el('div', 'vmb-album-sub');
  const albumActions = el('div', 'vmb-album-actions');
  const playAlbum = button('vmb-btn vmb-btn-primary', '播放', 'play');
  const rescanBtn = button('vmb-btn', '重新扫描', 'refresh');
  const openDirBtn = iconButton('folder', '打开游戏目录', 'vmb-btn vmb-icon-btn');
  albumActions.append(playAlbum, rescanBtn, openDirBtn);
  heroInfo.append(el('span', 'vmb-hero-kicker', '游戏原声'), albumTitle, albumSub, albumActions);

  const illustrationBtn = button('vmb-hero-illustration');
  illustrationBtn.hidden = true;
  labelButton(illustrationBtn, '放大查看插图');
  illustrationBtn.setAttribute('aria-haspopup', 'dialog');
  const illustration = el('img');
  illustration.alt = '';
  illustration.decoding = 'async';
  illustration.addEventListener('load', () => {
    if (illustration.currentSrc !== illustration.src || illustration.naturalWidth <= illustration.naturalHeight) return;
    illustrationBtn.style.setProperty('--vmb-illustration-ratio', illustration.naturalWidth / illustration.naturalHeight);
    illustrationBtn.hidden = false;
  });
  illustration.addEventListener('error', () => { illustrationBtn.hidden = true; });
  illustrationBtn.append(illustration, icon('expand', 16));
  hero.append(heroArt.frame, heroInfo, illustrationBtn);

  const artDialog = el('dialog', 'vmb-art-dialog');
  const artHeader = el('div', 'vmb-art-dialog-header');
  const artTitle = el('h2');
  artTitle.id = 'vmb-art-dialog-title';
  artDialog.setAttribute('aria-labelledby', artTitle.id);
  const closeArtBtn = iconButton('close', '关闭插图预览', 'vmb-btn vmb-icon-btn');
  closeArtBtn.autofocus = true;
  const artPreview = el('img');
  illustrationBtn.addEventListener('click', () => {
    setTitle(artTitle, albumTitle.textContent);
    artPreview.alt = artTitle.textContent + '的插图';
    artPreview.src = illustration.currentSrc;
    artDialog.showModal();
  });
  closeArtBtn.addEventListener('click', () => artDialog.close());
  artDialog.addEventListener('click', (event) => {
    if (event.target === artDialog) artDialog.close();
  });
  artHeader.append(artTitle, closeArtBtn);
  artDialog.append(artHeader, artPreview);

  const panel = el('div', 'vmb-track-panel');
  const tracksTop = el('div', 'vmb-tracks-top');
  const tabsWrap = el('div', 'vmb-tabs');
  tabsWrap.setAttribute('role', 'group');
  tabsWrap.setAttribute('aria-label', '曲目分类');
  const tabBtns = new Map();
  for (const [id, label] of [['0', '背景音乐'], ['all', '全部'], ['1', '语音'], ['2', '音效']]) {
    const tab = button('vmb-tab', label);
    tab.addEventListener('click', () => {
      if (state.kind === id) return;
      state.kind = id;
      renderTracks(true);
      renderBars();
    });
    tabBtns.set(id, tab);
    tabsWrap.append(tab);
  }
  const trackSearch = searchBox('搜索曲目', '搜索曲名或编号');
  tracksTop.append(tabsWrap, trackSearch.field);
  const trackHeading = el('div', 'vmb-track-heading vmb-track-grid');
  const trackCount = el('span', 'vmb-track-count');
  const trackHeadingTitle = el('span', 'vmb-track-column-title');
  trackHeadingTitle.append(el('span', '', '曲目'), trackCount);
  trackHeading.append(el('span', 'vmb-col-index', '#'), trackHeadingTitle,
    el('span', 'vmb-col-src', '来源'), el('span', 'vmb-col-time', '时长'), el('span'));
  const scanNotice = el('div', 'vmb-notice');
  scanNotice.setAttribute('role', 'status');
  scanNotice.hidden = true;
  const tracksScroll = el('div', 'vmb-tracks-scroll');
  panel.append(tracksTop, scanNotice, trackHeading, tracksScroll);
  main.append(hero, panel);
  body.append(gamesPane, main);

  const nameDialog = el('dialog', 'vmb-name-dialog');
  const nameForm = el('form', 'vmb-name-form');
  const nameHeading = el('h2', '', '编辑曲名');
  nameHeading.id = 'vmb-name-title';
  nameDialog.setAttribute('aria-labelledby', nameHeading.id);
  const nameNote = el('p', 'vmb-name-note');
  const nameInput = el('input', 'vmb-input');
  nameInput.setAttribute('aria-label', '曲名');
  nameInput.maxLength = 180;
  const nameError = el('span', 'vmb-name-error');
  nameError.setAttribute('role', 'status');
  const nameActions = el('div', 'vmb-name-actions');
  const nameReset = button('vmb-btn', '恢复自动名称');
  const nameCancel = button('vmb-btn', '取消');
  const nameSave = button('vmb-btn vmb-btn-primary', '保存');
  nameSave.type = 'submit';
  nameActions.append(nameReset, nameCancel, nameSave);
  nameForm.append(nameHeading, nameNote, nameInput, nameError, nameActions);
  nameDialog.append(nameForm);
  let editingTrack = null;

  function playerBar(isMini) {
    const bar = el('section', 'vmb-player-bar' + (isMini ? ' vmb-mini-bar' : ''));
    bar.setAttribute('aria-label', isMini ? '迷你播放控制' : '播放控制');
    const info = el('div', 'vmb-now-info');
    const record = el('span', 'vmb-record');
    record.setAttribute('aria-hidden', 'true');
    const disc = el('span', 'vmb-record-disc');
    const art = createArtwork('vmb-record-label');
    disc.append(art.frame);
    record.append(disc);
    const textBox = el('div', 'vmb-now-text');
    const nowLabel = el('div', 'vmb-now-label');
    const nowTitle = el('div', 'vmb-now-title', '未选择曲目');
    const nowSub = el('div', 'vmb-now-sub');
    textBox.append(nowLabel, nowTitle, nowSub);
    info.append(record, textBox);

    const transport = el('div', 'vmb-transport');
    const keys = el('div', 'vmb-controls-btns');
    const modeBtn = iconButton('loopList', '列表循环');
    const prevBtn = iconButton('prev', '上一首');
    const playBtn = iconButton('play', '播放', 'vmb-icon-btn vmb-play-main');
    const nextBtn = iconButton('next', '下一首');
    keys.append(prevBtn, playBtn, nextBtn);

    const progress = el('div', 'vmb-progress-row');
    const curTime = el('span', '', '0:00');
    const seek = el('input', 'vmb-range');
    seek.type = 'range';
    seek.min = '0';
    seek.max = '1000';
    seek.value = '0';
    seek.setAttribute('aria-label', '播放进度');
    const totalTime = el('span', '', '—');
    progress.append(curTime, seek, totalTime);
    transport.append(keys, progress);

    const tools = el('div', 'vmb-player-tools');
    const muteBtn = iconButton('volume', '静音');
    const vol = el('input', 'vmb-range vmb-vol-range');
    vol.type = 'range';
    vol.min = '0';
    vol.max = '1';
    vol.step = '0.01';
    vol.setAttribute('aria-label', '音量');
    tools.append(modeBtn, muteBtn, vol);
    if (isMini) {
      const expandBtn = button('vmb-btn', '音乐盒');
      labelButton(expandBtn, '返回音乐盒');
      const stopBtn = iconButton('close', '停止播放并关闭迷你播放器');
      expandBtn.addEventListener('click', openMusicBox);
      stopBtn.addEventListener('click', stopPlayback);
      tools.append(expandBtn, stopBtn);
    }
    bar.append(info, transport, tools);

    modeBtn.addEventListener('click', cyclePlayMode);
    prevBtn.addEventListener('click', () => playAdjacent(-1));
    nextBtn.addEventListener('click', () => playAdjacent(1));
    playBtn.addEventListener('click', togglePlayPause);
    muteBtn.addEventListener('click', () => {
      audio.muted = !audio.muted;
      renderBars();
    });
    vol.addEventListener('input', () => {
      state.volume = Number(vol.value);
      audio.volume = state.volume;
      audio.muted = false;
      renderBars();
    });
    vol.addEventListener('change', () => savePrefs({ volume: state.volume }));
    seek.addEventListener('input', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
        setRangePct(seek, Number(seek.value) / 10);
      }
    });
    return { bar, art, nowTitle, nowSub, nowLabel, modeBtn, playBtn, prevBtn, nextBtn, seek, curTime, totalTime, muteBtn, vol };
  }

  const fullBar = playerBar(false);
  const miniBar = playerBar(true);
  const bars = [fullBar, miniBar];
  page.append(header, body, fullBar.bar, nameDialog, artDialog);

  const pointerLight = window.matchMedia('(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)');
  const pointerControls = '.vmb-game-item, .vmb-track-row, .vmb-btn, .vmb-icon-btn, .vmb-tab, .vmb-search, .vmb-duration-field, .vmb-hero-illustration';
  let litControl = null;
  let pointerFrame = 0;
  let pointerX, pointerY;

  function clearPointerLight() {
    if (pointerFrame) cancelAnimationFrame(pointerFrame);
    pointerFrame = 0;
    litControl?.classList.remove('vmb-pointer-lit');
    litControl = null;
  }

  function movePointerLight(event) {
    if (event.pointerType !== 'mouse' || !pointerLight.matches) return;
    const control = event.target.closest(pointerControls);
    if (control !== litControl) {
      clearPointerLight();
      if (!control || control.matches(':disabled, :has(input:disabled)')) return;
      litControl = control;
    }
    if (!litControl) return;
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      if (!litControl.isConnected) return;
      const rect = litControl.getBoundingClientRect();
      litControl.style.setProperty('--vmb-pointer-x', (pointerX - rect.left) + 'px');
      litControl.style.setProperty('--vmb-pointer-y', (pointerY - rect.top) + 'px');
      litControl.classList.add('vmb-pointer-lit');
    });
  }

  for (const surface of [page, miniBar.bar]) {
    surface.addEventListener('pointermove', movePointerLight, { passive: true });
    surface.addEventListener('pointerleave', clearPointerLight);
  }

  let displayTracks = [];
  const rowByTrack = new Map();
  let marker = null;
  let prefsRevision = 0;
  let pendingPrefs = Promise.resolve();
  let stateRequest = 0;
  let playRevision = 0;
  let disposed = false;

  function openMusicBox() {
    if (router.state.location.pathname !== pagePath) router.navigate({ to: pagePath });
  }

  function leaveMusicBox() {
    if (!state.open) return;
    clearPointerLight();
    if (document.activeElement === minDurInput) minDurInput.blur();
    if (nameDialog.open) nameDialog.close();
    if (artDialog.open) artDialog.close();
    state.open = false;
    navLink.removeAttribute('aria-current');
    page.remove();
    renderBars();
  }

  function gameById(id) { return state.games.find((g) => g.id === id); }
  function selectedGame() { return gameById(state.selectedGameId); }

  function effectiveKind(track) {
    return state.enableMinDurationFilter && track.Kind === 0 && track.DurationSeconds > 0 &&
      track.DurationSeconds < Math.round(state.minDurationMinutes * 600) / 10 ? 2 : track.Kind;
  }

  function queryText(s) { return String(s ?? '').normalize('NFKC').toLowerCase().trim(); }
  function trackTitle(t) { return state.trackTitles[t.Id] || t.Title || t.FileName || '未命名曲目'; }
  function hasDisplayable(g) { return g.tracks.some((t) => state.includeVoiceAndSe || effectiveKind(t) === 0); }
  function countBgm(g) { return g.tracks.filter((t) => effectiveKind(t) === 0).length; }

  function emptyState(label, text) {
    const empty = el('div', 'vmb-empty');
    empty.append(icon('music', 24), el('strong', '', label), el('span', '', text));
    return empty;
  }

  function renderStats() {
    if (state.scanningAll || state.scanProgress?.total > 0) {
      const p = state.scanProgress;
      setText(statsBadge, p?.total ? '扫描中 · ' + p.done + ' / ' + p.total : '正在扫描曲库…');
      statsBadge.title = p?.current || '';
    } else if (state.ready) {
      const total = state.games.reduce((sum, game) => sum + countBgm(game), 0);
      setText(statsBadge, state.games.filter(hasDisplayable).length + ' 部作品 · ' + total + ' 首 BGM');
      statsBadge.title = '';
    }
    scanAllBtn.disabled = !state.ready || state.scanningAll || state.scanProgress?.total > 0 ||
      !state.games.some((g) => g.hasLocalDir);
  }

  function renderGames(resetScroll = false) {
    const scroll = resetScroll ? 0 : gamesList.scrollTop;
    const focused = document.activeElement?.dataset.gameId;
    const q = queryText(state.gameQuery);
    const matches = state.games.filter((g) =>
      (!state.onlyWithMusic || hasDisplayable(g) || g.id === state.selectedGameId) &&
      (!q || queryText(g.name + ' ' + (g.originalName || '')).includes(q)));
    setText(gamesCount, matches.length);
    const list = document.createDocumentFragment();
    let restoreFocus;
    if (!matches.length) {
      list.append(emptyState(q ? '未找到作品' : '曲库暂无作品',
        q ? '试试游戏的原名或简称。' : '点击「扫描曲库」，也可以关闭作品筛选。'));
    }
    for (const g of matches) {
      const active = g.id === state.selectedGameId;
      const btn = button('vmb-game-item' + (active ? ' is-selected' : ''));
      btn.dataset.gameId = g.id;
      if (active) btn.setAttribute('aria-current', 'true');
      const art = createArtwork('vmb-game-thumb', true);
      setArtwork(art, g.id);
      const meta = el('span', 'vmb-game-meta');
      const name = el('span', 'vmb-game-name');
      setTitle(name, g.name);
      const sub = g.tracks.length ? countBgm(g) + ' 首 BGM'
        : (g.scannedAt ? '暂无音轨' : (g.hasLocalDir ? '待扫描' : '无本地目录'));
      meta.append(name, el('span', 'vmb-game-sub', sub));
      btn.append(art.frame, meta);
      if (focused === g.id) restoreFocus = btn;
      btn.addEventListener('click', () => {
        if (state.selectedGameId === g.id) return;
        state.selectedGameId = g.id;
        state.scanError = '';
        state.trackQuery = '';
        trackSearch.input.value = '';
        renderGames();
        renderTracks(true);
        renderBars();
      });
      list.append(btn);
    }
    gamesList.replaceChildren(list);
    gamesList.scrollTop = scroll;
    restoreFocus?.focus({ preventScroll: true });
  }

  function renderTracks(resetScroll = false) {
    const game = selectedGame();
    const q = queryText(state.trackQuery);
    const scroll = resetScroll ? 0 : tracksScroll.scrollTop;
    marker = null;
    rowByTrack.clear();

    for (const [id, tab] of tabBtns) {
      tab.classList.toggle('is-active', state.kind === id);
      tab.setAttribute('aria-pressed', String(state.kind === id));
    }
    if (heroArt.id !== (game?.id || '')) {
      if (artDialog.open) artDialog.close();
      illustrationBtn.hidden = true;
      if (game) illustration.src = coverUrl(game.id) + '&variant=wide';
      else illustration.removeAttribute('src');
      setArtwork(heroArt, game?.id || '');
    }
    setTitle(albumTitle, game?.name || '选一部作品');
    const original = game?.originalName && queryText(game.originalName) !== queryText(game.name) ? game.originalName : '';
    const albumFacts = game ? countBgm(game) + ' 首 BGM' : '从作品曲库进入它的配乐世界';
    setText(albumSub, original ? original + ' · ' + albumFacts : albumFacts);
    albumSub.title = albumSub.textContent;
    const isScanning = Boolean(game && state.scanningGameId === game.id);
    rescanBtn.disabled = !game?.hasLocalDir || Boolean(state.scanningGameId) || state.scanningAll;
    setText(rescanBtn.lastChild, isScanning ? '正在扫描…' : '重新扫描');
    openDirBtn.disabled = !game?.hasLocalDir;

    const notice = state.scanError || (game?.legacyCutoff
      ? '此作品使用旧版扫描结果。重新扫描一次即可找回先前排除的短音轨。' : '');
    setText(scanNotice, notice);
    scanNotice.hidden = !notice;
    displayTracks = game ? game.tracks.filter((t) =>
      (state.kind === 'all' || String(effectiveKind(t)) === state.kind) &&
      (!q || queryText([trackTitle(t), t.Title, t.Artist, t.FileName, t.EntryPath, t.ArchiveName, t.Container].join(' ')).includes(q))) : [];
    playAlbum.disabled = !displayTracks.length;
    setText(trackCount, displayTracks.length + ' 首');
    trackHeading.hidden = displayTracks.length === 0;
    const list = document.createDocumentFragment();
    if (!displayTracks.length) {
      if (!game) list.append(emptyState(state.ready ? '还没有选中作品' : '正在载入曲库',
        state.ready ? '在左侧挑一部作品，打开它的曲目。' : '正在读取已扫描的游戏配乐。'));
      else if (isScanning) list.append(emptyState('正在扫描音轨', '扫描完成后，曲目会出现在这里。'));
      else if (q) list.append(emptyState('没有匹配的曲目', '可按曲名、原文件编号或来源搜索。'));
      else if (game.tracks.length) list.append(emptyState('此分类暂无曲目', '可切换到「全部」，或调整最低时长。'));
      else list.append(emptyState('这个作品暂无音轨', game.hasLocalDir
        ? '点击「重新扫描」从游戏目录读取音乐。' : '该作品尚未绑定本地游戏目录。'));
    }
    displayTracks.forEach((track, idx) => {
      const row = el('div', 'vmb-track-row vmb-track-grid');
      const start = button('vmb-track-key');
      const number = el('span', 'vmb-track-index', String(idx + 1).padStart(2, '0'));
      const playingIcon = icon('equalizer', 15);
      playingIcon.classList.add('vmb-row-playing');
      const playIcon = icon('play', 16);
      playIcon.classList.add('vmb-row-play');
      start.append(number, playingIcon, playIcon);
      const info = button('vmb-track-info');
      const name = el('span', 'vmb-track-title');
      const title = trackTitle(track);
      setTitle(name, title);
      const stem = (track.FileName || '').replace(/\.[^.]+$/, '');
      const details = [track.Artist, queryText(stem) !== queryText(title) ? stem : ''].filter(Boolean);
      info.append(name);
      if (details.length) info.append(el('span', 'vmb-track-sub', details.join(' · ')));
      start.tabIndex = -1;
      labelButton(start, '播放 ' + title);
      const source = el('span', 'vmb-col-src vmb-track-source', track.ArchiveName || track.Container || '本地音频');
      source.title = [track.Container, track.EntryPath || track.FileName].filter(Boolean).join(' · ');
      const time = el('span', 'vmb-col-time', track.DurationSeconds > 0 ? formatTime(track.DurationSeconds) : '—');
      const edit = iconButton('edit', '编辑曲名：' + title, 'vmb-icon-btn vmb-edit');
      edit.addEventListener('click', () => openNameDialog(track));
      row.append(start, info, source, time, edit);
      row.addEventListener('click', (event) => {
        if (!edit.contains(event.target)) playTrack(game, track, displayTracks);
      });
      rowByTrack.set(track.Id, row);
      list.append(row);
    });
    tracksScroll.replaceChildren(list);
    tracksScroll.scrollTop = scroll;
    updatePlayingRow();
  }

  function updatePlayingRow() {
    if (marker) {
      marker.classList.remove('is-playing', 'is-loading');
      marker.removeAttribute('aria-current');
      marker = null;
    }
    if (state.selectedGameId !== state.playingGameId || !state.playingTrack) return;
    marker = rowByTrack.get(state.playingTrack.Id);
    if (!marker) return;
    marker.classList.add('is-playing');
    marker.setAttribute('aria-current', 'true');
    marker.classList.toggle('is-loading', Boolean(state.loadingTrackId));
  }

  function renderLibrary() {
    renderStats();
    renderGames();
    renderTracks();
  }

  function setRangePct(range, pct) {
    range.style.setProperty('--vmb-value', Math.min(100, Math.max(0, pct)) + '%');
  }

  function renderProgress() {
    const canSeek = Number.isFinite(audio.duration) && audio.duration > 0 && !state.loadingTrackId;
    const dur = canSeek ? audio.duration : state.playingTrack?.DurationSeconds || 0;
    const cur = canSeek && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const part = dur > 0 ? Math.min(1, cur / dur) : 0;
    for (const bar of bars) {
      setText(bar.curTime, formatTime(cur));
      setText(bar.totalTime, dur ? formatTime(dur) : '—');
      const value = String(Math.round(part * 1000));
      if (bar.seek.value !== value) bar.seek.value = value;
      setRangePct(bar.seek, part * 100);
      bar.seek.disabled = !canSeek;
    }
  }

  function renderBars() {
    const track = state.playingTrack;
    const playing = Boolean(track && !audio.paused && !audio.ended);
    const playingGame = gameById(state.playingGameId);
    const muted = audio.muted || state.volume === 0;
    const isLoading = Boolean(state.loadingTrackId);
    const mode = state.playMode === 'single' ? ['loopOne', '单曲循环']
      : state.playMode === 'shuffle' ? ['shuffle', '随机播放'] : ['loopList', '列表循环'];
    navLink.classList.toggle('is-playing', playing);
    miniBar.bar.classList.toggle('is-visible', state.showMiniPlayer && !state.open && Boolean(track));
    const coverGameId = track ? state.playingGameId : state.selectedGameId;
    for (const bar of bars) {
      setArtwork(bar.art, coverGameId);
      bar.bar.classList.toggle('is-playing', playing && !isLoading);
      setText(bar.nowLabel, isLoading ? '正在载入' : (playing ? '正在播放' : (track ? '已暂停' : '')));
      setTitle(bar.nowTitle, track ? trackTitle(track) : '未选择曲目');
      const subtitle = state.errorMsg || (track ? [track.Artist, playingGame?.name].filter(Boolean).join(' · ') : '选择一首曲目开始播放');
      setText(bar.nowSub, subtitle);
      bar.nowSub.title = subtitle;
      bar.nowSub.classList.toggle('is-error', Boolean(state.errorMsg));
      setButtonIcon(bar.playBtn, playing ? 'pause' : 'play', 22);
      labelButton(bar.playBtn, playing ? '暂停' : '播放');
      bar.playBtn.disabled = isLoading || (!track && !displayTracks.length);
      bar.prevBtn.disabled = !track || state.playlist.length < 2;
      bar.nextBtn.disabled = !track || state.playlist.length < 2;
      setButtonIcon(bar.modeBtn, mode[0]);
      labelButton(bar.modeBtn, '播放模式：' + mode[1]);
      setButtonIcon(bar.muteBtn, muted ? 'mute' : 'volume');
      labelButton(bar.muteBtn, audio.muted ? '取消静音' : '静音');
      bar.vol.value = String(audio.muted ? 0 : state.volume);
      setRangePct(bar.vol, Number(bar.vol.value) * 100);
    }
    renderProgress();
  }

  function savePrefs(patch) {
    prefsRevision++;
    pendingPrefs = pendingPrefs.then(() => ipc.invoke(channels.SAVE_PREFS, patch)).catch(() => {});
    return pendingPrefs;
  }

  function setMediaMetadata() {
    if (!('mediaSession' in navigator)) return;
    const track = state.playingTrack;
    const game = gameById(state.playingGameId);
    try {
      navigator.mediaSession.metadata = track ? new MediaMetadata({
        title: trackTitle(track), artist: track.Artist || game?.name || '',
        album: game?.name || '音乐盒', artwork: [{ src: coverUrl(state.playingGameId) }]
      }) : null;
    } catch {}
  }

  async function playTrack(game, track, list) {
    const revision = ++playRevision;
    state.errorMsg = '';
    state.loadingTrackId = track.Id;
    state.playingGameId = game.id;
    state.playingTrack = track;
    state.playlist = list;
    audio.pause();
    updatePlayingRow();
    renderBars();
    try {
      const { streamUrl } = await ipc.invoke(channels.PREPARE_TRACK, track);
      if (revision !== playRevision) return;
      audio.src = streamUrl;
      await audio.play();
      if (revision !== playRevision) return;
      setMediaMetadata();
      savePrefs({ lastGameId: game.id, lastTrackId: track.Id });
    } catch (err) {
      if (revision !== playRevision) return;
      audio.removeAttribute('src');
      audio.load();
      state.errorMsg = '播放失败：' + (err?.message || err);
    } finally {
      if (revision === playRevision) {
        state.loadingTrackId = '';
        updatePlayingRow();
        renderBars();
      }
    }
  }

  function stopPlayback() {
    playRevision++;
    state.loadingTrackId = '';
    state.playingTrack = null;
    state.playingGameId = '';
    state.playlist = [];
    state.errorMsg = '';
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    setMediaMetadata();
    updatePlayingRow();
    renderBars();
  }

  function togglePlayPause() {
    if (state.loadingTrackId) return;
    const track = state.playingTrack;
    const game = track ? gameById(state.playingGameId) : selectedGame();
    if (!game) return;
    if (!track && displayTracks.length) playTrack(game, displayTracks[0], displayTracks);
    else if (track && !audio.hasAttribute('src')) playTrack(game, track, state.playlist);
    else if (track && audio.paused) audio.play().catch(() => {});
    else if (track) audio.pause();
  }

  function playAdjacent(delta) {
    const game = gameById(state.playingGameId);
    const list = state.playlist;
    if (!game || !list.length) return;
    const current = list.findIndex((t) => t.Id === state.playingTrack?.Id);
    let idx = (current + delta + list.length) % list.length;
    if (state.playMode === 'shuffle' && list.length > 1) {
      const roll = Math.floor(Math.random() * (list.length - 1));
      idx = roll >= current ? roll + 1 : roll;
      if (idx >= list.length) idx = 0;
    }
    playTrack(game, list[idx], list);
  }

  function cyclePlayMode() {
    const modes = ['list', 'single', 'shuffle'];
    state.playMode = modes[(modes.indexOf(state.playMode) + 1) % modes.length];
    savePrefs({ playMode: state.playMode });
    renderBars();
  }

  function applySnapshot(snap, requestedPrefsRevision) {
    if (!snap || !Array.isArray(snap.games) || disposed) return;
    state.games = snap.games;
    state.ready = true;
    if (snap.prefs && requestedPrefsRevision === prefsRevision) {
      const prefs = snap.prefs;
      state.showMiniPlayer = prefs.showMiniPlayer ?? true;
      state.includeVoiceAndSe = Boolean(prefs.includeVoiceAndSe);
      state.enableMinDurationFilter = Boolean(prefs.enableMinDurationFilter);
      state.minDurationMinutes = parseMinMinutes(prefs.minDurationMinutes) ?? 1;
      state.trackTitles = prefs.trackTitles || {};
      state.volume = typeof prefs.volume === 'number' && Number.isFinite(prefs.volume)
        ? Math.min(1, Math.max(0, prefs.volume)) : 0.75;
      audio.volume = state.volume;
      state.playMode = ['single', 'shuffle'].includes(prefs.playMode) ? prefs.playMode : 'list';
      if (document.activeElement !== minDurInput) syncDurationField();
    }
    if (!selectedGame()) {
      state.selectedGameId = (gameById(snap.prefs?.lastGameId) || state.games.find(hasDisplayable) || state.games[0])?.id || '';
    }
    if (state.open) renderLibrary();
    renderBars();
  }

  function refreshSnapshot() {
    const request = ++stateRequest;
    const prefs = prefsRevision;
    pendingPrefs.then(() => ipc.invoke(channels.STATE)).then((snap) => {
      if (request === stateRequest) applySnapshot(snap, prefs);
    }).catch(() => {
      if (!state.ready) {
        setText(statsBadge, '曲库载入失败');
        state.scanError = '暂时无法读取曲库。请切换页面后重新打开音乐盒。';
        if (state.open) renderTracks();
      }
    });
  }

  function updateDurationHint(minutes, invalid = false) {
    minDurInput.setAttribute('aria-invalid', String(invalid));
    durationHint.classList.toggle('is-error', invalid);
    const seconds = Math.round(minutes * 600) / 10;
    setText(durationHint, invalid ? '请输入 0 到 60 分钟' :
      (state.enableMinDurationFilter && seconds > 0 ? 'BGM 时长至少 ' + (seconds < 60 ? seconds + ' 秒' : formatTime(seconds)) :
        '0 不限 · 0.5 分钟 = 30 秒'));
  }

  function syncDurationField() {
    minDurCb.checked = state.enableMinDurationFilter;
    minDurInput.disabled = !state.enableMinDurationFilter;
    minDurInput.value = String(state.minDurationMinutes);
    updateDurationHint(state.minDurationMinutes);
  }

  function commitDuration() {
    if (minDurInput.disabled) return;
    const draft = minDurInput.value.trim();
    const next = parseMinMinutes(draft);
    if (next === null) {
      if (draft) updateDurationHint(null, true);
      else syncDurationField();
      return;
    }
    if (next !== state.minDurationMinutes) {
      state.minDurationMinutes = next;
      savePrefs({ minDurationMinutes: next });
      renderLibrary();
      renderBars();
    }
    syncDurationField();
  }

  function openNameDialog(track) {
    editingTrack = track;
    const source = { gallery: '游戏鉴赏页', tag: '音频标签', opening: '游戏片头' }[track.TitleSource] || '原文件名';
    setText(nameNote, source + '：' + (track.Title || track.FileName) +
      (track.FileName && track.Title !== track.FileName ? ' · ' + track.FileName : ''));
    nameInput.value = trackTitle(track);
    nameReset.disabled = !state.trackTitles[track.Id];
    setText(nameError, '');
    nameDialog.showModal();
    nameInput.select();
  }

  async function updateTrackName(title) {
    if (!editingTrack) return;
    const track = editingTrack;
    const next = title.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    nameSave.disabled = nameReset.disabled = true;
    try {
      await ipc.invoke(channels.SET_TRACK_TITLE, track.Id, next);
      if (disposed) return;
      prefsRevision++;
      if (next) state.trackTitles[track.Id] = next;
      else delete state.trackTitles[track.Id];
      nameDialog.close();
      renderTracks();
      renderBars();
      if (state.playingTrack?.Id === track.Id) setMediaMetadata();
      rowByTrack.get(track.Id)?.querySelector('.vmb-edit')?.focus({ preventScroll: true });
    } catch {
      setText(nameError, '曲名未保存，请重试。');
    } finally {
      nameSave.disabled = false;
      nameReset.disabled = !state.trackTitles[track.Id];
    }
  }

  nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!nameSave.disabled) updateTrackName(nameInput.value);
  });
  nameReset.addEventListener('click', () => updateTrackName(''));
  nameCancel.addEventListener('click', () => nameDialog.close());
  nameDialog.addEventListener('close', () => { editingTrack = null; });

  gameSearch.input.addEventListener('input', () => {
    state.gameQuery = gameSearch.input.value;
    renderGames(true);
  });
  onlyMusicCb.addEventListener('change', () => {
    state.onlyWithMusic = onlyMusicCb.checked;
    renderGames(true);
  });
  minDurCb.addEventListener('change', () => {
    state.enableMinDurationFilter = minDurCb.checked;
    syncDurationField();
    savePrefs({ enableMinDurationFilter: state.enableMinDurationFilter });
    renderLibrary();
    renderBars();
  });
  minDurInput.addEventListener('input', () => updateDurationHint(parseMinMinutes(minDurInput.value)));
  minDurInput.addEventListener('blur', commitDuration);
  minDurInput.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') syncDurationField();
      minDurInput.blur();
    }
  });

  trackSearch.input.addEventListener('input', () => {
    state.trackQuery = trackSearch.input.value;
    renderTracks(true);
    renderBars();
  });
  playAlbum.addEventListener('click', () => {
    const game = selectedGame();
    if (game && displayTracks.length) playTrack(game, displayTracks[0], displayTracks);
  });
  rescanBtn.addEventListener('click', async () => {
    const game = selectedGame();
    if (!game || state.scanningGameId) return;
    state.scanningGameId = game.id;
    state.scanError = '';
    renderTracks();
    try {
      const res = await ipc.invoke(channels.SCAN_GAME, game.id);
      const updated = gameById(game.id);
      if (updated && Array.isArray(res?.Tracks)) {
        updated.tracks = res.Tracks;
        updated.scannedAt = res.ScannedAt;
        updated.legacyCutoff = false;
      }
    } catch (err) {
      if (state.selectedGameId === game.id) state.scanError = '扫描失败：' + (err?.message || err);
    } finally {
      state.scanningGameId = '';
      if (state.open) renderLibrary();
      renderBars();
    }
  });
  openDirBtn.addEventListener('click', () => {
    const game = selectedGame();
    if (game?.rootDir) ipc.invoke(channels.OPEN_FOLDER, game.rootDir).catch(() => {});
  });
  scanAllBtn.addEventListener('click', async () => {
    state.scanningAll = true;
    state.scanError = '';
    renderStats();
    renderTracks();
    try {
      const prefs = prefsRevision;
      applySnapshot(await ipc.invoke(channels.SCAN_ALL), prefs);
    } catch (err) {
      state.scanError = '曲库扫描失败：' + (err?.message || err);
    } finally {
      state.scanningAll = false;
      state.scanProgress = null;
      if (state.open) renderLibrary();
      renderBars();
    }
  });

  const offProgress = ipc.on(channels.PROGRESS, (_e, data) => {
    state.scanProgress = data;
    if (state.open) renderStats();
  });

  audio.addEventListener('timeupdate', renderProgress);
  audio.addEventListener('loadedmetadata', renderProgress);
  audio.addEventListener('play', renderBars);
  audio.addEventListener('pause', renderBars);
  audio.addEventListener('ended', () => {
    if (state.playMode === 'single') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else playAdjacent(1);
  });
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', () => { if (audio.paused) togglePlayPause(); });
      navigator.mediaSession.setActionHandler('pause', () => audio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => playAdjacent(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playAdjacent(1));
    } catch {}
  }

  // Vnite 4.x renders an Outlet below the titlebar. Register a child of the
  // root route and mount our DOM in that layout while its outlet is empty.
  const route = new Route({ getParentRoute: () => rootRoute, path: pagePath, component: () => null });
  rootRoute.addChildren([...rootRoute.children, route]);
  router.buildRouteTree();

  function syncAppLayout() {
    const titlebar = appRoot.querySelector('[data-titlebar="true"]');
    const outlet = titlebar?.nextElementSibling;
    const navGroup = titlebar?.parentElement?.previousElementSibling?.firstElementChild;
    if (!outlet || !navGroup?.querySelector('a[href$="#/plugin"]')) return false;

    if (navLink.parentElement !== navGroup) navGroup.append(navLink);
    if (miniBar.bar.previousElementSibling !== outlet) outlet.after(miniBar.bar);
    if (router.state.matches.some((match) => match.routeId === route.id)) {
      if (page.parentElement !== outlet) outlet.append(page);
      if (!state.open) {
        state.open = true;
        navLink.setAttribute('aria-current', 'page');
        if (state.ready) renderLibrary();
        refreshSnapshot();
        renderBars();
      }
    } else leaveMusicBox();
    return true;
  }

  const offNavigate = router.subscribe('onBeforeNavigate', ({ toLocation }) => {
    if (toLocation.pathname !== pagePath) leaveMusicBox();
  });
  const offResolved = router.subscribe('onResolved', syncAppLayout);
  let mountObserver;
  if (!syncAppLayout()) {
    mountObserver = new MutationObserver(() => {
      if (syncAppLayout()) mountObserver.disconnect();
    });
    mountObserver.observe(appRoot, { childList: true, subtree: true });
  }
  renderStats();
  renderTracks(true);
  renderBars();

  let disposal;
  window[instanceKey] = () => disposal ??= (async () => {
    disposed = true;
    clearPointerLight();
    mountObserver?.disconnect();
    offNavigate();
    offResolved();
    if (typeof offProgress === 'function') offProgress();
    else ipc.removeAllListeners?.(channels.PROGRESS);
    stopPlayback();
    if ('mediaSession' in navigator) {
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack']) {
        try { navigator.mediaSession.setActionHandler(action, null); } catch {}
      }
    }
    if (nameDialog.open) nameDialog.close();
    if (artDialog.open) artDialog.close();
    navLink.remove();
    page.remove();
    miniBar.bar.remove();
    styleEl.remove();
    try {
      if (router.state.location.pathname === pagePath) {
        await router.navigate({ to: '/library/home', replace: true });
      }
      await router.latestLoadPromise;
      router.clearCache({ filter: (match) => match.routeId === route.id });
      rootRoute.addChildren(rootRoute.children.filter((child) => child !== route));
      router.buildRouteTree();
    } finally {
      delete window[instanceKey];
    }
  })();

  if (router.state.location.pathname === pagePath) await router.load();
}
