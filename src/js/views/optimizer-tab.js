import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { esc, fmtDate, copyText, normalizeError } from '../ui.js';

const LEVELS = [
  {
    id: 'off',
    nameRu: 'Выкл',
    nameEn: 'Off',
    descRu: 'Только -Xms/-Xmx, без правок Windows и options.txt.',
    descEn: 'Only -Xms/-Xmx, no Windows or options.txt changes.',
  },
  {
    id: 'min',
    nameRu: 'Минимальное',
    nameEn: 'Minimal',
    descRu: 'Лёгкий GC, быстрый старт, усыпление шейдеров. Графику не трогает.',
    descEn: 'Light GC, fast startup, sleeps shaders. Leaves graphics untouched.',
  },
  {
    id: 'balanced',
    nameRu: 'Баланс',
    nameEn: 'Balanced',
    descRu: 'Тюненный G1GC, приоритет процесса, откл. EcoQoS, GPU High Perf и тихие правки options.txt.',
    descEn: 'Tuned G1GC, process priority, EcoQoS off, High-Perf GPU, and safe options.txt tweaks.',
  },
  {
    id: 'max',
    nameRu: 'Максимальное',
    nameEn: 'Maximum',
    descRu: 'Generational ZGC (Java 21+), HIGH приоритет, агрессивные правки графики для слабого ПК.',
    descEn: 'Generational ZGC (Java 21+), HIGH priority, aggressive graphics tweaks for weak PCs.',
  },
];

const GC_MODES = [
  { id: 'auto', label: 'Авто' },
  { id: 'g1gc', label: 'G1GC' },
  { id: 'zgc', label: 'ZGC' },
  { id: 'parallel', label: 'ParallelGC' },
];

function levelLabel(lvl) {
  const map = {
    off: t('Выкл', 'Off'),
    min: t('Минимальное', 'Minimal'),
    balanced: t('Баланс', 'Balanced'),
    max: t('Максимальное', 'Maximum'),
  };
  return map[lvl] || map.balanced;
}

function gpuStatusLabel(status) {
  if (status === 'high_performance') return t('Высокая производительность', 'High performance');
  if (status === 'power_saving') return t('Экономия энергии', 'Power saving');
  if (status === 'unsupported') return t('Только Windows', 'Windows only');
  return t('По умолчанию Windows', 'Windows default');
}

function priorityLabel(p) {
  if (p === 'high') return 'HIGH';
  if (p === 'above_normal') return 'ABOVE_NORMAL';
  return t('не менялся', 'unchanged');
}

function impactLabel(imp) {
  if (imp === 'high') return t('высокий', 'high');
  if (imp === 'medium') return t('средний', 'medium');
  return t('низкий', 'low');
}

function gcLabel(gc) {
  if (gc === 'zgc') return 'Generational ZGC';
  if (gc === 'g1gc') return 'G1GC';
  if (gc === 'parallel') return 'ParallelGC';
  if (gc === 'custom') return t('Свой из аргументов', 'Custom');
  return t('Стандартный', 'Default');
}

function formatGpuSummary(hw) {
  const gpus = hw?.gpus || [];
  if (!gpus.length) return t('Не определена', 'Unknown');
  const main = gpus[0];
  const vram = main.vramMb >= 1024 ? ` · ${(main.vramMb / 1024).toFixed(1).replace(/\.0$/, '')} ${t('ГБ', 'GB')}` : main.vramMb > 0 ? ` · ${main.vramMb} ${t('МБ', 'MB')}` : '';
  return `${main.name}${vram}`;
}

export function optimizationBadgeText(inst) {
  const lvl = inst?.optimization?.level ?? (inst?.optimizeJvm ? 'balanced' : 'off');
  if (lvl === 'off') return null;
  return `${t('Оптимизация', 'Optimizer')}: ${levelLabel(lvl)}`;
}

