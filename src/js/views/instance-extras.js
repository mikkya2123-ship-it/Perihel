import { icon } from '../icons.js';
import { isEn, t, tp } from '../i18n.js';
import { esc, fmtBytes, fmtRelative, fmtDate, safeImgUrl, copyText, normalizeError, projectTypeLabel } from '../ui.js';
import { openModal } from '../modals.js';

function gameModeLabel(mode) {
  const labels = {
    survival: t('Выживание', 'Survival'),
    creative: t('Творческий', 'Creative'),
    adventure: t('Приключение', 'Adventure'),
    spectator: t('Наблюдатель', 'Spectator'),
  };
  return labels[mode] || t('Выживание', 'Survival');
}

const screenshotCache = new Map();

export function renderWorldsTab(inst, worldsState) {
  if (worldsState.loading) {
    return `<div class="empty-block">${icon('refresh', 17, 'spin')}<span>${t('Читаем миры и резервные копии…', 'Reading worlds and backups…')}</span></div>`;
  }
  const worlds = worldsState.worlds || [];
  const backups = worldsState.backups || [];

  const worldsHtml = worlds.length
    ? `<div class="worlds-list">
        ${worlds
          .map((w) => {
            const ic = w.iconDataUrl && safeImgUrl(w.iconDataUrl);
            const mode = w.hardcore ? t('Хардкор', 'Hardcore') : gameModeLabel(w.gameMode);
            return `<article class="world-row">
              <div class="world-icon">${ic ? `<img src="${esc(ic)}" alt="">` : icon('globe', 22)}</div>
              <div class="world-body">
                <div class="world-head">
                  <strong class="world-name">${esc(w.name)}</strong>
                  <span class="tag">${esc(mode)}</span>
                  ${w.mcVersion ? `<span class="tag">${esc(w.mcVersion)}</span>` : ''}
                  ${w.backupCount ? `<span class="tag tag-strong">${t(`${w.backupCount} копий`, `${w.backupCount} ${tp(w.backupCount, ['копия', 'копии', 'копий'], 'backup', 'backups')}`)}</span>` : ''}
                </div>
                <div class="world-meta">
                  <span>${esc(fmtBytes(w.sizeBytes))}</span>
                  <span>${esc(fmtRelative(w.lastPlayed))}</span>
                  ${w.seed ? `<button type="button" class="link-btn seed-btn" data-copy-seed="${esc(w.seed)}" title="${t('Скопировать сид', 'Copy seed')}">${t(`сид: ${esc(w.seed)}`, `seed: ${esc(w.seed)}`)}</button>` : ''}
                </div>
              </div>
              <div class="world-actions">
                <button type="button" class="btn btn-primary btn-sm" data-play-world="${esc(w.folder)}" title="${t('Запустить Minecraft прямо в этот мир', 'Launch Minecraft directly into this world')}">${icon('play', 13)} ${t('Играть', 'Play')}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-backup-world="${esc(w.folder)}" title="${t('Сохранить точку восстановления', 'Save a restore point')}">${icon('archive', 13)} ${t('Копия', 'Backup')}</button>
              </div>
            </article>`;
          })
          .join('')}
      </div>`
    : `<div class="empty-block">${icon('globe', 18)}<span>${t('В этой сборке пока нет сохранённых миров. Создайте мир в игре — он появится здесь автоматически.', 'No saved worlds in this instance yet. Create a world in-game and it will appear here automatically.')}</span></div>`;

  const backupsHtml = backups.length
    ? `<div class="backups-block">
        <h3 class="sub-head">${t(`Точки сохранения (${backups.length})`, `Backups (${backups.length})`)}</h3>
        <div class="backups-list">
          ${backups
            .map(
              (b) => `<div class="backup-row">
                <div class="backup-body">
                  <div class="backup-title">${esc(b.worldName)} <span class="tag">${
                    b.reason === 'auto-mod-update'
                      ? t('авто перед обновлением модов', 'auto before mod update')
                      : b.reason === 'auto-launch'
                        ? t('авто перед запуском', 'auto on launch')
                        : b.reason === 'auto-exit'
                          ? t('авто при выходе', 'auto on exit')
                          : t('вручную', 'manual')
                  }</span></div>
                  <div class="backup-meta">${esc(fmtDate(b.createdAt, { time: true }))} · ${esc(fmtBytes(b.sizeBytes))}</div>
                </div>
                <div class="backup-actions">
                  <button type="button" class="btn btn-ghost btn-sm" data-restore-backup="${esc(b.id)}" data-backup-world-name="${esc(b.worldName)}">${icon('undo', 13)} ${t('Восстановить', 'Restore')}</button>
                  <button type="button" class="icon-btn" data-delete-backup="${esc(b.id)}" title="${t('Удалить копию', 'Delete backup')}" aria-label="${t('Удалить копию', 'Delete backup')}">${icon('trash', 14)}</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>`
    : '';

  return `<div class="extras-wrap">
    <div class="extras-head">
      <span class="muted">${t('Запуск прямо в мир работает на Minecraft 1.20+. Копии хранятся внутри <code>.helios/world_backups</code>.', 'Direct world launch requires Minecraft 1.20+. Backups are stored inside <code>.helios/world_backups</code>.')}</span>
      <button type="button" class="btn btn-quiet btn-sm" data-refresh-worlds>${icon('refresh', 13)} ${t('Обновить', 'Refresh')}</button>
    </div>
    ${worldsHtml}
    ${backupsHtml}
  </div>`;
}

export function renderScreenshotsTab(inst, shotsState) {
  if (shotsState.loading) {
    return `<div class="empty-block">${icon('refresh', 17, 'spin')}<span>${t('Загружаем галерею скриншотов…', 'Loading screenshot gallery…')}</span></div>`;
  }
  const items = shotsState.items || [];
  if (!items.length) {
    return `<div class="extras-wrap">
      <div class="extras-head">
        <span class="muted">${t('Нажмите F2 в игре, чтобы сделать скриншот.', 'Press F2 in-game to take a screenshot.')}</span>
        <button type="button" class="btn btn-quiet btn-sm" data-open-shots-folder>${icon('folder', 13)} ${t('Открыть папку', 'Open folder')}</button>
      </div>
      <div class="empty-block">${icon('camera', 18)}<span>${t('Скриншотов пока нет.', 'No screenshots yet.')}</span></div>
    </div>`;
  }
  return `<div class="extras-wrap">
    <div class="extras-head">
      <span class="muted">${t(`Всего скриншотов: ${items.length}. Нажмите на картинку, чтобы открыть её крупно или скопировать в буфер.`, `Total screenshots: ${items.length}. Click an image to view it larger or copy it to the clipboard.`)}</span>
      <div class="extras-head-actions">
        <button type="button" class="btn btn-quiet btn-sm" data-refresh-shots>${icon('refresh', 13)} ${t('Обновить', 'Refresh')}</button>
        <button type="button" class="btn btn-quiet btn-sm" data-open-shots-folder>${icon('folder', 13)} ${t('Папка', 'Folder')}</button>
      </div>
    </div>
    <div class="shots-grid">
      ${items
        .map((s) => {
          const cacheKey = `${inst.id}:${s.filename}`;
          const cached = screenshotCache.get(cacheKey);
          return `<div class="shot-card" data-shot-card="${esc(s.filename)}">
            <button type="button" class="shot-thumb" data-open-shot="${esc(s.filename)}" title="${t(`Открыть «${esc(s.filename)}»`, `Open "${esc(s.filename)}"`)}">
              ${cached ? `<img src="${esc(cached)}" alt="${esc(s.filename)}" loading="lazy">` : `<span class="shot-placeholder">${icon('camera', 20)}</span>`}
            </button>
            <div class="shot-foot">
              <span class="shot-name" title="${esc(s.filename)}">${esc(fmtRelative(s.takenAt))} · ${esc(fmtBytes(s.sizeBytes))}</span>
              <div class="shot-actions">
                <button type="button" class="icon-btn" data-copy-shot="${esc(s.filename)}" title="${t('Копировать картинку', 'Copy image')}">${icon('copy', 13)}</button>
                <button type="button" class="icon-btn" data-delete-shot="${esc(s.filename)}" title="${t('Удалить', 'Delete')}">${icon('trash', 13)}</button>
              </div>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  </div>`;
}

export async function hydrateScreenshots(ctx, root, instanceId, items) {
  let active = 0;
  const queue = [...items].filter((s) => !screenshotCache.has(`${instanceId}:${s.filename}`));
  const pump = async () => {
    while (queue.length && root?.isConnected) {
      const s = queue.shift();
      const key = `${instanceId}:${s.filename}`;
      active++;
      try {
        const dataUrl = await ctx.api.invoke('read_screenshot_data', { instanceId, filename: s.filename });
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
          screenshotCache.set(key, dataUrl);
          if (screenshotCache.size > 80) {
            const first = screenshotCache.keys().next().value;
            screenshotCache.delete(first);
          }
          const card = root.querySelector(`[data-shot-card="${CSS.escape(s.filename)}"] .shot-thumb`);
          if (card) card.innerHTML = `<img src="${esc(dataUrl)}" alt="${esc(s.filename)}">`;
        }
      } catch {
        /* leave placeholder on failure */
      } finally {
        active--;
      }
    }
  };
  await Promise.all([pump(), pump(), pump()]);
  void active;
}

export async function openScreenshotLightbox(ctx, instanceId, filename) {
  const key = `${instanceId}:${filename}`;
  let dataUrl = screenshotCache.get(key) || '';
  if (!dataUrl) {
    try {
      dataUrl = await ctx.api.invoke('read_screenshot_data', { instanceId, filename });
      screenshotCache.set(key, dataUrl);
    } catch (e) {
      ctx.toast(normalizeError(e), 'error');
      return;
    }
  }
  const modal = openModal({
    className: 'modal-wide modal-lightbox',
    labelledBy: 'shot-modal-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="shot-modal-title" class="modal-title">${esc(filename)}</h2>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body lightbox-body">
        <img src="${esc(dataUrl)}" alt="${esc(filename)}" class="lightbox-img">
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-lb-copy>${icon('copy', 14)} ${t('Копировать в буфер', 'Copy to clipboard')}</button>
        <button type="button" class="btn btn-primary btn-sm" data-close>${t('Готово', 'Done')}</button>
      </footer>`,
  });
  modal.el.querySelector('[data-lb-copy]')?.addEventListener('click', async () => {
    try {
      await ctx.api.invoke('copy_screenshot', { instanceId, filename });
      ctx.toast(t('Скриншот скопирован в буфер обмена.', 'Screenshot copied to clipboard.'), 'success', 2800);
    } catch (e) {
      ctx.toast(normalizeError(e), 'error');
    }
  });
}

export async function copySeedText(ctx, seed) {
  try {
    await copyText(seed);
    ctx.toast(t(`Сид скопирован: ${seed}`, `Seed copied: ${seed}`), 'success', 2500);
  } catch {
    ctx.toast(t('Не удалось скопировать сид.', 'Could not copy the seed.'), 'error');
  }
}

function monogram(title) {
  return esc((title || '?').trim().slice(0, 1).toUpperCase());
}

const MOD_TYPE_ORDER = { mod: 0, shader: 1, resourcepack: 2, datapack: 3 };
function getModFilterLabels() {
  return {
    all: t('Все', 'All'),
    mod: t('Моды', 'Mods'),
    shader: t('Шейдеры', 'Shaders'),
    resourcepack: t('Ресурспаки', 'Resource packs'),
    datapack: t('Датапаки', 'Data packs'),
  };
}

export function filterInstalledItems(items, query = '', typeFilter = 'all') {
  const q = query.trim().toLowerCase();
  return [...(items || [])]
    .filter((m) => {
      if (typeFilter !== 'all' && (m.projectType || 'mod') !== typeFilter) return false;
      if (!q) return true;
      return `${m.title || ''} ${m.filename || ''} ${m.versionNumber || ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const oa = MOD_TYPE_ORDER[a.projectType || 'mod'] ?? 9;
      const ob = MOD_TYPE_ORDER[b.projectType || 'mod'] ?? 9;
      if (oa !== ob) return oa - ob;
      return String(a.title || a.filename || '').localeCompare(String(b.title || b.filename || ''), isEn() ? 'en' : 'ru');
    });
}

export function renderInstalledRowsHtml(items, query = '', typeFilter = 'all') {
  const list = filterInstalledItems(items, query, typeFilter);
  if (!list.length) {
    return `<div class="empty-block">${icon('search', 17)}<span>${t('По этому запросу ничего не найдено.', 'Nothing matched this query.')}</span></div>`;
  }
  return list
    .map((m) => {
      const title = m.title || m.filename;
      const safeIcon = safeImgUrl(m.iconUrl);
      const pType = m.projectType || 'mod';
      const meta = [
        m.versionNumber ? m.versionNumber : '',
        m.filename && m.filename !== title ? m.filename : '',
        m.fileSize > 0 ? fmtBytes(m.fileSize) : '',
      ].filter(Boolean).join(' · ');
      return `<div class="installed-row">
        ${safeIcon ? `<span class="mod-icon" data-monogram="${monogram(title)}" style="width:42px;height:42px"><img src="${esc(safeIcon)}" alt="" loading="lazy"></span>` : `<span class="mod-icon-fallback" style="width:42px;height:42px;font-size:15px">${monogram(title)}</span>`}
        <span class="ir-info">
          <span class="ir-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span>${esc(title)}</span>
            ${pType !== 'mod' ? `<span class="tag">${esc(projectTypeLabel(pType))}</span>` : ''}
            ${!m.projectId ? `<span class="tag">${t('локальный файл', 'local file')}</span>` : ''}
          </span>
          <span class="ir-sub" style="display:block">${esc(meta || projectTypeLabel(pType))}</span>
        </span>
        <button type="button" class="icon-btn danger" data-inst-remove-mod data-remove-type="${esc(pType)}" data-remove-file="${esc(m.filename)}" title="${t('Удалить файл', 'Remove file')}" aria-label="${t(`Удалить ${esc(title)}`, `Remove ${esc(title)}`)}">${icon('trash', 16)}</button>
      </div>`;
    })
    .join('');
}

export function renderInstanceModsTab(inst, modsState, query = '', typeFilter = 'all') {
  if (modsState.loading) {
    return `<div class="empty-block">${icon('refresh', 17, 'spin')}<span>${t('Читаем установленные моды…', 'Reading installed mods…')}</span></div>`;
  }
  const items = modsState.items || [];
  const totalBytes = items.reduce((acc, m) => acc + (Number(m.fileSize) || 0), 0);
  const counts = items.reduce((acc, m) => {
    const typeKey = m.projectType || 'mod';
    acc[typeKey] = (acc[typeKey] || 0) + 1;
    return acc;
  }, {});
  const filterLabels = getModFilterLabels();
  const presentTypes = Object.keys(filterLabels).filter((k) => k !== 'all' && counts[k] > 0);
  const effectiveFilter = typeFilter !== 'all' && !counts[typeFilter] ? 'all' : typeFilter;

  const summary = items.length
    ? `${items.length} ${tp(items.length, ['файл', 'файла', 'файлов'], 'file', 'files')}${totalBytes > 0 ? ` · ${fmtBytes(totalBytes)}` : ''}`
    : t('В этой сборке пока нет модов', 'No mods in this instance yet');

  return `<div class="extras-wrap">
    <div class="extras-head">
      <span class="muted">${esc(summary)}</span>
      <div class="extras-head-actions">
        <button type="button" class="btn btn-quiet btn-sm" data-refresh-inst-mods>${icon('refresh', 13)} ${t('Обновить', 'Refresh')}</button>
        ${items.length ? `<button type="button" class="btn btn-quiet btn-sm" data-cleanup-mods="${esc(inst.id)}">${icon('sparkles', 13)} ${t('Очистить', 'Clean up')}</button>` : ''}
        <button type="button" class="btn btn-primary btn-sm" data-open-mods="${esc(inst.id)}">${icon('plus', 13)} ${t('Добавить', 'Add')}</button>
      </div>
    </div>
    ${items.length ? `
      <div class="inst-mods-controls">
        <input class="input inst-mods-search" data-inst-mods-search value="${esc(query)}" placeholder="${t('Поиск по названию, файлу или версии…', 'Search by name, file, or version…')}" autocomplete="off" spellcheck="false">
        ${presentTypes.length > 1 ? `<div class="inst-mod-filters" role="tablist" aria-label="${t('Тип файлов', 'File type')}">
          ${['all', ...presentTypes].map((typeKey) => {
            const cnt = typeKey === 'all' ? items.length : counts[typeKey];
            return `<button type="button" class="inst-mod-chip${effectiveFilter === typeKey ? ' is-active' : ''}" data-inst-mod-filter="${typeKey}">${esc(filterLabels[typeKey])} · ${cnt}</button>`;
          }).join('')}
        </div>` : ''}
      </div>
      <div class="inst-mods-list" data-inst-mods-list>${renderInstalledRowsHtml(items, query, effectiveFilter)}</div>
    ` : `<div class="empty-block">${icon('prism', 18)}<span>${t('Нажмите «Добавить», чтобы поставить моды из каталога, или перенесите .jar файлы в папку сборки.', 'Click "Add" to install mods from the catalog, or drop .jar files into the instance folder.')}</span></div>`}
  </div>`;
}
