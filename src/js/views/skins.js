import { t, tp, isEn } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, fmtFullNum, fmtNum, fmtBytes, normalizeError } from '../ui.js';
import { loadSkinImageWithFallback, renderSkin2D, createSkin3DViewer } from '../skin-render.js';

function getTabs() {
  return [
    ['trending7', t('Популярные', 'Trending')],
    ['trending30', t('Тренды 30 дн.', 'Top 30d')],
    ['all', t('Все скины', 'All skins')],
    ['player', t('По нику', 'By username')],
    ['saved', t('Мои скины', 'My skins')],
  ];
}

function getQuickChips() {
  return [
    ['girl', t('Девушки', 'Girls'), 'search'],
    ['boy', t('Парни', 'Boys'), 'search'],
    ['knight', t('Рыцари', 'Knights'), 'search'],
    ['anime', t('Аниме', 'Anime'), 'search'],
    ['demon', t('Демоны', 'Demons'), 'search'],
    ['angel', t('Ангелы', 'Angels'), 'search'],
    ['cat', t('Котики', 'Cats'), 'search'],
    ['dragon', t('Драконы', 'Dragons'), 'search'],
    ['frog', t('Лягушки', 'Frogs'), 'search'],
    ['hoodie', t('Худи', 'Hoodies'), 'search'],
    ['cyber', t('Кибер', 'Cyber'), 'search'],
    ['christmas', t('Рождество', 'Christmas'), 'tag'],
  ];
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(t('Не удалось прочитать PNG-файл.', 'Failed to read PNG file.')));
    reader.readAsDataURL(file);
  });
}