export function renderOptimizerTab(inst, optState, isRunning) {
  if (!optState || optState.loading) {
    return `<div class="empty-block">${icon('refresh', 17, 'spin')}<span>${t('Анализируем железо, Java и options.txt…', 'Analyzing hardware, Java, and options.txt…')}</span></div>`;
  }
  if (optState.error) {
    return `<div class="opt-error-card">${icon('alert', 16)} <span>${esc(optState.error)}</span> <button type="button" class="btn btn-quiet btn-sm" data-opt-refresh>${icon('refresh', 13)} ${t('Повторить', 'Retry')}</button></div>`;
  }
  const rep = optState.preview || optState.report;
  const draft = optState.draft;
  if (!rep || !draft) return '';
  const hw = rep.hardware || {};
  const recLvl = hw.recommendedLevel || 'balanced';
  const curLvl = draft.level || rep.effectiveLevel || 'balanced';
  const jvm = rep.jvmPlan || {};
  const changes = rep.optionsChanges || [];
  const findings = rep.findings || [];
  const canRollback = Boolean(rep.hasOptionsBackup || rep.hasGpuBackup);
  const showFlags = Boolean(optState.showFlags);
  const busy = Boolean(optState.busy);
  const dirty = Boolean(optState.dirty);
  const last = rep.lastLaunch;
  const optGpuTag = rep.gpuPrefStatus === 'high_performance' ? 'is-good' : rep.hardware?.hasDiscreteGpu ? 'is-warn' : '';

  return `<div class="opt-wrap">
    <div class="opt-hw-grid">
      <div class="opt-hw-card">
        <span class="opt-hw-k">${t('Процессор', 'CPU')}</span>
        <strong class="opt-hw-v" title="${esc(hw.cpuName || '')}">${esc(hw.cpuName || '—')}</strong>
        <span class="opt-hw-s">${hw.logicalCores || 0} ${t('потоков', 'threads')}${hw.hybridCpuLikely ? ` · ${t('гибридный P/E', 'hybrid P/E')}` : ''}</span>
      </div>
      <div class="opt-hw-card">
        <span class="opt-hw-k">${t('Видеокарта', 'GPU')}</span>
        <strong class="opt-hw-v" title="${esc(formatGpuSummary(hw))}">${esc(formatGpuSummary(hw))}</strong>
        <span class="opt-hw-s">${hw.hasDiscreteGpu ? t('дискретная найдена', 'discrete detected') : t('встроенная / базовая', 'integrated / basic')}</span>
      </div>
      <div class="opt-hw-card">
        <span class="opt-hw-k">${t('Память и диск', 'RAM & disk')}</span>
        <strong class="opt-hw-v">${Math.round((hw.memory?.totalMb || 0) / 1024)} ${t('ГБ ОЗУ', 'GB RAM')}</strong>
        <span class="opt-hw-s">${t(`свободно ${((hw.memory?.availableMb || 0) / 1024).toFixed(1)} ГБ · диск ${hw.diskFreeGb || 0} ГБ`, `${((hw.memory?.availableMb || 0) / 1024).toFixed(1)} GB free · ${hw.diskFreeGb || 0} GB disk`)}</span>
      </div>
    </div>

    <div class="opt-rec-bar">
      <div class="opt-rec-copy">
        <span class="opt-rec-badge">${icon('sparkles', 13)} ${t(`Советуем: ${levelLabel(recLvl)}`, `Recommended: ${levelLabel(recLvl)}`)}</span>
        <span class="opt-rec-text">${esc(t(hw.recommendationReasonRu || '', hw.recommendationReasonEn || ''))}</span>
      </div>
      ${curLvl !== recLvl ? `<button type="button" class="btn btn-quiet btn-sm" data-opt-pick-rec="${esc(recLvl)}">${t('Выбрать', 'Select')}</button>` : ''}
    </div>

    <div class="opt-levels" role="radiogroup" aria-label="${t('Профиль оптимизации', 'Optimization profile')}">
      ${LEVELS.map((lv) => {
        const active = curLvl === lv.id;
        const isRec = lv.id === recLvl;
        return `<button type="button" class="opt-level-card${active ? ' is-active' : ''}" role="radio" aria-checked="${active ? 'true' : 'false'}" data-opt-level="${lv.id}" ${busy ? 'disabled' : ''}>
          <span class="opt-level-head">
            <strong>${t(lv.nameRu, lv.nameEn)}</strong>
            ${isRec ? `<span class="opt-mini-tag">${t('советуем', 'best')}</span>` : ''}
          </span>
          <span class="opt-level-desc">${t(lv.descRu, lv.descEn)}</span>
        </button>`;
      }).join('')}
    </div>

    <div class="opt-controls">
      <div class="opt-row">
        <div class="opt-row-copy">
          <div class="opt-row-title">${t('Сборщик мусора Java (GC)', 'Java Garbage Collector (GC)')}</div>
          <div class="opt-row-desc">${esc(t(jvm.noteRu || `Java ${jvm.jvmMajor || 21} · -Xms${jvm.initialMb || 512}m / -Xmx${jvm.maxMb || inst.memoryMb}m`, jvm.noteEn || `Java ${jvm.jvmMajor || 21} · -Xms${jvm.initialMb || 512}m / -Xmx${jvm.maxMb || inst.memoryMb}m`))}</div>
        </div>
        <div class="opt-seg" role="group" aria-label="GC">
          ${GC_MODES.map((g) => `<button type="button" class="opt-seg-btn${(draft.gcMode || 'auto') === g.id ? ' is-active' : ''}" data-opt-gc="${g.id}" ${busy || curLvl === 'off' ? 'disabled' : ''}>${g.id === 'auto' ? t('Авто', 'Auto') : g.label}</button>`).join('')}
        </div>
      </div>

      <div class="opt-row">
        <div class="opt-row-copy">
          <div class="opt-row-title">${t('Тюнинг графики в options.txt', 'Graphics tuning in options.txt')}</div>
          <div class="opt-row-desc">${t('Только графика (тени, частицы, биомы, дистанция). Бинд клавиш, звук, язык и сервера не трогаем.', 'Graphics only (shadows, particles, biomes, distance). Keybinds, sound, language, and servers stay untouched.')}</div>
        </div>
        <label class="switch"><input type="checkbox" data-opt-toggle="tuneOptions" ${draft.tuneOptions ? 'checked' : ''} ${busy || curLvl === 'off' || curLvl === 'min' ? 'disabled' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="opt-row">
        <div class="opt-row-copy">
          <div class="opt-row-title">${t('Дискретная видеокарта Windows', 'Windows discrete GPU routing')} <span class="opt-status-pill ${optGpuTag}">${esc(gpuStatusLabel(rep.gpuPrefStatus))}</span></div>
          <div class="opt-row-desc">${t('Официальный параметр Windows DirectX «Высокая производительность» для java.exe этой версии.', 'Official Windows DirectX “High performance” rule for this version’s java.exe.')}</div>
        </div>
        <label class="switch"><input type="checkbox" data-opt-toggle="forceDiscreteGpu" ${draft.forceDiscreteGpu ? 'checked' : ''} ${busy || curLvl === 'off' ? 'disabled' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="opt-row">
        <div class="opt-row-copy">
          <div class="opt-row-title">${t('Приоритет процесса и отключение EcoQoS', 'Process priority & disable EcoQoS')}</div>
          <div class="opt-row-desc">${t('Только на время игры: ABOVE_NORMAL / HIGH и запрет душить Minecraft на энергоэффективных ядрах.', 'Only while running: ABOVE_NORMAL / HIGH and prevents throttling Minecraft onto efficiency cores.')}</div>
        </div>
        <label class="switch"><input type="checkbox" data-opt-toggle="processBoost" ${draft.processBoost ? 'checked' : ''} ${busy || curLvl === 'off' || curLvl === 'min' ? 'disabled' : ''}><span class="switch-track"></span></label>
      </div>

      <div class="opt-row">
        <div class="opt-row-copy">
          <div class="opt-row-title">${t('Усыплять эффекты Perihel во время игры', 'Sleep Perihel effects during play')}</div>
          <div class="opt-row-desc">${t('Останавливает WebGL-шейдеры, снег, гирлянду и фоновые анимации лаунчера, освобождая GPU и VRAM.', 'Pauses WebGL shaders, snow, garland, and launcher animations to free up GPU and VRAM.')}</div>
        </div>
        <label class="switch"><input type="checkbox" data-opt-toggle="sleepLauncher" ${draft.sleepLauncher ? 'checked' : ''} ${busy || curLvl === 'off' ? 'disabled' : ''}><span class="switch-track"></span></label>
      </div>
    </div>

    ${draft.tuneOptions && (curLvl === 'balanced' || curLvl === 'max')
      ? `<div class="opt-panel">
          <div class="opt-panel-head">
            <strong>${t(`Что изменится в options.txt (${changes.length})`, `options.txt changes (${changes.length})`)}</strong>
            <span class="muted">${rep.optionsFileExists ? (rep.hasOptionsBackup ? t('есть резервная копия', 'backup saved') : t('бэкап создастся при применении', 'backup created on apply')) : t('файл создастся заранее', 'file will be initialized')}</span>
          </div>
          ${changes.length
            ? `<div class="opt-diff-list">
                ${changes.map((c) => `<div class="opt-diff-row">
                  <span class="opt-diff-label">${esc(t(c.labelRu, c.labelEn))} <code>${esc(c.key)}</code></span>
                  <span class="opt-diff-vals"><span class="opt-old">${esc(c.before ?? t('по умолч.', 'default'))}</span> → <span class="opt-new">${esc(c.after)}</span></span>
                  <span class="opt-impact opt-impact-${esc(c.impact)}">${impactLabel(c.impact)}</span>
                </div>`).join('')}
              </div>`
            : `<p class="opt-empty-inline">${icon('check', 14)} ${t('Текущий options.txt уже соответствует этому профилю.', 'Current options.txt already matches this profile.')}</p>`}
        </div>`
      : ''}

    ${findings.length
      ? `<div class="opt-panel">
          <div class="opt-panel-head">
            <strong>${t('Диагностика сборки', 'Instance audit')}</strong>
            <span class="muted">${rep.modCount ? `${rep.modCount} ${t('модов', 'mods')}` : t('без модов', 'no mods')}${rep.hasOptifine ? ' · OptiFine' : ''}</span>
          </div>
          <div class="opt-findings">
            ${findings.map((f) => `<div class="opt-finding opt-sev-${esc(f.severity)}">
              <span class="opt-finding-ic">${f.severity === 'good' ? icon('check', 14) : f.severity === 'warn' ? icon('alert', 14) : icon('info', 14)}</span>
              <div>
                <strong>${esc(t(f.titleRu, f.titleEn))}</strong>
                <p>${esc(t(f.detailRu, f.detailEn))}</p>
              </div>
            </div>`).join('')}
          </div>
        </div>`
      : ''}

    ${last
      ? `<div class="opt-last-bar">
          <span class="opt-last-title">${icon('cpu', 14)} ${t('Последний запуск:', 'Last launch:')}</span>
          <span class="tag">${esc(levelLabel(last.level))}</span>
          <span class="tag">${esc(gcLabel(last.gcMode))}</span>
          <span class="tag">${last.initialMb}/${last.maxMb} ${t('МБ', 'MB')}</span>
          ${last.processBoost?.priorityApplied ? `<span class="tag tag-strong">${esc(priorityLabel(last.processBoost.priorityApplied))}</span>` : ''}
          ${last.processBoost?.powerThrottlingDisabled ? `<span class="tag tag-strong">${t('EcoQoS выкл.', 'EcoQoS off')}</span>` : ''}
          ${last.gpuPrefStatus === 'high_performance' ? `<span class="tag tag-strong">${t('Дискр. GPU', 'Discrete GPU')}</span>` : ''}
          ${last.sleepLauncher ? `<span class="tag">${t('Сон Perihel', 'Perihel sleep')}</span>` : ''}
          <span class="muted" style="margin-left:auto">${esc(fmtDate(last.timestamp, { time: true }))}</span>
        </div>`
      : ''}

    <div class="opt-actions">
      <button type="button" class="btn btn-primary" data-opt-apply ${busy || isRunning ? 'disabled' : ''}>${busy ? icon('refresh', 14, 'spin') : icon('zap', 14)} ${dirty ? t('Применить изменения', 'Apply changes') : t('Применить профиль', 'Apply profile')}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-opt-toggle-flags>${icon('log', 14)} ${showFlags ? t('Скрыть JVM-флаги', 'Hide JVM flags') : t('JVM-флаги', 'JVM flags')} (${(jvm.flags || []).length})</button>
      ${canRollback ? `<button type="button" class="btn btn-quiet btn-sm" data-opt-rollback ${busy || isRunning ? 'disabled' : ''}>${icon('undo', 14)} ${t('Откатить options.txt и GPU', 'Rollback options.txt & GPU')}</button>` : ''}
      ${isRunning ? `<span class="opt-running-note">${t('Закройте игру для применения правок', 'Close the game to apply changes')}</span>` : ''}
    </div>

    ${showFlags
      ? `<div class="opt-flags-box">
          <div class="opt-panel-head">
            <strong>${esc(gcLabel(jvm.resolvedGc))} · Java ${jvm.jvmMajor || 21}</strong>
            <button type="button" class="btn btn-quiet btn-sm" data-opt-copy-flags>${icon('copy', 13)} ${t('Копировать', 'Copy')}</button>
          </div>
          <pre class="opt-flags-pre">${esc((jvm.flags || []).join('\n'))}</pre>
        </div>`
      : ''}
  </div>`;
}

