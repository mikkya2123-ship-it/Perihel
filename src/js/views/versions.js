import { icon } from '../icons.js';
import { t, tp } from '../i18n.js';
import {
  esc,
  javaMajorFor,
  fmtFullNum,
  fmtDate,
  fmtNum,
  versionTypeLabel,
  normalizeError,
} from '../ui.js';

function getFilters() {
  return [
    ['release', t('Релизы', 'Releases')],
    ['snapshot', t('Снапшоты', 'Snapshots')],
    ['old', t('Старые', 'Old'), ['old_beta', 'old_alpha']],
    ['all', t('Все', 'All')],
  ];
}

const ROW_HEIGHT = 58;

export function createVersionsView(ctx) {
  let rootEl = null;
  let currentItems = [];

  function filteredItems() {
    const catalog = ctx.state.catalog;
    if (!catalog) return [];
    const filter = ctx.state.versions.filter;
    const q = ctx.state.versions.query.trim().toLowerCase();
    const list = catalog.versions;
    let result;
    if (filter === 'release') result = list.filter((v) => v.kind === 'release');
    else if (filter === 'snapshot') result = list.filter((v) => v.kind === 'snapshot');
    else if (filter === 'old') result = list.filter((v) => v.kind === 'old_beta' || v.kind === 'old_alpha');
    else result = list;
    if (q) result = result.filter((v) => v.id.toLowerCase().includes(q));
    return result;
  }

  function render() {
    const catalog = ctx.state.catalog;
    const counts = catalog?.counts;
    const filter = ctx.state.versions.filter;
    currentItems = filteredItems();
    return `<div class="view view-narrow">
      <header class="view-head reveal" style="--i:0">
        <div>
          <h1>${t('Версии Minecraft', 'Minecraft versions')}</h1>
          <p>${t('Полный официальный каталог Mojang. Список обновляется из манифеста с частотой раз в полчаса; всё скачивается только по требованию при первом запуске.', 'The complete official Mojang catalog. The list refreshes from the manifest every 30 minutes; files download only on demand on first launch.')}</p>
        </div>
        <div class="view-head-actions">
          <button type="button" class="btn btn-ghost" data-refresh-catalog>${icon('refresh', 15)} ${t('Обновить каталог', 'Refresh catalog')}</button>
        </div>
      </header>
      <div class="versions-summary reveal" style="--i:1">
        <div class="sum-cell"><div class="sum-num">${counts ? fmtFullNum(counts.total) : '…'}</div><div class="sum-label">${t('Всего версий', 'Total versions')}</div></div>
        <div class="sum-cell"><div class="sum-num">${counts ? fmtFullNum(counts.release) : '…'}</div><div class="sum-label">${t('Релизов', 'Releases')}</div></div>
        <div class="sum-cell"><div class="sum-num">${counts ? fmtFullNum(counts.snapshot) : '…'}</div><div class="sum-label">${t('Снапшотов', 'Snapshots')}</div></div>
        <div class="sum-cell"><div class="sum-num">${counts ? fmtFullNum(counts.old_beta + counts.old_alpha) : '…'}</div><div class="sum-label">${t('Бет и альф', 'Betas & alphas')}</div></div>
        <div class="sum-cell"><div class="sum-num" style="font-size:19px">${catalog ? esc(catalog.latestRelease) : '…'}</div><div class="sum-label">${t('Последний релиз', 'Latest release')}</div></div>
      </div>
      <div class="versions-toolbar reveal" style="--i:2">
        <div class="seg" role="tablist" aria-label="${t('Фильтр версий', 'Version filter')}">
          ${getFilters().map(([id, label, kinds]) => {
            const count = !counts
              ? ''
              : id === 'release'
                ? counts.release
                : id === 'snapshot'
                  ? counts.snapshot
                  : id === 'old'
                    ? counts.old_beta + counts.old_alpha
                    : counts.total;
            void kinds;
            return `<button type="button" class="seg-btn${filter === id ? ' active' : ''}" role="tab" aria-selected="${filter === id}" data-filter="${id}">${label}${count !== '' ? ` <span class="count">${fmtNum(count)}</span>` : ''}</button>`;
          }).join('')}
        </div>
        <input class="input" id="versions-search" type="search" placeholder="${t('Поиск версии: 1.21.1, 26.4, beta…', 'Search version: 1.21.1, 26.4, beta…')}" aria-label="${t('Поиск версии', 'Search version')}" value="${esc(ctx.state.versions.query)}" autocomplete="off" spellcheck="false">
      </div>
      ${
        catalog
          ? `<div class="virtual-head">
              <span>${t('Версия', 'Version')}</span><span>${t('Тип', 'Type')}</span><span>${t('Дата выхода', 'Release date')}</span><span>Java</span><span></span>
            </div>
            <div class="virtual-viewport reveal" id="versions-scroll" tabindex="0" role="list" aria-label="${t('Список версий Minecraft', 'Minecraft versions list')}" style="--i:3">
              <div class="virtual-spacer" id="versions-spacer"></div>
            </div>
            <p class="muted" style="margin:12px 2px 0;font-size:12px" id="versions-foot"></p>`
          : `<div class="results-empty reveal" style="--i:3"><h3>${t('Загружаем каталог версий…', 'Loading version catalog…')}</h3><p>${icon('refresh', 14, 'spin')} ${t('Получаем официальный манифест Mojang.', 'Fetching the official Mojang manifest.')}</p></div>`
      }
    </div>`;
  }

  function rowHtml(v, index, total, catalog) {
    const isLatest = v.id === catalog.latestRelease;
    const isLatestSnap = v.id === catalog.latestSnapshot;
    const typ = versionTypeLabel(v.kind);
    const major = javaMajorFor(v.id);
    return `<div class="v-version-row" role="listitem" data-index="${index}" data-version-row-id="${esc(v.id)}">
      <div class="v-id">
        <span class="v-name" title="${esc(v.id)}">${esc(v.id)}</span>
        ${isLatest ? `<span class="v-latest">${t('Релиз', 'Release')}</span>` : isLatestSnap ? `<span class="v-latest is-snapshot">${t('Снапшот', 'Snapshot')}</span>` : ''}
      </div>
      <span class="v-type">${esc(typ)}</span>
      <span class="v-date">${esc(fmtDate(v.releaseTime || v.release_time))}</span>
      <span class="v-java">${icon('cpu', 14)} Java ${major}</span>
      <span class="v-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-create-version="${esc(v.id)}" title="${t('Создать инстанс на этой версии', 'Create an instance with this version')}">${icon('plus', 13)} ${t('Инстанс', 'Instance')}</button>
      </span>
    </div>`;
  }

  function renderWindow() {
    if (!rootEl) return;
    const catalog = ctx.state.catalog;
    const spacer = rootEl.querySelector('#versions-spacer');
    const viewport = rootEl.querySelector('#versions-scroll');
    if (!catalog || !spacer || !viewport) return;
    const total = currentItems.length;
    const shown = currentItems;
    const height = shown.length * ROW_HEIGHT;
    spacer.style.height = `${height}px`;
    const scrollTop = viewport.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 3);
    const end = Math.min(shown.length, Math.ceil((scrollTop + viewport.clientHeight) / ROW_HEIGHT) + 3);
    const existing = new Map();
    spacer.querySelectorAll('.v-version-row').forEach((row) => {
      existing.set(row.dataset.index, row);
      if (Number(row.dataset.index) < start || Number(row.dataset.index) >= end) row.remove();
    });
    for (let i = start; i < end; i++) {
      if (existing.has(String(i))) {
        existing.get(String(i)).style.transform = `translateY(${i * ROW_HEIGHT}px)`;
        continue;
      }
      const wrapper = document.createElement('div');
      wrapper.innerHTML = rowHtml(shown[i], i, shown.length, catalog);
      const row = wrapper.firstElementChild;
      row.style.transform = `translateY(${i * ROW_HEIGHT}px)`;
      spacer.appendChild(row);
    }
    const foot = rootEl.querySelector('#versions-foot');
    if (foot) {
      foot.textContent = total ? t(`Показано ${fmtFullNum(total)} версий.`, `Showing ${fmtFullNum(total)} ${tp(total, ['версия', 'версии', 'версий'], 'version', 'versions')}.`) : t('По вашему фильтру версий нет.', 'No versions match your filter.');
    }
    ctx.state.versions.items = shown;
  }

  function updateFilterUI() {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-filter]').forEach((btn) => {
      const on = btn.dataset.filter === ctx.state.versions.filter;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }

  async function mount(root) {
    rootEl = root;
    if (!ctx.state.catalog) {
      try {
        await ctx.ensureCatalog(false);
      } catch (error) {
        ctx.toast(normalizeError(error), 'error');
      }
      if (ctx.state.route === 'versions') ctx.rerender({ keepScroll: false });
      return;
    }
    currentItems = filteredItems();
    renderWindow();

    const viewport = root.querySelector('#versions-scroll');
    if (viewport) {
      viewport.addEventListener('scroll', () => renderWindow(), { passive: true });
    }

    root.addEventListener('click', async (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.matches('[data-refresh-catalog]')) {
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Обновляем…', 'Refreshing…')}`;
        try {
          await ctx.refreshCatalog();
          if (ctx.state.route === 'versions') ctx.rerender({ keepScroll: false });
          ctx.toast(t('Каталог версий обновлён из манифеста Mojang.', 'Version catalog refreshed from Mojang manifest.'), 'success');
        } catch (error) {
          ctx.toast(normalizeError(error), 'error');
        } finally {
          btn.disabled = false;
          btn.innerHTML = original;
        }
        return;
      }
      if (btn.dataset.filter) {
        ctx.state.versions.filter = btn.dataset.filter;
        updateFilterUI();
        currentItems = filteredItems();
        const vp = root.querySelector('#versions-scroll');
        if (vp) {
          vp.scrollTop = 0;
          vp.innerHTML = '<div class="virtual-spacer" id="versions-spacer"></div>';
        }
        renderWindow();
        return;
      }
      if (btn.matches('[data-create-version]')) {
        const versionId = btn.getAttribute('data-create-version');
        await ctx.openCreateModal({ versionId, name: `Minecraft ${versionId}` });
      }
    });

    root.querySelector('#versions-search')?.addEventListener('input', (event) => {
      ctx.state.versions.query = event.target.value;
      const vp = root.querySelector('#versions-scroll');
      if (vp) vp.scrollTop = 0;
      currentItems = filteredItems();
      const spacer = root.querySelector('#versions-spacer');
      if (spacer) spacer.innerHTML = '';
      renderWindow();
    });
  }

  return { render, mount };
}
