import { icon, loaderGlyph } from '../icons.js';
import { t } from '../i18n.js';
import { esc, copyText, loaderLabel, normalizeError, fmtBytes, safeHttpsUrl } from '../ui.js';

export function openManualModsModal(ctx, { instanceId, title, installedCount = 0, overridesCount = 0, configsCopied = 0, manualMods = [] }) {
  const modal = ctx.openModal({
    className: 'modal-wide',
    labelledBy: 'manual-mods-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="manual-mods-title" class="modal-title">${esc(title || t('Нужно докачать несколько модов', 'A few mods need manual download'))}</h2>
          <p class="modal-sub">${t(
            `Установлено автоматически: <strong>${installedCount}</strong>${overridesCount ? ` · overrides: <strong>${overridesCount}</strong>` : ''}${configsCopied ? ` · конфигов: <strong>${configsCopied}</strong>` : ''}. Осталось докачать вручную: <strong>${manualMods.length}</strong>.`,
            `Installed automatically: <strong>${installedCount}</strong>${overridesCount ? ` · overrides: <strong>${overridesCount}</strong>` : ''}${configsCopied ? ` · configs: <strong>${configsCopied}</strong>` : ''}. Remaining manual downloads: <strong>${manualMods.length}</strong>.`,
          )}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body">
        <div class="manual-mods-list">
          ${manualMods
            .map((m) => {
              const href = safeHttpsUrl(m.url || '');
              return `<div class="manual-mod-row">
                <div class="manual-mod-info">
                  <strong>${esc(m.title || m.filename || `ID ${m.projectId}`)}</strong>
                  <div class="manual-mod-meta">${esc(m.filename || `fileID ${m.fileId}`)} · <code>${esc(m.folder || 'mods')}/</code> · ${esc(m.reason || '')}</div>
                </div>
                ${href ? `<button type="button" class="btn btn-ghost btn-sm" data-open-url="${esc(href)}">${icon('external', 13)} ${t('Скачать', 'Download')}</button>` : ''}
              </div>`;
            })
            .join('')}
        </div>
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-copy-links>${icon('copy', 14)} ${t('Скопировать ссылки', 'Copy links')}</button>
        ${instanceId ? `<button type="button" class="btn btn-ghost btn-sm" data-open-folder>${icon('folder', 14)} ${t('Открыть папку сборки', 'Open instance folder')}</button>` : ''}
        <button type="button" class="btn btn-primary btn-sm" data-close>${t('Готово', 'Done')}</button>
      </footer>`,
  });
  const el = modal.el;
  el.querySelectorAll('[data-open-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = safeHttpsUrl(btn.dataset.openUrl || '');
      if (url) void ctx.openExternal(url);
    });
  });
  el.querySelector('[data-copy-links]')?.addEventListener('click', async () => {
    const lines = manualMods.map((m) => `${m.title || m.filename}: ${m.url}`).join('\n');
    try {
      await copyText(lines);
      ctx.toast(t('Ссылки скопированы.', 'Links copied.'), 'success', 2200);
    } catch {
      ctx.toast(t('Не удалось скопировать ссылки.', 'Could not copy links.'), 'error');
    }
  });
  el.querySelector('[data-open-folder]')?.addEventListener('click', () => {
    if (instanceId) void ctx.api.invoke('open_instance_folder', { instanceId });
  });
}

export function openShareExportModal(ctx, inst) {
  const servers = ctx.data.settings.servers || [];
  let chosenServerId = servers.find((s) => s.instanceId === inst.id)?.id || servers[0]?.id || '';

  const modal = ctx.openModal({
    className: 'modal-wide',
    labelledBy: 'share-export-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="share-export-title" class="modal-title">${t('Поделиться сборкой', 'Share instance')}</h2>
          <p class="modal-sub">${t(
            `«${esc(inst.name)}» · Minecraft ${esc(inst.versionId)} · ${esc(loaderLabel(inst.loader))}${inst.loaderVersion ? ` ${esc(inst.loaderVersion)}` : ''}. Другу поставятся те же моды, загрузчик и сервер в servers.dat.`,
            `“${esc(inst.name)}” · Minecraft ${esc(inst.versionId)} · ${esc(loaderLabel(inst.loader))}${inst.loaderVersion ? ` ${esc(inst.loaderVersion)}` : ''}. Your friend gets the exact same mods, loader, and server in servers.dat.`,
          )}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body">
        ${
          servers.length
            ? `<div class="field">
                <label class="field-label" for="share-server-pick">${t('Прикрепить сервер для servers.dat', 'Attach server for servers.dat')}</label>
                <select class="select" id="share-server-pick">
                  <option value="">${t('Без сервера', 'No server')}</option>
                  ${servers.map((s) => `<option value="${esc(s.id)}"${s.id === chosenServerId ? ' selected' : ''}>${esc(s.name)} (${esc(s.address)})</option>`).join('')}
                </select>
              </div>`
            : `<p class="field-hint">${t('Добавьте сервер во вкладке «Серверы», если хотите, чтобы он автоматически прописался другу в servers.dat.', 'Add a server in the Servers tab if you want it automatically added to your friend’s servers.dat.')}</p>`
        }
        <label class="checkbox-row"><input type="checkbox" id="share-inc-cfg" checked> ${t('Включить конфиги и options.txt (только для лёгкого файла .hpack)', 'Include configs & options.txt (for lightweight .hpack file only)')}</label>
        <div class="share-actions-row">
          <button type="button" class="btn btn-primary" data-gen-code>${icon('copy', 15)} ${t('Создать короткий код', 'Generate short code')}</button>
          <button type="button" class="btn btn-ghost" data-save-hpack>${icon('upload', 15)} ${t('Сохранить файл .hpack', 'Save .hpack file')}</button>
        </div>
        <div id="share-code-box" hidden>
          <label class="field-label" for="share-code-out">${t('Код для друга (вставьте в Telegram / Discord)', 'Share code (paste into Telegram / Discord)')}</label>
          <textarea class="textarea" id="share-code-out" rows="4" readonly spellcheck="false"></textarea>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;flex-wrap:wrap">
            <span class="field-hint" id="share-code-meta" style="margin:0"></span>
            <button type="button" class="btn btn-ghost btn-sm" data-copy-share>${icon('copy', 14)} ${t('Скопировать код', 'Copy code')}</button>
          </div>
        </div>
      </div>`,
  });

  const el = modal.el;
  const serverSel = el.querySelector('#share-server-pick');
  const codeBox = el.querySelector('#share-code-box');
  const codeOut = el.querySelector('#share-code-out');
  const codeMeta = el.querySelector('#share-code-meta');

  el.querySelector('[data-gen-code]')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const res = await ctx.api.invoke('share_export_code', {
        instanceId: inst.id,
        serverId: serverSel?.value || null,
      });
      codeBox.hidden = false;
      codeOut.value = res.code;
      codeMeta.textContent = t(
        `Длина: ${res.code.length} симв. · Modrinth: ${res.modrinthCount}, CurseForge: ${res.curseforgeCount}, вручную: ${res.unknownCount}`,
        `Length: ${res.code.length} chars · Modrinth: ${res.modrinthCount}, CurseForge: ${res.curseforgeCount}, manual: ${res.unknownCount}`,
      );
      try {
        await copyText(res.code);
        ctx.toast(t('Короткий код создан и скопирован.', 'Share code created and copied.'), 'success');
      } catch {
        ctx.toast(t('Короткий код создан.', 'Share code created.'), 'success');
      }
    } catch (err) {
      ctx.toast(normalizeError(err), 'error', 6500);
    } finally {
      btn.disabled = false;
    }
  });

  el.querySelector('[data-copy-share]')?.addEventListener('click', async () => {
    try {
      await copyText(codeOut.value);
      ctx.toast(t('Код скопирован.', 'Code copied.'), 'success', 2200);
    } catch {
      ctx.toast(t('Не удалось скопировать код.', 'Could not copy code.'), 'error');
    }
  });

  el.querySelector('[data-save-hpack]')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const includeConfigs = Boolean(el.querySelector('#share-inc-cfg')?.checked);
      const res = await ctx.api.invoke('share_export_file', {
        instanceId: inst.id,
        serverId: serverSel?.value || null,
        includeConfigs,
      });
      if (res) {
        ctx.toast(
          t(
            `Файл .hpack сохранён (${fmtBytes(res.sizeBytes)}, модов: ${res.modCount}, конфигов: ${res.configCount}).`,
            `Saved .hpack (${fmtBytes(res.sizeBytes)}, ${res.modCount} mods, ${res.configCount} configs).`,
          ),
          'success',
          5000,
        );
      }
    } catch (err) {
      ctx.toast(normalizeError(err), 'error', 6500);
    } finally {
      btn.disabled = false;
    }
  });
}