export async function loadOptimizerState(ctx, instanceId, cache, onChange) {
  const existing = cache.get(instanceId) || {};
  cache.set(instanceId, { ...existing, loading: true, error: null });
  onChange();
  try {
    const rep = await ctx.api.invoke('get_instance_optimization', { instanceId });
    const draft = {
      level: rep.effectiveLevel || 'balanced',
      gcMode: rep.config?.gcMode || 'auto',
      tuneOptions: rep.config?.tuneOptions !== false,
      forceDiscreteGpu: rep.config?.forceDiscreteGpu !== false,
      processBoost: rep.config?.processBoost !== false,
      sleepLauncher: rep.config?.sleepLauncher !== false,
      appliedOptionsAt: rep.config?.appliedOptionsAt || null,
      appliedOptionsLevel: rep.config?.appliedOptionsLevel || null,
    };
    cache.set(instanceId, {
      loading: false,
      error: null,
      report: rep,
      preview: rep,
      draft,
      dirty: false,
      busy: false,
      showFlags: Boolean(existing.showFlags),
    });
  } catch (err) {
    cache.set(instanceId, { loading: false, error: normalizeError(err) });
  }
  onChange();
}

export async function refreshOptimizerPreview(ctx, instanceId, cache, onChange) {
  const st = cache.get(instanceId);
  if (!st?.draft) return;
  st.dirty = true;
  onChange();
  try {
    const rep = await ctx.api.invoke('preview_instance_optimization', {
      instanceId,
      config: st.draft,
    });
    const cur = cache.get(instanceId);
    if (cur && cur.draft === st.draft) {
      cur.preview = rep;
      onChange();
    }
  } catch {
    // Keep last preview if transient error occurs.
  }
}

