import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { esc, safeHttpsUrl, normalizeError, copyText } from '../ui.js';

export function openAccountModal(ctx, { focusMs = false } = {}) {
  let device = null;
  let deviceExpires = 0;
  let pollTimer = 0;
  let ticker = 0;
  let pollInterval = 5;
  let polling = false;
  let closed = false;

  const modal = ctx.openModal({
    className: 'modal-wide',
    locked: false,
    labelledBy: 'modal-title',
    html: `<header class="modal-head">
        <div>
          <h2 id="modal-title" class="modal-title">${t('Профиль', 'Profile')}</h2>
          <p class="modal-sub">${t('Играть можно только с лицензионной копией Minecraft: Java Edition. Выберите способ входа. Токены хранятся в памяти до закрытия Perihel.', 'You can only play with a licensed copy of Minecraft: Java Edition. Choose a sign-in method. Tokens stay in memory until Perihel closes.')}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body" id="account-body"></div>`,
    onClose: () => {
      closed = true;
      device = null;
      stopPolling();
    },
  });
  const el = modal.el;
  const body = el.querySelector('#account-body');

  function stopPolling() {
    polling = false;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = 0;
    }
    if (ticker) {
      clearInterval(ticker);
      ticker = 0;
    }
  }

  function renderAccount() {
    const acc = ctx.data.account;
    return `
      <div class="account-current">
        <span class="account-avatar" aria-hidden="true">${acc.loggedIn ? esc((acc.name || '?').slice(0, 1).toUpperCase()) : icon('user', 20)}</span>
        <div class="account-current-body">
          <div class="ac-name">${acc.loggedIn ? esc(acc.name) : acc.rememberedName ? t(`${esc(acc.rememberedName)}: сессия завершена`, `${esc(acc.rememberedName)}: session ended`) : t('Профиль не выбран', 'No profile selected')}</div>
          <div class="ac-meta">${
            acc.loggedIn
              ? acc.offline
                ? t('Локальный профиль · одиночная игра, LAN и серверы с online-mode=false. Серверы с проверкой лицензии Microsoft не пустят.', 'Local profile · singleplayer, LAN, and online-mode=false servers. Servers requiring Microsoft authentication will reject it.')
                : t(`Microsoft-аккаунт · лицензия подтверждена · UUID ${esc((acc.uuid || '').slice(0, 8))}…`, `Microsoft account · license verified · UUID ${esc((acc.uuid || '').slice(0, 8))}…`)
              : t('Войдите через Microsoft (лицензия) или создайте локальный профиль для офлайн-игры.', 'Sign in with Microsoft (licensed) or create a local profile for offline play.')
          }</div>
        </div>
        ${acc.loggedIn ? `<button type="button" class="btn btn-ghost btn-sm" data-logout>${icon('logout', 14)} ${t('Выйти', 'Sign out')}</button>` : ''}
      </div>`;
  }

  function renderBase() {
    const acc = ctx.data.account;
    const hasClientId = Boolean(ctx.data.settings.msClientId?.trim());
    body.innerHTML = `
      ${renderAccount()}
      ${
        acc.loggedIn && acc.offline
          ? `<div class="notice notice-offline">
              ${icon('info', 17)}
              <div class="notice-body">
                <div>${t('<strong>Онлайн-серверы:</strong> серверы с <code>online-mode=false</code> (LAN, Aternos в офлайн-режиме и т. п.) работают и с локальным профилем. Для серверов с проверкой лицензии (<code>online-mode=true</code>) нужен вход через Microsoft ниже. Для игры с друзьями в своём мире подойдут моды <strong>e4mc</strong>, <strong>World Host</strong> или <strong>LAN Server Properties</strong>.', '<strong>Online servers:</strong> servers with <code>online-mode=false</code> (LAN, offline-mode Aternos, etc.) work with a local profile. Servers that verify licenses (<code>online-mode=true</code>) require signing in with Microsoft below. To play with friends in your own world, try <strong>e4mc</strong>, <strong>World Host</strong>, or <strong>LAN Server Properties</strong>.')}</div>
                <div class="notice-actions">
                  <button type="button" class="btn btn-ghost btn-sm" data-focus-ms>${icon('shield', 14)} ${t('Войти через Microsoft', 'Sign in with Microsoft')}</button>
                  <button type="button" class="btn btn-quiet btn-sm" data-coop-search="e4mc">${icon('search', 14)} e4mc</button>
                  <button type="button" class="btn btn-quiet btn-sm" data-coop-search="World Host">${icon('search', 14)} World Host</button>
                  <button type="button" class="btn btn-quiet btn-sm" data-coop-search="LAN Server Properties">${icon('search', 14)} LAN Server Properties</button>
                </div>
              </div>
            </div>`
          : ''
      }
      ${
        acc.loggedIn && !acc.offline
          ? ''
          : `<div class="auth-block" id="ms-block">
              <h3>${icon('shield', 18)} ${t('Microsoft-аккаунт', 'Microsoft account')} <span class="muted" style="font-weight:400;font-size:11px;letter-spacing:0">${t('лицензия', 'licensed')}</span></h3>
              <p>${t('Вход по одноразовому коду Microsoft. Пароль вводится только на сайте Microsoft, Perihel его не видит. Нужен собственный Azure Client ID типа «Public client» с разрешениями <code>XboxLive.signin</code> и <code>offline_access</code> (для обычных пользователей достаточно Azure Free).', "Sign in with a one-time Microsoft code. Your password is only entered on Microsoft's website — Perihel never sees it. Requires your own Azure Client ID (\"Public client\") with <code>XboxLive.signin</code> and <code>offline_access</code> permissions (Azure Free is enough for regular users).")}</p>
              <div class="field">
                <label class="field-label" for="ms-client-id">Azure Client ID <span class="optional">${hasClientId ? t('сохранён в настройках', 'saved in settings') : t('GUID приложения', 'app GUID')}</span></label>
                <input class="input" id="ms-client-id" autocomplete="off" spellcheck="false" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value="${esc(ctx.data.settings.msClientId || '')}">
              </div>
              <div data-device-area id="device-area"></div>
            </div>`
      }
      ${
        acc.loggedIn && !acc.offline
          ? ''
          : `<div class="auth-or">${t('или', 'or')}</div>
             <div class="auth-block" id="local-block">
               <h3>${icon('user', 18)} ${t('Локальный профиль', 'Local profile')} <span class="muted" style="font-weight:400;font-size:11px;letter-spacing:0">${t('без интернета', 'offline')}</span></h3>
               <p>${t('Подходит для одиночной игры, модов и шейдеров без подключения к серверам с проверкой аккаунта. Имя как в игре: 3–16 латинских символов.', 'Best for singleplayer, mods, and shaders without connecting to authenticated servers. In-game name: 3–16 Latin characters.')}</p>
               <div class="field">
                 <label class="field-label" for="offline-name">${t('Игровое имя', 'Player name')}</label>
                 <input class="input" id="offline-name" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Steve" value="${esc(acc.rememberedName || '')}">
               </div>
               <label class="checkbox-row"><input type="checkbox" id="offline-license" ${ctx.data.settings.offlineLicenseConfirmed ? 'checked' : ''}> ${t('Подтверждаю, что у меня есть лицензионная копия Minecraft: Java Edition. Локальный профиль предназначен только для офлайн-режима.', 'I confirm that I own a licensed copy of Minecraft: Java Edition. The local profile is intended for offline mode only.')}</label>
               <p class="field-error" data-local-error hidden></p>
               <div><button type="button" class="btn btn-primary" data-offline-submit>${icon('check', 15)} ${t('Войти локально', 'Sign in locally')}</button></div>
             </div>`
      }`;
    bindBase();
  }

  function setDeviceArea(html) {
    const area = el.querySelector('#device-area');
    if (area) area.innerHTML = html;
  }

  function renderMsStartButton(errorHtml = '') {
    setDeviceArea(`${errorHtml}<div><button type="button" class="btn btn-primary" data-ms-start>${icon('shield', 15)} ${t('Войти через Microsoft', 'Sign in with Microsoft')}</button></div>`);
    el.querySelector('[data-ms-start]')?.addEventListener('click', () => void startDevice());
  }

  function renderDeviceBox() {
    if (!device) return;
    const left = Math.max(0, Math.round((deviceExpires - Date.now()) / 1000));
    setDeviceArea(`<div class="device-box">
      <p style="margin:0">${t('Откройте страницу Microsoft, введите код и подтвердите вход. Окно само увидит завершение.', 'Open the Microsoft page, enter the code, and confirm sign-in. This window will detect completion automatically.')}</p>
      <div class="device-code">${esc(device.userCode)}</div>
      <div class="device-meta">
        <span>${icon('clock', 13)} ${t(`код действует ещё <strong data-device-left>${left}</strong> с`, `code expires in <strong data-device-left>${left}</strong> s`)}</span>
        <span data-poll-status>${polling ? `${icon('refresh', 13, 'spin')} ${t('Ждём подтверждения…', 'Waiting for confirmation…')}` : ''}</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary" data-open-device>${icon('external', 15)} ${t('Открыть Microsoft', 'Open Microsoft')}</button>
        <button type="button" class="btn btn-ghost" data-copy-code>${icon('copy', 15)} ${t('Скопировать код', 'Copy code')}</button>
        <button type="button" class="btn btn-quiet" data-cancel-device>${t('Отмена', 'Cancel')}</button>
      </div>
      <p class="field-error" data-device-error hidden></p>
    </div>`);
    const openBtn = el.querySelector('[data-open-device]');
    openBtn?.addEventListener('click', () => {
      const safe = safeHttpsUrl(device?.verificationUri || '');
      if (safe) void ctx.openExternal(safe);
    });
    el.querySelector('[data-copy-code]')?.addEventListener('click', async () => {
      try {
        await copyText(device.userCode);
        ctx.toast(t('Код скопирован.', 'Code copied.'), 'success', 2200);
      } catch {
        ctx.toast(t('Не удалось скопировать код.', 'Could not copy the code.'), 'error');
      }
    });
    el.querySelector('[data-cancel-device]')?.addEventListener('click', () => {
      stopPolling();
      device = null;
      renderMsStartButton();
    });
    if (ticker) clearInterval(ticker);
    ticker = setInterval(() => {
      const leftEl = el.querySelector('[data-device-left]');
      if (closed || !leftEl || !el.isConnected) {
        clearInterval(ticker);
        ticker = 0;
        return;
      }
      const remaining = Math.max(0, Math.round((deviceExpires - Date.now()) / 1000));
      leftEl.textContent = String(remaining);
      if (remaining <= 0) {
        stopPolling();
        device = null;
        renderMsStartButton(`<p class="field-error" style="margin-bottom:10px">${t('Код истёк. Запросите новый.', 'Code expired. Request a new one.')}</p>`);
      }
    }, 1000);
  }

  async function startDevice() {
    const clientId = el.querySelector('#ms-client-id')?.value.trim() || '';
    if (!clientId) {
      ctx.toast(t('Укажите Azure Client ID, чтобы начать вход через Microsoft.', 'Enter an Azure Client ID to start Microsoft sign-in.'), 'error');
      el.querySelector('#ms-client-id')?.focus();
      return;
    }
    const btn = el.querySelector('[data-ms-start]');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Запрашиваем код…', 'Requesting code…')}`;
    }
    stopPolling();
    try {
      const data = await ctx.api.invoke('save_ms_client_id', { msClientId: clientId });
      ctx.applyBootstrap(data);
      if (ctx.state.route === 'settings') {
        const input = document.getElementById('set-client-id');
        if (input && input.value.trim() !== clientId) input.value = clientId;
      }
      if (closed) return;
      const start = await ctx.api.invoke('auth_start_device');
      if (closed) return;
      device = start;
      deviceExpires = Date.now() + Number(start.expiresIn || 900) * 1000;
      pollInterval = Number(start.interval || 5);
      renderDeviceBox();
      void pollOnce();
    } catch (error) {
      ctx.toast(normalizeError(error), 'error', 6500);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${icon('shield', 15)} ${t('Войти через Microsoft', 'Sign in with Microsoft')}`;
      }
    }
  }

  async function pollOnce() {
    if (closed || !device || polling) return;
    const currentDevice = device;
    polling = true;
    const status = el.querySelector('[data-poll-status]');
    if (status) status.innerHTML = `${icon('refresh', 13, 'spin')} ${t('Ждём подтверждения…', 'Waiting for confirmation…')}`;
    try {
      const view = await ctx.api.invoke('auth_poll_device');
      if (closed || device !== currentDevice) return;
      if (view.status === 'success' && view.account) {
        stopPolling();
        device = null;
        await ctx.refreshBootstrap(false);
        if (closed) return;
        ctx.navigate('launch', { force: true });
        modal.close();
        ctx.toast(t(`Вы вошли как ${view.account.name}.`, `Signed in as ${view.account.name}.`), 'success');
        return;
      }
      if (view.status === 'expired') {
        stopPolling();
        device = null;
        renderMsStartButton(`<p class="field-error" style="margin-bottom:10px">${t('Код истёк. Запросите новый.', 'Code expired. Request a new one.')}</p>`);
        return;
      }
      if (view.status === 'error') {
        stopPolling();
        device = null;
        renderMsStartButton(`<p class="field-error" style="margin-bottom:10px">${esc(view.message || t('Microsoft отклонил вход.', 'Microsoft rejected the sign-in.'))}</p>`);
        return;
      }
      if (view.status === 'slow_down' && view.interval) pollInterval = view.interval;
      if (view.message) {
        const st = el.querySelector('[data-poll-status]');
        if (st) st.innerHTML = `${icon('refresh', 13, 'spin')} ${esc(view.message)}`;
      }
    } catch (error) {
      if (closed || device !== currentDevice) return;
      const st = el.querySelector('[data-poll-status]');
      if (st) st.textContent = normalizeError(error);
    }
    polling = false;
    if (!closed && device === currentDevice) {
      pollTimer = setTimeout(() => void pollOnce(), Math.max(3, pollInterval) * 1000);
    }
  }

  function focusMsAuth() {
    const block = el.querySelector('#ms-block');
    if (!block) return;
    block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const idInput = el.querySelector('#ms-client-id');
    const startBtn = el.querySelector('[data-ms-start]');
    if (idInput && !idInput.value.trim()) idInput.focus();
    else if (startBtn) startBtn.focus();
  }

  function bindBase() {
    const acc = ctx.data.account;
    el.querySelector('[data-focus-ms]')?.addEventListener('click', () => focusMsAuth());
    el.querySelectorAll('[data-coop-search]').forEach((btn) => {
      btn.addEventListener('click', () => ctx.openModsSearch(btn.dataset.coopSearch, 'mod'));
    });
    el.querySelector('[data-logout]')?.addEventListener('click', async () => {
      stopPolling();
      try {
        const data = await ctx.api.invoke('auth_logout');
        ctx.applyBootstrap(data);
        device = null;
        renderBase();
        ctx.rerender({ keepScroll: true });
        ctx.toast(t('Вы вышли из профиля.', 'Signed out.'), 'info');
      } catch (error) {
        ctx.toast(normalizeError(error), 'error');
      }
    });
    const msBlock = el.querySelector('#ms-block');
    if (msBlock) {
      const area = el.querySelector('#device-area');
      if (acc.rememberedKind === 'offline') {
        // nothing special
      }
      setDeviceArea(`<div><button type="button" class="btn btn-primary" data-ms-start>${icon('shield', 15)} ${t('Войти через Microsoft', 'Sign in with Microsoft')}</button></div>`);
      el.querySelector('[data-ms-start]')?.addEventListener('click', () => void startDevice());
      void area;
    }
    const localBtn = el.querySelector('[data-offline-submit]');
    if (localBtn) {
      localBtn.addEventListener('click', async () => {
        const nameInput = el.querySelector('#offline-name');
        const lic = el.querySelector('#offline-license').checked;
        const err = el.querySelector('[data-local-error]');
        err.hidden = true;
        if (!lic) {
          err.textContent = t('Отметьте подтверждение лицензии: без него локальный профиль недоступен.', 'Check the license confirmation box: a local profile requires it.');
          err.hidden = false;
          return;
        }
        localBtn.disabled = true;
        localBtn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Входим…', 'Signing in…')}`;
        try {
          const view = await ctx.api.invoke('auth_offline', { username: nameInput.value.trim(), licenseConfirmed: true });
          await ctx.refreshBootstrap(false);
          if (closed) return;
          ctx.navigate('launch', { force: true });
          modal.close();
          ctx.toast(t(`Локальный профиль «${view.name}» активен.`, `Local profile "${view.name}" is active.`), 'success');
        } catch (error) {
          err.textContent = normalizeError(error);
          err.hidden = false;
          localBtn.disabled = false;
          localBtn.innerHTML = `${icon('check', 15)} ${t('Войти локально', 'Sign in locally')}`;
        }
      });
    }
  }

  renderBase();
  if (focusMs) requestAnimationFrame(() => focusMsAuth());
}