export function openLauncherImportModal(ctx, initialTab = 'launchers', onDone) {
  let tab = initialTab === 'share' || initialTab === 'modpack' ? initialTab : 'launchers';
  let discovered = null;
  let scanning = false;
  let selectedInst = null;
  let sharePreview = null;
  let shareFilePath = '';
  let shareCode = '';
  let busy = false;

  const modal = ctx.openModal({
    className: 'modal-xwide',
    labelledBy: 'imp-modal-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="imp-modal-title" class="modal-title">${t('Импорт сборок и профилей', 'Import instances & profiles')}</h2>
          <p class="modal-sub">${t('Переносите сборки из Prism / Freesm / Modrinth / TLauncher / Legacy, импортируйте модпаки .mrpack и CurseForge .zip или устанавливайте по коду друга.', 'Migrate from Prism / Freesm / Modrinth / TLauncher / Legacy, import .mrpack and CurseForge .zip modpacks, or install from a friend’s share code.')}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body" id="imp-modal-body"></div>`,
  });

  const el = modal.el;
  const body = el.querySelector('#imp-modal-body');

  function tabsHtml() {
    return `<div class="subtabs imp-tabs" role="tablist">
      <button type="button" class="subtab${tab === 'launchers' ? ' active' : ''}" data-imp-tab="launchers">${icon('folder', 14)} ${t('Из лаунчеров', 'From launchers')}</button>
      <button type="button" class="subtab${tab === 'share' ? ' active' : ''}" data-imp-tab="share">${icon('copy', 14)} ${t('Код / .hpack', 'Code / .hpack')}</button>
      <button type="button" class="subtab${tab === 'modpack' ? ' active' : ''}" data-imp-tab="modpack">${icon('archive', 14)} ${t('.mrpack / CurseForge .zip', '.mrpack / CurseForge .zip')}</button>
    </div>`;
  }

  function renderLaunchersTab() {
    if (scanning) {
      return `<div class="empty-block">${icon('refresh', 17, 'spin')}<span>${t('Ищем Prism, Freesm, Modrinth App, TLauncher и Legacy Launcher…', 'Scanning Prism, Freesm, Modrinth App, TLauncher, and Legacy Launcher…')}</span></div>`;
    }
    const launchers = discovered?.launchers || [];
    const instances = discovered?.instances || [];
    const profiles = discovered?.profiles || [];

    const chipsHtml = launchers.length
      ? `<div class="imp-chips">${launchers.map((l) => `<span class="tag tag-strong">${esc(l.label)} · ${l.instanceCount}</span>`).join('')}</div>`
      : `<div class="empty-block">${icon('info', 16)}<span>${t('Стандартные папки других лаунчеров не найдены. Можно выбрать папку вручную кнопкой ниже.', 'No standard launcher folders found. You can browse for a folder manually below.')}</span></div>`;

    const profilesHtml = profiles.length
      ? `<div class="imp-section">
          <h3 class="sub-head">${t('Офлайн-профили с UUID (Prism / Freesm)', 'Offline profiles with UUID (Prism / Freesm)')}</h3>
          <p class="field-hint" style="margin-bottom:8px">${t('Перенос точного UUID сохранит ваш инвентарь, достижения и приваты на офлайн-серверах.', 'Keeping the exact UUID preserves your inventory, advancements, and claims on offline servers.')}</p>
          <label class="checkbox-row" style="margin-bottom:10px"><input type="checkbox" id="imp-uuid-license" ${ctx.data.settings.offlineLicenseConfirmed ? 'checked' : ''}> ${t('Подтверждаю наличие лицензионной копии Minecraft: Java Edition', 'I confirm I own a licensed copy of Minecraft: Java Edition')}</label>
          <div class="imp-profiles">
            ${profiles
              .map(
                (p, idx) => `<div class="imp-profile-row">
                  <div>
                    <strong>${esc(p.name)}</strong> ${p.active ? `<span class="tag tag-strong">${t('активный', 'active')}</span>` : ''}
                    <div class="field-hint" style="margin:2px 0 0">${esc(p.launcherLabel)} · <code>${esc(p.uuid.slice(0, 8))}…${esc(p.uuid.slice(-4))}</code></div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-sm" data-imp-profile="${idx}">${icon('user', 13)} ${t('Перенести профиль', 'Import profile')}</button>
                </div>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

    const listHtml = instances.length
      ? `<div class="imp-section">
          <h3 class="sub-head">${t(`Найденные сборки (${instances.length})`, `Found instances (${instances.length})`)}</h3>
          <div class="imp-inst-list">
            ${instances
              .map(
                (inst, idx) => `<button type="button" class="imp-inst-row${selectedInst === inst ? ' is-selected' : ''}" data-pick-ext="${idx}">
                  <span class="ir-body">
                    <span class="ir-name">${esc(inst.name)} <span class="tag">${esc(inst.launcherLabel)}</span></span>
                    <span class="ir-meta">
                      <span>${loaderGlyph(inst.loader, 12)}</span>
                      <span>${esc(inst.mcVersion || t('версия не определена', 'version unknown'))} · ${esc(loaderLabel(inst.loader))}</span>
                      <span>· ${inst.modCount} ${t('мод.', 'mods')} · ${inst.worldCount} ${t('мир.', 'worlds')}</span>
                    </span>
                  </span>
                  <span class="ir-chevron">${icon('chevronRight', 14)}</span>
                </button>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

    const detailHtml = selectedInst
      ? `<div class="imp-config">
          <h3 class="sub-head">${t(`Параметры переноса: ${esc(selectedInst.name)}`, `Import settings: ${esc(selectedInst.name)}`)}</h3>
          <div class="imp-grid">
            <div class="field">
              <label class="field-label" for="ext-name">${t('Название в Perihel', 'Name in Perihel')}</label>
              <input class="input" id="ext-name" maxlength="60" value="${esc(selectedInst.name)}">
            </div>
            <div class="field">
              <label class="field-label" for="ext-mc">${t('Версия Minecraft', 'Minecraft version')}</label>
              <input class="input" id="ext-mc" placeholder="1.20.1" value="${esc(selectedInst.mcVersion)}">
            </div>
            <div class="field">
              <label class="field-label" for="ext-loader">${t('Загрузчик', 'Loader')}</label>
              <select class="select" id="ext-loader">
                ${['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'].map((l) => `<option value="${l}"${selectedInst.loader === l ? ' selected' : ''}>${loaderLabel(l)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="ext-lver">${t('Версия загрузчика', 'Loader version')} <span class="optional">${t('необяз.', 'optional')}</span></label>
              <input class="input" id="ext-lver" placeholder="${t('авто', 'auto')}" value="${esc(selectedInst.loaderVersion || '')}">
            </div>
          </div>
          <div class="imp-checks">
            <label class="checkbox-row"><input type="checkbox" id="ext-mods" checked> ${t(`Моды (${selectedInst.modCount})`, `Mods (${selectedInst.modCount})`)}</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-worlds" checked> ${t(`Миры (${selectedInst.worldCount})`, `Worlds (${selectedInst.worldCount})`)}</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-config" ${selectedInst.hasConfig ? 'checked' : ''}> ${t('Конфиги', 'Configs')}</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-rp" ${selectedInst.resourcepackCount ? 'checked' : ''}> ${t(`Ресурспаки (${selectedInst.resourcepackCount})`, `Resource packs (${selectedInst.resourcepackCount})`)}</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-sp" ${selectedInst.hasShaderpacks ? 'checked' : ''}> ${t('Шейдеры', 'Shaders')}</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-opt" ${selectedInst.hasOptions ? 'checked' : ''}> options.txt</label>
            <label class="checkbox-row"><input type="checkbox" id="ext-srv" ${selectedInst.hasServersDat ? 'checked' : ''}> servers.dat</label>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:12px">
            <button type="button" class="btn btn-primary" data-do-ext-import ${busy ? 'disabled' : ''}>${busy ? icon('refresh', 15, 'spin') : icon('check', 15)} ${t('Перенести в Perihel', 'Import to Perihel')}</button>
          </div>
        </div>`
      : '';

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        ${chipsHtml}
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-ghost btn-sm" data-scan-custom>${icon('folder', 14)} ${t('Выбрать папку', 'Browse folder')}</button>
          <button type="button" class="btn btn-quiet btn-sm" data-rescan-ext>${icon('refresh', 14)} ${t('Обновить', 'Rescan')}</button>
        </div>
      </div>
      ${profilesHtml}
      ${listHtml}
      ${detailHtml}
    `;
  }

  function renderShareTab() {
    const pv = sharePreview;
    return `
      <div class="field">
        <label class="field-label" for="imp-share-code">${t('Вставьте код друга (PERIHEL1-... или старый HELIOS1-...)', 'Paste friend’s code (PERIHEL1-... or legacy HELIOS1-...)')}</label>
        <textarea class="textarea" id="imp-share-code" rows="3" spellcheck="false" placeholder="PERIHEL1-...">${esc(shareCode)}</textarea>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-ghost btn-sm" data-preview-code>${icon('search', 14)} ${t('Разобрать код', 'Parse code')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-pick-hpack>${icon('archive', 14)} ${t('Открыть файл .hpack', 'Open .hpack file')}</button>
      </div>
      ${
        pv
          ? `<div class="imp-config">
              <h3 class="sub-head">${esc(pv.name)} <span class="tag">${pv.sourceKind === 'file' ? '.hpack' : t('код', 'code')}</span></h3>
              <p class="field-hint">Minecraft <strong>${esc(pv.mcVersion)}</strong> · <strong>${esc(loaderLabel(pv.loader))}</strong>${pv.loaderVersion ? ` ${esc(pv.loaderVersion)}` : ''} · ${t(`модов: ${pv.modCount} (Modrinth: ${pv.modrinthCount}, CurseForge: ${pv.curseforgeCount}, вручную: ${pv.unknownCount})`, `${pv.modCount} mods (Modrinth: ${pv.modrinthCount}, CurseForge: ${pv.curseforgeCount}, manual: ${pv.unknownCount})`)}${pv.configCount ? ` · ${t(`конфигов: ${pv.configCount}`, `${pv.configCount} configs`)}` : ''}</p>
              <div class="field" style="margin-top:8px">
                <label class="field-label" for="imp-share-name">${t('Название в Perihel', 'Name in Perihel')}</label>
                <input class="input" id="imp-share-name" maxlength="60" value="${esc(pv.name)}">
              </div>
              ${pv.server ? `<label class="checkbox-row"><input type="checkbox" id="imp-share-srv" checked> ${t(`Добавить сервер «${esc(pv.server.name)}» (<code>${esc(pv.server.address)}</code>) в список и servers.dat`, `Add server “${esc(pv.server.name)}” (<code>${esc(pv.server.address)}</code>) to list and servers.dat`)}</label>` : ''}
              <div style="display:flex;justify-content:flex-end;margin-top:12px">
                <button type="button" class="btn btn-primary" data-do-share-import ${busy ? 'disabled' : ''}>${busy ? icon('refresh', 15, 'spin') : icon('download', 15)} ${t('Установить сборку друга', 'Install friend’s pack')}</button>
              </div>
            </div>`
          : ''
      }
    `;
  }

  function renderModpackTab() {
    return `<div class="imp-config">
      <h3 class="sub-head">${t('Импорт архива .mrpack или CurseForge .zip', 'Import .mrpack or CurseForge .zip archive')}</h3>
      <p class="field-hint" style="margin-bottom:14px">${t(
        'Perihel автоматически распознаёт формат архива. Для модпаков CurseForge (.zip с <code>manifest.json</code>) копируется <code>overrides/</code>, моды докачиваются через CurseForge API (проверяются по SHA-1), а если автор запретил API или ключ не задан — вы получите удобный список прямых ссылок.',
        'Perihel auto-detects the archive format. For CurseForge modpacks (.zip with <code>manifest.json</code>), <code>overrides/</code> is extracted, mods download via the CurseForge API (SHA-1 verified), and any blocked or unconfigured files are listed with direct manual download links.',
      )}</p>
      <button type="button" class="btn btn-primary" data-do-auto-pack ${busy ? 'disabled' : ''}>${busy ? icon('refresh', 15, 'spin') : icon('archive', 15)} ${t('Выбрать .mrpack или .zip', 'Pick .mrpack or .zip')}</button>
    </div>`;
  }

  function draw() {
    const content = tab === 'launchers' ? renderLaunchersTab() : tab === 'share' ? renderShareTab() : renderModpackTab();
    body.innerHTML = `${tabsHtml()}${content}`;
    bind();
  }

  async function scanDefault() {
    scanning = true;
    draw();
    try {
      discovered = await ctx.api.invoke('discover_external_launchers');
      selectedInst = discovered?.instances?.[0] || null;
    } catch (err) {
      ctx.toast(normalizeError(err), 'error');
      discovered = { launchers: [], instances: [], profiles: [] };
    } finally {
      scanning = false;
      draw();
    }
  }

  function bind() {
    body.querySelectorAll('[data-imp-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tab = btn.dataset.impTab;
        if (tab === 'launchers' && !discovered && !scanning) void scanDefault();
        else draw();
      });
    });

    body.querySelector('[data-rescan-ext]')?.addEventListener('click', () => void scanDefault());
    body.querySelector('[data-scan-custom]')?.addEventListener('click', async () => {
      try {
        const res = await ctx.api.invoke('scan_custom_launcher_folder');
        if (!res) return;
        discovered = res;
        selectedInst = res.instances?.[0] || null;
        draw();
      } catch (err) {
        ctx.toast(normalizeError(err), 'error');
      }
    });

    body.querySelectorAll('[data-pick-ext]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.pickExt);
        selectedInst = discovered?.instances?.[idx] || null;
        draw();
      });
    });

    body.querySelectorAll('[data-imp-profile]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.impProfile);
        const p = discovered?.profiles?.[idx];
        if (!p) return;
        const confirmed = Boolean(body.querySelector('#imp-uuid-license')?.checked);
        try {
          const acc = await ctx.api.invoke('import_offline_profile', {
            username: p.name,
            uuid: p.uuid,
            licenseConfirmed: confirmed,
          });
          ctx.data.account = acc;
          ctx.data.settings.offlineLicenseConfirmed = true;
          ctx.refreshChrome?.();
          ctx.toast(t(`Профиль «${p.name}» перенесён с точным UUID.`, `Profile “${p.name}” imported with exact UUID.`), 'success', 4500);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error', 5500);
        }
      });
    });

    body.querySelector('[data-do-ext-import]')?.addEventListener('click', async () => {
      if (!selectedInst || busy) return;
      const opts = {
        gameDir: selectedInst.gameDir,
        name: body.querySelector('#ext-name')?.value?.trim() || selectedInst.name,
        mcVersion: body.querySelector('#ext-mc')?.value?.trim() || '',
        loader: body.querySelector('#ext-loader')?.value || 'vanilla',
        loaderVersion: body.querySelector('#ext-lver')?.value?.trim() || null,
        includeMods: Boolean(body.querySelector('#ext-mods')?.checked),
        includeWorlds: Boolean(body.querySelector('#ext-worlds')?.checked),
        includeConfig: Boolean(body.querySelector('#ext-config')?.checked),
        includeResourcepacks: Boolean(body.querySelector('#ext-rp')?.checked),
        includeShaderpacks: Boolean(body.querySelector('#ext-sp')?.checked),
        includeOptions: Boolean(body.querySelector('#ext-opt')?.checked),
        includeServersDat: Boolean(body.querySelector('#ext-srv')?.checked),
        sourceLabel: selectedInst.launcherLabel,
      };
      if (!opts.mcVersion) {
        ctx.toast(t('Укажите версию Minecraft (например 1.20.1).', 'Enter a Minecraft version (e.g. 1.20.1).'), 'error');
        return;
      }
      busy = true;
      draw();
      const taskId = ctx.nextTaskId();
      try {
        const res = await ctx.api.invoke('import_external_instance', { opts, taskId });
        ctx.applyBootstrap(res.bootstrap);
        modal.close();
        ctx.toast(
          t(
            `Перенесено: ${res.summary.filesCopied} файлов (${res.summary.modCount} мод., ${res.summary.worldCount} мир.).`,
            `Imported ${res.summary.filesCopied} files (${res.summary.modCount} mods, ${res.summary.worldCount} worlds).`,
          ),
          'success',
          5500,
        );
        onDone?.(res.bootstrap);
      } catch (err) {
        ctx.toast(normalizeError(err), 'error', 6500);
        busy = false;
        draw();
      }
    });

    body.querySelector('[data-preview-code]')?.addEventListener('click', async () => {
      shareCode = body.querySelector('#imp-share-code')?.value?.trim() || '';
      shareFilePath = '';
      if (!shareCode) return;
      try {
        sharePreview = await ctx.api.invoke('share_preview_code', { code: shareCode });
        draw();
      } catch (err) {
        ctx.toast(normalizeError(err), 'error', 5500);
      }
    });

    body.querySelector('[data-pick-hpack]')?.addEventListener('click', async () => {
      try {
        const res = await ctx.api.invoke('share_preview_file');
        if (!res) return;
        shareFilePath = res.path;
        sharePreview = res.preview;
        shareCode = '';
        draw();
      } catch (err) {
        ctx.toast(normalizeError(err), 'error', 5500);
      }
    });

    body.querySelector('[data-do-share-import]')?.addEventListener('click', async () => {
      if (!sharePreview || busy) return;
      busy = true;
      draw();
      const taskId = ctx.nextTaskId();
      try {
        const customName = body.querySelector('#imp-share-name')?.value?.trim() || sharePreview.name;
        const addServer = Boolean(body.querySelector('#imp-share-srv')?.checked);
        const res = await ctx.api.invoke('share_import', {
          code: shareFilePath ? null : shareCode,
          filePath: shareFilePath || null,
          customName,
          addServer,
          taskId,
        });
        ctx.applyBootstrap(res.bootstrap);
        modal.close();
        const activeId = res.bootstrap.settings.activeInstance;
        if (res.report.manualMods?.length) {
          openManualModsModal(ctx, {
            instanceId: activeId,
            title: t('Сборка установлена — докачайте вручную', 'Pack installed — manual downloads'),
            installedCount: res.report.installedCount,
            configsCopied: res.report.configsCopied,
            manualMods: res.report.manualMods,
          });
        } else {
          ctx.toast(
            t(
              `Сборка друга готова: модов ${res.report.installedCount}, конфигов ${res.report.configsCopied}${res.report.serverAdded ? ', сервер добавлен в servers.dat' : ''}.`,
              `Friend’s pack ready: ${res.report.installedCount} mods, ${res.report.configsCopied} configs${res.report.serverAdded ? ', server added to servers.dat' : ''}.`,
            ),
            'success',
            5500,
          );
        }
        onDone?.(res.bootstrap);
      } catch (err) {
        ctx.toast(normalizeError(err), 'error', 6500);
        busy = false;
        draw();
      }
    });

    body.querySelector('[data-do-auto-pack]')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      draw();
      const taskId = ctx.nextTaskId();
      try {
        const res = await ctx.api.invoke('import_modpack_auto', { taskId });
        if (!res) {
          busy = false;
          draw();
          return;
        }
        ctx.applyBootstrap(res.bootstrap);
        modal.close();
        if (res.kind === 'curseforge' && res.cfReport) {
          if (res.cfReport.manualMods?.length) {
            openManualModsModal(ctx, {
              instanceId: res.bootstrap.settings.activeInstance,
              title: t(`CurseForge «${res.cfReport.name}» импортирован`, `CurseForge “${res.cfReport.name}” imported`),
              installedCount: res.cfReport.installedCount,
              overridesCount: res.cfReport.overridesCount,
              manualMods: res.cfReport.manualMods,
            });
          } else {
            ctx.toast(
              t(
                `Модпак CurseForge установлен: ${res.cfReport.installedCount} модов, ${res.cfReport.overridesCount} файлов overrides.`,
                `CurseForge pack installed: ${res.cfReport.installedCount} mods, ${res.cfReport.overridesCount} override files.`,
              ),
              'success',
              5500,
            );
          }
        } else {
          ctx.toast(t('Модпак .mrpack импортирован.', '.mrpack modpack imported.'), 'success', 4500);
        }
        onDone?.(res.bootstrap);
      } catch (err) {
        ctx.toast(normalizeError(err), 'error', 6500);
        busy = false;
        draw();
      }
    });
  }

  if (tab === 'launchers') void scanDefault();
  else draw();
}
