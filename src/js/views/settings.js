import { icon } from '../icons.js';
import { esc, copyText, normalizeError, syncRangeTrack } from '../ui.js';
import { getLang, isEn, t } from '../i18n.js';

function getStyles() {
  return [
    { id: 'observatory', name: t('Обсерватория', 'Observatory') },
    { id: 'minecraft', name: 'Minecraft' },
    { id: 'newyear', name: t('Новый год', 'New Year') },
  ];
}

function normalizeTheme(value) {
  return value === 'minecraft' || value === 'newyear' ? value : 'observatory';
}

function styleName(value) {
  const id = normalizeTheme(value);
  const styles = getStyles();
  return styles.find((style) => style.id === id)?.name || styles[0].name;
}

function mbUnit() {
  return isEn() ? 'MB' : 'МБ';
}

function gbUnit() {
  return isEn() ? 'GB' : 'ГБ';
}

export function createSettingsView(ctx) {
  let rootEl = null;
  let initial = null;
  let dirty = false;
  let selectedTheme = 'observatory';
  let cfStatus = { configured: false, source: 'none', loading: true };

  function cfSourceText(source) {
    if (source === 'saved') return t('Сохранён (DPAPI)', 'Saved (DPAPI)');
    if (source === 'env') return t('HELIOS_CF_API_KEY', 'HELIOS_CF_API_KEY');
    if (source === 'embedded') return t('Встроен в сборку', 'Built-in');
    return t('Не настроен', 'Not configured');
  }

  function renderCfCardStatus() {
    if (!rootEl) return;
    const badge = rootEl.querySelector('[data-cf-status]');
    const delBtn = rootEl.querySelector('[data-cf-delete]');
    if (badge) {
      badge.textContent = cfStatus.loading ? t('Проверяем…', 'Checking…') : cfSourceText(cfStatus.source);
      badge.className = `tag ${cfStatus.configured ? 'tag-strong' : 'tag-cf-off'}`;
    }
    if (delBtn) delBtn.hidden = cfStatus.source !== 'saved';
  }

  async function loadCfStatus() {
    try {
      const res = await ctx.api.invoke('curseforge_status');
      cfStatus = {
        configured: Boolean(res?.configured),
        source: res?.source || 'none',
        loading: false,
      };
    } catch {
      cfStatus = { configured: false, source: 'none', loading: false };
    }
    renderCfCardStatus();
  }

  let discordStatus = { state: 'disabled', connected: false, configured: false, enabled: false, loading: true };

  function discordStatusText(st) {
    if (st.loading) return t('Проверяем…', 'Checking…');
    if (st.state === 'connected') return t('Подключено', 'Connected');
    if (st.state === 'missing_client_id') return t('Нужен App ID', 'Needs App ID');
    if (st.state === 'discord_not_running') return t('Discord не найден', 'Discord not running');
    return t('Выключено', 'Off');
  }

  function renderDiscordStatus() {
    if (!rootEl) return;
    const badge = rootEl.querySelector('[data-discord-status]');
    if (badge) {
      badge.textContent = discordStatusText(discordStatus);
      badge.className = `tag ${discordStatus.state === 'connected' ? 'tag-strong' : 'tag-cf-off'}`;
    }
  }

  async function loadDiscordStatus() {
    try {
      const res = await ctx.api.invoke('discord_rpc_status');
      discordStatus = { ...(res || {}), loading: false };
    } catch {
      discordStatus = { state: 'disabled', connected: false, configured: false, enabled: false, loading: false };
    }
    renderDiscordStatus();
  }

  function styleRefs() {
    if (!rootEl) return null;
    return {
      picker: rootEl.querySelector('[data-style-picker]'),
      toggle: rootEl.querySelector('[data-style-toggle]'),
      drawer: rootEl.querySelector('[data-style-drawer]'),
      current: rootEl.querySelector('[data-style-current]'),
    };
  }

  function syncStyleUi() {
    const refs = styleRefs();
    if (!refs) return;
    refs.current.textContent = styleName(selectedTheme);
    rootEl.querySelectorAll('[data-style-option]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.styleOption === selectedTheme ? 'true' : 'false');
    });
  }

  function setDrawer(open) {
    const refs = styleRefs();
    if (!refs) return;
    refs.picker.classList.toggle('is-open', open);
    refs.toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    refs.drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    if ('inert' in refs.drawer) refs.drawer.inert = !open;
    else if (open) refs.drawer.removeAttribute('inert');
    else refs.drawer.setAttribute('inert', '');
  }

  function closeDrawer(focusToggle = false) {
    setDrawer(false);
    if (focusToggle) styleRefs()?.toggle?.focus();
  }

  function collect() {
    if (!rootEl) return null;
    const s = ctx.data.settings;
    const javaPath = rootEl.querySelector('#set-java-path')?.value.trim() || '';
    return {
      defaultMemoryMb: Math.round(Number(rootEl.querySelector('#set-memory-num')?.value)) || s.defaultMemoryMb || 4096,
      javaPath: javaPath || null,
      msClientId: rootEl.querySelector('#set-client-id')?.value.trim() || '',
      optimizeJvm: Boolean(rootEl.querySelector('#set-opt-jvm')?.checked),
      defaultOptimizationLevel: rootEl.querySelector('[data-def-opt].active')?.dataset.defOpt || s.defaultOptimizationLevel || 'balanced',
      sleepLauncherDuringGame: Boolean(rootEl.querySelector('#set-sleep-game')?.checked),
      autoDiscreteGpu: Boolean(rootEl.querySelector('#set-auto-gpu')?.checked),
      autoProcessBoost: Boolean(rootEl.querySelector('#set-auto-boost')?.checked),
      liquidGlass: Boolean(rootEl.querySelector('#set-glass')?.checked),
      reduceMotion: Boolean(rootEl.querySelector('#set-motion')?.checked),
      showCosmos: s.showCosmos !== false,
      blackHoleShader: Boolean(rootEl.querySelector('#set-bh-shader')?.checked),
      theme: selectedTheme,
      language: getLang(),
      autoBackupWorlds: Boolean(rootEl.querySelector('#set-auto-backup')?.checked),
      autoBackupOnLaunch: Boolean(rootEl.querySelector('#set-backup-launch')?.checked),
      autoBackupOnExit: Boolean(rootEl.querySelector('#set-backup-exit')?.checked),
      worldBackupLimit: Math.min(20, Math.max(1, Math.round(Number(rootEl.querySelector('#set-backup-limit')?.value)) || 5)),
      discordRpcEnabled: Boolean(rootEl.querySelector('#set-discord-enabled')?.checked),
      discordClientId: rootEl.querySelector('#set-discord-id')?.value.trim() || '',
      updateRepo: rootEl.querySelector('#set-update-repo')?.value.trim() || '',
      telemetryEnabled: Boolean(rootEl.querySelector('#set-telemetry')?.checked),
    };
  }

  function snapshotString(patch) {
    return JSON.stringify(patch);
  }

  function updateDirty() {
    if (!rootEl || !initial) return;
    const current = collect();
    dirty = snapshotString(current) !== snapshotString(initial);
    const note = rootEl.querySelector('[data-dirty]');
    if (note) note.hidden = !dirty;
    const reset = rootEl.querySelector('[data-reset]');
    if (reset) reset.disabled = !dirty;
    const save = rootEl.querySelector('[data-save]');
    if (save) save.classList.toggle('has-changes', dirty);
  }

  function render() {
    const s = ctx.data.settings;
    const acc = ctx.data.account;
    initial = {
      defaultMemoryMb: s.defaultMemoryMb || 4096,
      javaPath: s.javaPath || null,
      msClientId: s.msClientId || '',
      optimizeJvm: Boolean(s.optimizeJvm),
      defaultOptimizationLevel: s.defaultOptimizationLevel || 'balanced',
      sleepLauncherDuringGame: s.sleepLauncherDuringGame !== false,
      autoDiscreteGpu: s.autoDiscreteGpu !== false,
      autoProcessBoost: s.autoProcessBoost !== false,
      liquidGlass: s.liquidGlass !== false,
      reduceMotion: Boolean(s.reduceMotion),
      showCosmos: s.showCosmos !== false,
      blackHoleShader: s.blackHoleShader !== false,
      theme: normalizeTheme(s.theme),
      language: s.language === 'en' ? 'en' : 'ru',
      autoBackupWorlds: s.autoBackupWorlds !== false,
      autoBackupOnLaunch: Boolean(s.autoBackupOnLaunch),
      autoBackupOnExit: s.autoBackupOnExit !== false,
      worldBackupLimit: Math.min(20, Math.max(1, Number(s.worldBackupLimit) || 5)),
      discordRpcEnabled: s.discordRpcEnabled !== false,
      discordClientId: s.discordClientId || '',
      updateRepo: s.updateRepo || '',
      telemetryEnabled: s.telemetryEnabled !== false,
    };
    const sm = ctx.data.systemMemory || { totalMb: 16384, availableMb: 8192, recommendedMb: 6144, safeMaxMb: 12288 };
    const maxMem = Math.max(2048, Number(sm.safeMaxMb) || 12288);
    const maxGb = Math.max(2, Math.round(maxMem / 1024));
    const presetsMb = [2048, 4096, 6144, 8192, 12288].filter((v) => v <= maxMem);
    const styles = getStyles();
    const curLang = getLang();
    selectedTheme = initial.theme;
    dirty = false;
    return `<div class="view view-narrow settings-view">
      <div class="settings-layout">
        <section class="settings-window settings-window-main" aria-labelledby="settings-title">
          <header class="settings-window-head">
            <h1 id="settings-title">${t('Настройки', 'Settings')}</h1>
            <p>${t('Память, Java, профиль и интерфейс. Всё хранится локально в папке лаунчера и применяется после нажатия «Сохранить настройки».', 'Memory, Java, profile, and interface. Everything is stored locally in the launcher folder and applied after clicking “Save settings”.')}</p>
          </header>
          <fieldset class="settings-group">
            <legend>${t('Java и производительность', 'Java & performance')}</legend>
            <div class="field">
              <div class="memory-head">
                <label class="field-label" for="set-memory-num">${t('Память по умолчанию для новых инстансов', 'Default memory for new instances')}</label>
                <span class="memory-readout" data-mem-out>${initial.defaultMemoryMb} ${mbUnit()}</span>
              </div>
              <div class="memory-range">
                <span class="range-end">512 ${mbUnit()}</span>
                <input type="range" id="set-memory" min="512" max="${maxMem}" step="256" value="${Math.min(maxMem, Math.max(512, initial.defaultMemoryMb))}" aria-label="${t('Память по умолчанию', 'Default memory')}">
                <span class="range-end">${maxGb} ${gbUnit()}</span>
                <input class="input" id="set-memory-num" type="number" min="512" max="${maxMem}" step="256" value="${Math.min(maxMem, initial.defaultMemoryMb)}" style="width:104px;padding:0 8px;text-align:center">
              </div>
              <div class="mem-presets">
                ${presetsMb.map((v) => `<button type="button" class="mem-preset-btn${v === initial.defaultMemoryMb ? ' is-active' : ''}${v === sm.recommendedMb ? ' is-rec' : ''}" data-mem-preset="${v}">${v / 1024} ${gbUnit()}${v === sm.recommendedMb ? t(' · советуем', ' · recommended') : ''}</button>`).join('')}
              </div>
              <p class="field-hint">${t(`На ПК: ${Math.round(sm.totalMb / 1024)} ГБ ОЗУ (свободно ${(sm.availableMb / 1024).toFixed(1)} ГБ). Используется для новых инстансов и модпаков.`, `On this PC: ${Math.round(sm.totalMb / 1024)} GB RAM (${(sm.availableMb / 1024).toFixed(1)} GB free). Used for new instances and modpacks.`)}</p>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Автокопия миров перед обновлением модов', 'Auto-backup worlds before mod updates')}</div>
                <div class="pref-desc">${t('Перед массовым обновлением модов Perihel сохраняет резервные копии миров в <code>.helios/world_backups</code>.', 'Before bulk mod updates, Perihel backs up your worlds to <code>.helios/world_backups</code>.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-auto-backup" ${initial.autoBackupWorlds ? 'checked' : ''} aria-label="${t('Автокопия миров', 'Auto-backup worlds')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Автокопия миров при выходе из игры', 'Auto-backup worlds on game exit')}</div>
                <div class="pref-desc">${t('После закрытия Minecraft автоматически сохраняет свежую копию каждого мира (до 512 МБ).', 'Automatically backs up each world (up to 512 MB) after Minecraft closes.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-backup-exit" ${initial.autoBackupOnExit ? 'checked' : ''} aria-label="${t('Автокопия при выходе', 'Auto-backup on exit')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Автокопия миров перед запуском', 'Auto-backup worlds before launch')}</div>
                <div class="pref-desc">${t('Создаёт страховочную копию прямо перед стартом игры (может добавить пару секунд к запуску).', 'Creates a safety backup right before launch (may add a couple seconds to startup).')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-backup-launch" ${initial.autoBackupOnLaunch ? 'checked' : ''} aria-label="${t('Автокопия перед запуском', 'Auto-backup on launch')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Лимит автокопий на мир', 'Auto-backup limit per world')}</div>
                <div class="pref-desc">${t('Старые автокопии удаляются автоматически. Копии, созданные вручную, не трогаются.', 'Oldest auto-backups are pruned automatically. Manual backups are never deleted.')}</div>
              </div>
              <input class="input" id="set-backup-limit" type="number" min="1" max="20" step="1" value="${initial.worldBackupLimit}" style="width:82px;padding:0 8px;text-align:center">
            </div>
            <div class="field">
              <label class="field-label" for="set-java-path">${t('Путь к Java', 'Java path')} <span class="optional">${t('необязательно', 'optional')}</span></label>
              <input class="input" id="set-java-path" autocomplete="off" spellcheck="false" placeholder="${t('Авто: Java от Mojang', 'Auto: Mojang Java')}" value="${esc(initial.javaPath || '')}">
              <p class="field-hint">${t('Пусто: Perihel сам скачает официальный runtime Mojang под версию игры (Java 8, 17, 21 или 25). Можно указать папку JDK/JRE или путь к java.exe.', 'Leave blank to let Perihel download the official Mojang runtime for each Minecraft version (Java 8, 17, 21, or 25). You can also pick a JDK/JRE folder or java.exe path.')}</p>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Оптимизированные JVM-флаги', 'Optimized JVM flags')}</div>
                <div class="pref-desc">${t('Умный подбор GC (G1GC / Generational ZGC / ParallelGC) и параметров пауз для новых инстансов.', 'Smart GC selection (G1GC / Generational ZGC / ParallelGC) and pause tuning for new instances.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-opt-jvm" ${initial.optimizeJvm ? 'checked' : ''} aria-label="${t('Оптимизированные JVM-флаги', 'Optimized JVM flags')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Профиль оптимизации по умолчанию', 'Default optimization profile')}</div>
                <div class="pref-desc">${t('Назначается новым сборкам. У каждой сборки его можно сменить на вкладке «Оптимизация».', 'Applied to new instances. Can be customized per instance in the Optimizer tab.')}</div>
              </div>
              <div class="subtabs" role="group" aria-label="${t('Профиль оптимизации по умолчанию', 'Default optimization profile')}">
                ${[['off', t('Выкл', 'Off')], ['min', t('Мин.', 'Min')], ['balanced', t('Баланс', 'Balanced')], ['max', t('Макс.', 'Max')]].map(([id, lbl]) => `<button type="button" class="subtab${initial.defaultOptimizationLevel === id ? ' active' : ''}" data-def-opt="${id}">${lbl}</button>`).join('')}
              </div>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Усыплять эффекты Perihel во время игры', 'Sleep Perihel effects during play')}</div>
                <div class="pref-desc">${t('Ставит на паузу WebGL-шейдеры, снег, гирлянду и CSS-анимации, пока запущен Minecraft.', 'Pauses WebGL shaders, snow, garland, and CSS animations while Minecraft is running.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-sleep-game" ${initial.sleepLauncherDuringGame ? 'checked' : ''} aria-label="${t('Усыплять эффекты Perihel', 'Sleep Perihel effects')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Дискретная видеокарта для Java (Windows)', 'Pin discrete GPU for Java (Windows)')}</div>
                <div class="pref-desc">${t('Назначает режим «Высокая производительность» в DirectX для java.exe новых сборок.', 'Sets DirectX High Performance mode for java.exe on new instances.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-auto-gpu" ${initial.autoDiscreteGpu ? 'checked' : ''} aria-label="${t('Дискретная видеокарта', 'Discrete GPU')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Приоритет процесса и отключение EcoQoS', 'Process priority & disable EcoQoS')}</div>
                <div class="pref-desc">${t('На время игры поднимает приоритет процесса Minecraft и отключает Windows Power Throttling.', 'Boosts Minecraft process priority and disables Windows Power Throttling while running.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-auto-boost" ${initial.autoProcessBoost ? 'checked' : ''} aria-label="${t('Приоритет процесса', 'Process priority')}"><span class="switch-track"></span></label>
            </div>
          </fieldset>

          <fieldset class="settings-group">
            <legend>${t('Аккаунт', 'Account')}</legend>
            <div class="account-current" style="margin-bottom:16px">
              <span class="account-avatar" aria-hidden="true">${acc.loggedIn ? esc((acc.name || '?').slice(0, 1).toUpperCase()) : icon('user', 18)}</span>
              <div class="account-current-body">
                <div class="ac-name">${acc.loggedIn ? esc(acc.name) : t('Профиль не выбран', 'No profile selected')}</div>
                <div class="ac-meta">${acc.loggedIn ? (acc.offline ? t('Локальный профиль · офлайн-режим', 'Local profile · offline mode') : t('Microsoft-аккаунт · лицензия подтверждена', 'Microsoft account · license verified')) : t('Войдите, чтобы запускать игру и скачивать официальные файлы', 'Sign in to launch the game and download official files')}</div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" data-open-account>${icon('user', 14)} ${acc.loggedIn ? t('Сменить', 'Switch') : t('Войти', 'Sign in')}</button>
            </div>
            <div class="field">
              <label class="field-label" for="set-client-id">${t('Azure Client ID для входа Microsoft', 'Azure Client ID for Microsoft sign-in')}</label>
              <input class="input" id="set-client-id" autocomplete="off" spellcheck="false" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value="${esc(initial.msClientId)}">
              <p class="field-hint">${t('Публичное приложение Azure с разрешениями <code>XboxLive.signin</code> и <code>offline_access</code>. Client ID не является секретом, но нужен, чтобы Microsoft выдал одноразовый код входа. Его можно также задать переменной окружения <code>HELIOS_MS_CLIENT_ID</code>.', 'Public Azure app with <code>XboxLive.signin</code> and <code>offline_access</code> permissions. Client ID is not a secret, and can also be supplied via the <code>HELIOS_MS_CLIENT_ID</code> env var.')}</p>
            </div>
          </fieldset>

          <fieldset class="settings-group">
            <legend>${t('Интерфейс', 'Interface')}</legend>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Язык', 'Language')}</div>
                <div class="pref-desc">${t('Переключается мгновенно и сохраняется автоматически.', 'Switches instantly and saves automatically.')}</div>
              </div>
              <div class="subtabs" role="group" aria-label="${t('Язык интерфейса', 'Interface language')}">
                <button type="button" class="subtab${curLang === 'ru' ? ' active' : ''}" data-lang-option="ru" aria-pressed="${curLang === 'ru' ? 'true' : 'false'}">Русский</button>
                <button type="button" class="subtab${curLang === 'en' ? ' active' : ''}" data-lang-option="en" aria-pressed="${curLang === 'en' ? 'true' : 'false'}">English</button>
              </div>
            </div>
            <div class="pref-row style-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Стиль лаунчера', 'Launcher theme')}</div>
                <div class="pref-desc">${t('Три стиля интерфейса. Нажмите на кнопку, чтобы открыть компактную шторку.', 'Three visual styles. Click the button to open the compact drawer.')}</div>
              </div>
              <div class="style-picker" data-style-picker>
                <button type="button" class="style-picker-btn" data-style-toggle aria-expanded="false" aria-controls="style-drawer">
                  <span class="style-picker-value" data-style-current>${esc(styleName(initial.theme))}</span>
                  ${icon('chevronDown', 14)}
                </button>
                <div class="style-drawer" id="style-drawer" data-style-drawer aria-hidden="true" inert>
                  <div class="style-drawer-inner">
                    <div class="style-options" role="group" aria-label="${t('Стили лаунчера', 'Launcher themes')}">
                      ${styles.map(
                        (style) => `<button type="button" class="style-option" data-style-option="${style.id}" aria-pressed="${initial.theme === style.id ? 'true' : 'false'}">
                          <span class="style-option-name">${esc(style.name)}</span>
                          <span class="style-check" aria-hidden="true">${icon('check', 14)}</span>
                        </button>`
                      ).join('')}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">Liquid Glass</div>
                <div class="pref-desc">${t('Преломление фона по краям кнопки «Играть» и поля поиска SolsticeMods. В стиле Minecraft отключено. Без него остаются матовые поверхности без SVG-фильтров: полезно на слабых GPU.', 'Edge refraction around the Play button and SolsticeMods search bar. Disabled in the Minecraft theme. Turning it off keeps frosted surfaces without SVG filters — helpful on weaker GPUs.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-glass" ${initial.liquidGlass ? 'checked' : ''} aria-label="Liquid Glass"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Шейдер фона', 'Launch background shader')}</div>
                <div class="pref-desc">${t('Динамический фотореалистичный шейдер на экране запуска: чёрная дыра в «Обсерватории», северное сияние в «Новом годе» и парящий RTX-остров в «Minecraft». Отключите на слабом ПК.', 'Dynamic photorealistic shader on the launch screen: black hole in Observatory, northern lights in New Year, and a floating RTX island in Minecraft. Turn off on weaker PCs.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-bh-shader" ${initial.blackHoleShader ? 'checked' : ''} aria-label="${t('Шейдер фона', 'Launch background shader')}"><span class="switch-track"></span></label>
            </div>
            <div class="pref-row">
              <div class="pref-copy">
                <div class="pref-title">${t('Уменьшить движение', 'Reduce motion')}</div>
                <div class="pref-desc">${t('Отключает плавные переходы, эффект фонаря на ANSI-арте, движение Liquid Glass и пружинное растяжение кнопки «Играть». Системная настройка Windows «Уменьшение анимации» учитывается автоматически.', 'Disables smooth transitions, ANSI lantern lighting, Liquid Glass motion, and spring stretch on the Play button. Windows animation settings are respected automatically.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-motion" ${initial.reduceMotion ? 'checked' : ''} aria-label="${t('Уменьшить движение', 'Reduce motion')}"><span class="switch-track"></span></label>
            </div>
          </fieldset>

          <div class="settings-foot">
            <span class="dirty-note" data-dirty hidden>${t('Есть несохранённые изменения', 'You have unsaved changes')}</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-left:auto">
              <button type="button" class="btn btn-quiet" data-reset disabled>${t('Сбросить', 'Reset')}</button>
              <button type="button" class="btn btn-primary" data-save>${icon('check', 15)} ${t('Сохранить настройки', 'Save settings')}</button>
            </div>
          </div>
        </section>

        <aside class="settings-window settings-window-side" aria-labelledby="settings-system-title">
          <header class="settings-window-head">
            <h2 id="settings-system-title">${t('Система', 'System')}</h2>
            <p>${t('Хранилище, источники данных и сведения о приложении.', 'Storage, data sources, and app details.')}</p>
          </header>
          <div class="storage-card">
            <h3>${t('Хранилище Perihel', 'Perihel storage')}</h3>
            <p class="field-hint" style="margin-bottom:10px">${t('Общие файлы игры: клиент, библиотеки, ресурсы, Java и профили загрузчиков. Каждый инстанс хранит только свои моды, миры и настройки.', 'Shared game files: client, libraries, assets, Java, and loader profiles. Each instance only keeps its own mods, worlds, and configs.')}</p>
            <p class="path-line">${esc(ctx.data.sharedDir || '')}</p>
            <button type="button" class="btn btn-ghost btn-sm" data-copy-path>${icon('copy', 14)} ${t('Скопировать путь', 'Copy path')}</button>
            <p class="about-line">${t('Настройки и список инстансов:', 'Settings and instance list:')} <span class="path-line" style="display:inline">${esc(ctx.data.baseDir || '')}</span></p>
          </div>
          <div class="storage-card">
            <h3>${t('Источники', 'Sources')}</h3>
            <p class="field-hint" style="margin-bottom:8px"><strong style="color:var(--soft);font-weight:500">Mojang</strong>: ${t('версии, клиент, библиотеки, ресурсы и Java runtime. Все файлы проверяются по SHA-1.', 'versions, client, libraries, assets, and Java runtime. All files verified with SHA-1.')}</p>
            <p class="field-hint" style="margin-bottom:8px"><strong style="color:var(--soft);font-weight:500">Fabric · Quilt · Forge · NeoForge</strong>: ${t('официальные метаданные и установщики загрузчиков.', 'official loader metadata and installers.')}</p>
            <p class="field-hint" style="margin-bottom:8px"><strong style="color:var(--soft);font-weight:500">Modrinth</strong>: ${t('каталог SolsticeMods: поиск, версии, файлы и модпаки. Файлы проверяются по SHA-512.', 'SolsticeMods catalog: search, versions, files, and modpacks. Files verified with SHA-512.')}</p>
            <p class="field-hint"><strong style="color:var(--soft);font-weight:500">CurseForge</strong>: ${t('дополнительный каталог и автоисправление недостающих модов (по официальному API с вашим ключом). Файлы проверяются по SHA-1.', 'extra catalog and autofix fallback for missing mods (official API with your key). Files verified with SHA-1.')}</p>
          </div>
          <div class="storage-card cf-settings-card" id="settings-curseforge-card">
            <div class="cf-settings-head">
              <h3>CurseForge API</h3>
              <span class="tag tag-cf-off" data-cf-status>${t('Проверяем…', 'Checking…')}</span>
            </div>
            <p class="field-hint" style="margin-bottom:10px">${t('Бесплатный ключ разработчика с console.curseforge.com открывает поиск, установку, обновления и автопочинку модов с CurseForge. Хранится зашифрованно через Windows DPAPI.', 'A free developer key from console.curseforge.com enables CurseForge search, installs, updates, and autofix fallback. Stored encrypted with Windows DPAPI.')}</p>
            <label class="field-label" for="set-cf-key">${t('API-ключ (x-api-key)', 'API key (x-api-key)')}</label>
            <input class="input" id="set-cf-key" type="password" autocomplete="off" spellcheck="false" placeholder="$2a$10$...">
            <div class="cf-settings-actions">
              <button type="button" class="btn btn-primary btn-sm" data-cf-save>${icon('check', 13)} ${t('Сохранить', 'Save')}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-cf-test>${icon('refresh', 13)} ${t('Проверить', 'Test')}</button>
              <button type="button" class="btn btn-quiet btn-sm" data-cf-delete hidden>${icon('trash', 13)} ${t('Удалить', 'Remove')}</button>
            </div>
            <button type="button" class="link-btn cf-console-link" data-open-cf-console>${t('Ключ: console.curseforge.com', 'Key: console.curseforge.com')} ${icon('external', 12)}</button>
          </div>
          <div class="storage-card">
            <h3>${t('Обновления Perihel', 'Perihel updates')}</h3>
            <label class="field-label" for="set-update-repo" style="margin-top:6px">${t('GitHub-репозиторий релизов', 'GitHub releases repository')}</label>
            <input class="input" id="set-update-repo" autocomplete="off" spellcheck="false" placeholder="mikkya2123-ship-it/Perihel-Releases" value="${esc(initial.updateRepo)}">
            <p class="field-hint" style="margin-top:6px">${t(`По умолчанию используется <code>Perihel-Releases</code> (старый адрес <code>Helios-Releases</code> перенаправляется автоматически). Свежие версии ставятся прямо по кнопке «${esc(ctx.data.launcherVersion || '1.0.9')}» в шапке окна.`, `Uses <code>Perihel-Releases</code> by default (legacy <code>Helios-Releases</code> redirects automatically). New releases install right from the “${esc(ctx.data.launcherVersion || '1.0.9')}” button in the titlebar.`)}</p>
            <button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" data-open-updater>${icon('refresh', 14)} ${t('Проверить сейчас', 'Check now')}</button>
          </div>
          <div class="storage-card">
            <div class="cf-settings-head">
              <h3>Discord Rich Presence</h3>
              <span class="tag tag-cf-off" data-discord-status>${t('Проверяем…', 'Checking…')}</span>
            </div>
            <div class="pref-row" style="padding:4px 0 10px;border:0">
              <div class="pref-copy">
                <div class="pref-title">${t('Показывать статус в Discord', 'Show activity in Discord')}</div>
                <div class="pref-desc">${t('«Играет в Perihel · <сборка>» с версией Minecraft, загрузчиком и таймером.', '“Playing Perihel · <instance>” with Minecraft version, loader, and timer.')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-discord-enabled" ${initial.discordRpcEnabled ? 'checked' : ''} aria-label="Discord Rich Presence"><span class="switch-track"></span></label>
            </div>
            <label class="field-label" for="set-discord-id">${t('Discord Application ID', 'Discord Application ID')}</label>
            <input class="input" id="set-discord-id" autocomplete="off" spellcheck="false" placeholder="1234567890123456789" value="${esc(initial.discordClientId)}">
            <p class="field-hint" style="margin-top:6px">${t('Создайте бесплатное приложение в Discord Developer Portal и вставьте его Application ID (также поддерживается <code>HELIOS_DISCORD_CLIENT_ID</code>).', 'Create a free app in the Discord Developer Portal and paste its Application ID (<code>HELIOS_DISCORD_CLIENT_ID</code> env var also works).')}</p>
            <button type="button" class="link-btn cf-console-link" data-open-discord-portal>${t('Открыть Developer Portal', 'Open Developer Portal')} ${icon('external', 12)}</button>
          </div>
          <div class="storage-card">
            <h3>${t('Отчёты об ошибках', 'Error reporting')}</h3>
            <div class="pref-row" style="padding:4px 0 10px;border:0">
              <div class="pref-copy">
                <div class="pref-title">${t('Отправлять обезличенные ошибки', 'Send anonymized error reports')}</div>
                <div class="pref-desc">${t('Только тип ошибки, версия MC/лоадера/Perihel и очищенный фрагмент лога (без ника, UUID, токенов, IP, адресов серверов и имени пользователя Windows).', 'Only error type, MC/loader/Perihel versions, and a scrubbed log snippet (no nickname, UUID, tokens, IP, server hostnames, or Windows username).')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="set-telemetry" ${initial.telemetryEnabled ? 'checked' : ''} aria-label="${t('Отправлять обезличенные отчёты об ошибках', 'Send anonymized error reports')}"><span class="switch-track"></span></label>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-preview-telemetry>${icon('log', 14)} ${t('Что отправляется?', 'What is sent?')}</button>
          </div>
          <div class="storage-card">
            <h3>${t('О приложении', 'About')}</h3>
            <p class="field-hint">Perihel ${esc(ctx.data.launcherVersion || '1.0.9')} · ${t('ранее Helios · платформа', 'formerly Helios · platform')} ${esc(ctx.data.platform || 'windows-x64')}${ctx.isMock ? t(' · режим предпросмотра интерфейса', ' · UI preview mode') : ''}</p>
            <p class="about-line">${t('Почему теперь Perihel: мы не хотели убирать имя Helios, но нашли известный старый лаунчер на Electron с тем же названием (dscalzi/HeliosLauncher). Чтобы никого не путать и не давать повода для обвинений в копировании, проект перешёл на Perihel. Код полностью свой (Rust + Tauri), все старые сборки и данные сохраняются автоматически.', 'Why Perihel: we didn’t want to drop the name Helios, but found an established Electron launcher with the same name (dscalzi/HeliosLauncher). To avoid confusion or claims of copying, we renamed the project to Perihel. Everything is written from scratch in Rust + Tauri, and all legacy instances are kept automatically.')}</p>
            <p class="about-line">${t('Неофициальный лаунчер. Не связан с Mojang Studios, Microsoft, Modrinth, CurseForge, Fabric, Quilt, Forge, NeoForge или dscalzi/HeliosLauncher. Minecraft является товарным знаком Mojang Synergies AB.', 'Unofficial launcher. Not affiliated with Mojang Studios, Microsoft, Modrinth, CurseForge, Fabric, Quilt, Forge, NeoForge, or dscalzi/HeliosLauncher. Minecraft is a trademark of Mojang Synergies AB.')}</p>
            <p class="about-line">${t('Telegram: @perihel_launcher · Приватность: токены Microsoft живут в памяти до закрытия окна, настройки и инстансы хранятся локально.', 'Telegram: @perihel_launcher · Privacy: Microsoft tokens live in memory until the window closes; settings and instances are stored locally.')}</p>
          </div>
        </aside>
      </div>
    </div>`;
  }

  function restoreValues() {
    if (!rootEl || !initial) return;
    const memRange = rootEl.querySelector('#set-memory');
    memRange.value = String(Math.min(32768, Math.max(512, initial.defaultMemoryMb)));
    syncRangeTrack(memRange);
    rootEl.querySelector('#set-memory-num').value = String(initial.defaultMemoryMb);
    rootEl.querySelector('[data-mem-out]').textContent = `${initial.defaultMemoryMb} ${mbUnit()}`;
    rootEl.querySelector('#set-java-path').value = initial.javaPath || '';
    rootEl.querySelector('#set-client-id').value = initial.msClientId || '';
    rootEl.querySelector('#set-opt-jvm').checked = initial.optimizeJvm;
    rootEl.querySelectorAll('[data-def-opt]').forEach((b) => b.classList.toggle('active', b.dataset.defOpt === initial.defaultOptimizationLevel));
    const slp = rootEl.querySelector('#set-sleep-game');
    if (slp) slp.checked = initial.sleepLauncherDuringGame;
    const gpu = rootEl.querySelector('#set-auto-gpu');
    if (gpu) gpu.checked = initial.autoDiscreteGpu;
    const bst = rootEl.querySelector('#set-auto-boost');
    if (bst) bst.checked = initial.autoProcessBoost;
    rootEl.querySelector('#set-glass').checked = initial.liquidGlass;
    rootEl.querySelector('#set-motion').checked = initial.reduceMotion;
    const bhShader = rootEl.querySelector('#set-bh-shader');
    if (bhShader) bhShader.checked = initial.blackHoleShader;
    const autoBk = rootEl.querySelector('#set-auto-backup');
    if (autoBk) autoBk.checked = initial.autoBackupWorlds;
    const bkExit = rootEl.querySelector('#set-backup-exit');
    if (bkExit) bkExit.checked = initial.autoBackupOnExit;
    const bkLaunch = rootEl.querySelector('#set-backup-launch');
    if (bkLaunch) bkLaunch.checked = initial.autoBackupOnLaunch;
    const bkLim = rootEl.querySelector('#set-backup-limit');
    if (bkLim) bkLim.value = String(initial.worldBackupLimit);
    const dcEn = rootEl.querySelector('#set-discord-enabled');
    if (dcEn) dcEn.checked = initial.discordRpcEnabled;
    const dcId = rootEl.querySelector('#set-discord-id');
    if (dcId) dcId.value = initial.discordClientId || '';
    const updRepo = rootEl.querySelector('#set-update-repo');
    if (updRepo) updRepo.value = initial.updateRepo || '';
    const tele = rootEl.querySelector('#set-telemetry');
    if (tele) tele.checked = initial.telemetryEnabled;
    selectedTheme = normalizeTheme(initial.theme);
    syncStyleUi();
    closeDrawer();
    updateDirty();
  }

  function mount(root) {
    rootEl = root;
    selectedTheme = normalizeTheme(initial?.theme || ctx.data.settings.theme);
    syncStyleUi();
    closeDrawer();
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && styleRefs()?.picker?.classList.contains('is-open')) {
        event.stopPropagation();
        closeDrawer(true);
      }
    });
    const memRange = root.querySelector('#set-memory');
    const memNum = root.querySelector('#set-memory-num');
    const memOut = root.querySelector('[data-mem-out]');
    const syncMem = (value, updateInput = true) => {
      const sm = ctx.data.systemMemory || { safeMaxMb: 12288, recommendedMb: 6144 };
      const maxMem = Math.max(2048, Number(sm.safeMaxMb) || 12288);
      const n = Math.min(maxMem, Math.max(512, Math.round(Number(value)) || sm.recommendedMb || 4096));
      memRange.value = String(n);
      syncRangeTrack(memRange);
      if (updateInput) memNum.value = String(n);
      memOut.textContent = `${n} ${mbUnit()}`;
      root.querySelectorAll('[data-mem-preset]').forEach((b) => {
        b.classList.toggle('is-active', Number(b.dataset.memPreset) === n);
      });
      updateDirty();
    };
    syncRangeTrack(memRange);
    memRange.addEventListener('input', () => syncMem(memRange.value, true));
    memNum.addEventListener('input', () => {
      const n = Number(memNum.value);
      if (Number.isFinite(n) && n > 0) syncMem(n, false);
      else updateDirty();
    });
    memNum.addEventListener('change', () => syncMem(memNum.value, true));
    root.querySelectorAll('input').forEach((inp) => {
      if (inp === memRange || inp === memNum || inp.id === 'set-cf-key') return;
      inp.addEventListener('input', updateDirty);
      inp.addEventListener('change', updateDirty);
    });
    void loadCfStatus();
    void loadDiscordStatus();
    if (ctx.state.focusCurseForgeSettings) {
      ctx.state.focusCurseForgeSettings = false;
      requestAnimationFrame(() => {
        const card = root.querySelector('#settings-curseforge-card');
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        root.querySelector('#set-cf-key')?.focus?.({ preventScroll: true });
      });
    }

    root.addEventListener('click', async (event) => {
      if (!event.target.closest('[data-style-picker]') && styleRefs()?.picker?.classList.contains('is-open')) {
        closeDrawer();
      }
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.matches('[data-lang-option]')) {
        const nextLang = btn.dataset.langOption === 'en' ? 'en' : 'ru';
        if (nextLang === getLang()) return;
        const patch = { ...initial, language: nextLang };
        try {
          await ctx.saveSettingsPatch(patch);
          initial = { ...patch };
          ctx.rerender({ keepScroll: true });
          requestAnimationFrame(() => {
            document.querySelector(`[data-lang-option="${nextLang}"]`)?.focus?.({ preventScroll: true });
          });
          ctx.toast(nextLang === 'en' ? 'Language switched to English.' : 'Язык переключён на русский.', 'success', 2600);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-def-opt]')) {
        rootEl.querySelectorAll('[data-def-opt]').forEach((b) => b.classList.toggle('active', b === btn));
        updateDirty();
        return;
      }
      if (btn.matches('[data-style-toggle]')) {
        const open = styleRefs()?.picker?.classList.contains('is-open');
        setDrawer(!open);
        return;
      }
      if (btn.matches('[data-style-option]')) {
        selectedTheme = normalizeTheme(btn.dataset.styleOption);
        syncStyleUi();
        setDrawer(false);
        updateDirty();
        return;
      }
      if (btn.matches('[data-mem-preset]')) {
        syncMem(Number(btn.dataset.memPreset), true);
        return;
      }
      if (btn.matches('[data-open-updater]')) {
        ctx.openChangelogModal?.();
        return;
      }
      if (btn.matches('[data-open-discord-portal]')) {
        void ctx.openExternal('https://discord.com/developers/applications');
        return;
      }
      if (btn.matches('[data-open-cf-console]')) {
        void ctx.openExternal('https://console.curseforge.com/');
        return;
      }
      if (btn.matches('[data-cf-save]')) {
        const inp = rootEl?.querySelector('#set-cf-key');
        const val = inp?.value.trim() || '';
        if (!val) {
          ctx.toast(t('Вставьте API-ключ CurseForge.', 'Paste your CurseForge API key.'), 'info');
          return;
        }
        btn.disabled = true;
        const orig = btn.innerHTML;
        btn.innerHTML = `${icon('refresh', 13, 'spin')} ${t('Проверяем…', 'Verifying…')}`;
        try {
          const res = await ctx.api.invoke('save_curseforge_key', { apiKey: val });
          cfStatus = { configured: Boolean(res?.configured), source: res?.source || 'none', loading: false };
          if (inp) inp.value = '';
          renderCfCardStatus();
          ctx.toast(t('API-ключ CurseForge проверен и сохранён.', 'CurseForge API key verified and saved.'), 'success', 4200);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error', 6500);
        } finally {
          btn.disabled = false;
          btn.innerHTML = orig;
        }
        return;
      }
      if (btn.matches('[data-cf-test]')) {
        const inp = rootEl?.querySelector('#set-cf-key');
        const val = inp?.value.trim() || '';
        btn.disabled = true;
        const orig = btn.innerHTML;
        btn.innerHTML = `${icon('refresh', 13, 'spin')} ${t('Проверяем…', 'Testing…')}`;
        try {
          await ctx.api.invoke('test_curseforge_key', { apiKey: val || null });
          ctx.toast(t('Ключ CurseForge работает.', 'CurseForge key is valid.'), 'success', 3200);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error', 6000);
        } finally {
          btn.disabled = false;
          btn.innerHTML = orig;
        }
        return;
      }
      if (btn.matches('[data-cf-delete]')) {
        btn.disabled = true;
        try {
          const res = await ctx.api.invoke('delete_curseforge_key');
          cfStatus = { configured: Boolean(res?.configured), source: res?.source || 'none', loading: false };
          renderCfCardStatus();
          ctx.toast(t('Сохранённый ключ CurseForge удалён.', 'Saved CurseForge key removed.'), 'info', 3000);
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        } finally {
          btn.disabled = false;
        }
        return;
      }
      if (btn.matches('[data-preview-telemetry]')) {
        try {
          const sample = await ctx.api.invoke('preview_telemetry_sample', { instanceId: ctx.activeInstance?.id || null });
          ctx.openModal?.({
            className: 'modal-wide',
            html: `<header class="modal-head"><div><h2 id="modal-title" class="modal-title">${t('Пример отчёта об ошибке', 'Sample error report')}</h2><p class="modal-sub">${t('Перед отправкой вырезаются ник, UUID, токены, IP, email, адреса Aternos и имя пользователя Windows.', 'Before sending, nickname, UUID, tokens, IP, email, Aternos hostnames, and Windows username are scrubbed.')}</p></div><button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button></header>
              <div class="modal-body"><pre class="log-box" style="max-height:360px">${esc(JSON.stringify(sample, null, 2))}</pre></div>
              <footer class="modal-foot"><button type="button" class="btn btn-primary btn-sm" data-close>${t('Понятно', 'Got it')}</button></footer>`,
          });
        } catch (err) {
          ctx.toast(normalizeError(err), 'error');
        }
        return;
      }
      if (btn.matches('[data-open-account]')) {
        ctx.openAccountModal();
        return;
      }
      if (btn.matches('[data-copy-path]')) {
        try {
          await copyText(ctx.data.sharedDir || '');
          ctx.toast(t('Путь скопирован в буфер обмена.', 'Path copied to clipboard.'), 'success', 2400);
        } catch {
          ctx.toast(t('Не удалось скопировать путь.', 'Could not copy path.'), 'error');
        }
        return;
      }
      if (btn.matches('[data-reset]')) {
        restoreValues();
        return;
      }
      if (btn.matches('[data-save]')) {
        const patch = collect();
        if (!patch) return;
        if (patch.defaultMemoryMb < 512 || patch.defaultMemoryMb > 32768) {
          ctx.toast(t('Память должна быть в пределах 512–32768 МБ.', 'Memory must be between 512 and 32768 MB.'), 'error');
          return;
        }
        btn.disabled = true;
        const labelHtml = `${icon('check', 15)} ${t('Сохранить настройки', 'Save settings')}`;
        btn.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Сохраняем…', 'Saving…')}`;
        try {
          await ctx.saveSettingsPatch(patch);
          initial = { ...patch };
          selectedTheme = normalizeTheme(patch.theme);
          syncStyleUi();
          closeDrawer();
          dirty = false;
          btn.disabled = false;
          btn.innerHTML = labelHtml;
          updateDirty();
          void loadDiscordStatus();
          setTimeout(() => {
            if (rootEl?.isConnected) void loadDiscordStatus();
          }, 700);
          ctx.toast(t('Настройки сохранены и применены.', 'Settings saved and applied.'), 'success');
        } catch (error) {
          btn.disabled = false;
          btn.innerHTML = labelHtml;
          ctx.toast(normalizeError(error), 'error', 6500);
        }
      }
    });
    updateDirty();
  }

  return { render, mount };
}
