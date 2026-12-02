(function() {
  'use strict';

  const API_BASE = 'http://127.0.0.1:8910';
  const RELAY_BASE = 'http://127.0.0.1:8787';

  // Token efimero que el servidor incrusta en index.html (ver server.js).
  // Autoriza los endpoints que cambian estado y las llamadas al relay.
  const LOCAL_TOKEN = (document.querySelector('meta[name="xuper-token"]') || {}).content || '';

  // Escapa cualquier valor antes de interpolarlo en HTML. El catalogo viene de
  // un servicio remoto: sin esto un titulo con marcado ejecutaria codigo.
  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  let catalog = {
    featured: [],
    movies: [],
    series: [],
    anime: [],
    kids: []
  };

  let liveCategories = [];
  let liveChannels = [];
  let categoryChannelsCache = {};
  let currentLiveCategoryIndex = 0;
  let currentLiveChannelIndex = -1;
  let radioStations = [];

  let currentItem = null;
  let currentEpisode = null;
  let currentStream = null;
  let selectedAudioTrack = 0;
  let currentDuration = 0;
  let currentSeekOffset = 0;
  let isRelayStream = false;
  let pendingResumeTime = 0;
  let isDraggingSeekbar = false;
  let liveChannelRenderIndex = 0;
  let activeDisplayChannels = [];
  let isLiveMode = false;
  let isSeeking = false;
  let isAdvancingEpisode = false;
  let nextEpCountdownTimer = null;
  let hideControlsTimer = null;
  let billboardTimer = null;
  let currentBillboardIdx = 0;
  let hlsInstance = null;
  let lastSaveWatchTime = 0;

  // Subtítulos
  let parsedSubtitles = [];
  let activeSubtitleLang = 'off';

  // DOM Elements
  const navItems = {
    home: document.getElementById('nav-item-home'),
    movies: document.getElementById('nav-item-movies'),
    series: document.getElementById('nav-item-series'),
    live: document.getElementById('nav-item-live'),
    radio: document.getElementById('nav-item-radio'),
    anime: document.getElementById('nav-item-anime'),
    kids: document.getElementById('nav-item-kids'),
    filter: document.getElementById('nav-item-filter')
  };

  const allCatalogMap = new Map();

  const vodContainer = document.getElementById('nf-vod-container');
  const sectionLive = document.getElementById('nf-section-live');
  const sectionRadio = document.getElementById('nf-section-radio');

  const billboard = document.getElementById('nf-billboard');
  const billboardTitle = document.getElementById('nf-bb-title');
  const billboardDesc = document.getElementById('nf-bb-desc');
  const billboardScore = document.getElementById('nf-bb-score');
  const billboardYear = document.getElementById('nf-bb-year');
  const billboardGenres = document.getElementById('nf-bb-genres');
  const btnBillboardPlay = document.getElementById('nf-btn-bb-play');
  const btnBillboardInfo = document.getElementById('nf-btn-bb-info');

  const rowsContainer = document.getElementById('nf-rows-container');
  const searchInput = document.getElementById('nf-search-input');
  const searchResultsModal = document.getElementById('nf-search-results');

  // Search & Filter Overlay
  const searchOverlay = document.getElementById('nf-search-overlay');
  const searchInputMain = document.getElementById('nf-search-input-main');
  const searchClearBtn = document.getElementById('nf-search-clear-btn');
  const searchCloseBtn = document.getElementById('nf-search-close-btn');
  const searchGrid = document.getElementById('nf-search-grid');
  const searchCount = document.getElementById('nf-search-count');

  // Modal Detail
  const modalBackdrop = document.getElementById('nf-modal-backdrop');
  const modalHero = document.getElementById('nf-modal-hero');
  const modalTitle = document.getElementById('nf-modal-title');
  const modalScore = document.getElementById('nf-modal-score');
  const modalYear = document.getElementById('nf-modal-year');
  const modalDuration = document.getElementById('nf-modal-duration');
  const modalSynopsis = document.getElementById('nf-modal-synopsis');
  const modalDirector = document.getElementById('nf-modal-director');
  const modalActors = document.getElementById('nf-modal-actors');
  const modalGenres = document.getElementById('nf-modal-genres');
  const btnModalPlay = document.getElementById('nf-btn-modal-play');
  const btnModalFav = document.getElementById('nf-btn-modal-fav');
  const seasonSelect = document.getElementById('nf-season-select');
  const episodesSection = document.getElementById('nf-episodes-section');
  const episodesList = document.getElementById('nf-episodes-list');

  // Player Elements
  const playerView = document.getElementById('nf-player-view');
  const videoElem = document.getElementById('nf-video');
  const playerControls = document.getElementById('nf-player-controls');
  const playerTitle = document.getElementById('nf-player-title');
  const playerSpinner = document.getElementById('nf-player-spinner');
  const playerLiveBadge = document.getElementById('nf-player-live-badge');
  const subtitlesOverlay = document.getElementById('nf-subtitles-overlay');
  const subtitlesText = document.getElementById('nf-subtitles-text');

  // Channel Drawer
  const liveDrawer = document.getElementById('nf-live-drawer');
  const liveDrawerList = document.getElementById('nf-live-drawer-list');
  const liveDrawerClose = document.getElementById('nf-live-drawer-close');

  const btnPlayPause = document.getElementById('nf-btn-playpause');
  const btnBack5m = document.getElementById('nf-btn-back5m');
  const btnFwd5m = document.getElementById('nf-btn-fwd5m');
  const btnBack10 = document.getElementById('nf-btn-back10');
  const btnFwd10 = document.getElementById('nf-btn-fwd10');
  const btnNextEp = document.getElementById('nf-btn-nextep');
  const btnPrevCh = document.getElementById('nf-btn-prev-ch');
  const btnNextCh = document.getElementById('nf-btn-next-ch');
  const btnOptions = document.getElementById('nf-btn-options');
  const btnPip = document.getElementById('nf-btn-pip');
  const btnFullscreen = document.getElementById('nf-btn-fullscreen');
  const btnClosePlayer = document.getElementById('nf-btn-close-player');

  const seekbarWrapper = document.getElementById('nf-seekbar-wrapper');
  const seekbarProgress = document.getElementById('nf-seekbar-progress');
  const seekbarThumb = document.getElementById('nf-seekbar-thumb');
  const seekbarTooltip = document.getElementById('nf-seekbar-tooltip');
  const timeCurrent = document.getElementById('nf-time-current');
  const timeTotal = document.getElementById('nf-time-total');

  const jumpWidget = document.getElementById('nf-jump-widget');
  const inputJumpMin = document.getElementById('nf-input-jump-min');
  const btnJumpGo = document.getElementById('nf-btn-jump-go');

  // Options Modal
  const optionsBackdrop = document.getElementById('nf-options-backdrop');
  const optionsClose = document.getElementById('nf-options-close');
  const optAudioList = document.getElementById('nf-opt-audio-list');
  const optSubsList = document.getElementById('nf-opt-subs-list');
  const optSpeedList = document.getElementById('nf-opt-speed-list');
  const optFitList = document.getElementById('nf-opt-fit-list');

  // Radio Elements
  const liveCategoriesContainer = document.getElementById('nf-live-categories');
  const channelsGrid = document.getElementById('nf-channels-grid');
  const liveSearchInput = document.getElementById('nf-live-search');

  const radioGrid = document.getElementById('nf-radio-grid');
  const radioSearchInput = document.getElementById('nf-radio-search');
  const radioBar = document.getElementById('nf-radio-bar');
  const radioAudio = document.getElementById('nf-radio-audio');
  const radioBarLogo = document.getElementById('nf-radio-bar-logo');
  const radioBarName = document.getElementById('nf-radio-bar-name');
  const radioPlayPause = document.getElementById('nf-radio-playpause');
  const radioVolWrapper = document.getElementById('nf-radio-vol-wrapper');
  const radioVolProgress = document.getElementById('nf-radio-vol-progress');
  const radioVolThumb = document.getElementById('nf-radio-vol-thumb');
  const radioVolTooltip = document.getElementById('nf-radio-vol-tooltip');
  const radioClose = document.getElementById('nf-radio-close');
  let lastFocusedRadioCard = null;

  function formatTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = n => (n < 10 ? '0' + n : '' + n);
    return (h > 0 ? pad(h) + ':' : '') + pad(m) + ':' + pad(s);
  }

  function parseDurationToSec(durStr) {
    if (!durStr) return 0;
    if (typeof durStr === 'number') return durStr;
    const parts = String(durStr).trim().split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    const n = parseFloat(durStr);
    return isNaN(n) ? 0 : n;
  }

  function callLuna(method, params) {
    return new Promise((resolve) => {
      if (!window.webOS || !window.webOS.service) return resolve(null);
      try {
        window.webOS.service.request('luna://com.webosflux.xuptertv.fidelity.service', {
          method: method,
          parameters: params || {},
          onSuccess: (res) => resolve(res),
          onFailure: (err) => {
            console.warn('[Luna Fallback Error]', method, err);
            resolve(null);
          }
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function fetchJson(endpoint) {
    // 1. Intento HTTP directo a 127.0.0.1:8910 (con tope: una peticion colgada
    //    no debe dejar la interfaz en "Conectando..." para siempre).
    //    El portal rechaza peticiones de forma intermitente (portal200001): el
    //    servidor ya reintenta y responde 503 + Retry-After, y aqui se insiste
    //    un par de veces mas antes de dar el catalogo por perdido.
    const ATTEMPTS = 3;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      let transient = false;
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 20000) : null;
        let res;
        try {
          res = await fetch(API_BASE + endpoint, ctrl ? { signal: ctrl.signal } : undefined);
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (res.ok) {
          return await res.json();
        }
        // 503/502 = el portal no acepta conexiones ahora mismo: vale reintentar.
        transient = res.status === 503 || res.status === 502 || res.status === 504;
      } catch (e) {
        transient = true; // red caida o abortado: tambien se reintenta
      }
      if (!transient || attempt === ATTEMPTS) break;
      await new Promise(r => setTimeout(r, 700 * attempt));
    }

    // 2. Fallback a Luna Service para webOS
    if (window.webOS && window.webOS.service) {
      try {
        const u = new URL('http://127.0.0.1' + endpoint);
        const path = u.pathname.replace(/^\//, '');
        const params = {};
        u.searchParams.forEach((v, k) => { params[k] = v; });

        if (path === 'radios' || endpoint.indexOf('radios.json') !== -1) {
          try {
            const lr = await fetch('data/radios.json');
            if (lr.ok) return { returnValue: true, stations: await lr.json() };
          } catch (_) {}
          return await callLuna('fetchM3u', { url: 'https://raw.githubusercontent.com/AlonDrilich/radio-playlists/main/countries/pe.m3u' });
        }

        return await callLuna(path, params);
      } catch (lunaErr) {
        console.warn('Luna dispatch error:', lunaErr);
      }
    }

    return null;
  }

  // APAGAR RADIO SI SE INICIA VIDEO O TV
  function stopRadioIfActive() {
    if (radioAudio && !radioAudio.paused) {
      radioAudio.pause();
      radioAudio.src = '';
    }
    if (radioBar) {
      radioBar.style.display = 'none';
    }
  }

  // ========================================================
  // RECIÉN VISTO / CONTINUAR VIENDO (LOCALSTORAGE)
  // ========================================================
  function saveRecentWatch(item, episode, curTime, totalDur) {
    if (!item || curTime < 10) return;
    try {
      const list = JSON.parse(localStorage.getItem('nf_recent_watches') || '[]');
      const itemId = item.id;
      const idx = list.findIndex(x => x.id === itemId);

      const entry = {
        id: itemId,
        title: item.title || item.name || '',
        category: item.category || '',
        kind: item.kind || 'película',
        poster: item.poster || item.backdrop || item.landscape || 'images/icon.png',
        backdrop: item.backdrop || item.poster || 'images/icon.png',
        curTime: Math.floor(curTime),
        duration: Math.floor(totalDur || currentDuration || 1480),
        savedTime: Math.floor(curTime),
        episode: episode ? { id: episode.id, number: episode.number, title: episode.title || episode.name } : null,
        timestamp: Date.now()
      };

      if (idx >= 0) list.splice(idx, 1);
      list.unshift(entry);
      if (list.length > 25) list.pop();
      localStorage.setItem('nf_recent_watches', JSON.stringify(list));
    } catch (e) {}
  }

  function getRecentWatches() {
    try {
      return JSON.parse(localStorage.getItem('nf_recent_watches') || '[]');
    } catch (e) {
      return [];
    }
  }

  // ========================================================
  // NAVEGACIÓN ENTRE SECCIONES
  // ========================================================
  let currentSection = 'home';

  function setSection(sectionName) {
    currentSection = sectionName;

    // El carrusel del home solo debe latir mientras el home esta visible.
    if (billboardTimer && sectionName !== 'home') {
      clearInterval(billboardTimer);
      billboardTimer = null;
    }

    Object.values(navItems).forEach(btn => btn && btn.classList.remove('active'));

    if (sectionName === 'live') {
      navItems.live.classList.add('active');
      vodContainer.style.display = 'none';
      sectionRadio.style.display = 'none';
      sectionLive.style.display = 'block';
      loadLiveTV();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (sectionName === 'radio') {
      navItems.radio.classList.add('active');
      vodContainer.style.display = 'none';
      sectionLive.style.display = 'none';
      sectionRadio.style.display = 'block';
      loadRadios();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      vodContainer.style.display = 'block';
      sectionLive.style.display = 'none';
      sectionRadio.style.display = 'none';

      if (navItems[sectionName]) {
        navItems[sectionName].classList.add('active');
      }

      let pool = catalog.featured;
      if (sectionName === 'movies' && catalog.movies.length) pool = catalog.movies;
      else if (sectionName === 'series' && catalog.series.length) pool = catalog.series;
      else if (sectionName === 'anime' && catalog.anime.length) pool = catalog.anime;
      else if (sectionName === 'kids' && catalog.kids.length) pool = catalog.kids;

      setupBillboard(pool);
      renderRails();

      window.scrollTo({ top: 0, behavior: 'smooth' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }

  function scrollToRow(titleMatch) {
    const rows = document.querySelectorAll('.nf-row');
    for (const r of rows) {
      if (r.textContent.includes(titleMatch)) {
        r.scrollIntoView({ behavior: 'smooth', block: 'center' });
        break;
      }
    }
  }

  Object.keys(navItems).forEach(key => {
    const el = navItems[key];
    if (el) {
      el.setAttribute('tabindex', '0');
      el.classList.add('nf-focusable');
      el.addEventListener('focus', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  });

  navItems.home.onclick = () => setSection('home');
  navItems.movies.onclick = () => setSection('movies');
  navItems.series.onclick = () => setSection('series');
  navItems.live.onclick = () => setSection('live');
  navItems.radio.onclick = () => setSection('radio');
  navItems.anime.onclick = () => setSection('anime');
  navItems.kids.onclick = () => setSection('kids');
  if (navItems.filter) navItems.filter.onclick = () => openSearchOverlay();

  const navLogo = document.getElementById('nf-nav-logo');
  if (navLogo) {
    navLogo.onclick = (e) => {
      e.preventDefault();
      setSection('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    navLogo.addEventListener('focus', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  const searchBoxTop = document.getElementById('nf-search-box');
  if (searchBoxTop) {
    searchBoxTop.onclick = () => openSearchOverlay();
  }
  if (searchInput) {
    searchInput.onclick = (e) => {
      e.preventDefault();
      openSearchOverlay();
    };
    searchInput.onfocus = () => {
      openSearchOverlay();
    };
  }

  // ========================================================
  // CARGA DE CATÁLOGO VOD
  // ========================================================
  const CATALOG_ROOTS = ['featured', 'movies', 'series', 'anime', 'kids'];
  let catalogRetries = 0;

  async function loadCatalog() {
    let servedStale = false;
    const results = await Promise.all(CATALOG_ROOTS.map(async r => {
      const data = await fetchJson('/home?root=' + r);
      if (data && data.items && data.items.length) {
        if (data.stale) servedStale = true;
        catalog[r] = data.items;
        data.items.forEach(it => {
          if (it && it.id) allCatalogMap.set(it.id, it);
        });
        return true;
      }
      return false;
    }));

    if (results.some(Boolean)) {
      catalogRetries = 0;
      setupBillboard();
      renderRails();
      // Catalogo servido desde cache = el portal no respondio: se vuelve a pedir
      // en segundo plano hasta recuperar el catalogo real, sin tocar la pantalla.
      if (servedStale) setTimeout(loadCatalog, 30000);
      return;
    }

    showConnectionProblem();
  }

  // Si el servidor local aun no responde, se avisa y se reintenta solo: antes la
  // interfaz se quedaba clavada en "Conectando con el servidor..." sin explicacion.
  function showConnectionProblem() {
    catalogRetries++;
    if (!rowsContainer) return;
    rowsContainer.innerHTML = '';
    const box = document.createElement('div');
    box.style.cssText = 'text-align:center;padding:60px 20px;color:#a3a3a3;font-size:18px;line-height:1.8;';
    box.innerHTML = 'No se pudo cargar el catálogo de XuperTV.<br>' +
      '<span style="font-size:14px;color:#737373;">Reintentando automáticamente (intento ' +
      catalogRetries + ')...</span>';
    rowsContainer.appendChild(box);

    // Distingue "el servidor local no esta" de "el portal no acepta conexiones":
    // el segundo caso se arregla solo en unos segundos y no hay que tocar nada.
    fetch(API_BASE + '/ping').then(r => r.ok ? r.json() : null).then(info => {
      if (!info || !info.returnValue || !box.isConnected) return;
      box.innerHTML = 'El portal de XuperTV no está aceptando conexiones ahora mismo.<br>' +
        '<span style="font-size:14px;color:#737373;">El servidor local está bien; ' +
        'suele volver solo. Reintentando (intento ' + catalogRetries + ')...</span>';
    }).catch(() => {});

    // Reintento indefinido con espera creciente: si el portal vuelve a las dos
    // horas, la app se recupera sola sin reiniciar nada.
    setTimeout(loadCatalog, Math.min(3000 * Math.min(catalogRetries, 5), 15000));
  }

  function setupBillboard(customItems) {
    let items = customItems;
    if (!items || !items.length) {
      items = catalog.featured.length ? catalog.featured : catalog.movies;
    }
    if (!items || !items.length) return;

    btnBillboardPlay.setAttribute('tabindex', '0');
    btnBillboardInfo.setAttribute('tabindex', '0');
    btnBillboardPlay.classList.add('nf-focusable');
    btnBillboardInfo.classList.add('nf-focusable');
    btnBillboardPlay.addEventListener('focus', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    btnBillboardInfo.addEventListener('focus', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    function showItem(idx) {
      currentBillboardIdx = idx % items.length;
      const item = items[currentBillboardIdx];
      if (!item) return;

      const bg = item.backdrop || item.landscape || item.poster || '';
      if (bg) billboard.style.backgroundImage = `url("${bg}")`;

      billboardTitle.textContent = item.title || item.name || '';
      billboardDesc.textContent = item.synopsis || item.description || '';
      billboardScore.textContent = '★ ' + (item.score || '8.8');
      billboardYear.textContent = item.year || '2026';
      billboardGenres.textContent = (item.genres && item.genres.join(' • ')) || item.category || '';

      btnBillboardPlay.onclick = () => openPlayer(item);
      btnBillboardInfo.onclick = () => openDetailModal(item);
    }

    showItem(0);
    if (billboardTimer) clearInterval(billboardTimer);
    billboardTimer = setInterval(() => {
      if (playerView.style.display !== 'block' && modalBackdrop.style.display !== 'flex') {
        showItem(currentBillboardIdx + 1);
      }
    }, 7000);
  }

  function createCard(item, isRecent) {
    if (item && item.id) allCatalogMap.set(item.id, item);
    const card = document.createElement('div');
    card.className = 'nf-card nf-focusable';
    card.setAttribute('tabindex', '0');
    const poster = item.poster || item.landscape || item.backdrop || 'images/icon.png';

    let progressHtml = '';
    if (isRecent && item.duration > 0) {
      const pct = Math.min(100, Math.max(5, (item.curTime / item.duration) * 100));
      progressHtml = `
        <div class="nf-card-progress-bar">
          <div class="nf-card-progress-fill" style="width: ${pct}%"></div>
        </div>
      `;
    }

    const subInfo = (isRecent && item.episode)
      ? `Capítulo ${item.episode.number || ''}`
      : (item.year || '');

    card.innerHTML = `
      <img src="${esc(poster)}" alt="" onerror="this.onerror=null; this.src='images/icon.png';" loading="lazy">
      <div class="nf-card-overlay">
        <div class="nf-card-title">${esc(item.title || item.name || 'Sin título')}</div>
        <div class="nf-card-meta">
          <span class="nf-score">★ ${esc(item.score || '8.5')}</span>
          <span>${esc(subInfo)}</span>
        </div>
      </div>
      ${progressHtml}
    `;

    card.addEventListener('click', () => {
      if (isRecent) {
        // Reanudar directamente donde se quedó
        openPlayer(item, item.episode, item.savedTime);
      } else {
        openDetailModal(item);
      }
    });

    return card;
  }

  function renderRails() {
    rowsContainer.innerHTML = '';

    const recents = getRecentWatches();
    const sections = [];

    // Fila 1: Continuar Viendo / Recién Visto
    if (recents && recents.length) {
      sections.push({ title: '🕒 Continuar Viendo / Recién Visto', items: recents, isRecent: true });
    }

    sections.push(
      { title: '🔥 Tendencias en Xuper TV NF', items: catalog.featured },
      { title: '🎬 Películas Recientes', items: catalog.movies },
      { title: '📺 Series Populares', items: catalog.series },
      { title: '🎌 Anime y Animación', items: catalog.anime },
      { title: '👶 Zona Kids & Familiar', items: catalog.kids }
    );

    sections.forEach(sec => {
      if (!sec.items || !sec.items.length) return;
      const row = document.createElement('div');
      row.className = 'nf-row';

      const title = document.createElement('div');
      title.className = 'nf-row-title';
      title.textContent = sec.title;
      row.appendChild(title);

      const sliderContainer = document.createElement('div');
      sliderContainer.className = 'nf-slider-container';

      const slider = document.createElement('div');
      slider.className = 'nf-slider';
      sec.items.slice(0, 40).forEach(item => slider.appendChild(createCard(item, !!sec.isRecent)));

      const btnLeft = document.createElement('button');
      btnLeft.className = 'nf-slide-arrow left nf-focusable';
      btnLeft.setAttribute('tabindex', '-1');
      btnLeft.setAttribute('aria-label', 'Desplazar a la izquierda');
      btnLeft.innerHTML = '&#10094;';
      btnLeft.onclick = () => slider.scrollBy({ left: -600, behavior: 'smooth' });

      const btnRight = document.createElement('button');
      btnRight.className = 'nf-slide-arrow right nf-focusable';
      btnRight.setAttribute('tabindex', '-1');
      btnRight.setAttribute('aria-label', 'Desplazar a la derecha');
      btnRight.innerHTML = '&#10095;';
      btnRight.onclick = () => slider.scrollBy({ left: 600, behavior: 'smooth' });

      sliderContainer.appendChild(btnLeft);
      sliderContainer.appendChild(slider);
      sliderContainer.appendChild(btnRight);
      row.appendChild(sliderContainer);
      rowsContainer.appendChild(row);
    });
  }

  // ========================================================
  // SECCIÓN TV EN VIVO: CARGA PROGRESIVA RÁPIDA Y BÚSQUEDA INTEGRAL
  // ========================================================
  async function loadLiveTV() {
    if (liveCategories.length && liveChannels.length) {
      displayChannelsList(liveChannels, true);
      return;
    }

    channelsGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px; font-size: 16px;">Cargando canales de televisión en vivo...</div>';
    
    const catData = await fetchJson('/liveCategories');
    if (catData && catData.categories && catData.categories.length) {
      liveCategories = catData.categories;
      renderLiveCategories();
    }

    await loadLiveChannels(liveCategories[0] ? liveCategories[0].id : 76182);
  }

  function renderLiveCategories() {
    liveCategoriesContainer.innerHTML = '';
    liveCategories.forEach((cat, idx) => {
      const pill = document.createElement('div');
      pill.className = 'nf-pill nf-focusable' + (idx === currentLiveCategoryIndex ? ' active' : '');
      pill.setAttribute('tabindex', '0');
      pill.textContent = cat.name.replace('ChannelList', 'Todos los Canales');
      pill.onclick = () => {
        currentLiveCategoryIndex = idx;
        document.querySelectorAll('#nf-live-categories .nf-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        liveSearchInput.value = '';
        loadLiveChannels(cat.id);
      };
      liveCategoriesContainer.appendChild(pill);
    });
  }

  async function loadLiveChannels(categoryId) {
    if (categoryChannelsCache[categoryId] && categoryChannelsCache[categoryId].length) {
      liveChannels = categoryChannelsCache[categoryId];
      displayChannelsList(liveChannels, true);
      return;
    }

    channelsGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px; font-size: 16px;">Cargando canales...</div>';
    
    // 1. Cargar la página 1 DE INMEDIATO (rápido en ~300-800ms)
    const data = await fetchJson(`/liveChannels?columnId=${categoryId}&pageNum=1&pageSize=50`);
    if (data && data.channels && data.channels.length) {
      liveChannels = [...data.channels];
      categoryChannelsCache[categoryId] = liveChannels;
      displayChannelsList(liveChannels, true);

      // 2. En segundo plano: ir trayendo las páginas 2 a 15 de manera continua
      fetchRemainingLivePages(categoryId);
    } else {
      channelsGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px;">No se encontraron canales en esta categoría.</div>';
    }
  }

  async function fetchRemainingLivePages(categoryId) {
    let p = 2;
    let hasMore = true;
    while (hasMore && p <= 15) {
      try {
        const nextData = await fetchJson(`/liveChannels?columnId=${categoryId}&pageNum=${p}&pageSize=50`);
        if (nextData && nextData.channels && nextData.channels.length) {
          const knownIds = new Set(liveChannels.map(c => c.id || c.name));
          const fresh = nextData.channels.filter(c => !knownIds.has(c.id || c.name));
          if (fresh.length) {
            liveChannels.push(...fresh);
            categoryChannelsCache[categoryId] = liveChannels;
            // Si el usuario está buscando algo en el buscador de canales, actualizar resultados al instante
            const q = liveSearchInput.value.toLowerCase().trim();
            if (q) {
              const filtered = liveChannels.filter(c => (c.name || '').toLowerCase().includes(q));
              displayChannelsList(filtered, false);
            }
          }
        }
        if (!nextData || !nextData.hasMore || !nextData.channels || !nextData.channels.length) {
          hasMore = false;
          break;
        }
        p++;
      } catch (e) {
        break;
      }
    }
  }

  function displayChannelsList(channels, reset = true) {
    if (reset) {
      channelsGrid.innerHTML = '';
      liveChannelRenderIndex = 0;
      activeDisplayChannels = channels || [];
    } else {
      activeDisplayChannels = channels || [];
    }

    if (!activeDisplayChannels.length) {
      channelsGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px;">No se encontraron canales con ese nombre.</div>';
      return;
    }

    const batchSize = 36;
    const nextBatch = activeDisplayChannels.slice(liveChannelRenderIndex, liveChannelRenderIndex + batchSize);
    nextBatch.forEach((ch, idx) => {
      const globalIdx = liveChannelRenderIndex + idx;
      const card = createLiveChannelCard(ch, globalIdx);
      channelsGrid.appendChild(card);
    });
    liveChannelRenderIndex += nextBatch.length;
  }

  function createLiveChannelCard(ch, idx) {
    const card = document.createElement('div');
    card.className = 'nf-channel-card nf-focusable';
    card.setAttribute('tabindex', '0');
    const logo = ch.logo && ch.logo.startsWith('http') ? ch.logo : 'images/icon.png';
    card.innerHTML = `
      <img class="nf-channel-logo" src="${esc(logo)}" alt="" onerror="this.onerror=null; this.src='images/icon.png';">
      <div class="nf-channel-name">${esc(ch.name || 'Canal')}</div>
      <div class="nf-live-badge"><span class="nf-live-dot"></span> EN VIVO</div>
    `;
    card.onclick = () => {
      currentLiveChannelIndex = idx;
      openLivePlayer(ch);
    };
    return card;
  }

  function renderLiveChannels(channels) {
    displayChannelsList(channels, true);
  }

  // Scroll infinito en TV en Vivo: van apareciendo más canales mientras se baja
  window.addEventListener('scroll', () => {
    if (currentSection === 'live' && navItems.live && navItems.live.classList.contains('active')) {
      if (activeDisplayChannels.length > liveChannelRenderIndex) {
        const scrollY = window.scrollY || window.pageYOffset;
        const windowHeight = window.innerHeight;
        const docHeight = document.documentElement.scrollHeight;
        if (scrollY + windowHeight >= docHeight - 350) {
          displayChannelsList(activeDisplayChannels, false);
        }
      }
    }
  }, { passive: true });

  let liveSearchTimer = null;
  liveSearchInput.addEventListener('input', () => {
    // Debounce: filtrar miles de canales en cada tecla congela la lista.
    if (liveSearchTimer) clearTimeout(liveSearchTimer);
    liveSearchTimer = setTimeout(() => {
      const q = liveSearchInput.value.toLowerCase().trim();
      if (!q) {
        displayChannelsList(liveChannels, true);
        return;
      }
      const filtered = liveChannels.filter(c => (c.name || '').toLowerCase().includes(q));
      displayChannelsList(filtered, true);
    }, 180);
  });

  // DRAWER LATERAL DE CANALES (Flecha Izquierda en TV)
  function openLiveDrawer() {
    liveDrawer.classList.add('open');
    renderLiveDrawerChannels();
  }

  function closeLiveDrawer() {
    liveDrawer.classList.remove('open');
  }

  liveDrawerClose.onclick = closeLiveDrawer;

  function renderLiveDrawerChannels() {
    liveDrawerList.innerHTML = '';
    liveChannels.forEach((ch, idx) => {
      const item = document.createElement('div');
      item.className = 'nf-drawer-channel-item nf-focusable' + (idx === currentLiveChannelIndex ? ' active' : '');
      item.setAttribute('tabindex', '0');
      const logo = ch.logo && ch.logo.startsWith('http') ? ch.logo : 'images/icon.png';
      item.innerHTML = `
        <span class="nf-drawer-channel-num">${idx + 1}</span>
        <img class="nf-drawer-channel-logo" src="${esc(logo)}" alt="" onerror="this.onerror=null; this.src='images/icon.png';">
        <span class="nf-drawer-channel-name">${esc(ch.name)}</span>
      `;
      item.onclick = () => {
        currentLiveChannelIndex = idx;
        closeLiveDrawer();
        openLivePlayer(ch);
      };
      liveDrawerList.appendChild(item);
    });

    const activeItem = liveDrawerList.querySelector('.active');
    if (activeItem) {
      setTimeout(() => {
        activeItem.focus();
        activeItem.scrollIntoView({ block: 'center' });
      }, 100);
    }
  }

  function changeLiveChannel(delta) {
    if (!liveChannels.length) return;
    currentLiveChannelIndex += delta;
    if (currentLiveChannelIndex < 0) currentLiveChannelIndex = liveChannels.length - 1;
    if (currentLiveChannelIndex >= liveChannels.length) currentLiveChannelIndex = 0;
    openLivePlayer(liveChannels[currentLiveChannelIndex]);
  }

  async function openLivePlayer(channel) {
    stopRadioIfActive();
    modalBackdrop.style.display = 'none';
    closeLiveDrawer();
    isLiveMode = true;
    playerView.style.display = 'block';
    playerSpinner.style.display = 'block';
    playerLiveBadge.style.display = 'inline-flex';
    seekbarWrapper.style.display = 'none';
    jumpWidget.style.display = 'none';
    btnBack5m.style.display = 'none';
    btnFwd5m.style.display = 'none';
    btnBack10.style.display = 'none';
    btnFwd10.style.display = 'none';
    btnNextEp.style.display = 'none';
    btnPrevCh.style.display = 'inline-flex';
    btnNextCh.style.display = 'inline-flex';
    timeCurrent.textContent = 'EN VIVO';
    timeTotal.textContent = '';
    playerTitle.textContent = channel.name;

    btnPrevCh.onclick = () => changeLiveChannel(-1);
    btnNextCh.onclick = () => changeLiveChannel(1);

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    videoElem.pause();
    videoElem.src = '';

    console.log('[LiveTV] Resolviendo canal con transcode garantizado:', channel.name);
    const stream = await fetchJson(`/resolveLive?channelCode=${encodeURIComponent(channel.channelCode)}`);
    if (!stream || !stream.returnValue || !stream.proxyPath) {
      alert('No se pudo conectar con el canal en vivo. Intente con otro canal.');
      closePlayer();
      return;
    }

    currentStream = stream;

    if (stream.isRelay) {
      console.log('[LiveTV] Reproduciendo vía FFmpeg Live Relay:', stream.proxyPath);
      videoElem.src = stream.proxyPath;
      videoElem.play().catch(() => {});
    } else if (window.Hls && Hls.isSupported() && stream.isHls) {
      hlsInstance = new Hls({ enableWorker: true });
      hlsInstance.loadSource(stream.proxyPath);
      hlsInstance.attachMedia(videoElem);
      hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
        videoElem.play().catch(() => {});
      });
      hlsInstance.on(Hls.Events.ERROR, (event, data) => {
        if (data.fatal) {
          videoElem.src = stream.proxyPath;
          videoElem.play().catch(() => {});
        }
      });
    } else {
      videoElem.src = stream.proxyPath;
      videoElem.play().catch(() => {});
    }

    showControls();
  }

  // ========================================================
  // SECCIÓN RADIO ONLINE
  // ========================================================
  async function loadRadios() {
    if (radioStations.length) return;
    radioGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px; font-size: 18px;">Cargando emisoras de radio del Perú...</div>';
    
    let data = await fetchJson('/data/radios.json');
    if (!data || !Array.isArray(data)) {
      const res = await fetchJson('/radios');
      data = res && res.stations;
    }

    if (data && data.length) {
      radioStations = data;
      renderRadios(radioStations);
    } else {
      radioGrid.innerHTML = '<div style="color:#a3a3a3; padding: 40px;">No se pudieron cargar las radios en este momento.</div>';
    }
  }

  function renderRadios(list) {
    radioGrid.innerHTML = '';
    list.slice(0, 150).forEach(st => {
      const card = document.createElement('div');
      card.className = 'nf-radio-card nf-focusable';
      card.setAttribute('tabindex', '0');
      const logo = st.logo && st.logo.startsWith('http') ? st.logo : 'images/icon.png';
      card.innerHTML = `
        <img class="nf-radio-logo" src="${esc(logo)}" alt="" onerror="this.onerror=null; this.src='images/icon.png';">
        <div class="nf-radio-info">
          <div class="nf-radio-name" title="${esc(st.name)}">${esc(st.name)}</div>
          <div class="nf-radio-freq">Radio en Vivo • Perú</div>
        </div>
        <button class="nf-btn-play nf-radio-play-btn" tabindex="-1" aria-label="Reproducir">▶</button>
      `;
      card.addEventListener('focus', () => { lastFocusedRadioCard = card; });
      card.onclick = () => {
        lastFocusedRadioCard = card;
        playRadioStation(st);
      };
      radioGrid.appendChild(card);
    });
  }

  let radioSearchTimer = null;
  radioSearchInput.addEventListener('input', () => {
    if (radioSearchTimer) clearTimeout(radioSearchTimer);
    radioSearchTimer = setTimeout(() => {
      const q = radioSearchInput.value.toLowerCase().trim();
      if (!q) {
        renderRadios(radioStations);
        return;
      }
      const filtered = radioStations.filter(s => (s.name || '').toLowerCase().includes(q));
      renderRadios(filtered);
    }, 180);
  });

  let currentRadioVolume = 1.0;

  function setRadioVolume(pct) {
    pct = Math.max(0, Math.min(1, pct));
    currentRadioVolume = pct;
    if (radioAudio) radioAudio.volume = pct;
    if (radioVolProgress) radioVolProgress.style.width = (pct * 100) + '%';
    if (radioVolThumb) radioVolThumb.style.left = (pct * 100) + '%';
    if (radioVolTooltip) {
      radioVolTooltip.textContent = Math.round(pct * 100) + '%';
      radioVolTooltip.style.left = (pct * 100) + '%';
    }
  }

  function getRadioVolPercent(e) {
    if (!radioVolWrapper) return 1.0;
    const rect = radioVolWrapper.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }

  let isDraggingRadioVol = false;
  if (radioVolWrapper) {
    radioVolWrapper.addEventListener('click', e => {
      setRadioVolume(getRadioVolPercent(e));
    });

    radioVolWrapper.addEventListener('mousedown', e => {
      isDraggingRadioVol = true;
      setRadioVolume(getRadioVolPercent(e));
    });

    window.addEventListener('mousemove', e => {
      if (isDraggingRadioVol) {
        setRadioVolume(getRadioVolPercent(e));
      }
    });

    window.addEventListener('mouseup', () => {
      isDraggingRadioVol = false;
    });
  }

  function playRadioStation(station) {
    radioBar.style.display = 'flex';
    radioBarName.textContent = station.name;
    
    radioBarLogo.onerror = function() {
      this.onerror = null;
      this.src = 'images/icon.png';
    };
    radioBarLogo.src = station.logo && station.logo.startsWith('http') ? station.logo : 'images/icon.png';

    radioAudio.pause();
    radioAudio.src = station.url;
    radioAudio.play().catch(() => {});
    radioPlayPause.innerHTML = '⏸';
    setRadioVolume(currentRadioVolume);
  }

  radioPlayPause.onclick = () => {
    if (radioAudio.paused) {
      radioAudio.play();
      radioPlayPause.innerHTML = '⏸';
      radioPlayPause.setAttribute('aria-label', 'Pausar radio');
    } else {
      radioAudio.pause();
      radioPlayPause.innerHTML = '▶';
      radioPlayPause.setAttribute('aria-label', 'Reproducir radio');
    }
  };

  radioClose.onclick = () => {
    radioAudio.pause();
    radioAudio.src = '';
    radioBar.style.display = 'none';
    if (lastFocusedRadioCard && typeof lastFocusedRadioCard.focus === 'function') {
      lastFocusedRadioCard.focus();
    }
  };

  // ========================================================
  // MODAL DE DETALLES
  // ========================================================
  let lastModalTrigger = null;

  function closeDetailModal() {
    modalBackdrop.style.display = 'none';
    if (lastModalTrigger && typeof lastModalTrigger.focus === 'function') {
      try {
        lastModalTrigger.focus({ preventScroll: true });
        lastModalTrigger.classList.add('nf-focus');
      } catch (err) {}
    }
  }

  async function openDetailModal(item) {
    lastModalTrigger = document.activeElement;
    currentItem = item;
    currentEpisode = null;

    const modalClose = document.getElementById('nf-modal-close');
    if (modalClose) {
      modalClose.setAttribute('tabindex', '0');
      modalClose.classList.add('nf-focusable');
      modalClose.onclick = closeDetailModal;
    }

    btnModalPlay.setAttribute('tabindex', '0');
    btnModalFav.setAttribute('tabindex', '0');
    btnModalPlay.classList.add('nf-focusable');
    btnModalFav.classList.add('nf-focusable');
    if (seasonSelect) {
      seasonSelect.setAttribute('tabindex', '0');
      seasonSelect.classList.add('nf-focusable');
    }

    const bg = item.backdrop || item.landscape || item.poster || 'images/icon.png';
    modalHero.style.backgroundImage = `url("${bg}")`;
    modalTitle.textContent = item.title || item.name || '';
    modalScore.textContent = '★ ' + (item.score || '8.8');
    modalYear.textContent = item.year || '2026';
    modalDuration.textContent = item.duration || '';
    modalSynopsis.textContent = item.synopsis || item.description || 'Sin sinopsis disponible.';
    modalDirector.textContent = item.director || '—';
    modalActors.textContent = item.actors || '—';
    modalGenres.textContent = (item.genres && item.genres.join(', ')) || item.category || '—';

    btnModalPlay.onclick = () => openPlayer(item, currentEpisode);
    btnModalFav.onclick = () => toggleFavorite(item);

    const isSeries = item.kind === 'serie' || (item.category && item.category.includes('serie')) || item.type === 'teleplay' || item.type === 'series' || item.volumeCount > 0;

    if (isSeries) {
      episodesSection.style.display = 'block';
      episodesList.innerHTML = '<div style="padding: 20px; color: #a3a3a3;">Cargando lista de capítulos...</div>';

      const det = await fetchJson('/detail?contentId=' + encodeURIComponent(item.id));
      if (det && det.returnValue && det.episodes && det.episodes.length) {
        item.episodes = det.episodes;
        item.seasons = det.seasons || [];
        renderEpisodesList(item.episodes);
      } else {
        episodesList.innerHTML = '<div style="padding: 20px; color: #a3a3a3;">No se encontraron capítulos.</div>';
      }
    } else {
      episodesSection.style.display = 'none';
    }

    modalBackdrop.style.display = 'flex';
    setTimeout(() => {
      btnModalPlay.focus({ preventScroll: true });
      btnModalPlay.classList.add('nf-focus');
    }, 50);
  }

  function renderEpisodesList(episodes) {
    episodesList.innerHTML = '';
    episodes.forEach((ep, idx) => {
      const epRow = document.createElement('div');
      epRow.className = 'nf-episode-item nf-focusable' + (idx === 0 ? ' active' : '');
      epRow.setAttribute('tabindex', '0');

      const epNum = ep.number || (idx + 1);
      const thumb = ep.picture || currentItem.backdrop || currentItem.landscape || currentItem.poster || 'images/icon.png';

      epRow.innerHTML = `
        <div class="nf-ep-num">${esc(epNum)}</div>
        <img class="nf-ep-thumb" src="${esc(thumb)}" alt="" onerror="this.onerror=null; this.src='images/icon.png';">
        <div class="nf-ep-details">
          <div class="nf-ep-title">${esc(ep.title || ep.name || ('Capítulo ' + epNum))}</div>
          <div class="nf-ep-desc">${esc(ep.description || currentItem.synopsis || '')}</div>
        </div>
        <div style="font-size: 20px; color: #fff; margin-right: 10px;">▶</div>
      `;

      epRow.addEventListener('click', () => {
        currentEpisode = ep;
        openPlayer(currentItem, ep);
      });

      episodesList.appendChild(epRow);
    });

    if (episodes.length && !currentEpisode) currentEpisode = episodes[0];
  }

  const modalCloseBtnEl = document.getElementById('nf-modal-close');
  if (modalCloseBtnEl) modalCloseBtnEl.onclick = closeDetailModal;
  modalBackdrop.onclick = e => { if (e.target === modalBackdrop) closeDetailModal(); };

  function toggleFavorite(item) {
    const favs = JSON.parse(localStorage.getItem('nf_favs') || '[]');
    const idx = favs.findIndex(f => f.id === item.id);
    if (idx >= 0) {
      favs.splice(idx, 1);
      alert('Eliminado de Favoritos');
    } else {
      favs.push(item);
      alert('¡Añadido a tus Favoritos!');
    }
    localStorage.setItem('nf_favs', JSON.stringify(favs));
  }

  // ========================================================
  // REPRODUCTOR DE VIDEO VOD CON DURACIÓN EXACTA Y AUTO-AVANCE
  // ========================================================
  let relayToken = '';
  let streamBaseUrl = '';
  let durPollTimer = null;

  async function openPlayer(item, episode, resumeTime = 0) {
    // El boton "Reproducir" del billboard y del modal pueden llegar sin episodio
    // aunque el titulo sea una serie, y /resolve exige el contentId del capitulo
    // (el portal responde portal100008 节目不存在). Se resuelve el primero aqui.
    if (!episode && (item.kind === 'serie' || item.type === 'teleplay' || (item.category && item.category.includes('serie')))) {
      if (!item.episodes || !item.episodes.length) {
        const det = await fetchJson('/detail?contentId=' + encodeURIComponent(item.id));
        if (det && det.returnValue && det.episodes && det.episodes.length) item.episodes = det.episodes;
      }
      if (!item.episodes || !item.episodes.length) {
        alert('Esta serie no tiene capítulos disponibles.');
        return;
      }
      episode = item.episodes[0];
      currentEpisode = episode;
    }

    stopRadioIfActive();
    modalBackdrop.style.display = 'none';
    closeLiveDrawer();
    isLiveMode = false;
    isAdvancingEpisode = false;
    playerView.style.display = 'block';
    playerSpinner.style.display = 'block';
    playerLiveBadge.style.display = 'none';
    seekbarWrapper.style.display = 'flex';
    jumpWidget.style.display = 'flex';
    btnBack5m.style.display = 'inline-flex';
    btnFwd5m.style.display = 'inline-flex';
    btnBack10.style.display = 'inline-flex';
    btnFwd10.style.display = 'inline-flex';
    btnPrevCh.style.display = 'none';
    btnNextCh.style.display = 'none';

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    if (nextEpCountdownTimer) {
      clearTimeout(nextEpCountdownTimer);
      nextEpCountdownTimer = null;
    }

    const titleStr = episode 
      ? `${item.title || ''} - Capítulo ${episode.number || episode.title || ''}`
      : (item.title || item.name || '');

    playerTitle.textContent = titleStr;
    videoElem.pause();
    isRelayStream = false;   // evitar que un evento error del src anterior reinicie el stream viejo
    currentStream = null;
    videoElem.src = '';
    
    // Inicializar siempre en 0
    currentSeekOffset = 0;
    lastRelayRestartAt = 0;
    relayRestarts = 0;
    playerStartFailures = 0;
    pendingResumeTime = (resumeTime && resumeTime > 5) ? Math.floor(resumeTime) : 0;

    checkNextEpisodeButton(item, episode);

    const isAnime = (item.category && item.category.includes('anime')) || (item.genres && item.genres.includes('Anime')) || /dragon ball|naruto|one piece|bleach|anime/i.test(item.title || '');
    const isSeries = !!episode || item.kind === 'serie' || (item.category && item.category.includes('serie'));

    const rawDur = (episode && episode.duration) || item.duration || '';
    const parsedDur = parseDurationToSec(rawDur);

    if (parsedDur > 60) {
      currentDuration = parsedDur;
    } else if (isAnime) {
      currentDuration = 24 * 60 + 40; // 24m 40s anime
    } else if (isSeries) {
      currentDuration = 25 * 60; // 25m iniciales para series cortas
    } else {
      currentDuration = 110 * 60; // Película
    }

    // Si resumeTime está muy cerca del final (últimos 2 minutos), reiniciar al principio
    if (pendingResumeTime > 0 && currentDuration > 0 && pendingResumeTime >= currentDuration - 120) {
      pendingResumeTime = 0;
    }

    const initTime = pendingResumeTime > 0 ? pendingResumeTime : 0;
    timeCurrent.textContent = formatTime(initTime);
    timeTotal.textContent = formatTime(currentDuration);
    const startPct = currentDuration > 0 ? (initTime / currentDuration) * 100 : 0;
    seekbarProgress.style.width = startPct + '%';
    seekbarThumb.style.left = startPct + '%';
    inputJumpMin.value = '';

    const contentId = episode ? episode.id : item.id;
    const seriesId = episode ? item.id : '';

    console.log('[Player] Resolviendo stream para:', contentId, seriesId);
    const stream = await fetchJson(`/resolve?contentId=${encodeURIComponent(contentId)}&seriesContentId=${encodeURIComponent(seriesId)}`);

    if (!stream || !stream.returnValue || !stream.proxyPath) {
      alert('No se pudo abrir el stream de video. Intente con otro contenido.');
      closePlayer();
      return;
    }

    currentStream = stream;
    streamBaseUrl = stream.proxyPath.split('?')[0];
    const match = /\/s\/([0-9a-f]+)\.mp4/i.exec(streamBaseUrl);
    relayToken = match ? match[1] : '';

    isRelayStream = !!(stream.isRelay || (streamBaseUrl && streamBaseUrl.includes(':8787/s/')));

    setupOptionsModal(stream);

    if (isRelayStream) {
      currentSeekOffset = pendingResumeTime;
      pendingResumeTime = 0;
      const playUrl = currentSeekOffset > 0 
        ? `${streamBaseUrl}?start=${currentSeekOffset}&a=${selectedAudioTrack}` 
        : `${streamBaseUrl}?a=${selectedAudioTrack}`;
      videoElem.src = playUrl;
      videoElem.play().catch(() => {});
    } else {
      currentSeekOffset = 0;
      const playUrl = `${streamBaseUrl}?a=${selectedAudioTrack}`;
      if (window.Hls && Hls.isSupported() && (stream.isHls || streamBaseUrl.endsWith('.m3u8'))) {
        hlsInstance = new Hls({ enableWorker: true });
        hlsInstance.loadSource(playUrl);
        hlsInstance.attachMedia(videoElem);
        hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
          videoElem.play().catch(() => {});
        });
      } else {
        videoElem.src = playUrl;
        videoElem.play().catch(() => {});
      }
      if (pendingResumeTime > 5) {
        const doNativeResume = () => {
          if (pendingResumeTime > 5) {
            const t = pendingResumeTime;
            pendingResumeTime = 0;
            try {
              videoElem.currentTime = t;
            } catch(e) {}
          }
        };
        videoElem.addEventListener('loadedmetadata', doNativeResume, { once: true });
        videoElem.addEventListener('canplay', doNativeResume, { once: true });
      }
    }
    showControls();
    armPlayerWatchdog();
    setTimeout(() => {
      if (btnPlayPause) {
        btnPlayPause.focus({ preventScroll: true });
        btnPlayPause.classList.add('nf-focus');
      }
    }, 120);

    pollProbedDuration();
  }

    function checkNextEpisodeButton(item, episode) {
    if (item && item.episodes && item.episodes.length && episode) {
      const currentIdx = item.episodes.findIndex(e => e.id === episode.id || e.number === episode.number);
      if (currentIdx >= 0 && currentIdx < item.episodes.length - 1) {
        btnNextEp.style.display = 'inline-block';
        btnNextEp.onclick = () => playNextEpisode();
        return;
      }
    }
    btnNextEp.style.display = 'none';
  }

  // AUTO-AVANCE AL SIGUIENTE CAPÍTULO (SIN PARPADEO)
  function playNextEpisode() {
    if (isAdvancingEpisode) return;
    if (!currentItem || !currentItem.episodes || !currentItem.episodes.length || !currentEpisode) return;

    const currentIdx = currentItem.episodes.findIndex(e => e.id === currentEpisode.id || e.number === currentEpisode.number);
    if (currentIdx >= 0 && currentIdx < currentItem.episodes.length - 1) {
      isAdvancingEpisode = true;
      const nextEp = currentItem.episodes[currentIdx + 1];
      console.log('[Series] Avanzando al siguiente capítulo:', nextEp.title || nextEp.number);

      // Mostrar toast UNA SOLA VEZ
      showNextEpToast(nextEp);

      if (nextEpCountdownTimer) clearTimeout(nextEpCountdownTimer);
      nextEpCountdownTimer = setTimeout(() => {
        currentEpisode = nextEp;
        openPlayer(currentItem, nextEp, 0);
      }, 2500);
    } else {
      console.log('[Series] Último capítulo completado.');
    }
  }

  function showNextEpToast(nextEp) {
    const existing = document.getElementById('nf-next-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'nf-next-toast';
    toast.className = 'nf-next-ep-toast';
    toast.innerHTML = `
      <span>⏭ Siguiente capítulo: <b>${esc(nextEp.title || ('Capítulo ' + (nextEp.number || '')))}</b></span>
    `;
    playerView.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }

  videoElem.addEventListener('ended', () => {
    if (isLiveMode) return;
    // Con MP4 fragmentado el navegador puede disparar "ended" antes de tiempo si su
    // duracion parcial alcanza al tiempo actual. En ese caso reanudamos desde el
    // punto real (reiniciando el relay con ?start=) en vez de dejar el video muerto.
    if (isRelayStream && currentDuration > 0) {
      const cur = currentSeekOffset + (videoElem.currentTime || 0);
      if (cur < currentDuration - 5) {
        console.log('[Player] ended prematuro del relay, reanudando en', Math.floor(cur), 's');
        seekToSeconds(cur);
        return;
      }
    }
    playNextEpisode();
  });

  function pollProbedDuration() {
    if (durPollTimer) clearInterval(durPollTimer);
    let attempts = 0;
    durPollTimer = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        clearInterval(durPollTimer);
        return;
      }
      try {
        const info = await (await fetch(RELAY_BASE + '/info')).json();
        if (info && info.duration > 60) {
          console.log('[FFmpeg Relay] Duración exacta detectada:', info.duration, 's');
          currentDuration = info.duration;
          timeTotal.textContent = formatTime(currentDuration);
          clearInterval(durPollTimer);
        }
      } catch (e) {}
    }, 600);
  }

  // En el relay (MP4 fragmentado) el navegador reporta una duracion PARCIAL que va
  // creciendo con cada fragmento (10s, 20s, 42s...). Solo es fiable la duracion que
  // sondeo FFmpeg y guardo pollProbedDuration() en currentDuration.
  function getPlayerDuration() {
    // Si aun no se conoce la duracion real se devuelve 0: la UI muestra "--:--"
    // en vez de inventar una barra de progreso falsa.
    if (isRelayStream) return currentDuration > 0 ? currentDuration : 0;
    if (videoElem.duration && isFinite(videoElem.duration) && videoElem.duration > 30) {
      return videoElem.duration;
    }
    return currentDuration > 0 ? currentDuration : 0;
  }

  videoElem.addEventListener('loadedmetadata', () => {
    // Nunca sobrescribir la duracion real del relay con la del fragmento actual
    if (isRelayStream) return;
    if (videoElem.duration && isFinite(videoElem.duration) && videoElem.duration > 30) {
      currentDuration = videoElem.duration;
      timeTotal.textContent = formatTime(currentDuration);
    }
  });

  videoElem.addEventListener('timeupdate', () => {
    if (isSeeking || isLiveMode) return;
    const cur = isRelayStream ? (currentSeekOffset + (videoElem.currentTime || 0)) : (videoElem.currentTime || 0);
    const dur = getPlayerDuration();

    timeCurrent.textContent = formatTime(cur);
    if (dur > 0 && isFinite(dur)) {
      timeTotal.textContent = formatTime(dur);
      const pct = Math.min(100, Math.max(0, (cur / dur) * 100));
      seekbarProgress.style.width = pct + '%';
      seekbarThumb.style.left = pct + '%';
    }

    // Guardar progreso en Recién Visto cada 5 segundos
    const now = Date.now();
    if (now - lastSaveWatchTime > 5000 && cur > 10) {
      lastSaveWatchTime = now;
      saveRecentWatch(currentItem, currentEpisode, cur, dur);
    }

    // Disparar auto-avance una sola vez cuando llega al final
    if (!isAdvancingEpisode && currentDuration > 0 && cur >= currentDuration - 2 && !videoElem.paused && !videoElem.seeking) {
      playNextEpisode();
    }

    updateSubtitlesDisplay(cur);
  });

    videoElem.addEventListener('playing', () => {
    clearPlayerWatchdog();
    relayRestarts = 0;
    playerStartFailures = 0;
    playerSpinner.style.display = 'none';
    btnPlayPause.innerHTML = '⏸';
    btnPlayPause.setAttribute('aria-label', 'Pausar');
  });

  videoElem.addEventListener('pause', () => {
    btnPlayPause.innerHTML = '▶';
    btnPlayPause.setAttribute('aria-label', 'Reproducir');
  });

  videoElem.addEventListener('waiting', () => {
    playerSpinner.style.display = 'block';
  });

  // Si el relay se corta (FFmpeg murio o el navegador cerro la conexion al pausar),
  // el video puede quedar "colgado" y play/pause dejan de responder. Reiniciamos el
  // relay desde el punto exacto donde ibamos, con un freno para no hacerlo en bucle.
  let lastRelayRestartAt = 0;
  let relayRestarts = 0;

  // Si ffmpeg no arranca (el CDN del portal no responde, responde 502/504 o el
  // navegador se queda esperando cabeceras), el <video> no dispara 'error' y el
  // spinner giraba para siempre. Un reloj comprueba que el video arranco de verdad:
  // reintenta una vez y, si tampoco, avisa y cierra en lugar de mentir.
  let playerWatchdogTimer = null;
  let playerStartFailures = 0;

  function clearPlayerWatchdog() {
    if (playerWatchdogTimer) {
      clearTimeout(playerWatchdogTimer);
      playerWatchdogTimer = null;
    }
  }

  function armPlayerWatchdog() {
    clearPlayerWatchdog();
    playerWatchdogTimer = setTimeout(() => {
      playerWatchdogTimer = null;
      if (!playerView || playerView.style.display === 'none') return;
      if (videoElem.readyState >= 3 || (!videoElem.paused && videoElem.currentTime > 1)) return;
      if (playerStartFailures < 1 && isRelayStream && currentStream) {
        playerStartFailures++;
        console.log('[Player] El stream no arrancó; reintentando una vez');
        seekToSeconds(currentSeekOffset);
        armPlayerWatchdog();
        return;
      }
      playerSpinner.style.display = 'none';
      alert('Este video no cargó: el servidor del contenido no respondió. Probá con otro título.');
      closePlayer();
    }, currentSeekOffset > 0 ? 85000 : 50000);
  }

  function restartRelayAtCurrentPosition(reason) {
    if (!isRelayStream || isLiveMode || isSeeking || !currentStream) return;
    const now = Date.now();
    if (now - lastRelayRestartAt < 5000) return;
    if (relayRestarts >= 6) {
      console.log('[Player] Demasiados reinicios del relay; se muestra el aviso');
      clearPlayerWatchdog();
      playerSpinner.style.display = 'none';
      alert('Se cortó la reproducción: el servidor del contenido no responde. Probá con otro título.');
      closePlayer();
      return;
    }
    const cur = currentSeekOffset + (videoElem.currentTime || 0);
    if (cur < 1) return;
    lastRelayRestartAt = now;
    relayRestarts++;
    console.log('[Player] Stream interrumpido (' + reason + '), reanudando en ' + Math.floor(cur) + 's' +
      ' (intento ' + relayRestarts + '/6)');
    seekToSeconds(cur);
    armPlayerWatchdog();
  }
  videoElem.addEventListener('error', () => restartRelayAtCurrentPosition('error'));
  videoElem.addEventListener('stalled', () => restartRelayAtCurrentPosition('stalled'));

  function closePlayer() {
    clearPlayerWatchdog();
    const cur = currentSeekOffset + (videoElem.currentTime || 0);
    if (!isLiveMode && cur > 10) {
      saveRecentWatch(currentItem, currentEpisode, cur, currentDuration);
      renderRails(); // Actualizar fila de recién visto
    }

    videoElem.pause();
    isRelayStream = false;   // no reanimar el relay al vaciar el src
    currentStream = null;
    videoElem.src = '';
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    playerView.style.display = 'none';
    optionsBackdrop.style.display = 'none';
    subtitlesOverlay.style.display = 'none';
    closeLiveDrawer();
    if (durPollTimer) clearInterval(durPollTimer);
    if (nextEpCountdownTimer) clearTimeout(nextEpCountdownTimer);
  }
  btnClosePlayer.onclick = closePlayer;

  btnPlayPause.onclick = () => {
    if (videoElem.paused) videoElem.play();
    else videoElem.pause();
  };

  btnBack10.onclick = () => seekRelative(-10);
  btnFwd10.onclick = () => seekRelative(10);
  btnBack5m.onclick = () => seekRelative(-300);
  btnFwd5m.onclick = () => seekRelative(300);

  function seekRelative(sec) {
    const cur = isRelayStream ? (currentSeekOffset + (videoElem.currentTime || 0)) : (videoElem.currentTime || 0);
    const dur = getPlayerDuration();
    const target = Math.max(0, Math.min(dur - 2, cur + sec));
    seekToSeconds(target);
  }

  function jumpToTypedMinute() {
    const minVal = parseFloat(inputJumpMin.value);
    if (isNaN(minVal) || minVal < 0) {
      alert('Por favor ingrese un número de minuto válido (ejemplo: 15)');
      return;
    }
    const secTarget = minVal * 60;
    console.log('[Seek] Saltando directamente al minuto:', minVal, '(= ' + secTarget + 's)');
    seekToSeconds(secTarget);
  }

  btnJumpGo.onclick = jumpToTypedMinute;
  inputJumpMin.addEventListener('keydown', (e) => {
    const key = e.key;
    if (key === 'Enter') {
      e.preventDefault();
      jumpToTypedMinute();
    } else if (key === 'ArrowRight') {
      e.preventDefault();
      btnJumpGo.focus({ preventScroll: true });
    } else if (key === 'ArrowLeft') {
      e.preventDefault();
      btnFwd5m.focus({ preventScroll: true });
    } else if (key === 'ArrowUp') {
      e.preventDefault();
      seekbarWrapper.focus({ preventScroll: true });
    } else if (key === 'ArrowDown') {
      e.preventDefault();
      playerControls.classList.add('hidden');
      inputJumpMin.blur();
    }
  });

  function seekToSeconds(sec) {
    const dur = getPlayerDuration();
    sec = Math.max(0, Math.min(dur - 2, sec));

    timeCurrent.textContent = formatTime(sec);
    const pct = Math.min(100, Math.max(0, (sec / dur) * 100));
    seekbarProgress.style.width = pct + '%';
    seekbarThumb.style.left = pct + '%';
    seekbarTooltip.style.left = pct + '%';
    seekbarTooltip.textContent = formatTime(sec);

    if (isRelayStream) {
      playerSpinner.style.display = 'block';
      currentSeekOffset = Math.floor(sec);
      videoElem.src = `${streamBaseUrl}?start=${currentSeekOffset}&a=${selectedAudioTrack}`;
      videoElem.play().catch(() => {});
    } else {
      currentSeekOffset = 0;
      try {
        videoElem.currentTime = sec;
      } catch (e) {
        console.warn('[Seek] Error setting currentTime:', e);
      }
    }
  }

  function getSeekbarPercent(e) {
    const rect = seekbarWrapper.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }

  seekbarWrapper.addEventListener('mousemove', e => {
    const pct = getSeekbarPercent(e);
    const dur = getPlayerDuration();
    seekbarTooltip.style.display = 'block';
    seekbarTooltip.style.left = (pct * 100) + '%';
    seekbarTooltip.textContent = formatTime(pct * dur);
  });

  seekbarWrapper.addEventListener('mouseleave', () => {
    seekbarTooltip.style.display = 'none';
  });

  seekbarWrapper.addEventListener('click', e => {
    if (isDraggingSeekbar) return;
    const pct = getSeekbarPercent(e);
    const dur = getPlayerDuration();
    seekToSeconds(pct * dur);
  });

  seekbarWrapper.addEventListener('mousedown', e => {
    isSeeking = true;
    isDraggingSeekbar = false;
    const pct = getSeekbarPercent(e);
    seekbarProgress.style.width = (pct * 100) + '%';
    seekbarThumb.style.left = (pct * 100) + '%';
  });

  window.addEventListener('mousemove', e => {
    if (isSeeking) {
      isDraggingSeekbar = true;
      const pct = getSeekbarPercent(e);
      const dur = getPlayerDuration();
      seekbarProgress.style.width = (pct * 100) + '%';
      seekbarThumb.style.left = (pct * 100) + '%';
      timeCurrent.textContent = formatTime(pct * dur);
    }
  });

  window.addEventListener('mouseup', e => {
    if (isSeeking) {
      isSeeking = false;
      setTimeout(() => { isDraggingSeekbar = false; }, 80);
      const pct = getSeekbarPercent(e);
      const dur = getPlayerDuration();
      seekToSeconds(pct * dur);
    }
  });

  // ========================================================
  // IDIOMA, AUDIO, SUBTÍTULOS CON SOPORTE REAL
  // ========================================================
  btnOptions.onclick = () => {
    optionsBackdrop.style.display = 'flex';
    setTimeout(() => {
      const activeBtn = optAudioList.querySelector('.active') || optAudioList.querySelector('.nf-opt-btn') || optionsClose;
      if (activeBtn) {
        activeBtn.focus({ preventScroll: true });
        activeBtn.classList.add('nf-focus');
      }
    }, 60);
  };
  optionsClose.onclick = () => {
    optionsBackdrop.style.display = 'none';
    if (btnOptions) {
      btnOptions.focus({ preventScroll: true });
      btnOptions.classList.add('nf-focus');
    }
  };
  optionsBackdrop.onclick = e => {
    if (e.target === optionsBackdrop) {
      optionsBackdrop.style.display = 'none';
      if (btnOptions) {
        btnOptions.focus({ preventScroll: true });
        btnOptions.classList.add('nf-focus');
      }
    }
  };

  function setupOptionsModal(stream) {
    optAudioList.innerHTML = '';
    const audioRaw = (stream.audio || 'spa').split(',').map(s => s.trim().toLowerCase());
    
    const langNames = {
      spa: 'Español Latino',
      es: 'Español',
      castellano: 'Castellano',
      eng: 'Inglés (Original)',
      en: 'Inglés',
      jpn: 'Japonés',
      por: 'Portugués',
      pt: 'Portugués'
    };

    // Crear botones para pistas de audio disponibles (0, 1, 2...)
    audioRaw.forEach((lang, idx) => {
      const btn = document.createElement('button');
      btn.className = 'nf-opt-btn nf-focusable' + (idx === selectedAudioTrack ? ' active' : '');
      btn.setAttribute('tabindex', '0');
      btn.textContent = `Pista ${idx + 1}: ${langNames[lang] || lang.toUpperCase()}`;
      btn.onclick = () => {
        document.querySelectorAll('#nf-opt-audio-list .nf-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        selectedAudioTrack = idx;
        console.log('[Audio] Cambiando a pista de audio índice:', idx);
        const curSec = currentSeekOffset + (videoElem.currentTime || 0);
        seekToSeconds(curSec);
      };
      optAudioList.appendChild(btn);
    });

    // Subtítulos
    optSubsList.innerHTML = '';
    const btnOff = document.createElement('button');
    btnOff.className = 'nf-opt-btn nf-focusable' + (activeSubtitleLang === 'off' ? ' active' : '');
    btnOff.setAttribute('tabindex', '0');
    btnOff.textContent = 'Desactivados';
    btnOff.onclick = () => {
      document.querySelectorAll('#nf-opt-subs-list .nf-opt-btn').forEach(b => b.classList.remove('active'));
      btnOff.classList.add('active');
      activeSubtitleLang = 'off';
      subtitlesOverlay.style.display = 'none';
    };
    optSubsList.appendChild(btnOff);

    if (stream.subtitles && stream.subtitles.length) {
      stream.subtitles.forEach(sub => {
        const btn = document.createElement('button');
        btn.className = 'nf-opt-btn nf-focusable' + (activeSubtitleLang === sub.lang ? ' active' : '');
        btn.setAttribute('tabindex', '0');
        const label = sub.lang === 'es' ? 'Español' : (sub.lang === 'en' ? 'Inglés' : sub.lang.toUpperCase());
        btn.textContent = label;
        btn.onclick = async () => {
          document.querySelectorAll('#nf-opt-subs-list .nf-opt-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          activeSubtitleLang = sub.lang;
          loadSubtitleTrack(sub.url);
        };
        optSubsList.appendChild(btn);
      });
    }

    document.querySelectorAll('#nf-opt-speed-list .nf-opt-btn').forEach(btn => {
      btn.setAttribute('tabindex', '0');
      btn.classList.add('nf-focusable');
      btn.onclick = () => {
        document.querySelectorAll('#nf-opt-speed-list .nf-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        videoElem.playbackRate = parseFloat(btn.dataset.speed);
      };
    });

    document.querySelectorAll('#nf-opt-fit-list .nf-opt-btn').forEach(btn => {
      btn.setAttribute('tabindex', '0');
      btn.classList.add('nf-focusable');
      btn.onclick = () => {
        document.querySelectorAll('#nf-opt-fit-list .nf-opt-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        videoElem.style.objectFit = btn.dataset.fit;
      };
    });
  }

  // Descargar subtítulos mediante el proxy local para evitar bloqueo CORS
  async function loadSubtitleTrack(subUrl) {
    parsedSubtitles = [];
    subtitlesOverlay.style.display = 'block';
    subtitlesText.textContent = '';
    try {
      const proxyUrl = `${API_BASE}/proxySubtitle?url=${encodeURIComponent(subUrl)}`;
      const res = await fetch(proxyUrl);
      const srtText = await res.text();
      const blocks = srtText.split(/\r?\n\r?\n/);
      blocks.forEach(block => {
        const lines = block.trim().split(/\r?\n/);
        if (lines.length >= 2) {
          const timeMatch = lines[1].match(/(\d+:\d+:\d+[,.]\d+)\s*-->\s*(\d+:\d+:\d+[,.]\d+)/);
          if (timeMatch) {
            const start = parseSrtTime(timeMatch[1]);
            const end = parseSrtTime(timeMatch[2]);
            const text = lines.slice(2).join(' ').replace(/<[^>]+>/g, '');
            parsedSubtitles.push({ start, end, text });
          }
        }
      });
      console.log('[Subtítulos] Cargados exitosamente:', parsedSubtitles.length, 'líneas');
    } catch (e) {
      console.warn('[Subtítulos] Error cargando:', e);
    }
  }

  function parseSrtTime(str) {
    const parts = str.replace(',', '.').split(':');
    return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
  }

  function updateSubtitlesDisplay(curTime) {
    if (activeSubtitleLang === 'off' || !parsedSubtitles.length) {
      subtitlesOverlay.style.display = 'none';
      return;
    }
    const cue = parsedSubtitles.find(c => curTime >= c.start && curTime <= c.end);
    if (cue) {
      subtitlesOverlay.style.display = 'block';
      subtitlesText.textContent = cue.text;
    } else {
      subtitlesText.textContent = '';
    }
  }

  btnFullscreen.onclick = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  btnPip.onclick = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && videoElem.readyState >= 1) {
        await videoElem.requestPictureInPicture();
      }
    } catch (e) {}
  };

  function showControls() {
    playerControls.classList.remove('hidden');
    if (hideControlsTimer) clearTimeout(hideControlsTimer);
    hideControlsTimer = setTimeout(() => {
      if (!videoElem.paused && !liveDrawer.classList.contains('open')) playerControls.classList.add('hidden');
    }, 4000);
  }

  playerView.addEventListener('mousemove', showControls);
  playerView.addEventListener('click', showControls);

  // ========================================================
  // BÚSQUEDA Y FILTROS POR GÉNERO Y AÑO (ESTILO XUPER)
  // ========================================================
  let selectedFilterType = 'all';
  let selectedFilterGenre = '';
  let selectedFilterYear = '';
  let filterSearchTimer = null;

  const GENRE_SYNONYMS = {
    'accion': ['action', 'accion', 'acción'],
    'comedia': ['comedy', 'comedia'],
    'drama': ['drama'],
    'terror': ['horror', 'terror'],
    'ciencia ficcion': ['sci-fi', 'science fiction', 'ciencia ficcion', 'ciencia ficción', 'ficcion', 'ficción'],
    'aventura': ['adventure', 'aventura'],
    'animacion': ['animation', 'animacion', 'animación', 'anime'],
    'suspenso': ['thriller', 'suspenso', 'suspense', 'misterio', 'mystery'],
    'romance': ['romance', 'romantic'],
    'fantasia': ['fantasy', 'fantasia', 'fantasía'],
    'crimen': ['crime', 'crimen'],
    'familia': ['family', 'familia', 'familiar', 'infantil', 'kids'],
    'documental': ['documentary', 'documental']
  };

  function matchGenre(item, targetGenre) {
    if (!targetGenre) return true;
    const cleanTarget = targetGenre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const syns = GENRE_SYNONYMS[cleanTarget] || [cleanTarget];
    
    const itemGenres = (item.genres || []).map(g => (g || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    const itemCat = (item.category || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const itemRow = (item.row || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    return syns.some(s => itemGenres.some(ig => ig.includes(s)) || itemCat.includes(s) || itemRow.includes(s));
  }

  function matchYear(item, targetYear) {
    if (!targetYear) return true;
    const y = parseInt(item.year, 10);
    if (!y || isNaN(y)) return targetYear === 'clasicos';
    if (targetYear === '2026') return y === 2026;
    if (targetYear === '2025') return y === 2025;
    if (targetYear === '2024') return y === 2024;
    if (targetYear === '2023') return y === 2023;
    if (targetYear === '2022') return y === 2022;
    if (targetYear === '2021') return y === 2021;
    if (targetYear === '2020') return y === 2020;
    if (targetYear === '2015-2019') return y >= 2015 && y <= 2019;
    if (targetYear === '2010-2014') return y >= 2010 && y <= 2014;
    if (targetYear === '2000-2009') return y >= 2000 && y <= 2009;
    if (targetYear === 'clasicos') return y < 2000;
    return true;
  }

  function matchType(item, targetType) {
    if (!targetType || targetType === 'all') return true;
    const isSerie = item.kind === 'serie' || item.type === 'teleplay' || (item.category && item.category.includes('serie')) || (item.volumeCount && item.volumeCount > 1);
    if (targetType === 'movie') return !isSerie;
    if (targetType === 'serie') return isSerie;
    if (targetType === 'anime') return (item.category && item.category.includes('anime')) || (item.genres && item.genres.some(g => /anime/i.test(g)));
    if (targetType === 'kids') return (item.category && item.category.includes('infantil')) || (item.genres && item.genres.some(g => /infantil|famil/i.test(g)));
    return true;
  }

  function filterAndRenderItems() {
    if (!searchGrid) return;
    const q = (searchInputMain ? searchInputMain.value : '').trim().toLowerCase();
    const items = Array.from(allCatalogMap.values());

    const filtered = items.filter(it => {
      if (!matchType(it, selectedFilterType)) return false;
      if (!matchGenre(it, selectedFilterGenre)) return false;
      if (!matchYear(it, selectedFilterYear)) return false;
      if (q) {
        const title = (it.title || '').toLowerCase();
        const alias = (it.alias || '').toLowerCase();
        const actors = (it.actors || '').toLowerCase();
        const director = (it.director || '').toLowerCase();
        if (!title.includes(q) && !alias.includes(q) && !actors.includes(q) && !director.includes(q)) {
          return false;
        }
      }
      return true;
    });

    if (searchCount) {
      searchCount.textContent = `${filtered.length} títulos encontrados`;
    }
    searchGrid.innerHTML = '';
    if (!filtered.length) {
      searchGrid.innerHTML = `
        <div class="nf-empty-state">
          <strong>No se encontraron títulos con esos filtros.</strong>
          <span>Prueba cambiando el género, el año o el término de búsqueda.</span>
        </div>
      `;
      return;
    }

    filtered.forEach(item => {
      searchGrid.appendChild(createCard(item));
    });
  }

  async function openSearchOverlay(initialGenre = '', initialYear = '') {
    if (!searchOverlay) return;
    searchOverlay.style.display = 'flex';
    // El panel conserva el scroll de la vez anterior: si se abre a media
    // lista, el encabezado tapa la primera fila de resultados.
    searchOverlay.scrollTop = 0;
    if (initialGenre) selectedFilterGenre = initialGenre;
    if (initialYear) selectedFilterYear = initialYear;

    document.querySelectorAll('#nf-filter-types .nf-filter-pill').forEach(b => {
      b.classList.toggle('active', b.dataset.type === selectedFilterType);
    });
    document.querySelectorAll('#nf-filter-genres .nf-filter-pill').forEach(b => {
      b.classList.toggle('active', (b.dataset.genre || '') === selectedFilterGenre);
    });
    document.querySelectorAll('#nf-filter-years .nf-filter-pill').forEach(b => {
      b.classList.toggle('active', (b.dataset.year || '') === selectedFilterYear);
    });

    filterAndRenderItems();

    if (selectedFilterGenre) {
      try {
        const res = await fetchJson('/search?value=' + encodeURIComponent(selectedFilterGenre));
        if (res && res.items) {
          res.items.forEach(it => allCatalogMap.set(it.id, it));
          filterAndRenderItems();
        }
      } catch(e) {}
    }

    setTimeout(() => {
      if (searchInputMain) searchInputMain.focus();
    }, 50);
  }

  function closeSearchOverlay() {
    if (!searchOverlay) return;
    searchOverlay.style.display = 'none';
    if (navItems.filter) navItems.filter.focus();
    else if (navItems.home) navItems.home.focus();
  }

  // Cableado de Filtros por Pills
  document.querySelectorAll('#nf-filter-types .nf-filter-pill').forEach(pill => {
    pill.onclick = () => {
      document.querySelectorAll('#nf-filter-types .nf-filter-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      selectedFilterType = pill.dataset.type || 'all';
      filterAndRenderItems();
    };
  });

  document.querySelectorAll('#nf-filter-genres .nf-filter-pill').forEach(pill => {
    pill.onclick = async () => {
      document.querySelectorAll('#nf-filter-genres .nf-filter-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      selectedFilterGenre = pill.dataset.genre || '';
      filterAndRenderItems();
      if (selectedFilterGenre) {
        try {
          const res = await fetchJson('/search?value=' + encodeURIComponent(selectedFilterGenre));
          if (res && res.items) {
            res.items.forEach(it => allCatalogMap.set(it.id, it));
            filterAndRenderItems();
          }
        } catch(e) {}
      }
    };
  });

  document.querySelectorAll('#nf-filter-years .nf-filter-pill').forEach(pill => {
    pill.onclick = () => {
      document.querySelectorAll('#nf-filter-years .nf-filter-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      selectedFilterYear = pill.dataset.year || '';
      filterAndRenderItems();
    };
  });

  if (searchInputMain) {
    searchInputMain.addEventListener('input', () => {
      if (filterSearchTimer) clearTimeout(filterSearchTimer);
      filterSearchTimer = setTimeout(async () => {
        const q = searchInputMain.value.trim();
        filterAndRenderItems();
        if (q.length >= 2) {
          try {
            const res = await fetchJson('/search?value=' + encodeURIComponent(q));
            if (res && res.items) {
              res.items.forEach(it => allCatalogMap.set(it.id, it));
              filterAndRenderItems();
            }
          } catch(e) {}
        }
      }, 300);
    });

    searchInputMain.addEventListener('keydown', e => {
      const code = e.keyCode || e.which;
      const key = e.key;
      if (key === 'ArrowDown') {
        e.preventDefault();
        const firstPill = searchOverlay.querySelector('#nf-filter-types .nf-filter-pill');
        if (firstPill) firstPill.focus();
      } else if (key === 'Escape' || (key === 'Backspace' && searchInputMain.value === '') || code === 461) {
        e.preventDefault();
        closeSearchOverlay();
      }
    });
  }

  if (searchClearBtn) {
    searchClearBtn.onclick = () => {
      if (searchInputMain) {
        searchInputMain.value = '';
        filterAndRenderItems();
        searchInputMain.focus();
      }
    };
  }

  if (searchCloseBtn) {
    searchCloseBtn.onclick = () => {
      closeSearchOverlay();
    };
  }

  // Navegación dentro y fuera de los campos de búsqueda secundarios con D-Pad
  [liveSearchInput, radioSearchInput].forEach(inp => {
    if (!inp) return;
    inp.addEventListener('keydown', e => {
      const key = e.key;
      const code = e.keyCode || e.which;

      if (key === 'Escape' || key === 'Backspace' || code === 461) {
        if (inp.value === '') {
          e.preventDefault();
          inp.blur();
          if (navItems.home) navItems.home.focus();
        }
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        inp.blur();
        if (inp === liveSearchInput) {
          const firstPill = liveCategoriesContainer.querySelector('.nf-pill');
          if (firstPill) firstPill.focus();
        } else if (inp === radioSearchInput) {
          const firstRadio = radioGrid.querySelector('.nf-radio-card');
          if (firstRadio) firstRadio.focus();
        } else {
          moveFocus('down');
        }
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        inp.blur();
        if (navItems.home) navItems.home.focus();
      }
    });
  });

  // ========================================================
  // MOTOR DE NAVEGACIÓN ESPACIAL PARA CONTROL REMOTO (LG TV)
  // ========================================================
  function getVisibleFocusables() {
    let scope = document;
    if (searchOverlay && searchOverlay.style.display === 'flex') {
      scope = searchOverlay;
    } else if (liveDrawer.classList.contains('open')) {
      scope = liveDrawer;
    } else if (optionsBackdrop.style.display === 'flex') {
      scope = optionsBackdrop;
    } else if (modalBackdrop.style.display === 'flex') {
      scope = modalBackdrop;
    } else if (playerView.style.display === 'block') {
      scope = playerView;
    } else if (searchResultsModal && searchResultsModal.style.display === 'grid') {
      scope = searchResultsModal;
    }

    const elements = Array.from(scope.querySelectorAll('.nf-focusable, button, [tabindex="0"], input, select'));
    return elements.filter(el => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });
  }

  function moveFocus(direction) {
    const focusables = getVisibleFocusables();
    if (!focusables.length) return;

    let current = document.activeElement;
    if (!focusables.includes(current)) {
      focusables[0].focus({ preventScroll: true });
      return;
    }

    // ========================================================
    // CASO MODAL DE DETALLES (#nf-modal-backdrop) - TRAP DE FOCO ESTRICTO
    // ========================================================
    if (modalBackdrop && modalBackdrop.style.display === 'flex') {
      const modalClose = document.getElementById('nf-modal-close');
      const isPlay = (current === btnModalPlay);
      const isFav = (current === btnModalFav);
      const isClose = (current === modalClose);
      const isSeason = (seasonSelect && current === seasonSelect);
      const isEpisode = current && current.classList && current.classList.contains('nf-episode-item');

      const isSeries = episodesSection && window.getComputedStyle(episodesSection).display !== 'none';
      const allEpisodes = isSeries ? Array.from(episodesList.querySelectorAll('.nf-episode-item')) : [];

      // Si el elemento enfocado está fuera del modal por cualquier razón, enfocar Reproducir
      if (!isPlay && !isFav && !isClose && !isSeason && !isEpisode) {
        btnModalPlay.focus();
        return;
      }

      if (isPlay) {
        if (direction === 'right') {
          btnModalFav.focus();
        } else if (direction === 'left') {
          btnModalFav.focus();
        } else if (direction === 'up') {
          if (modalClose) modalClose.focus();
        } else if (direction === 'down') {
          if (isSeries && allEpisodes.length > 0) {
            allEpisodes[0].focus();
            allEpisodes[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else if (modalClose) {
            modalClose.focus();
          }
        }
        return;
      }

      if (isFav) {
        if (direction === 'left') {
          btnModalPlay.focus();
        } else if (direction === 'right') {
          btnModalPlay.focus();
        } else if (direction === 'up') {
          if (modalClose) modalClose.focus();
        } else if (direction === 'down') {
          if (isSeries && allEpisodes.length > 0) {
            allEpisodes[0].focus();
            allEpisodes[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else if (modalClose) {
            modalClose.focus();
          }
        }
        return;
      }

      if (isClose) {
        if (direction === 'down' || direction === 'left') {
          btnModalPlay.focus();
        } else if (direction === 'right') {
          btnModalFav.focus();
        } else if (direction === 'up') {
          btnModalPlay.focus();
        }
        return;
      }

      if (isSeason) {
        if (direction === 'up') {
          btnModalFav.focus();
          modalBackdrop.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (direction === 'down' || direction === 'left') {
          if (allEpisodes.length > 0) {
            allEpisodes[0].focus();
            allEpisodes[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
        return;
      }

      if (isEpisode) {
        const epIndex = allEpisodes.indexOf(current);
        if (direction === 'down') {
          if (epIndex >= 0 && epIndex < allEpisodes.length - 1) {
            const nextEp = allEpisodes[epIndex + 1];
            nextEp.focus();
            nextEp.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        } else if (direction === 'up') {
          if (epIndex > 0) {
            const prevEp = allEpisodes[epIndex - 1];
            prevEp.focus();
            prevEp.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            btnModalPlay.focus();
            modalBackdrop.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } else if (direction === 'right') {
          if (seasonSelect && window.getComputedStyle(seasonSelect).display !== 'none') {
            seasonSelect.focus();
          }
        }
        return;
      }

      return;
    }

    // ========================================================
    // CASO RADIO: BAJAR DESDE LA CUADRÍCULA A LA BARRA FLOTANTE
    // ========================================================
    if (direction === 'down' && sectionRadio && window.getComputedStyle(sectionRadio).display !== 'none') {
      if (radioBar && window.getComputedStyle(radioBar).display !== 'none') {
        if (current && current.classList && current.classList.contains('nf-radio-card')) {
          const curRect = current.getBoundingClientRect();
          const allCards = Array.from(radioGrid.querySelectorAll('.nf-radio-card'));
          const cardsBelow = allCards.filter(c => c !== current && c.getBoundingClientRect().top > curRect.bottom + 10);
          if (cardsBelow.length === 0) {
            lastFocusedRadioCard = current;
            radioPlayPause.focus();
            return;
          }
        }
      }
    }

    // ========================================================
    // CASO MODAL DE BÚSQUEDA Y FILTRO (#nf-search-overlay)
    // ========================================================
    if (searchOverlay && searchOverlay.style.display === 'flex') {
      const isCard = current.classList.contains('nf-card');
      const isPill = current.classList.contains('nf-filter-pill');
      const isInput = current === searchInputMain;
      const isClose = current === searchCloseBtn;

      // 1. Navegación vertical entre secciones del filtro
      if (direction === 'down') {
        if (isInput || isClose) {
          const firstPill = searchOverlay.querySelector('#nf-filter-types .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-types .nf-filter-pill');
          if (firstPill) { firstPill.focus({ preventScroll: true }); return; }
        } else if (isPill) {
          const currentTypeRow = current.closest('#nf-filter-types');
          const currentGenreRow = current.closest('#nf-filter-genres');
          const currentYearRow = current.closest('#nf-filter-years');

          if (currentTypeRow) {
            const nextPill = searchOverlay.querySelector('#nf-filter-genres .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-genres .nf-filter-pill');
            if (nextPill) { nextPill.focus({ preventScroll: true }); return; }
          } else if (currentGenreRow) {
            const nextPill = searchOverlay.querySelector('#nf-filter-years .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-years .nf-filter-pill');
            if (nextPill) { nextPill.focus({ preventScroll: true }); return; }
          } else if (currentYearRow) {
            const firstCard = searchGrid.querySelector('.nf-card');
            if (firstCard) {
              firstCard.focus({ preventScroll: true });
              firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
              return;
            }
          }
        }
      } else if (direction === 'up') {
        if (isPill) {
          const currentTypeRow = current.closest('#nf-filter-types');
          const currentGenreRow = current.closest('#nf-filter-genres');
          const currentYearRow = current.closest('#nf-filter-years');

          if (currentYearRow) {
            const prevPill = searchOverlay.querySelector('#nf-filter-genres .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-genres .nf-filter-pill');
            if (prevPill) { prevPill.focus({ preventScroll: true }); return; }
          } else if (currentGenreRow) {
            const prevPill = searchOverlay.querySelector('#nf-filter-types .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-types .nf-filter-pill');
            if (prevPill) { prevPill.focus({ preventScroll: true }); return; }
          } else if (currentTypeRow) {
            if (searchInputMain) { searchInputMain.focus({ preventScroll: true }); return; }
          }
        } else if (isCard) {
          const curRect = current.getBoundingClientRect();
          const cards = Array.from(searchGrid.querySelectorAll('.nf-card'));
          const cardsAbove = cards.filter(c => c !== current && (c.getBoundingClientRect().top < curRect.top - 40));
          if (!cardsAbove.length) {
            const yearPill = searchOverlay.querySelector('#nf-filter-years .nf-filter-pill.active') || searchOverlay.querySelector('#nf-filter-years .nf-filter-pill');
            if (yearPill) {
              yearPill.focus({ preventScroll: true });
              yearPill.scrollIntoView({ behavior: 'smooth', block: 'center' });
              return;
            }
          }
        }
      }
    }

    // ========================================================
    // CASO ESPECIAL 1: Subir desde las filas de películas al Billboard
    // ========================================================
    if (direction === 'up' && vodContainer.style.display !== 'none' && (!searchOverlay || searchOverlay.style.display === 'none')) {
      const currentRow = current.closest('.nf-row');
      const firstRow = rowsContainer.querySelector('.nf-row');

      if (currentRow && (currentRow === firstRow || currentRow.previousElementSibling === null)) {
        if (btnBillboardPlay && window.getComputedStyle(billboard).display !== 'none') {
          btnBillboardPlay.focus({ preventScroll: true });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          document.documentElement.scrollTop = 0;
          document.body.scrollTop = 0;
          return;
        }
      } else if (current === btnBillboardPlay || current === btnBillboardInfo) {
        const targetNav = navItems[currentSection] || navItems.home;
        if (targetNav) {
          targetNav.focus({ preventScroll: true });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          document.documentElement.scrollTop = 0;
          document.body.scrollTop = 0;
          return;
        }
      }
    }

    // ========================================================
    // CASO ESPECIAL 2: Bajar desde la barra superior al Billboard y filas
    // ========================================================
    if (direction === 'down' && vodContainer.style.display !== 'none' && (!searchOverlay || searchOverlay.style.display === 'none')) {
      if (current.closest('.nf-navbar')) {
        if (btnBillboardPlay && window.getComputedStyle(billboard).display !== 'none') {
          btnBillboardPlay.focus({ preventScroll: true });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          document.documentElement.scrollTop = 0;
          document.body.scrollTop = 0;
          return;
        } else {
          const firstCard = rowsContainer.querySelector('.nf-card');
          if (firstCard) {
            firstCard.focus({ preventScroll: true });
            firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
        }
      } else if (current === btnBillboardPlay || current === btnBillboardInfo) {
        const firstCard = rowsContainer.querySelector('.nf-card');
        if (firstCard) {
          firstCard.focus({ preventScroll: true });
          firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
    }

    // ========================================================
    // GEOMETRÍA ESPACIAL ROBUSTA (Anti-Jitter y Bloqueo de Ejes)
    // ========================================================
    const curRect = current.getBoundingClientRect();
    const curCenter = {
      x: curRect.left + curRect.width / 2,
      y: curRect.top + curRect.height / 2
    };

    let bestCandidate = null;
    let minDistance = Infinity;

    focusables.forEach(el => {
      if (el === current) return;
      const r = el.getBoundingClientRect();
      const center = {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2
      };

      const dx = center.x - curCenter.x;
      const dy = center.y - curCenter.y;

      let isValid = false;
      let dist = Infinity;

      if (direction === 'down') {
        if (dy >= 30 && Math.abs(dy) >= Math.abs(dx) * 0.25) {
          isValid = true;
          dist = dy + Math.abs(dx) * 2.5;
        }
      } else if (direction === 'up') {
        if (dy <= -30 && Math.abs(dy) >= Math.abs(dx) * 0.25) {
          isValid = true;
          dist = Math.abs(dy) + Math.abs(dx) * 2.5;
        }
      } else if (direction === 'left') {
        if (dx <= -20 && Math.abs(dy) < 45) {
          isValid = true;
          dist = Math.abs(dx) + Math.abs(dy) * 3;
        }
      } else if (direction === 'right') {
        if (dx >= 20 && Math.abs(dy) < 45) {
          isValid = true;
          dist = Math.abs(dx) + Math.abs(dy) * 3;
        }
      }

      if (isValid && dist < minDistance) {
        minDistance = dist;
        bestCandidate = el;
      }
    });

    if (bestCandidate) {
      bestCandidate.focus({ preventScroll: true });
      if (bestCandidate.closest('.nf-navbar') || bestCandidate.closest('#nf-billboard') || bestCandidate === btnBillboardPlay || bestCandidate === btnBillboardInfo) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      } else {
        const row = bestCandidate.closest('.nf-row');
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } else {
          bestCandidate.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }
    }
  }

  // Atajos de Control Remoto y Teclado
  window.addEventListener('keydown', e => {
    const code = e.keyCode || e.which;
    const key = e.key;

    if (e.target && e.target.tagName === 'INPUT') {
      return; // Los inputs manejan su propio evento
    }

    // Tecla ATRÁS / BACK (webOS 461, Escape 27, Backspace 8)
    if (key === 'Escape' || key === 'Backspace' || code === 461) {
      e.preventDefault();
      if (searchOverlay && searchOverlay.style.display === 'flex') {
        closeSearchOverlay();
      } else if (liveDrawer.classList.contains('open')) {
        closeLiveDrawer();
      } else if (optionsBackdrop.style.display === 'flex') {
        optionsBackdrop.style.display = 'none';
        if (btnOptions) btnOptions.focus();
      } else if (playerView.style.display === 'block') {
        closePlayer();
      } else if (modalBackdrop.style.display === 'flex') {
        closeDetailModal();
      } else if (searchResultsModal && searchResultsModal.style.display === 'grid') {
        searchResultsModal.style.display = 'none';
      } else if (sectionLive.style.display === 'block' || sectionRadio.style.display === 'block') {
        setSection('home');
      } else if (currentSection === 'home' || currentSection === '') {
        if (window.webOS && typeof window.webOS.platformBack === 'function') {
          window.webOS.platformBack();
        }
      }
      return;
    }

    // ========================================================
    // CONTROL EN MODAL DE AJUSTES (IDIOMA, AUDIO, SUBTÍTULOS, VELOCIDAD)
    // ========================================================
    if (optionsBackdrop && optionsBackdrop.style.display === 'flex') {
      const audioBtns = Array.from(optAudioList.querySelectorAll('.nf-opt-btn'));
      const subsBtns = Array.from(optSubsList.querySelectorAll('.nf-opt-btn'));
      const speedBtns = Array.from(optSpeedList.querySelectorAll('.nf-opt-btn'));
      const fitBtns = Array.from(optFitList.querySelectorAll('.nf-opt-btn'));

      const rows = [
        [optionsClose],
        audioBtns,
        subsBtns,
        speedBtns,
        fitBtns
      ].filter(r => r && r.length > 0);

      const cur = document.activeElement;
      let rowIndex = rows.findIndex(r => r.includes(cur));
      let colIndex = rowIndex >= 0 ? rows[rowIndex].indexOf(cur) : -1;

      if (rowIndex === -1) {
        const defBtn = audioBtns.find(b => b.classList.contains('active')) || audioBtns[0] || optionsClose;
        if (defBtn) defBtn.focus();
        return;
      }

      if (key === 'ArrowRight') {
        e.preventDefault();
        const currentRow = rows[rowIndex];
        const nextCol = (colIndex + 1) % currentRow.length;
        currentRow[nextCol].focus();
        return;
      } else if (key === 'ArrowLeft') {
        e.preventDefault();
        const currentRow = rows[rowIndex];
        const prevCol = (colIndex - 1 + currentRow.length) % currentRow.length;
        currentRow[prevCol].focus();
        return;
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        if (rowIndex < rows.length - 1) {
          const nextRow = rows[rowIndex + 1];
          const target = nextRow.find(b => b.classList.contains('active')) || nextRow[Math.min(colIndex, nextRow.length - 1)] || nextRow[0];
          if (target) target.focus();
        }
        return;
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        if (rowIndex > 0) {
          const prevRow = rows[rowIndex - 1];
          const target = prevRow.find(b => b.classList.contains('active')) || prevRow[Math.min(colIndex, prevRow.length - 1)] || prevRow[0];
          if (target) target.focus();
        }
        return;
      } else if (key === 'Enter' || code === 13) {
        e.preventDefault();
        if (cur && typeof cur.click === 'function') {
          cur.click();
        }
        return;
      }
      return;
    }

    // ========================================================
    // CONTROL EN BARRA FLOTANTE DE RADIO (D-PAD & ATAJOS)
    // ========================================================
    const curElem = document.activeElement;
    const isRadioPlay = (curElem === radioPlayPause);
    const isRadioVol = (radioVolWrapper && curElem === radioVolWrapper);
    const isRadioClose = (curElem === radioClose);
    const isRadioBarActive = (isRadioPlay || isRadioVol || isRadioClose);

    if (isRadioBarActive) {
      if (key === 'ArrowRight') {
        e.preventDefault();
        if (isRadioPlay) {
          if (radioVolWrapper) radioVolWrapper.focus();
          else radioClose.focus();
        } else if (isRadioVol) {
          radioClose.focus();
        } else if (isRadioClose) {
          radioPlayPause.focus();
        }
        return;
      } else if (key === 'ArrowLeft') {
        e.preventDefault();
        if (isRadioClose) {
          if (radioVolWrapper) radioVolWrapper.focus();
          else radioPlayPause.focus();
        } else if (isRadioVol) {
          radioPlayPause.focus();
        } else if (isRadioPlay) {
          radioClose.focus();
        }
        return;
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        if (isRadioVol) {
          setRadioVolume(currentRadioVolume + 0.1);
        } else {
          if (lastFocusedRadioCard && typeof lastFocusedRadioCard.focus === 'function') {
            lastFocusedRadioCard.focus();
            lastFocusedRadioCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            const firstCard = radioGrid.querySelector('.nf-radio-card');
            if (firstCard) {
              firstCard.focus();
              firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }
        }
        return;
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        if (isRadioVol) {
          setRadioVolume(currentRadioVolume - 0.1);
        }
        return;
      } else if (key === 'Enter' || code === 13 || key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
        e.preventDefault();
        if (isRadioPlay) {
          radioPlayPause.click();
        } else if (isRadioClose) {
          radioClose.click();
        } else if (isRadioVol) {
          setRadioVolume(currentRadioVolume > 0.05 ? 0 : 1.0);
        }
        return;
      }
    }

    // Control en Reproductor de TV en Vivo
    if (playerView.style.display === 'block' && isLiveMode) {
      // Si el drawer está abierto, navegar arriba/abajo en la lista de canales
      if (liveDrawer.classList.contains('open')) {
        if (key === 'ArrowUp') { e.preventDefault(); moveFocus('up'); return; }
        if (key === 'ArrowDown') { e.preventDefault(); moveFocus('down'); return; }
        if (key === 'ArrowRight') { e.preventDefault(); closeLiveDrawer(); return; }
        if (key === 'Enter' || code === 13) {
          if (document.activeElement) document.activeElement.click();
          return;
        }
      }

      // Flechas ARRIBA y ABAJO para cambiar de canal directamente
      if (key === 'ArrowUp') {
        e.preventDefault();
        changeLiveChannel(1);
        return;
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        changeLiveChannel(-1);
        return;
      } else if (key === 'ArrowLeft') {
        // Flecha IZQUIERDA abre la lista de canales a la izquierda
        e.preventDefault();
        openLiveDrawer();
        return;
      } else if (key === 'PageUp' || code === 33) {
        changeLiveChannel(-1);
        return;
      } else if (key === 'PageDown' || code === 34) {
        changeLiveChannel(1);
        return;
      } else if (key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
        e.preventDefault();
        btnPlayPause.click();
        return;
      }
    }

    // ========================================================
    // CONTROL EN REPRODUCTOR VOD (PELÍCULAS Y SERIES)
    // NAVEGACIÓN D-PAD ENTRE BARRA DE PROCESO Y BOTONES
    // ========================================================
    if (playerView.style.display === 'block' && !isLiveMode) {
      showControls();

      // Botones activos en la fila inferior (en orden de izquierda a derecha)
      const bottomBtns = [
        btnPlayPause,
        btnBack5m,
        btnBack10,
        btnFwd10,
        btnFwd5m,
        inputJumpMin,
        btnJumpGo,
        btnNextEp,
        btnOptions,
        btnPip,
        btnFullscreen
      ].filter(btn => btn && window.getComputedStyle(btn).display !== 'none');

      let current = document.activeElement;
      const isSeekbar = (current === seekbarWrapper);
      const isTopBack = (current === btnClosePlayer);
      const btnIndex = bottomBtns.indexOf(current);
      const isBottomBtn = (btnIndex >= 0);

      // Si los controles estaban ocultos o el foco no estaba en un control del reproductor
      if (!isSeekbar && !isTopBack && !isBottomBtn) {
        if (key === 'ArrowUp') {
          e.preventDefault();
          seekbarWrapper.focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowDown') {
          e.preventDefault();
          btnPlayPause.focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowLeft') {
          e.preventDefault();
          seekRelative(-10);
          seekbarWrapper.focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowRight') {
          e.preventDefault();
          seekRelative(10);
          seekbarWrapper.focus({ preventScroll: true });
          return;
        } else if (key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
          e.preventDefault();
          btnPlayPause.click();
          return;
        }
      }

      // CASO 1: FOCO EN LA BARRA DE PROCESO (#nf-seekbar-wrapper)
      if (isSeekbar) {
        if (key === 'ArrowLeft') {
          e.preventDefault();
          seekRelative(-10);
          return;
        } else if (key === 'ArrowRight') {
          e.preventDefault();
          seekRelative(10);
          return;
        } else if (key === 'ArrowDown') {
          e.preventDefault();
          // Bajar a la fila de botones (enfocar Play/Pause)
          btnPlayPause.focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowUp') {
          e.preventDefault();
          // Subir al botón Volver Atrás
          btnClosePlayer.focus({ preventScroll: true });
          return;
        } else if (key === 'Enter' || code === 13) {
          e.preventDefault();
          btnPlayPause.click();
          return;
        } else if (key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
          e.preventDefault();
          btnPlayPause.click();
          return;
        }
      }

      // CASO 2: FOCO EN EL BOTÓN SUPERIOR ATRÁS (#nf-btn-close-player)
      if (isTopBack) {
        if (key === 'ArrowDown') {
          e.preventDefault();
          seekbarWrapper.focus({ preventScroll: true });
          return;
        } else if (key === 'Enter' || code === 13) {
          e.preventDefault();
          closePlayer();
          return;
        } else if (key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
          e.preventDefault();
          btnPlayPause.click();
          return;
        }
      }

      // CASO 3: FOCO EN LA FILA DE BOTONES INFERIORES
      if (isBottomBtn) {
        if (key === 'ArrowUp') {
          e.preventDefault();
          // Subir a la barra de proceso
          seekbarWrapper.focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowDown') {
          e.preventDefault();
          // Ocultar controles para visualización limpia
          playerControls.classList.add('hidden');
          current.blur();
          return;
        } else if (key === 'ArrowRight') {
          e.preventDefault();
          const nextIdx = (btnIndex + 1) % bottomBtns.length;
          bottomBtns[nextIdx].focus({ preventScroll: true });
          return;
        } else if (key === 'ArrowLeft') {
          e.preventDefault();
          const prevIdx = (btnIndex - 1 + bottomBtns.length) % bottomBtns.length;
          bottomBtns[prevIdx].focus({ preventScroll: true });
          return;
        } else if (key === 'Enter' || code === 13) {
          if (current !== inputJumpMin) {
            e.preventDefault();
            current.click();
          }
          return;
        } else if (key === ' ' || key === 'Play' || key === 'Pause' || code === 415 || code === 19) {
          e.preventDefault();
          btnPlayPause.click();
          return;
        }
      }
    }

    // Navegación D-Pad en el menú / catálogo
    if (key === 'ArrowUp') {
      e.preventDefault();
      moveFocus('up');
    } else if (key === 'ArrowDown') {
      e.preventDefault();
      moveFocus('down');
    } else if (key === 'ArrowLeft') {
      e.preventDefault();
      moveFocus('left');
    } else if (key === 'ArrowRight') {
      e.preventDefault();
      moveFocus('right');
    } else if (key === 'Enter' || code === 13) {
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.click();
      }
    } else if (key === 'f' || key === 'F') {
      btnFullscreen.click();
    } else if (key === 'p' || key === 'P') {
      btnPip.click();
    }
  });

  // Sincronización visual global de foco para LG webOS TV / Control Remoto
  document.addEventListener('focusin', e => {
    document.querySelectorAll('.nf-focus').forEach(el => {
      if (el !== e.target) el.classList.remove('nf-focus');
    });
    if (e.target && e.target.classList) {
      e.target.classList.add('nf-focus');
    }
  });

  document.addEventListener('focusout', e => {
    if (e.target && e.target.classList) {
      e.target.classList.remove('nf-focus');
    }
  });

  window.addEventListener('scroll', () => {
    const nav = document.getElementById('nf-navbar');
    if (window.scrollY > 40) nav.classList.add('scrolled');
    else nav.classList.remove('scrolled');
  });

  // Conexión persistente con servicio Luna en LG webOS
  function initWebOSService() {
    if (window.webOS && window.webOS.service) {
      try {
        window.webOS.service.request('luna://com.webosflux.xuptertv.fidelity.service', {
          method: 'keepAlive',
          parameters: { subscribe: true },
          resubscribe: true,
          onSuccess: function() { console.log('[webOS] Servicio activo y conectado.'); },
          onFailure: function(e) { console.warn('[webOS] keepAlive fallo:', e); }
        });
        setInterval(function() {
          try {
            window.webOS.service.request('luna://com.webosflux.xuptertv.fidelity.service', {
              method: 'heartbeat',
              parameters: {},
              onSuccess: function() {},
              onFailure: function() {}
            });
          } catch (_) {}
        }, 15000);
      } catch (err) {
        console.warn('[webOS] Error inicializando servicio:', err);
      }
    }
  }

  // Adaptación de resolución para cualquier televisor (720p HD, 1080p FHD, 4K UHD)
  function applyAdaptiveResolution() {
    try {
      const w = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || (window.screen && window.screen.width) || 1920;
      const h = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || (window.screen && window.screen.height) || 1080;
      console.log('[Adaptive Resolution] Detectada resolución de TV:', w, 'x', h);

      if (w <= 1366 || h <= 768) {
        document.body.classList.add('tv-res-720p');
        document.body.classList.remove('tv-res-1080p', 'tv-res-4k');
      } else if (w >= 2560) {
        document.body.classList.add('tv-res-4k');
        document.body.classList.remove('tv-res-720p', 'tv-res-1080p');
      } else {
        document.body.classList.add('tv-res-1080p');
        document.body.classList.remove('tv-res-720p', 'tv-res-4k');
      }
    } catch (e) {
      console.warn('[Adaptive Resolution] Error:', e);
    }
  }

  window.addEventListener('resize', applyAdaptiveResolution);
  applyAdaptiveResolution();

  window.addEventListener('DOMContentLoaded', () => {
    applyAdaptiveResolution();
    initWebOSService();
    loadCatalog();
    setTimeout(() => {
      if (navItems.home) navItems.home.focus();
    }, 500);
  });
})();
