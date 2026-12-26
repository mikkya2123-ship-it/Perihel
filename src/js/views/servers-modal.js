import { icon } from '../icons.js';
import { t, tp, isEn } from '../i18n.js';
import { esc, normalizeError } from '../ui.js';
import { openModal } from '../modals.js';
import { srvSelectHtml, bindSrvSelects } from './srv-select.js';

function getKinds() {
  return [
    { id: 'companion', title: t('Aternos / обычный', 'Aternos / Standard'), sub: t('Сверка, пинг, манифест', 'Sync, ping, manifest') },
    { id: 'exaroton', title: 'exaroton (API)', sub: t('Полный контроль и моды', 'Full control & mods') },
    { id: 'pterodactyl', title: 'Pterodactyl', sub: t('Панель хостинга (API)', 'Hosting panel (API)') },
    { id: 'sftp', title: t('SFTP (SSH-ключ)', 'SFTP (SSH key)'), sub: t('Автозагрузка модов', 'Auto-upload mods') },
    { id: 'folder', title: t('Папка mods', 'mods folder'), sub: t('Локальная / сетевая', 'Local / network') },
    { id: 'local', title: t('Локальный сервер', 'Local server'), sub: 'Vanilla / Fabric / Paper' },
  ];
}

export function openServerModal(ctx, existing = null, onSaved = null, defaultKind = null) {
  const instances = ctx.data.instances || [];
  const kinds = getKinds();
  let kind = existing?.kind || defaultKind || 'companion';
  if (!kinds.some((k) => k.id === kind)) kind = 'companion';

  const modal = openModal({
    className: 'modal-wide srv-modal',
    labelledBy: 'server-modal-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="server-modal-title" class="modal-title">${existing ? t('Настройки сервера', 'Server settings') : t('Добавить сервер', 'Add server')}</h2>
          <p class="modal-sub">${t('Выберите режим — для Aternos работает сверка и докачка модов, для exaroton, Pterodactyl, SFTP и локального сервера доступно полное управление.', 'Choose a mode — Aternos supports mod sync and auto-install, while exaroton, Pterodactyl, SFTP, and local servers support full control.')}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <form class="modal-body" novalidate>
        <div class="srv-kind-grid" data-kind-grid>
          ${kinds.map((k) => `<button type="button" class="srv-kind-opt${kind === k.id ? ' is-active' : ''}" data-kind="${k.id}">
            <strong>${esc(k.title)}</strong>
            <span>${esc(k.sub)}</span>
          </button>`).join('')}
        </div>

        <div class="srv-props-grid">
          <div class="field">
            <label class="field-label" for="srv-name">${t('Название', 'Name')}</label>
            <input class="input" id="srv-name" maxlength="48" placeholder="${t('Например, Наш SMP', 'e.g., Our SMP')}" value="${esc(existing?.name || '')}" data-autofocus>
          </div>
          <div class="field">
            <label class="field-label" for="srv-addr">${t('Адрес подключения', 'Server address')}</label>
            <input class="input" id="srv-addr" maxlength="253" placeholder="${t('example.aternos.me или 127.0.0.1:25565', 'example.aternos.me or 127.0.0.1:25565')}" value="${esc(existing?.address || (kind === 'local' ? '127.0.0.1:25565' : ''))}" spellcheck="false" autocomplete="off">
          </div>
          <div class="field field-full">
            <label class="field-label" for="srv-inst">${t('Связанная сборка', 'Linked instance')} <span class="optional">${t('для входа и сверки модов', 'for joining and mod sync')}</span></label>
            ${srvSelectHtml({
              id: 'srv-inst',
              ariaLabel: t('Связанная сборка', 'Linked instance'),
              value: existing?.instanceId || '',
              options: [
                { value: '', label: t('Активная сборка', 'Active instance') },
                ...instances.map((i) => ({ value: i.id, label: `${i.name} · ${i.loader} ${i.versionId}` })),
              ],
            })}
          </div>
        </div>

        <div data-kind-fields></div>

        <div class="field" style="margin-top:4px">
          <label class="field-label" for="srv-notes">${t('Заметка', 'Note')} <span class="optional">${t('необязательно', 'optional')}</span></label>
          <input class="input" id="srv-notes" maxlength="240" placeholder="${t('Например, whitelist у Димы, сборка v2', 'e.g., whitelist with Alex, pack v2')}" value="${esc(existing?.notes || '')}">
        </div>

        <p class="field-error" data-form-error hidden></p>
        <footer class="modal-foot">
          <button type="button" class="btn btn-quiet" data-close>${t('Отмена', 'Cancel')}</button>
          <button type="submit" class="btn btn-primary" data-submit>${icon('check', 15)} ${existing ? t('Сохранить', 'Save') : t('Добавить', 'Add')}</button>
        </footer>
      </form>`,
  });

  const el = modal.el;
  const extraWrap = el.querySelector('[data-kind-fields]');
  const addrInput = el.querySelector('#srv-addr');
  const nameInput = el.querySelector('#srv-name');

  const renderKindFields = () => {
    const hasTok = Boolean(existing?.hasToken && existing?.kind === kind);
    if (kind === 'companion') {
      extraWrap.innerHTML = `<div class="notice" style="margin-top:10px">${icon('info', 16)}<div>${t('У <strong>Aternos</strong> нет официального API (правила запрещают боты и обход защиты). В этом режиме работают пинг, быстрый вход, разбор киков, сверка модов с <strong>.mrpack / JSON</strong>, докачка недостающего на ПК и экспорт только серверных модов (без Sodium/Iris).', '<strong>Aternos</strong> has no official API (its rules forbid bots and protection bypasses). This mode supports ping, quick join, kick diagnosis, mod sync via <strong>.mrpack / JSON</strong>, auto-installing missing mods locally, and exporting server-only mods (excluding Sodium/Iris).')}</div></div>`;
      return;
    }
    if (kind === 'exaroton') {
      extraWrap.innerHTML = `<div class="srv-props-grid" style="margin-top:4px">
        <div class="field field-full">
          <label class="field-label" for="srv-token">${t('API-токен exaroton', 'exaroton API token')} ${hasTok ? `<span class="optional">${t('сохранён (DPAPI) — оставьте пустым, чтобы не менять', 'saved (DPAPI) — leave blank to keep')}</span>` : ''}</label>
          <div class="srv-token-row">
            <input class="input" id="srv-token" type="password" placeholder="${hasTok ? '••••••••••••••••' : t('Токен из exaroton.com/account/', 'Token from exaroton.com/account/')}" autocomplete="off">
            <button type="button" class="btn btn-ghost btn-sm" data-exaroton-fetch>${icon('refresh', 13)} ${t('Найти серверы', 'Find servers')}</button>
          </div>
          <div class="srv-import-list" data-exaroton-list hidden></div>
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-id">${t('ID сервера exaroton', 'exaroton server ID')}</label>
          <input class="input" id="srv-remote-id" placeholder="${t('Заполнится кнопкой выше', 'Filled by the button above')}" value="${esc(existing?.remoteId || '')}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-dir">${t('Папка на сервере', 'Server folder')}</label>
          <input class="input" id="srv-remote-dir" placeholder="mods" value="${esc(existing?.remoteDir || 'mods')}" spellcheck="false">
        </div>
      </div>
      ${hasTok ? `<label class="checkbox-row" style="margin-top:8px"><input type="checkbox" id="srv-clear-token"> ${t('Удалить сохранённый токен', 'Remove saved token')}</label>` : ''}`;
      return;
    }
    if (kind === 'pterodactyl') {
      extraWrap.innerHTML = `<div class="srv-props-grid" style="margin-top:10px">
        <div class="field field-full">
          <label class="field-label" for="srv-panel-url">${t('HTTPS-адрес панели Pterodactyl', 'Pterodactyl panel HTTPS URL')}</label>
          <input class="input" id="srv-panel-url" placeholder="https://panel.example.com" value="${esc(existing?.panelUrl || '')}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-id">${t('Короткий ID сервера', 'Short server ID')}</label>
          <input class="input" id="srv-remote-id" placeholder="${t('Например, a1b2c3d4', 'e.g., a1b2c3d4')}" value="${esc(existing?.remoteId || '')}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-dir">${t('Папка на сервере', 'Server folder')}</label>
          <input class="input" id="srv-remote-dir" placeholder="mods" value="${esc(existing?.remoteDir || 'mods')}" spellcheck="false">
        </div>
        <div class="field field-full">
          <label class="field-label" for="srv-token">${t('Client API ключ', 'Client API key')} ${hasTok ? `<span class="optional">${t('сохранён (DPAPI)', 'saved (DPAPI)')}</span>` : ''}</label>
          <input class="input" id="srv-token" type="password" placeholder="${hasTok ? '••••••••••••••••' : 'ptlc_...'}" autocomplete="off">
        </div>
      </div>
      ${hasTok ? `<label class="checkbox-row" style="margin-top:8px"><input type="checkbox" id="srv-clear-token"> ${t('Удалить сохранённый ключ', 'Remove saved key')}</label>` : ''}`;
      return;
    }
    if (kind === 'sftp') {
      extraWrap.innerHTML = `<div class="srv-props-grid" style="margin-top:10px">
        <div class="field">
          <label class="field-label" for="srv-sftp-host">${t('SFTP-хост', 'SFTP host')}</label>
          <input class="input" id="srv-sftp-host" placeholder="sftp.host.com" value="${esc(existing?.sftpHost || '')}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-sftp-port">${t('Порт', 'Port')}</label>
          <input class="input" id="srv-sftp-port" type="number" min="1" max="65535" value="${esc(existing?.sftpPort || 22)}">
        </div>
        <div class="field">
          <label class="field-label" for="srv-sftp-user">${t('Пользователь', 'Username')}</label>
          <input class="input" id="srv-sftp-user" placeholder="mc_user" value="${esc(existing?.sftpUser || '')}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-dir">${t('Удалённая папка', 'Remote folder')}</label>
          <input class="input" id="srv-remote-dir" placeholder="mods" value="${esc(existing?.remoteDir || 'mods')}" spellcheck="false">
        </div>
        <div class="field field-full">
          <label class="field-label" for="srv-sftp-key">${t('Приватный SSH-ключ (OpenSSH)', 'Private SSH key (OpenSSH)')}</label>
          <div class="srv-token-row">
            <input class="input" id="srv-sftp-key" placeholder="C:\\Users\\...\\.ssh\\id_ed25519" value="${esc(existing?.sftpKeyPath || '')}" spellcheck="false">
            <button type="button" class="btn btn-ghost btn-sm" data-pick-key>${icon('key', 13)} ${t('Выбрать', 'Choose')}</button>
          </div>
          <p class="field-hint">${t('Используется системный <code>sftp.exe</code> без хранения пароля.', 'Uses system <code>sftp.exe</code> with no password stored.')}</p>
        </div>
      </div>`;
      return;
    }
    if (kind === 'folder') {
      extraWrap.innerHTML = `<div class="field" style="margin-top:10px">
        <label class="field-label" for="srv-local-dir">${t('Путь к папке <code>mods</code> сервера', 'Path to server <code>mods</code> folder')}</label>
        <div class="srv-token-row">
          <input class="input" id="srv-local-dir" placeholder="D:\\MinecraftServer\\mods" value="${esc(existing?.localModsDir || '')}" spellcheck="false">
          <button type="button" class="btn btn-ghost btn-sm" data-pick-folder>${icon('folder', 13)} ${t('Обзор', 'Browse')}</button>
        </div>
      </div>`;
      return;
    }
    if (kind === 'local') {
      const defSw = existing?.localSoftware || 'fabric';
      const defMc = existing?.localMcVersion || ctx.activeInstance?.versionId || '1.21.1';
      const defMem = existing?.localMemoryMb || 2048;
      extraWrap.innerHTML = `<div class="srv-props-grid" style="margin-top:10px">
        <div class="field">
          <label class="field-label" for="srv-local-sw">${t('Ядро', 'Software')}</label>
          ${srvSelectHtml({
            id: 'srv-local-sw',
            ariaLabel: t('Ядро локального сервера', 'Local server software'),
            value: defSw,
            options: [
              { value: 'fabric', label: t('Fabric (моды)', 'Fabric (mods)') },
              { value: 'paper', label: t('Paper (плагины)', 'Paper (plugins)') },
              { value: 'vanilla', label: 'Vanilla (Mojang)' },
            ],
          })}
        </div>
        <div class="field">
          <label class="field-label" for="srv-local-mc">${t('Версия Minecraft', 'Minecraft version')}</label>
          <input class="input" id="srv-local-mc" placeholder="1.21.1" value="${esc(defMc)}" spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="srv-local-mem">${t('Память сервера (МБ)', 'Server memory (MB)')}</label>
          <input class="input" id="srv-local-mem" type="number" min="512" max="16384" step="512" value="${esc(defMem)}">
        </div>
        <div class="field">
          <label class="field-label" for="srv-remote-dir">${t('Папка контента', 'Content folder')}</label>
          <input class="input" id="srv-remote-dir" value="${esc(existing?.remoteDir || (defSw === 'paper' ? 'plugins' : 'mods'))}" spellcheck="false">
        </div>
      </div>
      <p class="field-hint" style="margin-top:6px">${t('После создания перейдите во вкладку «Настройки», примите EULA и нажмите «Подготовить ядро». Для игры с друзьями по сети можно поставить <code>e4mc</code> или открыть порт 25565.', 'After creating, open the “Settings” tab, accept the EULA, and click “Prepare server”. To play online with friends, install <code>e4mc</code> or forward port 25565.')}</p>`;
    }
  };

  renderKindFields();
  bindSrvSelects(el);

  el.addEventListener('change', (event) => {
    if (event.target.id === 'srv-local-sw') {
      const dirInput = el.querySelector('#srv-remote-dir');
      if (dirInput && (dirInput.value === 'mods' || dirInput.value === 'plugins' || !dirInput.value.trim())) {
        dirInput.value = event.target.value === 'paper' ? 'plugins' : 'mods';
      }
    }
  });

  el.addEventListener('click', async (event) => {
    const kBtn = event.target.closest('[data-kind]');
    if (kBtn) {
      kind = kBtn.dataset.kind;
      el.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('is-active', b === kBtn));
      if (kind === 'local' && !addrInput.value.trim()) addrInput.value = '127.0.0.1:25565';
      renderKindFields();
  bindSrvSelects(el);
      return;
    }

    const pickFolderBtn = event.target.closest('[data-pick-folder]');
    if (pickFolderBtn) {
      try {
        const chosen = await ctx.api.invoke('pick_folder_for_server', { title: t('Выберите папку mods сервера', 'Select the server mods folder') });
        if (chosen) el.querySelector('#srv-local-dir').value = chosen;
      } catch (e) {
        ctx.toast(normalizeError(e), 'error');
      }
      return;
    }

    const pickKeyBtn = event.target.closest('[data-pick-key]');
    if (pickKeyBtn) {
      try {
        const chosen = await ctx.api.invoke('pick_ssh_key_file');
        if (chosen) el.querySelector('#srv-sftp-key').value = chosen;
      } catch (e) {
        ctx.toast(normalizeError(e), 'error');
      }
      return;
    }

    const exBtn = event.target.closest('[data-exaroton-fetch]');
    if (exBtn) {
      const tokenVal = el.querySelector('#srv-token')?.value.trim() || '';
      const listEl = el.querySelector('[data-exaroton-list]');
      exBtn.disabled = true;
      try {
        const servers = await ctx.api.invoke('exaroton_list_account_servers', {
          token: tokenVal || null,
          serverId: existing?.id || null,
        });
        if (!servers.length) {
          listEl.hidden = false;
          listEl.innerHTML = `<div class="field-hint">${t('На этом аккаунте exaroton серверов не найдено.', 'No servers found on this exaroton account.')}</div>`;
        } else {
          listEl.hidden = false;
          listEl.innerHTML = servers
            .map((s) => `<button type="button" class="srv-import-btn" data-pick-exa="${esc(s.id)}" data-exa-name="${esc(s.name)}" data-exa-addr="${esc(s.address)}">
              <span><strong>${esc(s.name)}</strong> · ${esc(s.address)}</span>
              <span class="field-hint">${esc(s.software)} ${esc(s.version)}</span>
            </button>`)
            .join('');
        }
      } catch (e) {
        ctx.toast(normalizeError(e), 'error');
      } finally {
        exBtn.disabled = false;
      }
      return;
    }

    const pickExa = event.target.closest('[data-pick-exa]');
    if (pickExa) {
      el.querySelector('#srv-remote-id').value = pickExa.dataset.pickExa || '';
      if (!nameInput.value.trim()) nameInput.value = pickExa.dataset.exaName || '';
      if (pickExa.dataset.exaAddr) addrInput.value = pickExa.dataset.exaAddr;
      el.querySelector('[data-exaroton-list]').hidden = true;
    }
  });

  el.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errEl = el.querySelector('[data-form-error]');
    errEl.hidden = true;
    const name = nameInput.value.trim();
    const address = addrInput.value.trim() || (kind === 'local' ? '127.0.0.1:25565' : '');
    const instanceId = el.querySelector('#srv-inst').value || null;
    const notes = el.querySelector('#srv-notes')?.value.trim() || '';

    if (!name) {
      errEl.textContent = t('Введите название сервера.', 'Enter a server name.');
      errEl.hidden = false;
      return;
    }
    if (!address) {
      errEl.textContent = t('Введите адрес сервера.', 'Enter a server address.');
      errEl.hidden = false;
      return;
    }

    const extra = {
      kind,
      notes,
      remoteId: el.querySelector('#srv-remote-id')?.value.trim() ?? null,
      panelUrl: el.querySelector('#srv-panel-url')?.value.trim() ?? null,
      remoteDir: el.querySelector('#srv-remote-dir')?.value.trim() ?? null,
      localModsDir: el.querySelector('#srv-local-dir')?.value.trim() ?? null,
      sftpHost: el.querySelector('#srv-sftp-host')?.value.trim() ?? null,
      sftpPort: el.querySelector('#srv-sftp-port') ? Number(el.querySelector('#srv-sftp-port').value) || 22 : null,
      sftpUser: el.querySelector('#srv-sftp-user')?.value.trim() ?? null,
      sftpKeyPath: el.querySelector('#srv-sftp-key')?.value.trim() ?? null,
      localSoftware: el.querySelector('#srv-local-sw')?.value ?? null,
      localMcVersion: el.querySelector('#srv-local-mc')?.value.trim() ?? null,
      localMemoryMb: el.querySelector('#srv-local-mem') ? Number(el.querySelector('#srv-local-mem').value) || 2048 : null,
      token: el.querySelector('#srv-token')?.value.trim() || null,
      clearToken: Boolean(el.querySelector('#srv-clear-token')?.checked),
    };

    const submit = el.querySelector('[data-submit]');
    submit.disabled = true;
    try {
      const data = await ctx.api.invoke('save_server', {
        id: existing?.id || null,
        name,
        address,
        instanceId,
        extra,
      });
      ctx.applyBootstrap(data);
      ctx.closeModal();
      ctx.toast(existing ? t('Сервер обновлён.', 'Server updated.') : t(`Сервер «${name}» добавлен.`, `Server “${name}” added.`), 'success', 3200);
      onSaved?.(address, data);
    } catch (error) {
      errEl.textContent = normalizeError(error);
      errEl.hidden = false;
      submit.disabled = false;
    }
  });
}
