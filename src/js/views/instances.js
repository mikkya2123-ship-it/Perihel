import { openCleanupModal } from './cleanup-modal.js';
import { openLauncherImportModal, openShareExportModal } from './import-share-modal.js';
import { icon, instanceArt, loaderGlyph } from '../icons.js';
import { t, tp, isEn } from '../i18n.js';
import {
  esc,
  fmtPlaytime,
  fmtRelative,
  fmtDate,
  loaderLabel,
  normalizeError,
} from '../ui.js';
import { openEditInstanceModal } from './edit-instance.js';
import {
  renderWorldsTab,
  renderScreenshotsTab,
  renderInstanceModsTab,
  renderInstalledRowsHtml,
  hydrateScreenshots,
  openScreenshotLightbox,
  copySeedText,
} from './instance-extras.js';
import {
  renderOptimizerTab,
  loadOptimizerState,
  refreshOptimizerPreview,
  applyOptimizer,
  rollbackOptimizer,
  copyOptimizerFlags,
  optimizationBadgeText,
} from './optimizer-tab.js';

export function createInstancesView(ctx) {
  let rootEl = null;
  const art = (inst, size) => instanceArt(inst.avatar, size);
  let worldsCache = new Map();
  let shotsCache = new Map();
  let optCache = new Map();
  let modsLoading = new Set();
  let modQuery = '';
  let modTypeFilter = 'all';

  function activeTab() {
    const t = ctx.state.instanceTab;
    return t === 'mods' || t === 'worlds' || t === 'screenshots' || t === 'optimizer' ? t : 'overview';
  }

  function statsStripHtml(instances) {
    if (!instances.length) return '';
    const totalSecs = instances.reduce((acc, i) => acc + (Number(i.playtimeSecs) || 0), 0);
    const totalLaunches = instances.reduce((acc, i) => acc + (Number(i.launchCount) || 0), 0);
    const fav = [...instances].sort((a, b) => (Number(b.playtimeSecs) || 0) - (Number(a.playtimeSecs) || 0))[0];
    return `<div class="stats-strip reveal" style="--i:1">
      <div class="stat-pill"><span class="stat-k">${t('Всего в игре', 'Total playtime')}</span><strong class="stat-v">${esc(fmtPlaytime(totalSecs) === '-' ? t('0 мин', '0 min') : fmtPlaytime(totalSecs))}</strong></div>
      <div class="stat-pill"><span class="stat-k">${t('Запусков', 'Launches')}</span><strong class="stat-v">${totalLaunches}</strong></div>
      <div class="stat-pill"><span class="stat-k">${t('Сборок', 'Instances')}</span><strong class="stat-v">${instances.length}</strong></div>
      ${fav && fav.playtimeSecs > 0 ? `<div class="stat-pill"><span class="stat-k">${t('Любимая', 'Most played')}</span><strong class="stat-v">${esc(fav.name)}</strong></div>` : ''}
    </div>`;
  }

  function selected() {
    const id = ctx.state.selectedInstanceId;
    return ctx.data.instances.find((i) => i.id === id) || ctx.activeInstance || null;
  }

  function render() {
    const instances = ctx.data.instances;
    const sel = selected();
    return `<div class="view view-narrow">
      <header class="view-head reveal" style="--i:0">
        <div>
          <h1>${t('Инстансы', 'Instances')}</h1>
          <p>${t('Каждая сборка хранит свои моды, миры, ресурспаки и настройки отдельно. Общие библиотеки, ресурсы и Java кэшируются один раз на весь Perihel.', 'Each instance keeps its own mods, worlds, resource packs, and settings. Shared libraries, assets, and Java are cached once across Perihel.')}</p>
        </div>
        <div class="view-head-actions">
          <button type="button" class="btn btn-ghost" data-open-import-hub>${icon('archive', 16)} ${t('Импорт / Код', 'Import / Code')}</button>
          <button type="button" class="btn btn-primary" data-new-instance>${icon('plus', 16)} ${t('Новый инстанс', 'New instance')}</button>
        </div>
      </header>
      ${statsStripHtml(instances)}
      ${
        instances.length
          ? `<div class="instances-layout reveal" style="--i:1">
              <div class="instance-list" role="listbox" aria-label="${t('Инстансы', 'Instances')}">
                ${instances.map((inst) => rowHtml(inst, sel?.id)).join('')}
              </div>
              <div class="detail-panel" id="instance-detail">${sel ? detailHtml(sel) : ''}</div>
            </div>`
          : `<div class="empty-state reveal" style="--i:1">
              <h2>${t('Пока ни одного инстанса', 'No instances yet')}</h2>
              <p>${t('Создайте первый: выберите версию Minecraft и загрузчик. Perihel сам скачает официальные файлы при первом запуске.', 'Create your first one: pick a Minecraft version and loader. Perihel will download the official files on first launch.')}</p>
              <div class="empty-actions">
                <button type="button" class="btn btn-primary" data-new-instance>${icon('plus', 16)} ${t('Создать инстанс', 'Create instance')}</button>
                <button type="button" class="btn btn-ghost" data-go-versions>${icon('stack', 16)} ${t('Посмотреть все версии', 'Browse all versions')}</button>
              </div>
            </div>`
      }
    </div>`;
  }

  function rowHtml(inst, selectedId) {
    const live = ctx.isRunning(inst.id);
    return `<button type="button" class="instance-row${inst.id === selectedId ? ' is-selected' : ''}" role="option" aria-selected="${inst.id === selectedId}" data-select="${esc(inst.id)}">
      ${art(inst, 52)}
      <span class="ir-body">
        <span class="ir-name">${esc(inst.name)}</span>
        <span class="ir-meta"><span>${loaderGlyph(inst.loader, 13)}</span><span>${esc(loaderLabel(inst.loader))}${inst.loaderVersion ? ` ${esc(inst.loaderVersion)}` : ''} · ${esc(inst.versionId)}</span></span>
      </span>
      ${live ? `<span class="ir-live" title="${t('Игра запущена', 'Game is running')}"></span>` : ''}
      <span class="ir-chevron">${icon('chevronRight', 15)}</span>
    </button>`;
  }

  function detailHtml(inst) {
    const live = ctx.isRunning(inst.id);
    const isActive = ctx.data.settings.activeInstance === inst.id;
    const mods = ctx.state.installedMods.get(inst.id);
    return `<div class="detail-top">
        ${art(inst, 76)}
        <div class="detail-title-wrap">
          <h2 class="detail-title">${esc(inst.name)}</h2>
          <div class="instance-badges" style="margin-bottom:0">
            <span class="badge badge-line">${icon('stack', 14)} Minecraft ${esc(inst.versionId)}</span>
            <span class="badge">${loaderGlyph(inst.loader, 14)} ${esc(loaderLabel(inst.loader))}${inst.loaderVersion ? ` ${esc(inst.loaderVersion)}` : ''}</span>
            ${(() => {
              const b = optimizationBadgeText(inst);
              return b ? `<button type="button" class="badge badge-opt-link" data-jump-optimizer="${esc(inst.id)}">${icon('zap', 13)} ${esc(b)}</button>` : '';
            })()}
            ${live ? `<span class="badge badge-ok">${icon('play', 11)} ${t('запущен', 'running')}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="detail-actions">
        ${live
          ? `<button type="button" class="btn btn-ghost stop-btn" data-stop="${esc(inst.id)}">${icon('stop', 15)} ${t('Остановить игру', 'Stop game')}</button>
             <button type="button" class="btn btn-ghost" data-go-launch="${esc(inst.id)}">${icon('log', 15)} ${t('Логи и статус', 'Logs & status')}</button>`
          : isActive
            ? `<button type="button" class="btn btn-primary" data-play="${esc(inst.id)}">${icon('play', 15)} ${t('Играть', 'Play')}</button>`
            : `<button type="button" class="btn btn-ghost" data-activate-launch="${esc(inst.id)}">${icon('play', 15)} ${t('Сделать активным и играть', 'Set active & play')}</button>`}
        <button type="button" class="btn btn-ghost" data-edit-instance="${esc(inst.id)}">${icon('edit', 15)} ${t('Настроить', 'Configure')}</button>
        <button type="button" class="btn btn-ghost" data-open-mods="${esc(inst.id)}">${icon('prism', 15)} ${t('Моды', 'Mods')}</button>
      </div>
      <div class="detail-tabs subtabs" role="tablist" aria-label="${t('Разделы инстанса', 'Instance sections')}">
        <button type="button" class="subtab${activeTab() === 'overview' ? ' active' : ''}" role="tab" aria-selected="${activeTab() === 'overview'}" data-inst-tab="overview">${t('Обзор', 'Overview')}</button>
        <button type="button" class="subtab${activeTab() === 'optimizer' ? ' active' : ''}" role="tab" aria-selected="${activeTab() === 'optimizer'}" data-inst-tab="optimizer">${icon('zap', 13)} ${t('Оптимизация', 'Optimizer')}</button>
        <button type="button" class="subtab${activeTab() === 'mods' ? ' active' : ''}" role="tab" aria-selected="${activeTab() === 'mods'}" data-inst-tab="mods">${t('Моды', 'Mods')}${Array.isArray(mods) && mods.length ? ` <span class="count">${mods.length}</span>` : ''}</button>
        <button type="button" class="subtab${activeTab() === 'worlds' ? ' active' : ''}" role="tab" aria-selected="${activeTab() === 'worlds'}" data-inst-tab="worlds">${t('Миры и копии', 'Worlds & backups')}</button>
        <button type="button" class="subtab${activeTab() === 'screenshots' ? ' active' : ''}" role="tab" aria-selected="${activeTab() === 'screenshots'}" data-inst-tab="screenshots">${t('Скриншоты', 'Screenshots')}</button>
      </div>
      ${
        activeTab() === 'optimizer'
          ? `<div id="inst-tab-body">${renderOptimizerTab(inst, optCache.get(inst.id), live)}</div>`
          : activeTab() === 'mods'
          ? `<div id="inst-tab-body">${renderInstanceModsTab(inst, { loading: modsLoading.has(inst.id) && !Array.isArray(mods), items: mods || [] }, modQuery, modTypeFilter)}</div>`
          : activeTab() === 'worlds'
            ? `<div id="inst-tab-body">${renderWorldsTab(inst, worldsCache.get(inst.id) || { loading: true, worlds: [], backups: [] })}</div>`
            : activeTab() === 'screenshots'
              ? `<div id="inst-tab-body">${renderScreenshotsTab(inst, shotsCache.get(inst.id) || { loading: true, items: [] })}</div>`
              : `<div class="facts">
        <div class="fact">
          <div class="fact-label">${t('Последний запуск', 'Last played')}</div>
          <div class="fact-value">${esc(fmtRelative(inst.lastPlayed))}</div>
          <div class="fact-sub">${t(`Создан ${esc(fmtDate(inst.createdAt))}`, `Created ${esc(fmtDate(inst.createdAt))}`)}${inst.launchCount ? ` · ${inst.launchCount} ${tp(inst.launchCount, ['запуск', 'запуска', 'запусков'], 'launch', 'launches')}` : ''}</div>
        </div>
        <div class="fact">
          <div class="fact-label">${t('Наиграно', 'Playtime')}</div>
          <div class="fact-value">${esc(fmtPlaytime(inst.playtimeSecs))}</div>
          <div class="fact-sub">${inst.skinId ? t('Назначен свой скин', 'Custom skin set') : t('Суммарно в этом инстансе', 'Total in this instance')}</div>
        </div>
        <div class="fact">
          <div class="fact-label">${t('Память и окно', 'Memory & window')}</div>
          <div class="fact-value">${inst.memoryMb} ${t('МБ', 'MB')}</div>
          <div class="fact-sub">${inst.resolution ? `${inst.resolution.width}×${inst.resolution.height}` : t('Полный экран', 'Fullscreen')}</div>
        </div>
      </div>
      <p class="detail-desc">${esc(inst.notes?.trim() || t('Отдельная сборка со своими модами, мирами и настройками. Файлы игры лежат в общей библиотеке Perihel и не дублируются между инстансами.', 'Isolated instance with its own mods, worlds, and settings. Game files live in the shared Perihel library without duplication.'))}</p>
      <div class="detail-manage">
        ${inst.id !== ctx.data.settings.activeInstance ? `<button type="button" class="btn btn-quiet btn-sm" data-set-active="${esc(inst.id)}">${icon('check', 14)} ${t('Сделать активным', 'Set active')}</button>` : ''}
        <button type="button" class="btn btn-quiet btn-sm" data-folder="${esc(inst.id)}">${icon('folder', 14)} ${t('Папка сборки', 'Open folder')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-cleanup-mods="${esc(inst.id)}">${icon('sparkles', 14)} ${t('Очистить моды', 'Clean up mods')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-diagnose="${esc(inst.id)}">${icon('zap', 14)} ${t('Анализ логов', 'Analyze logs')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-share-instance="${esc(inst.id)}">${icon('copy', 14)} ${t('Поделиться', 'Share')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-export-mrpack="${esc(inst.id)}">${icon('upload', 14)} ${t('Экспорт .mrpack', 'Export .mrpack')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-duplicate="${esc(inst.id)}">${icon('copy', 14)} ${t('Дублировать', 'Duplicate')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-delete="${esc(inst.id)}" style="color:var(--danger)">${icon('trash', 14)} ${t('Удалить', 'Delete')}</button>
      </div>`
      }`;
  }

  async function loadWorlds(instId, force = false) {
    if (!force && worldsCache.has(instId) && !worldsCache.get(instId).loading) return;
    worldsCache.set(instId, { loading: true, worlds: [], backups: [] });
    if (selected()?.id === instId && activeTab() === 'worlds') updateDetail(rootEl);
    try {
      const [worlds, backups] = await Promise.all([
        ctx.api.invoke('list_worlds', { instanceId: instId }),
        ctx.api.invoke('list_world_backups', { instanceId: instId }),
      ]);
      worldsCache.set(instId, { loading: false, worlds: worlds || [], backups: backups || [] });
    } catch (err) {
      worldsCache.set(instId, { loading: false, worlds: [], backups: [] });
      ctx.toast(normalizeError(err), 'error');
    }
    if (rootEl?.isConnected && selected()?.id === instId && activeTab() === 'worlds') {
      updateDetail(rootEl);
    }
  }

  async function loadShots(instId, force = false) {
    if (!force && shotsCache.has(instId) && !shotsCache.get(instId).loading) {
      const body = rootEl?.querySelector('#inst-tab-body');
      if (body) void hydrateScreenshots(ctx, body, instId, shotsCache.get(instId).items);
      return;
    }
    shotsCache.set(instId, { loading: true, items: [] });
    if (selected()?.id === instId && activeTab() === 'screenshots') updateDetail(rootEl);
    try {
      const items = await ctx.api.invoke('list_screenshots', { instanceId: instId });
      shotsCache.set(instId, { loading: false, items: items || [] });
    } catch (err) {
      shotsCache.set(instId, { loading: false, items: [] });
      ctx.toast(normalizeError(err), 'error');
    }
    if (rootEl?.isConnected && selected()?.id === instId && activeTab() === 'screenshots') {
      updateDetail(rootEl);
      const body = rootEl.querySelector('#inst-tab-body');
      if (body) void hydrateScreenshots(ctx, body, instId, shotsCache.get(instId).items);
    }
  }

  async function loadInstMods(instId, force = false) {
    if (!force && ctx.state.installedMods.has(instId)) return;
    modsLoading.add(instId);
    if (selected()?.id === instId && activeTab() === 'mods') updateDetail(rootEl);
    try {
      const list = await ctx.api.invoke('list_instance_mods', { instanceId: instId });
      const clean = Array.isArray(list) ? list : [];
      ctx.state.installedMods.set(instId, clean);
      ctx.notifyModsChanged?.(instId, clean);
    } catch (err) {
      ctx.toast(normalizeError(err), 'error');
    } finally {
      modsLoading.delete(instId);
    }
    if (!rootEl?.isConnected || selected()?.id !== instId) return;
    if (activeTab() === 'mods') {
      updateDetail(rootEl);
    } else {
      syncModsTabBadge(instId);
    }
  }

  function syncModsTabBadge(instId) {
    const tabBtn = rootEl?.querySelector('[data-inst-tab="mods"]');
    if (!tabBtn) return;
    const mods = ctx.state.installedMods.get(instId);
    tabBtn.innerHTML = `${t('Моды', 'Mods')}${Array.isArray(mods) && mods.length ? ` <span class="count">${mods.length}</span>` : ''}`;
  }

  function patchInstModsList() {
    const sel = selected();
    const box = rootEl?.querySelector('[data-inst-mods-list]');
    if (!sel || !box) return;
    box.innerHTML = renderInstalledRowsHtml(ctx.state.installedMods.get(sel.id) || [], modQuery, modTypeFilter);
    ctx.addIconGuards?.(box);
  }

  function updateDetail(root) {
    if (!root) return;
    const sel = selected();
    if (!sel) return;
    const old = root.querySelector('#instance-detail');
    if (old) {
      old.innerHTML = detailHtml(sel);
      if (activeTab() === 'mods') ctx.addIconGuards?.(old);
    }
    root.querySelectorAll('.instance-row').forEach((row) => {
      const on = row.dataset.select === sel.id;
      row.classList.toggle('is-selected', on);
      row.setAttribute('aria-selected', String(on));
    });
  }

  async function mount(root) {
    rootEl = root;
    let editReturnHash = false;

    root.addEventListener('change', (event) => {
      const tgl = event.target.closest('[data-opt-toggle]');
      if (!tgl) return;
      const sel = selected();
      if (!sel) return;
      const st = optCache.get(sel.id);
      if (!st?.draft) return;
      st.draft[tgl.dataset.optToggle] = Boolean(tgl.checked);
      void refreshOptimizerPreview(ctx, sel.id, optCache, () => {
        if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
      });
    });

    root.addEventListener('input', (event) => {
      if (event.target.matches('[data-inst-mods-search]')) {
        modQuery = event.target.value;
        patchInstModsList();
      }
    });

    root.addEventListener('click', async (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.matches('[data-open-import-hub]')) {
        return openLauncherImportModal(ctx, 'launchers', () => {
          ctx.state.selectedInstanceId = ctx.data.settings.activeInstance;
          ctx.rerender({ keepScroll: true });
        });
      }
      if (btn.matches('[data-import-mrpack]')) {
        return openLauncherImportModal(ctx, 'modpack', () => {
          ctx.state.selectedInstanceId = ctx.data.settings.activeInstance;
          ctx.rerender({ keepScroll: true });
        });
      }
      if (btn.matches('[data-new-instance]')) return void ctx.openCreateModal();
      if (btn.matches('[data-go-versions]')) return void ctx.navigate('versions');
      if (btn.matches('[data-select]')) {
        ctx.state.selectedInstanceId = btn.dataset.select;
        modQuery = '';
        modTypeFilter = 'all';
        updateDetail(root);
        const sel = selected();
        if (sel) {
          void loadInstMods(sel.id, false);
          if (activeTab() === 'optimizer') {
            void loadOptimizerState(ctx, sel.id, optCache, () => {
              if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
            });
          }
          if (activeTab() === 'worlds') void loadWorlds(sel.id, false);
          if (activeTab() === 'screenshots') void loadShots(sel.id, false);
        }
        return;
      }
      const sel = selected();
      if (!sel) return;
      if (btn.matches('[data-jump-optimizer]')) {
        ctx.state.instanceTab = 'optimizer';
        updateDetail(root);
        void loadOptimizerState(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
        return;
      }
      if (btn.matches('[data-opt-refresh]')) {
        void loadOptimizerState(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
        return;
      }
      if (btn.matches('[data-opt-level]') || btn.matches('[data-opt-pick-rec]')) {
        const st = optCache.get(sel.id);
        if (!st?.draft) return;
        st.draft.level = btn.dataset.optLevel || btn.dataset.optPickRec;
        void refreshOptimizerPreview(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
        return;
      }
      if (btn.matches('[data-opt-gc]')) {
        const st = optCache.get(sel.id);
        if (!st?.draft) return;
        st.draft.gcMode = btn.dataset.optGc;
        void refreshOptimizerPreview(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
        return;
      }
      if (btn.matches('[data-opt-toggle-flags]')) {
        const st = optCache.get(sel.id);
        if (!st) return;
        st.showFlags = !st.showFlags;
        updateDetail(root);
        return;
      }
      if (btn.matches('[data-opt-copy-flags]')) return void copyOptimizerFlags(ctx, sel.id, optCache);
      if (btn.matches('[data-opt-apply]')) {
        return void applyOptimizer(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
      }
      if (btn.matches('[data-opt-rollback]')) {
        return void rollbackOptimizer(ctx, sel.id, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
        });
      }
      if (btn.matches('[data-inst-tab]')) {
        ctx.state.instanceTab = btn.dataset.instTab;
        updateDetail(root);
        if (activeTab() === 'optimizer') {
          void loadOptimizerState(ctx, sel.id, optCache, () => {
            if (rootEl?.isConnected && selected()?.id === sel.id && activeTab() === 'optimizer') updateDetail(rootEl);
          });
        }
        if (activeTab() === 'mods') void loadInstMods(sel.id, false);
        if (activeTab() === 'worlds') void loadWorlds(sel.id, false);
        if (activeTab() === 'screenshots') void loadShots(sel.id, false);
        return;
      }
      if (btn.matches('[data-refresh-inst-mods]')) return void loadInstMods(sel.id, true);
      if (btn.matches('[data-inst-mod-filter]')) {
        modTypeFilter = btn.dataset.instModFilter || 'all';
        updateDetail(root);
        return;
      }
      if (btn.matches('[data-inst-remove-mod]')) {
        const projectType = btn.getAttribute('data-remove-type') || 'mod';
        const filename = btn.getAttribute('data-remove-file');
        if (!filename) return;
        const folderLabel = projectType === 'mod' ? 'mods' : projectType === 'shader' ? 'shaderpacks' : projectType === 'resourcepack' ? 'resourcepacks' : 'datapacks';
        const ok = await ctx.confirmDialog({
          title: t('Удалить файл из инстанса?', 'Remove file from instance?'),
          message: t(`«${filename}» будет удалён из папки ${folderLabel} инстанса «${sel.name}».\nОтменить это действие нельзя.`, `"${filename}" will be deleted from the ${folderLabel} folder of "${sel.name}".\nThis action cannot be undone.`),
          confirmText: t('Удалить файл', 'Delete file'),
          danger: true,
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          const mods = await ctx.api.invoke('remove_mod', { instanceId: sel.id, projectType, filename });
          const list = Array.isArray(mods) ? mods : [];
          ctx.state.installedMods.set(sel.id, list);
          ctx.notifyModsChanged?.(sel.id, list);
          updateDetail(root);
          ctx.toast(t('Файл удалён.', 'File deleted.'), 'success', 2600);
        } catch (err) {
          btn.disabled = false;
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-cleanup-mods]')) {
        return void openCleanupModal(ctx, btn.dataset.cleanupMods, () => {
          void loadInstMods(sel.id, true);
        });
      }
      if (btn.matches('[data-refresh-worlds]')) return void loadWorlds(sel.id, true);
      if (btn.matches('[data-refresh-shots]')) return void loadShots(sel.id, true);
      if (btn.matches('[data-copy-seed]')) return void copySeedText(ctx, btn.dataset.copySeed);
      if (btn.matches('[data-play-world]')) {
        const folder = btn.dataset.playWorld;
        await ctx.activateInstance(sel.id, false);
        return void ctx.launchInstance(sel.id, { quickPlayWorld: folder });
      }
      if (btn.matches('[data-backup-world]')) {
        btn.disabled = true;
        try {
          await ctx.api.invoke('backup_world', { instanceId: sel.id, worldFolder: btn.dataset.backupWorld });
          ctx.toast(t('Точка сохранения мира создана.', 'World backup created.'), 'success', 3200);
          void loadWorlds(sel.id, true);
        } catch (err) {
          btn.disabled = false;
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-restore-backup]')) {
        const ok = await ctx.confirmDialog({
          title: t('Восстановить мир из копии?', 'Restore world from backup?'),
          message: t(`Текущий мир «${btn.dataset.backupWorldName || ''}» будет заменён выбранной точкой сохранения.`, `The current world "${btn.dataset.backupWorldName || ''}" will be replaced with the selected backup.`),
          confirmText: t('Восстановить', 'Restore'),
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          await ctx.api.invoke('restore_world_backup', { instanceId: sel.id, backupId: btn.dataset.restoreBackup });
          ctx.toast(t('Мир успешно восстановлен из копии.', 'World restored from backup.'), 'success', 4000);
          void loadWorlds(sel.id, true);
        } catch (err) {
          btn.disabled = false;
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-delete-backup]')) {
        const ok = await ctx.confirmDialog({
          title: t('Удалить копию мира?', 'Delete world backup?'),
          message: t('Архив точки сохранения будет удалён с диска.', 'The backup archive will be deleted from disk.'),
          confirmText: t('Удалить', 'Delete'),
          danger: true,
        });
        if (!ok) return;
        try {
          await ctx.api.invoke('delete_world_backup', { instanceId: sel.id, backupId: btn.dataset.deleteBackup });
          ctx.toast(t('Копия удалена.', 'Backup deleted.'), 'info', 2500);
          void loadWorlds(sel.id, true);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-open-shots-folder]')) {
        try {
          await ctx.api.invoke('open_screenshots_folder', { instanceId: sel.id });
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-open-shot]')) {
        return void openScreenshotLightbox(ctx, sel.id, btn.dataset.openShot);
      }
      if (btn.matches('[data-copy-shot]')) {
        try {
          await ctx.api.invoke('copy_screenshot', { instanceId: sel.id, filename: btn.dataset.copyShot });
          ctx.toast(t('Скриншот скопирован в буфер обмена.', 'Screenshot copied to clipboard.'), 'success', 2600);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-delete-shot]')) {
        const ok = await ctx.confirmDialog({
          title: t('Удалить скриншот?', 'Delete screenshot?'),
          message: t(`Файл «${btn.dataset.deleteShot}» будет удалён.`, `"${btn.dataset.deleteShot}" will be deleted.`),
          confirmText: t('Удалить', 'Delete'),
          danger: true,
        });
        if (!ok) return;
        try {
          const items = await ctx.api.invoke('delete_screenshot', { instanceId: sel.id, filename: btn.dataset.deleteShot });
          shotsCache.set(sel.id, { loading: false, items: items || [] });
          updateDetail(root);
          const body = root.querySelector('#inst-tab-body');
          if (body) void hydrateScreenshots(ctx, body, sel.id, items || []);
          ctx.toast(t('Скриншот удалён.', 'Screenshot deleted.'), 'info', 2400);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-diagnose]')) {
        return void ctx.openCrashModal?.(sel.id, null);
      }
      if (btn.matches('[data-share-instance]')) {
        return openShareExportModal(ctx, sel);
      }
      if (btn.matches('[data-export-mrpack]')) {
        return void ctx.openExportMrpackModal?.(sel.id);
      }
      if (btn.matches('[data-play]')) return void ctx.launchInstance(sel.id);
      if (btn.matches('[data-stop]')) return void ctx.stopInstance(sel.id);
      if (btn.matches('[data-go-launch]')) {
        await ctx.activateInstance(sel.id, true);
        return;
      }
      if (btn.matches('[data-activate-launch]')) {
        await ctx.activateInstance(sel.id, false);
        return void ctx.launchInstance(sel.id);
      }
      if (btn.matches('[data-edit-instance]')) {
        openEditInstanceModal(ctx, sel.id);
        return;
      }
      if (btn.matches('[data-open-mods]')) {
        ctx.state.modsTargetId = sel.id;
        ctx.navigate('mods');
        return;
      }
      if (btn.matches('[data-set-active]')) {
        await ctx.activateInstance(sel.id, false);
        updateDetail(root);
        ctx.renderRail?.();
        ctx.toast(t(`Активный инстанс: «${sel.name}».`, `Active instance: "${sel.name}".`), 'success');
        return;
      }
      if (btn.matches('[data-folder]')) {
        try {
          await ctx.api.invoke('open_instance_folder', { instanceId: sel.id });
        } catch (error) {
          ctx.toast(String(error?.message || error), 'error');
        }
        return;
      }
      if (btn.matches('[data-duplicate]')) {
        btn.disabled = true;
        try {
          const data = await ctx.api.invoke('duplicate_instance', { instanceId: sel.id });
          ctx.applyBootstrap(data);
          ctx.state.selectedInstanceId = data.settings.activeInstance;
          ctx.rerender({ keepScroll: true });
          ctx.toast(t(`Создана копия «${sel.name}» вместе с файлами сборки.`, `Created a copy of "${sel.name}" with all instance files.`), 'success', 5600);
        } catch (error) {
          btn.disabled = false;
          ctx.toast(String(error?.message || error), 'error');
        }
        return;
      }
      if (btn.matches('[data-delete]')) {
        const modal = ctx.openModal?.({
          className: 'modal-confirm',
          html: `<header class="modal-head"><div><h2 id="modal-title" class="modal-title">${t(`Удалить «${esc(sel.name)}»?`, `Delete "${esc(sel.name)}"?`)}</h2></div><button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button></header>
            <div class="modal-body">
              <label class="checkbox-row"><input type="checkbox" id="del-files-checked" checked> ${t(`Удалить и папку с мирами, модами и настройками (${esc(sel.id.slice(0, 8))}…)`, `Also delete folder with worlds, mods, and settings (${esc(sel.id.slice(0, 8))}…)`)}</label>
              <p class="confirm-text">${t('Без галочки инстанс исчезнет из Perihel, а его файлы останутся на диске. Отменить удаление нельзя.', 'If unchecked, the instance is removed from Perihel while its files stay on disk. This cannot be undone.')}</p>
            </div>
            <footer class="modal-foot"><button type="button" class="btn btn-ghost" data-close>${t('Отмена', 'Cancel')}</button><button type="button" class="btn btn-danger" data-confirm-delete>${icon('trash', 15)} ${t('Удалить инстанс', 'Delete instance')}</button></footer>`,
        });
        if (!modal) {
          // Fallback to the shared confirm dialog if the global modal API is not exposed.
          void (async () => {
            const ok = await ctx.confirmDialog({
              title: t(`Удалить «${sel.name}»?`, `Delete "${sel.name}"?`),
              message: t('Инстанс исчезнет из Perihel. Файлы на диске останутся.', 'The instance will be removed from Perihel. Its files will stay on disk.'),
              confirmText: t('Удалить', 'Delete'),
              danger: true,
            });
            if (!ok) return;
            try {
              const data = await ctx.api.invoke('delete_instance', { instanceId: sel.id, deleteFiles: false });
              ctx.applyBootstrap(data);
              ctx.state.selectedInstanceId = data.settings.activeInstance;
              ctx.rerender({ keepScroll: true });
              ctx.toast(t('Инстанс удалён из списка.', 'Instance removed from list.'), 'success');
            } catch (error) {
              ctx.toast(String(error?.message || error), 'error');
            }
          })();
          return;
        }
        const confirmBtn = modal.el.querySelector('[data-confirm-delete]');
        confirmBtn.addEventListener('click', async () => {
          const deleteFiles = modal.el.querySelector('#del-files-checked').checked;
          confirmBtn.disabled = true;
          confirmBtn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Удаляем…', 'Deleting…')}`;
          try {
            const data = await ctx.api.invoke('delete_instance', { instanceId: sel.id, deleteFiles });
            ctx.applyBootstrap(data);
            ctx.state.selectedInstanceId = data.settings.activeInstance;
            modal.close();
            ctx.rerender({ keepScroll: true });
            ctx.toast(deleteFiles ? t(`Инстанс «${sel.name}» и его файлы удалены.`, `Instance "${sel.name}" and its files were deleted.`) : t(`Инстанс «${sel.name}» убран из Perihel.`, `Instance "${sel.name}" was removed from Perihel.`), 'success');
          } catch (error) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = `${icon('trash', 15)} ${t('Удалить инстанс', 'Delete instance')}`;
            ctx.toast(String(error?.message || error), 'error');
          }
        });
      }
    });
    void editReturnHash;
    if (selected()) {
      const selId = selected().id;
      if (activeTab() === 'optimizer') {
        void loadOptimizerState(ctx, selId, optCache, () => {
          if (rootEl?.isConnected && selected()?.id === selId && activeTab() === 'optimizer') updateDetail(rootEl);
        });
      }
      if (activeTab() === 'worlds') void loadWorlds(selId, false);
      if (activeTab() === 'screenshots') void loadShots(selId, false);
      if (activeTab() === 'mods') {
        void loadInstMods(selId, false);
        ctx.addIconGuards?.(root.querySelector('#instance-detail'));
      } else {
        try {
          await ctx.getInstalledMods(selId);
          if (rootEl?.isConnected && selected()?.id === selId) syncModsTabBadge(selId);
        } catch {}
      }
    }
  }

  return { render, mount };
}