export async function applyOptimizer(ctx, instanceId, cache, onChange) {
  const st = cache.get(instanceId);
  if (!st?.draft || st.busy) return;
  st.busy = true;
  onChange();
  try {
    const res = await ctx.api.invoke('apply_instance_optimization', {
      instanceId,
      config: st.draft,
    });
    const rep = res.report;
    cache.set(instanceId, {
      loading: false,
      error: null,
      report: rep,
      preview: rep,
      draft: {
        level: rep.effectiveLevel,
        gcMode: rep.config?.gcMode || 'auto',
        tuneOptions: rep.config?.tuneOptions !== false,
        forceDiscreteGpu: rep.config?.forceDiscreteGpu !== false,
        processBoost: rep.config?.processBoost !== false,
        sleepLauncher: rep.config?.sleepLauncher !== false,
        appliedOptionsAt: rep.config?.appliedOptionsAt || null,
        appliedOptionsLevel: rep.config?.appliedOptionsLevel || null,
      },
      dirty: false,
      busy: false,
      showFlags: Boolean(st.showFlags),
    });
    await ctx.refreshBootstrap(false);
    const parts = [t(`Профиль «${levelLabel(rep.effectiveLevel)}» применён`, `Profile “${levelLabel(rep.effectiveLevel)}” applied`)];
    if (res.optionsChanged > 0) parts.push(t(`options.txt: ${res.optionsChanged} правок`, `options.txt: ${res.optionsChanged} updated`));
    if (res.gpuPrefApplied) parts.push(t('дискретная GPU закреплена', 'discrete GPU pinned'));
    ctx.toast(parts.join(' · '), 'success', 4800);
  } catch (err) {
    st.busy = false;
    ctx.toast(normalizeError(err), 'error', 6200);
  }
  onChange();
}