export function createSkinsView(ctx) {
  let rootEl = null;
  const boundRoots = new WeakSet();
  let drawerCtl = null;
  let viewer3d = null;
  let tagsLoaded = false;
  let extraTags = [];
  let searchTimer = 0;

  const state = ctx.state.skins || (ctx.state.skins = {
    tab: 'trending7',
    mode: 'trending7',
    query: '',
    activeChip: '',
    page: 1,
    perPage: 24,
    total: 0,
    lastPage: 1,
    hasMore: false,
    items: [],
    saved: [],
    loading: false,
    error: null,
    requestId: 0,
  });

  function activeSkin() {
    return ctx.data.settings.activeSkin || null;
  }

  function renderActiveBanner() {
    const act = activeSkin();
    const isMs = ctx.data.account.loggedIn && !ctx.data.account.offline;
    return `<section class="skins-active-bar reveal" style="--i:1">
      <div class="skins-active-left">
        <span class="skins-active-thumb">
          ${act ? `<canvas class="skin-canvas" data-active-skin-canvas width="40" height="40"></canvas>` : icon('user', 20)}
        </span>
        <div class="skins-active-copy">
          <div class="skins-active-title">${act ? esc(act.name) : t('Активный скин не выбран', 'No active skin selected')}</div>
          <div class="skins-active-meta">${
            act
              ? `${act.variant === 'slim' ? t('Тонкие руки (Alex)', 'Slim arms (Alex)') : t('Классика (Steve)', 'Classic (Steve)')} · ${
                  act.appliedOnline
                    ? t('применён в аккаунте Microsoft', 'applied to Microsoft account')
                    : isMs
                      ? t('сохранён локально, можно загрузить в Microsoft', 'saved locally, ready to upload to Microsoft')
                      : t('сохранён локально · подставится в одиночке', 'saved locally · used in singleplayer')
                }`
              : isMs
                ? t('Выберите скин ниже и нажмите «Применить», чтобы загрузить его прямо в аккаунт Minecraft.', 'Pick a skin below and click “Apply” to upload it straight to your Minecraft account.')
                : t('Миллионы бесплатных скинов. На локальном профиле выбранный скин автоматически подключается в одиночном мире при запуске; для смены на серверах Mojang нужен вход через Microsoft.', 'Millions of free skins. On a local profile, the selected skin is automatically applied in singleplayer on launch; changing it on Mojang servers requires signing in with Microsoft.')
          }</div>
        </div>
      </div>
      <div class="skins-active-actions">
        <input type="file" accept="image/png" id="skin-import-input" hidden>
        <button type="button" class="btn btn-ghost btn-sm" data-import-skin>${icon('plus', 14)} ${t('Свой PNG', 'Custom PNG')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-open-skins-dir>${icon('folder', 14)} ${t('Папка', 'Folder')}</button>
      </div>
    </section>`;
  }

  function renderControls() {
    const savedCount = state.saved.length;
    const isPlayer = state.tab === 'player';
    const isSaved = state.tab === 'saved';
    const quickChips = getQuickChips();
    return `<div class="skins-controls reveal" style="--i:1">
      <div class="browse-bar" style="margin-bottom:12px">
        <div class="subtabs" role="tablist" aria-label="${t('Разделы скинов', 'Skin sections')}">
          ${getTabs().map(
            ([id, label]) => `<button type="button" class="subtab${state.tab === id ? ' active' : ''}" role="tab" aria-selected="${state.tab === id}" data-skin-tab="${id}">${label}${id === 'saved' && savedCount ? ` <span class="count">${savedCount}</span>` : ''}</button>`
          ).join('')}
        </div>
      </div>
      ${
        isSaved
          ? ''
          : `<div class="browse-bar">
              <div class="lg search-shell" data-glass>
                <span class="lg__warp"></span><span class="lg__tint"></span>
                <span class="search-ic">${icon('search', 17)}</span>
                <input id="skins-search" type="search" placeholder="${isPlayer ? t('Ник игрока Minecraft: Notch, Dream, Technoblade…', 'Minecraft username: Notch, Dream, Technoblade…') : t('Поиск скинов: knight, anime, hoodie, cat, demon…', 'Search skins: knight, anime, hoodie, cat, demon…')}" autocomplete="off" spellcheck="false" value="${esc(state.query)}" aria-label="${t('Поиск скинов', 'Search skins')}">
              </div>
              <div class="filter-group">
                <button type="button" class="btn btn-ghost btn-sm" data-skin-search-btn>${icon('search', 14)} ${t('Найти', 'Search')}</button>
                ${state.mode === 'all' ? `<button type="button" class="btn btn-quiet btn-sm" data-skin-random title="${t('Случайная страница из 7+ млн скинов', 'Random page from 7M+ skins')}">${icon('refresh', 14)} ${t('Случайные', 'Random')}</button>` : ''}
              </div>
            </div>
            ${
              isPlayer
                ? ''
                : `<div class="skin-chips" role="group" aria-label="${t('Категории скинов', 'Skin categories')}">
                    ${quickChips.map(
                      ([slug, label, mode]) => `<button type="button" class="skin-chip${state.activeChip === slug ? ' is-on' : ''}" data-skin-chip="${esc(slug)}" data-chip-mode="${mode}">${esc(label)}</button>`
                    ).join('')}
                    ${extraTags
                      .filter((tag) => !quickChips.some(([s]) => s === tag.slug))
                      .slice(0, 6)
                      .map(
                        (tag) => `<button type="button" class="skin-chip${state.activeChip === tag.slug ? ' is-on' : ''}" data-skin-chip="${esc(tag.slug)}" data-chip-mode="tag">${esc(tag.name)} <span class="count">${fmtNum(tag.skinsCount)}</span></button>`
                      )
                      .join('')}
                  </div>`
            }`
      }
    </div>`;
  }

  function render() {
    return `<div class="view">
      <header class="view-head reveal" style="--i:0">
        <div>
          <h1>${t('Скины', 'Skins')}</h1>
          <p>${t('Миллионы скинов из открытых каталогов Crafty и MineSkin. Текстуры берутся напрямую с CDN Mojang, рендерятся в 3D и применяются в Microsoft-аккаунт или сохраняются локально.', 'Millions of skins from the open Crafty and MineSkin catalogs. Textures load directly from Mojang’s CDN, render in 3D, and apply to your Microsoft account or save locally.')}</p>
        </div>
      </header>
      ${renderActiveBanner()}
      ${renderControls()}
      <div id="skins-results" class="skins-results reveal" style="--i:2"></div>
    </div>`;
  }

  function skeletonGrid(count = 12) {
    return `<div class="skins-grid">${Array.from({ length: count })
      .map(
        () => `<div class="skin-card skin-card-sk" aria-hidden="true">
          <div class="sk skin-card-preview-sk"></div>
          <div class="sk" style="height:12px;width:68%;margin-top:10px"></div>
          <div class="sk" style="height:10px;width:44%;margin-top:6px"></div>
        </div>`
      )
      .join('')}</div>`;
  }

  function cardHtml(item, idx, savedIds, activeHash) {
    const isSaved = item.saved || savedIds.has(item.hash) || savedIds.has(item.id);
    const isApplied = item.applied || (activeHash && item.hash === activeHash);
    const isSlim = Boolean(item.slim || item.variant === 'slim');
    const stats = [];
    if (item.playersCount > 0) stats.push(t(`${fmtNum(item.playersCount)} игр.`, `${fmtNum(item.playersCount)} ${tp(item.playersCount, ['игр.', 'игр.', 'игр.'], 'player', 'players')}`));
    if (item.views > 0) stats.push(t(`${fmtNum(item.views)} просм.`, `${fmtNum(item.views)} ${tp(item.views, ['просм.', 'просм.', 'просм.'], 'view', 'views')}`));
    return `<article class="skin-card${isApplied ? ' is-applied' : ''}">
      <button type="button" class="skin-card-open" data-skin-open="${idx}" title="${t(`Открыть 3D-просмотр: ${esc(item.name)}`, `Open 3D preview: ${esc(item.name)}`)}">
        <div class="skin-preview">
          <canvas class="skin-canvas" data-skin-canvas="${idx}" width="80" height="160"></canvas>
          ${isApplied ? `<span class="skin-badge skin-badge-ok">${t('активен', 'active')}</span>` : isSaved ? `<span class="skin-badge">${t('сохранён', 'saved')}</span>` : ''}
          ${item.legacy ? '<span class="skin-badge skin-badge-left">64×32</span>' : ''}
        </div>
        <div class="skin-meta">
          <div class="skin-name">${esc(item.name)}</div>
          <div class="skin-sub">${isSlim ? 'Slim' : 'Classic'}${stats.length ? ` · ${esc(stats.join(' · '))}` : item.fileSize ? ` · ${esc(fmtBytes(item.fileSize))}` : ''}</div>
        </div>
      </button>
      <div class="skin-card-actions">
        <button type="button" class="btn btn-ghost btn-sm grow" data-skin-apply-quick="${idx}">${icon('check', 13)} ${isApplied ? t('Активен', 'Active') : t('Применить', 'Apply')}</button>
        <button type="button" class="icon-btn" data-skin-download-quick="${idx}" title="${t('Скачать PNG в Загрузки', 'Download PNG to Downloads')}" aria-label="${t(`Скачать ${esc(item.name)}`, `Download ${esc(item.name)}`)}">${icon('download', 15)}</button>
      </div>
    </article>`;
  }

  function currentList() {
    return state.tab === 'saved' ? state.saved : state.items;
  }

  async function paintActiveThumb() {
    if (!rootEl?.isConnected) return;
    const act = activeSkin();
    const canvas = rootEl.querySelector('[data-active-skin-canvas]');
    if (!act || !canvas) return;
    try {
      const img = await loadSkinImageWithFallback(
        { id: act.id, hash: act.hash, source: act.source === 'local' ? 'local' : 'saved', localOnly: true },
        ctx.api.invoke
      );
      if (!canvas.isConnected) return;
      renderSkin2D(canvas, img, { slim: act.variant === 'slim', scale: 5, view: 'head' });
    } catch {}
  }

  function paintCards(list) {
    if (!rootEl?.isConnected) return;
    list.forEach((item, idx) => {
      const canvas = rootEl.querySelector(`[data-skin-canvas="${idx}"]`);
      if (!canvas) return;
      const isLocal = state.tab === 'saved' || item.source === 'local';
      loadSkinImageWithFallback(isLocal ? { ...item, localOnly: true } : item, ctx.api.invoke)
        .then((img) => {
          if (!canvas.isConnected) return;
          renderSkin2D(canvas, img, {
            slim: Boolean(item.slim || item.variant === 'slim'),
            scale: 4,
            view: 'front',
          });
        })
        .catch(() => {
          if (canvas.isConnected) canvas.classList.add('is-broken');
        });
    });
  }

  function updateResultsDom() {
    if (!rootEl?.isConnected) return;
    const box = rootEl.querySelector('#skins-results');
    if (!box) return;
    const list = currentList();
    const savedIds = new Set(state.saved.flatMap((s) => [s.id, s.hash]));
    const activeHash = activeSkin()?.hash || '';

    if (state.loading) {
      box.innerHTML = skeletonGrid(12);
      return;
    }
    if (state.error) {
      box.innerHTML = `<div class="results-empty" role="alert">
        <h3>${t('Не удалось загрузить скины', 'Could not load skins')}</h3>
        <p>${esc(state.error)}</p>
        <button type="button" class="btn btn-ghost btn-sm" data-skin-retry>${icon('refresh', 14)} ${t('Повторить', 'Retry')}</button>
      </div>`;
      return;
    }
    if (!list.length) {
      box.innerHTML = state.tab === 'saved'
        ? `<div class="results-empty"><h3>${t('Пока нет сохранённых скинов', 'No saved skins yet')}</h3><p>${t('Нажмите «Сохранить» на любом скине из каталога или загрузите свой PNG-файл кнопкой «Свой PNG».', 'Click “Save” on any catalog skin or import your own PNG with “Custom PNG”.')}</p></div>`
        : state.tab === 'player' && !state.query.trim()
          ? `<div class="results-empty"><h3>${t('Поиск по нику игрока', 'Search by player username')}</h3><p>${t('Введите никнейм Minecraft (например, Notch, Dream или Technoblade) и нажмите Enter.', 'Enter a Minecraft username (e.g., Notch, Dream, or Technoblade) and press Enter.')}</p></div>`
          : `<div class="results-empty"><h3>${t('По этому запросу ничего не найдено', 'No skins found')}</h3><p>${t('Попробуйте английское ключевое слово (knight, cat, hoodie, demon) или переключитесь на вкладку «Все скины».', 'Try a keyword like knight, cat, hoodie, or demon, or switch to the “All skins” tab.')}</p></div>`;
      return;
    }

    const totalText = state.tab === 'saved'
      ? t(`Сохранено ${fmtFullNum(list.length)} ${tp(list.length, ['скин', 'скина', 'скинов'], 'skin', 'skins')}`, `${fmtFullNum(list.length)} saved ${tp(list.length, ['скин', 'скина', 'скинов'], 'skin', 'skins')}`)
      : state.mode === 'trending7'
        ? t('Тренды за 7 дней · топ Crafty', '7-day trends · Crafty top')
        : state.mode === 'trending30'
          ? t('Тренды за 30 дней · топ Crafty', '30-day trends · Crafty top')
          : state.mode === 'player'
            ? t(`Найдено ${fmtFullNum(list.length)} ${tp(list.length, ['скин', 'скина', 'скинов'], 'skin', 'skins')} игрока`, `Found ${fmtFullNum(list.length)} player ${tp(list.length, ['скин', 'скина', 'скинов'], 'skin', 'skins')}`)
            : t(`В каталоге ${fmtFullNum(state.total)} ${tp(state.total, ['скин', 'скина', 'скинов'], 'skin', 'skins')}`, `${fmtFullNum(state.total)} ${tp(state.total, ['скин', 'скина', 'скинов'], 'skin', 'skins')} in catalog`);

    const pager = state.tab === 'saved' || state.mode === 'player' || state.lastPage <= 1
      ? ''
      : `<div class="pager skins-pager">
          <button type="button" class="btn btn-ghost btn-sm" data-skin-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>${icon('arrowLeft', 14)} ${t('Назад', 'Previous')}</button>
          <form class="skin-page-jump" data-skin-jump-form>
            <span class="muted">${t('стр.', 'page')}</span>
            <input class="input skin-page-input" type="number" min="1" max="${state.lastPage}" value="${state.page}" aria-label="${t('Номер страницы', 'Page number')}">
            <span class="muted">${t('из', 'of')} ${fmtFullNum(state.lastPage)}</span>
          </form>
          <button type="button" class="btn btn-ghost btn-sm" data-skin-page="${state.page + 1}" ${!state.hasMore ? 'disabled' : ''}>${t('Вперёд', 'Next')} ${icon('arrowRight', 14)}</button>
        </div>`;

    box.innerHTML = `
      <div class="scope-line" style="margin-bottom:14px">
        <span class="scope-left">${icon('image', 14)} ${esc(totalText)}</span>
        ${state.tab !== 'saved' ? `<span class="muted" style="font-size:12px">${t('Источник:', 'Source:')} ${state.mode === 'all' || state.mode === 'search' ? 'MineSkin · 7M+' : 'Crafty · 39M+'}</span>` : ''}
      </div>
      <div class="skins-grid">${list.map((item, idx) => cardHtml(item, idx, savedIds, activeHash)).join('')}</div>
      ${pager}`;
    paintCards(list);
  }

  async function refreshSaved() {
    try {
      const saved = await ctx.api.invoke('skins_list_saved');
      state.saved = Array.isArray(saved) ? saved : [];
    } catch {
      state.saved = [];
    }
    syncSavedBadge();
  }

  function syncSavedBadge() {
    if (!rootEl?.isConnected) return;
    const btn = rootEl.querySelector('[data-skin-tab="saved"]');
    if (!btn) return;
    const n = state.saved.length;
    btn.innerHTML = `${t('Мои скины', 'My skins')}${n ? ` <span class="count">${n}</span>` : ''}`;
  }

  async function loadSkins() {
    const reqId = ++state.requestId;
    if (state.tab === 'saved') {
      state.loading = true;
      state.error = null;
      updateResultsDom();
      await refreshSaved();
      if (reqId !== state.requestId) return;
      state.loading = false;
      updateResultsDom();
      return;
    }
    if (state.tab === 'player' && !state.query.trim()) {
      state.items = [];
      state.loading = false;
      state.error = null;
      updateResultsDom();
      return;
    }
    state.loading = true;
    state.error = null;
    updateResultsDom();
    try {
      const res = await ctx.api.invoke('skins_search', {
        mode: state.mode,
        query: state.mode === 'tag' ? state.activeChip : state.query.trim(),
        page: state.page,
        limit: state.perPage,
      });
      if (reqId !== state.requestId) return;
      state.items = Array.isArray(res?.items) ? res.items : [];
      state.page = Number(res?.page) || state.page;
      state.total = Number(res?.total) || state.items.length;
      state.lastPage = Math.max(1, Number(res?.lastPage) || 1);
      state.hasMore = Boolean(res?.hasMore);
      state.loading = false;
    } catch (error) {
      if (reqId !== state.requestId) return;
      state.loading = false;
      state.error = normalizeError(error);
    }
    updateResultsDom();
  }

  async function applySkinItem(item, variant) {
    const model = variant || (item.slim || item.variant === 'slim' ? 'slim' : 'classic');
    try {
      const outcome = await ctx.api.invoke('skins_apply', {
        hashOrId: item.hash || item.id,
        name: item.name,
        variant: model,
        source: item.source || 'crafty',
      });
      if (outcome?.activeSkin) {
        ctx.data.settings.activeSkin = outcome.activeSkin;
      }
      await refreshSaved();
      refreshActiveBanner();
      updateResultsDom();
      ctx.toast(outcome?.message || t('Скин применён.', 'Skin applied.'), outcome?.appliedOnline ? 'success' : 'info', 5600);
      return outcome;
    } catch (error) {
      ctx.toast(normalizeError(error), 'error', 6500);
      throw error;
    }
  }

  async function saveSkinItem(item, variant) {
    const model = variant || (item.slim || item.variant === 'slim' ? 'slim' : 'classic');
    try {
      await ctx.api.invoke('skins_save', {
        hash: item.hash || item.id,
        name: item.name,
        variant: model,
        source: item.source || 'crafty',
      });
      await refreshSaved();
      updateResultsDom();
      ctx.toast(t(`«${item.name}» сохранён в «Мои скины».`, `“${item.name}” saved to “My skins”.`), 'success');
      return true;
    } catch (error) {
      ctx.toast(normalizeError(error), 'error', 6000);
      return false;
    }
  }

  async function downloadSkinItem(item) {
    try {
      const path = await ctx.api.invoke('skins_export', {
        hashOrId: item.hash || item.id,
        name: item.name,
      });
      ctx.toast(t(`PNG сохранён: ${path}`, `PNG saved: ${path}`), 'success', 5600);
    } catch (error) {
      ctx.toast(normalizeError(error), 'error', 6000);
    }
  }

  function refreshActiveBanner() {
    if (!rootEl?.isConnected) return;
    const old = rootEl.querySelector('.skins-active-bar');
    if (!old) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = renderActiveBanner();
    old.replaceWith(wrap.firstElementChild);
    void paintActiveThumb();
  }

  function openSkinDrawer(item) {
    ctx.closeDrawer();
    let variant = item.slim || item.variant === 'slim' ? 'slim' : 'classic';
    let showOverlay = true;
    let spinning = !document.body.classList.contains('reduce-motion') && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let loadedImg = null;
    const isSavedTab = state.tab === 'saved';
    const savedIds = new Set(state.saved.flatMap((s) => [s.id, s.hash]));
    const isSaved = isSavedTab || savedIds.has(item.hash) || savedIds.has(item.id);
    const isMs = ctx.data.account.loggedIn && !ctx.data.account.offline;

    const ctl = ctx.openDrawer({
      labelledBy: 'skin-drawer-title',
      html: `
        <button type="button" class="icon-btn drawer-close" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
        <div class="drawer-scroll">
          <div class="skin-drawer-head">
            <h2 id="skin-drawer-title">${esc(item.name)}</h2>
            <p class="muted" style="margin:4px 0 0;font-size:12.5px">
              ${item.legacy ? t('Формат 64×32 (классический) · ', 'Format 64×32 (legacy) · ') : t('Формат 64×64 · ', 'Format 64×64 · ')}
              ${item.source === 'local' ? t('Локальный файл', 'Local file') : item.source === 'mineskin' ? t('Каталог MineSkin', 'MineSkin catalog') : t('Каталог Crafty', 'Crafty catalog')}
              ${item.playersCount > 0 ? t(` · ${fmtFullNum(item.playersCount)} игроков`, ` · ${fmtFullNum(item.playersCount)} ${tp(item.playersCount, ['игроков', 'игроков', 'игроков'], 'player', 'players')}`) : ''}
            </p>
          </div>
          <div class="skin-3d-wrap">
            <div class="skin-3d-mount" id="skin-3d-mount"><span class="muted">${t('Загружаем текстуру…', 'Loading texture…')}</span></div>
            <p class="skin-3d-hint">${t('Потяните мышкой, чтобы повернуть', 'Drag to rotate')}</p>
          </div>
          <div class="skin-drawer-controls">
            <div class="seg" role="group" aria-label="${t('Модель рук', 'Arm model')}">
              <button type="button" class="seg-btn${variant === 'classic' ? ' active' : ''}" data-skin-var="classic">Classic (Steve)</button>
              <button type="button" class="seg-btn${variant === 'slim' ? ' active' : ''}" data-skin-var="slim">Slim (Alex)</button>
            </div>
            <div class="skin-view-btns">
              <button type="button" class="btn btn-ghost btn-sm" data-skin-pose="front">${t('Спереди', 'Front')}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-skin-pose="back">${t('Сзади', 'Back')}</button>
              <button type="button" class="btn btn-ghost btn-sm${spinning ? ' is-on' : ''}" data-skin-spin>${icon('refresh', 13)} ${t('Вращать', 'Spin')}</button>
              <button type="button" class="btn btn-ghost btn-sm is-on" data-skin-overlay>${icon('layers', 13)} ${t('Второй слой', 'Outer layer')}</button>
            </div>
          </div>
          <div class="skin-flat-row">
            <div class="skin-flat-card"><canvas id="skin-flat-front" width="64" height="128"></canvas><span>${t('Спереди', 'Front')}</span></div>
            <div class="skin-flat-card"><canvas id="skin-flat-back" width="64" height="128"></canvas><span>${t('Сзади', 'Back')}</span></div>
            <div class="skin-flat-card"><canvas id="skin-flat-head" width="64" height="64"></canvas><span>${t('Голова', 'Head')}</span></div>
          </div>
          <p class="dep-note">${
            isMs
              ? t('Кнопка «Применить» загрузит скин прямо в ваш Microsoft-аккаунт Minecraft через официальный API Mojang.', '“Apply” uploads this skin directly to your Minecraft Microsoft account via the official Mojang API.')
              : t('Вы используете локальный офлайн-профиль. При запуске игры Perihel автоматически подключит скин для одиночного мира (через ресурспак HeliosSkin.zip или папку CustomSkinLoader/OfflineSkins, если такой мод установлен). Для смены скина на онлайн-серверах войдите через Microsoft.', 'You are using a local offline profile. On launch, Perihel automatically applies this skin in singleplayer (via the HeliosSkin.zip resource pack or CustomSkinLoader/OfflineSkins if installed). Sign in with Microsoft to change skins on online servers.')
          }</p>
          ${isSavedTab ? `<div style="margin-top:14px"><button type="button" class="btn btn-quiet btn-sm" style="color:var(--danger)" data-skin-delete>${icon('trash', 14)} ${t('Удалить из «Моих скинов»', 'Remove from “My skins”')}</button></div>` : ''}
        </div>
        <div class="drawer-foot">
          <button type="button" class="btn btn-primary" data-skin-apply>${icon('check', 15)} ${t('Применить', 'Apply')}</button>
          <button type="button" class="btn btn-ghost" data-skin-save>${icon('plus', 15)} ${isSaved ? t('Обновить в моих', 'Update saved') : t('В мои скины', 'Save to My skins')}</button>
          <button type="button" class="btn btn-ghost" data-skin-download>${icon('download', 15)} ${t('Скачать PNG', 'Download PNG')}</button>
        </div>`,
      onClose: () => {
        viewer3d?.destroy();
        viewer3d = null;
        if (drawerCtl === ctl) drawerCtl = null;
      },
    });
    drawerCtl = ctl;

    const mount3d = ctl.el.querySelector('#skin-3d-mount');
    const rebuildPreviews = () => {
      if (!loadedImg || drawerCtl !== ctl) return;
      viewer3d?.destroy();
      viewer3d = createSkin3DViewer(mount3d, loadedImg, { slim: variant === 'slim', overlay: showOverlay, spin: spinning, unit: 6.2 });
      const front = ctl.el.querySelector('#skin-flat-front');
      const back = ctl.el.querySelector('#skin-flat-back');
      const head = ctl.el.querySelector('#skin-flat-head');
      if (front) renderSkin2D(front, loadedImg, { slim: variant === 'slim', scale: 4, view: 'front', overlay: showOverlay });
      if (back) renderSkin2D(back, loadedImg, { slim: variant === 'slim', scale: 4, view: 'back', overlay: showOverlay });
      if (head) renderSkin2D(head, loadedImg, { slim: variant === 'slim', scale: 8, view: 'head', overlay: showOverlay });
    };

    const isLocal = isSavedTab || item.source === 'local';
    loadSkinImageWithFallback(isLocal ? { ...item, localOnly: true } : item, ctx.api.invoke)
      .then((img) => {
        if (drawerCtl !== ctl) return;
        loadedImg = img;
        rebuildPreviews();
      })
      .catch((error) => {
        if (drawerCtl !== ctl) return;
        mount3d.innerHTML = `<span class="field-error">${esc(normalizeError(error))}</span>`;
      });

    ctl.el.addEventListener('click', async (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.skinVar) {
        variant = btn.dataset.skinVar === 'slim' ? 'slim' : 'classic';
        ctl.el.querySelectorAll('[data-skin-var]').forEach((b) => b.classList.toggle('active', b.dataset.skinVar === variant));
        const applyBtn = ctl.el.querySelector('[data-skin-apply]');
        if (applyBtn) {
          applyBtn.disabled = false;
          applyBtn.innerHTML = `${icon('check', 15)} ${t('Применить', 'Apply')}`;
        }
        rebuildPreviews();
        return;
      }
      if (btn.dataset.skinPose) {
        spinning = false;
        ctl.el.querySelector('[data-skin-spin]')?.classList.remove('is-on');
        viewer3d?.setView(btn.dataset.skinPose);
        return;
      }
      if (btn.matches('[data-skin-spin]')) {
        spinning = !spinning;
        btn.classList.toggle('is-on', spinning);
        viewer3d?.setSpin(spinning);
        return;
      }
      if (btn.matches('[data-skin-overlay]')) {
        showOverlay = !showOverlay;
        btn.classList.toggle('is-on', showOverlay);
        viewer3d?.setOverlay(showOverlay);
        return;
      }
      if (btn.matches('[data-skin-apply]')) {
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Применяем…', 'Applying…')}`;
        try {
          await applySkinItem(item, variant);
          btn.innerHTML = `${icon('check', 15)} ${t('Применён', 'Applied')}`;
        } catch {
          btn.disabled = false;
          btn.innerHTML = orig;
        }
        return;
      }
      if (btn.matches('[data-skin-save]')) {
        btn.disabled = true;
        const ok = await saveSkinItem(item, variant);
        btn.disabled = false;
        if (ok) btn.innerHTML = `${icon('check', 15)} ${t('Сохранено', 'Saved')}`;
        return;
      }
      if (btn.matches('[data-skin-download]')) {
        await downloadSkinItem(item);
        return;
      }
      if (btn.matches('[data-skin-delete]')) {
        const ok = await ctx.confirmDialog({
          title: t('Удалить скин из «Моих скинов»?', 'Remove skin from “My skins”?'),
          message: t(`Файл «${item.name}» будет удалён из папки Perihel.`, `“${item.name}” will be deleted from the Perihel folder.`),
          confirmText: t('Удалить', 'Delete'),
          danger: true,
        });
        if (!ok) return;
        try {
          const list = await ctx.api.invoke('skins_delete', { skinId: item.id });
          state.saved = Array.isArray(list) ? list : [];
          if (ctx.data.settings.activeSkin?.id === String(item.id).toLowerCase()) {
            ctx.data.settings.activeSkin = null;
            refreshActiveBanner();
          }
          syncSavedBadge();
          ctx.closeDrawer();
          updateResultsDom();
          ctx.toast(t('Скин удалён.', 'Skin removed.'), 'success');
        } catch (error) {
          ctx.toast(normalizeError(error), 'error');
        }
      }
    });
  }

  function triggerSearch() {
    clearTimeout(searchTimer);
    const q = state.query.trim();
    state.activeChip = '';
    state.page = 1;
    if (state.tab === 'player') {
      state.mode = 'player';
    } else if (q) {
      state.mode = 'search';
    } else if (state.tab === 'all') {
      state.mode = 'all';
    } else {
      state.mode = state.tab;
    }
    void loadSkins();
  }

  function bindControls(root) {
    const search = root.querySelector('#skins-search');
    if (search) {
      search.addEventListener('input', () => {
        state.query = search.value;
        if (state.tab === 'player') return;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          if (!rootEl?.isConnected || ctx.state.route !== 'skins') return;
          triggerSearch();
        }, 420);
      });
      search.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          state.query = search.value;
          triggerSearch();
        }
        if (event.key === 'Escape' && search.value) {
          search.value = '';
          state.query = '';
          triggerSearch();
        }
      });
    }
    const importInput = root.querySelector('#skin-import-input');
    importInput?.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      importInput.value = '';
      if (!file) return;
      try {
        if (file.type !== 'image/png' && !/\.png$/i.test(file.name)) {
          throw new Error(t('Поддерживаются только PNG-скины (64×64 или 64×32).', 'Only PNG skins (64×64 or 64×32) are supported.'));
        }
        const base64 = await readFileAsBase64(file);
        const name = file.name.replace(/\.png$/i, '').slice(0, 48) || t('Мой скин', 'My skin');
        const saved = await ctx.api.invoke('skins_import', { name, variant: 'classic', pngBase64: base64 });
        await refreshSaved();
        ctx.toast(t(`Скин «${saved.name}» добавлен в «Мои скины».`, `Skin “${saved.name}” added to “My skins”.`), 'success');
        if (state.tab === 'saved') updateResultsDom();
        openSkinDrawer({ ...saved, source: 'local', textureUrl: '', slim: saved.variant === 'slim' });
      } catch (error) {
        ctx.toast(normalizeError(error), 'error', 6000);
      }
    });
  }

  function bindGlobal(root) {
    if (boundRoots.has(root)) return;
    boundRoots.add(root);

    root.addEventListener('submit', (event) => {
      const form = event.target.closest('[data-skin-jump-form]');
      if (!form) return;
      event.preventDefault();
      const input = form.querySelector('.skin-page-input');
      const next = Math.max(1, Math.min(state.lastPage, Math.trunc(Number(input?.value)) || 1));
      if (next !== state.page) {
        state.page = next;
        void loadSkins();
        document.getElementById('main')?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    root.addEventListener('click', async (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.matches('[data-import-skin]')) {
        root.querySelector('#skin-import-input')?.click();
        return;
      }
      if (btn.matches('[data-open-skins-dir]')) {
        try {
          await ctx.api.invoke('skins_open_folder');
        } catch (error) {
          ctx.toast(normalizeError(error), 'error');
        }
        return;
      }
      if (btn.dataset.skinTab) {
        clearTimeout(searchTimer);
        state.tab = btn.dataset.skinTab;
        state.page = 1;
        state.activeChip = '';
        if (state.tab !== 'player' && state.tab !== 'saved') state.mode = state.tab;
        if (state.tab === 'player') state.mode = 'player';
        state.query = '';
        ctx.rerender({ keepScroll: false });
        return;
      }
      if (btn.dataset.skinChip) {
        clearTimeout(searchTimer);
        const slug = btn.dataset.skinChip;
        const chipMode = btn.dataset.chipMode || 'search';
        if (state.activeChip === slug) {
          state.activeChip = '';
          state.query = '';
          state.mode = state.tab === 'trending30' || state.tab === 'all' ? state.tab : 'trending7';
        } else {
          state.activeChip = slug;
          state.mode = chipMode;
          state.query = chipMode === 'search' ? slug : '';
        }
        state.page = 1;
        ctx.rerender({ keepScroll: false });
        return;
      }
      if (btn.matches('[data-skin-search-btn]')) {
        const input = root.querySelector('#skins-search');
        if (input) state.query = input.value;
        triggerSearch();
        return;
      }
      if (btn.matches('[data-skin-random]')) {
        const maxRand = Math.min(state.lastPage || 1000, 5000);
        state.page = Math.max(1, Math.floor(Math.random() * maxRand) + 1);
        void loadSkins();
        document.getElementById('main')?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (btn.matches('[data-skin-retry]')) {
        void loadSkins();
        return;
      }
      if (btn.dataset.skinPage) {
        const next = Math.max(1, Math.min(state.lastPage, Number(btn.dataset.skinPage) || 1));
        if (next === state.page) return;
        state.page = next;
        void loadSkins();
        document.getElementById('main')?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (btn.dataset.skinOpen !== undefined) {
        const item = currentList()[Number(btn.dataset.skinOpen)];
        if (item) openSkinDrawer(item);
        return;
      }
      if (btn.dataset.skinApplyQuick !== undefined) {
        const item = currentList()[Number(btn.dataset.skinApplyQuick)];
        if (!item) return;
        btn.disabled = true;
        try {
          await applySkinItem(item);
        } catch {
          btn.disabled = false;
        }
        return;
      }
      if (btn.dataset.skinDownloadQuick !== undefined) {
        const item = currentList()[Number(btn.dataset.skinDownloadQuick)];
        if (item) await downloadSkinItem(item);
      }
    });
  }

  function mount(root) {
    rootEl = root;
    bindGlobal(root);
    bindControls(root);
    void paintActiveThumb();
    void refreshSaved().then(() => {
      if (rootEl?.isConnected && state.tab !== 'saved' && !state.loading) updateResultsDom();
    });
    if (!tagsLoaded) {
      ctx.api.invoke('skins_tags').then((tags) => {
        if (Array.isArray(tags) && tags.length) {
          tagsLoaded = true;
          extraTags = tags;
          const chipsEl = rootEl?.isConnected ? rootEl.querySelector('.skin-chips') : null;
          if (chipsEl && ctx.state.route === 'skins') {
            const quickChips = getQuickChips();
            const extraHtml = extraTags
              .filter((tag) => !quickChips.some(([s]) => s === tag.slug))
              .slice(0, 6)
              .map(
                (tag) => `<button type="button" class="skin-chip${state.activeChip === tag.slug ? ' is-on' : ''}" data-skin-chip="${esc(tag.slug)}" data-chip-mode="tag">${esc(tag.name)} <span class="count">${fmtNum(tag.skinsCount)}</span></button>`
              )
              .join('');
            if (extraHtml) chipsEl.insertAdjacentHTML('beforeend', extraHtml);
          }
        }
      }).catch(() => {});
    }
    void loadSkins();
  }

  return { render, mount };
}
