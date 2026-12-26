import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { avatarFieldHtml, bindAvatarPicker } from '../avatar-picker.js';
import { esc, loaderLabel, syncRangeTrack } from '../ui.js';
import { openModal } from '../modals.js';

function getLoaders() {
  return [
    ['vanilla', 'Vanilla', t('Чистая игра без модов', 'Vanilla game without mods')],
    ['fabric', 'Fabric', t('Лёгкий и быстрый, для оптимизации', 'Lightweight and fast, great for optimization')],
    ['quilt', 'Quilt', t('Форк Fabric с расширениями', 'Fabric fork with extra extensions')],
    ['forge', 'Forge', t('Классика крупных сборок', 'Classic choice for large modpacks')],
    ['neoforge', 'NeoForge', t('Новый Forge для свежих версий', 'Modern Forge for newer versions')],
  ];
}

function glyph(loader) {
  const map = {
    vanilla: '<circle cx="12" cy="12" r="7.5"/><path d="M12 8.5v7"/>',
    fabric: '<path d="M5 7.5 12 4l7 3.5v9L12 20l-7-3.5v-9Z"/><path d="m5 7.5 7 3.7 7-3.7M12 11.2V20"/>',
    quilt: '<path d="M4.5 6.5h15v11h-15z"/><path d="M4.5 6.5 19.5 17.5M19.5 6.5 4.5 17.5"/>',
    forge: '<path d="M12 3.5 4.5 8v8l7.5 4.5L19.5 16V8L12 3.5Z"/><path d="M8.5 12h7M12 8.5v7"/>',
    neoforge: '<path d="M12 3.2 19.8 8v8L12 20.8 4.2 16V8L12 3.2Z"/><path d="m8.5 15.5 7-7M8.5 8.5l7 7"/>',
  };
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${map[loader] || map.vanilla}</svg>`;
}

function e(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function openEditInstanceModal(ctx, instanceId) {
  const inst = ctx.data.instances.find((i) => i.id === instanceId);
  if (!inst) {
    ctx.toast(t('Инстанс не найден.', 'Instance not found.'), 'error');
    return;
  }
  const sm = ctx.data.systemMemory || { totalMb: 16384, availableMb: 8192, recommendedMb: 6144, safeMaxMb: 12288 };
  const maxMem = Math.max(2048, Number(sm.safeMaxMb) || 12288);
  const maxGb = Math.max(2, Math.round(maxMem / 1024));
  const presetsMb = [2048, 4096, 6144, 8192, 12288].filter((v) => v <= maxMem);
  const modal = openModal({
    className: 'modal-wide',
    labelledBy: 'modal-title',
    html: `
      <header class="modal-head">
        <div>
          <h2 id="modal-title" class="modal-title">${t(`Настроить «${e(inst.name)}»`, `Configure "${e(inst.name)}"`)}</h2>
          <p class="modal-sub">${e(loaderLabel(inst.loader))} ${inst.loaderVersion ? e(inst.loaderVersion) : ''} · Minecraft ${e(inst.versionId)}. ${t('Версию и загрузчик изменить нельзя. Для них создайте новый инстанс.', 'Version and loader cannot be changed. Create a new instance for those.')}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <form class="modal-body" novalidate>
        <div class="field">
          <label class="field-label" for="e-name">${t('Название', 'Name')}</label>
          <input class="input" id="e-name" name="name" maxlength="60" autocomplete="off" value="${e(inst.name)}" data-autofocus>
        </div>
        ${avatarFieldHtml({ value: inst.avatar, hint: t('По умолчанию стоит знак Сатурна. Фото из ваших файлов обрежется до квадрата 256×256.', 'Defaults to the Saturn emblem. Photos from your files are cropped to a 256×256 square.') })}
        <div class="field">
          <div class="memory-head">
            <label class="field-label" for="e-memory">${t('Оперативная память', 'Memory (RAM)')}</label>
            <span class="memory-value" data-mem-out>${inst.memoryMb} ${t('МБ', 'MB')}</span>
          </div>
          <div class="memory-range">
            <span class="range-end">512 ${t('МБ', 'MB')}</span>
            <input type="range" data-mem-range min="512" max="${maxMem}" step="256" value="${Math.min(maxMem, Math.max(512, inst.memoryMb))}" aria-label="${t('Ползунок памяти', 'Memory slider')}">
            <span class="range-end">${maxGb} ${t('ГБ', 'GB')}</span>
            <input class="input" id="e-memory" type="number" min="512" max="${maxMem}" step="256" value="${Math.min(maxMem, inst.memoryMb)}" style="width:104px;padding:0 8px;text-align:center">
          </div>
          <div class="mem-presets">
            ${presetsMb.map((v) => `<button type="button" class="mem-preset-btn${v === inst.memoryMb ? ' is-active' : ''}${v === sm.recommendedMb ? ' is-rec' : ''}" data-mem-preset="${v}">${v / 1024} ${t('ГБ', 'GB')}${v === sm.recommendedMb ? t(' · советуем', ' · recommended') : ''}</button>`).join('')}
          </div>
          <p class="field-hint">${t(`На ПК: ${Math.round(sm.totalMb / 1024)} ГБ ОЗУ (свободно ${(sm.availableMb / 1024).toFixed(1)} ГБ).`, `System: ${Math.round(sm.totalMb / 1024)} GB RAM (${(sm.availableMb / 1024).toFixed(1)} GB available).`)}</p>
        </div>
        <div class="field">
          <label class="field-label" for="e-skin">${t('Скин для этой сборки', 'Skin for this instance')} <span class="optional">${t('для одиночной игры', 'for singleplayer')}</span></label>
          <div class="select-wrap">
            <select class="select" id="e-skin" data-skin-select>
              <option value="">${t('Как в глобальном профиле', 'Same as global profile')}</option>
            </select>
            ${icon('chevronDown', 15)}
          </div>
          <p class="field-hint">${t('Сохраните скины в разделе «Скины», чтобы назначать свой скин каждой сборке.', 'Save skins in the Skins section to assign a custom skin to each instance.')}</p>
        </div>
        <div class="field">
          <span class="field-label">${t('Окно игры', 'Game window')} <span class="optional">${t('необязательно', 'optional')}</span></span>
          <div class="resolution-row">
            <label class="inline-check"><input type="checkbox" id="e-res-on" ${inst.resolution ? 'checked' : ''}> ${t('Своё разрешение окна', 'Custom window resolution')}</label>
            <div class="res-inputs" data-res-inputs>
              <input class="input" data-res-w type="number" min="320" max="7680" value="${inst.resolution?.width || 1920}" aria-label="${t('Ширина окна', 'Window width')}" ${inst.resolution ? '' : 'disabled'}>
              <span>×</span>
              <input class="input" data-res-h type="number" min="240" max="4320" value="${inst.resolution?.height || 1080}" aria-label="${t('Высота окна', 'Window height')}" ${inst.resolution ? '' : 'disabled'}>
            </div>
          </div>
          <p class="field-hint">${t('Без галочки игра открывается в полноэкранном режиме.', 'When unchecked, the game opens in fullscreen mode.')}</p>
        </div>
        <div class="pref-row" style="padding-top:14px">
          <div class="pref-copy">
            <div class="pref-title">${t('Оптимизированные JVM-флаги', 'Optimized JVM flags')}</div>
            <div class="pref-desc">${t('G1GC, снижение пауз и расход памяти. Выключите, если добавляете свои флаги вручную.', 'G1GC, reduced pauses, and lower memory overhead. Turn off if you add your own flags manually.')}</div>
          </div>
          <label class="switch"><input type="checkbox" id="e-opt" ${inst.optimizeJvm ? 'checked' : ''} aria-label="${t('Оптимизированные JVM-флаги', 'Optimized JVM flags')}"><span class="switch-track"></span></label>
        </div>
        <div class="field">
          <label class="field-label" for="e-jvm">${t('Дополнительные JVM-аргументы', 'Extra JVM arguments')} <span class="optional">${t('необязательно', 'optional')}</span></label>
          <input class="input" id="e-jvm" autocomplete="off" placeholder="-Dfml.readTimeout=180" value="${e((inst.customJvmArgs || []).join(' '))}">
          <p class="field-hint">${t('Передаются в Java после стандартных флагов, через пробел.', 'Passed to Java after standard flags, separated by spaces.')}</p>
        </div>
        <div class="field">
          <label class="field-label" for="e-notes">${t('Заметка', 'Note')} <span class="optional">${t('до 600 символов', 'up to 600 characters')}</span></label>
          <textarea class="textarea" id="e-notes" maxlength="600" placeholder="${t('Что в этой сборке и для чего она', 'What is in this instance and what it is for')}">${e(inst.notes || '')}</textarea>
        </div>
        <p class="field-error" data-form-error hidden></p>
        <footer class="modal-foot">
          <button type="button" class="btn btn-quiet" data-close>${t('Отмена', 'Cancel')}</button>
          <button type="submit" class="btn btn-primary" data-submit>${icon('check', 15)} ${t('Сохранить', 'Save')}</button>
        </footer>
      </form>`,
    onClose: () => {},
  });
  const el = modal.el;
  const avatarPicker = bindAvatarPicker(el, { initial: inst.avatar });
  const range = el.querySelector('[data-mem-range]');
  const num = el.querySelector('#e-memory');
  const out = el.querySelector('[data-mem-out]');
  const sync = (value, updateInput = true) => {
    const n = Math.min(maxMem, Math.max(512, Math.round(Number(value)) || sm.recommendedMb || 4096));
    range.value = String(n);
    syncRangeTrack(range);
    if (updateInput) num.value = String(n);
    out.textContent = `${n} ${t('МБ', 'MB')}`;
    el.querySelectorAll('[data-mem-preset]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.memPreset) === n);
    });
  };
  syncRangeTrack(range);
  range.addEventListener('input', () => sync(range.value, true));
  el.addEventListener('click', (ev) => {
    const p = ev.target.closest('[data-mem-preset]');
    if (p) sync(Number(p.dataset.memPreset), true);
  });
  // Load saved skins for per-instance override selector.
  const skinSelect = el.querySelector('[data-skin-select]');
  ctx.api.invoke('skins_list_saved').then((list) => {
    if (!el.isConnected || !skinSelect || !Array.isArray(list)) return;
    for (const s of list) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      if (inst.skinId && inst.skinId === s.id) opt.selected = true;
      skinSelect.appendChild(opt);
    }
  }).catch(() => {});
  num.addEventListener('input', () => {
    const n = Number(num.value);
    if (Number.isFinite(n) && n > 0) sync(n, false);
  });
  num.addEventListener('change', () => sync(num.value, true));
  const resOn = el.querySelector('#e-res-on');
  const resInputs = el.querySelector('[data-res-inputs]');
  resOn.addEventListener('change', () => {
    resInputs.querySelectorAll('input').forEach((i) => (i.disabled = !resOn.checked));
  });
  el.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = el.querySelector('[data-form-error]');
    errorEl.hidden = true;
    const name = el.querySelector('#e-name').value.trim();
    if (!name) {
      errorEl.textContent = t('Название не может быть пустым.', 'Name cannot be empty.');
      errorEl.hidden = false;
      return;
    }
    let resolution = null;
    if (resOn.checked) {
      resolution = {
        width: Math.round(Number(el.querySelector('[data-res-w]').value)),
        height: Math.round(Number(el.querySelector('[data-res-h]').value)),
      };
      if (!(resolution.width >= 320 && resolution.height >= 240 && resolution.width <= 7680 && resolution.height <= 4320)) {
        errorEl.textContent = t('Разрешение должно быть в пределах 320×240 … 7680×4320.', 'Resolution must be between 320×240 and 7680×4320.');
        errorEl.hidden = false;
        return;
      }
    }
    const submit = el.querySelector('[data-submit]');
    submit.disabled = true;
    submit.innerHTML = `${icon('refresh', 15, 'spin')} ${t('Сохраняем…', 'Saving…')}`;
    try {
      const avatar = avatarPicker.getValue();
      const data = await ctx.api.invoke('update_instance', {
        instanceId: inst.id,
        input: {
          name,
          avatar,
          memoryMb: Math.min(maxMem, Math.max(512, Math.round(Number(num.value)) || inst.memoryMb)),
          resolution,
          optimizeJvm: el.querySelector('#e-opt').checked,
          customJvmArgs: el.querySelector('#e-jvm').value.trim(),
          notes: el.querySelector('#e-notes').value.trim(),
          skinId: skinSelect ? skinSelect.value : '',
        },
      });
      ctx.applyBootstrap(data);
      ctx.closeModal();
      ctx.rerender({ keepScroll: true });
      ctx.toast(t('Настройки инстанса сохранены.', 'Instance settings saved.'), 'success');
    } catch (error) {
      errorEl.textContent = String(error?.message || error);
      errorEl.hidden = false;
      submit.disabled = false;
      submit.innerHTML = `${icon('check', 15)} ${t('Сохранить', 'Save')}`;
    }
  });
}

export function loadersSummary() {
  return getLoaders().map(([id, label]) => `${label}`).join(', ');
}