export async function rollbackOptimizer(ctx, instanceId, cache, onChange) {
  const st = cache.get(instanceId);
  if (!st || st.busy) return;
  const ok = await ctx.confirmDialog({
    title: t('Откатить изменения оптимизатора?', 'Rollback optimizer changes?'),
    message: t(
      'Perihel вернёт исходный options.txt из резервной копии и восстановит настройку видеокарты в Windows.',
      'Perihel will restore the original options.txt backup and revert the Windows GPU preference.'
    ),
    confirmText: t('Откатить', 'Rollback'),
  });
  if (!ok) return;
  st.busy = true;
  onChange();
  try {
    const res = await ctx.api.invoke('rollback_instance_optimization', { instanceId });
    const rep = res.report;
    cache.set(instanceId, {
      loading: false,
      error: null,
      report: rep,
      preview: rep,
      draft: {
        level: rep.effectiveLevel,
        gcMode: rep.config?.gcMode || 'auto',
        tuneOptions: rep.config?.tuneOptions !== false,
        forceDiscreteGpu: rep.config?.forceDiscreteGpu !== false,
        processBoost: rep.config?.processBoost !== false,
        sleepLauncher: rep.config?.sleepLauncher !== false,
        appliedOptionsAt: rep.config?.appliedOptionsAt || null,
        appliedOptionsLevel: rep.config?.appliedOptionsLevel || null,
      },
      dirty: false,
      busy: false,
      showFlags: Boolean(st.showFlags),
    });
    await ctx.refreshBootstrap(false);
    ctx.toast(
      t(
        `Откат выполнен${res.optionsRestored ? ' · options.txt восстановлен' : ''}${res.gpuRestored ? ' · GPU сброшена' : ''}.`,
        `Rolled back${res.optionsRestored ? ' · options.txt restored' : ''}${res.gpuRestored ? ' · GPU reverted' : ''}.`
      ),
      'info',
      4200
    );
  } catch (err) {
    st.busy = false;
    ctx.toast(normalizeError(err), 'error', 6200);
  }
  onChange();
}

export async function copyOptimizerFlags(ctx, instanceId, cache) {
  const st = cache.get(instanceId);
  const flags = (st?.preview || st?.report)?.jvmPlan?.flags || [];
  if (!flags.length) return;
  try {
    await copyText(flags.join(' '));
    ctx.toast(t('JVM-флаги скопированы.', 'JVM flags copied.'), 'success', 2400);
  } catch {
    ctx.toast(t('Не удалось скопировать флаги.', 'Could not copy flags.'), 'error');
  }
}
