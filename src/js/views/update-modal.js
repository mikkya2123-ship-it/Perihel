import { icon } from '../icons.js';
import { t, tp, isEn } from '../i18n.js';
import { esc, normalizeError, fmtDate, fmtBytes } from '../ui.js';
import { openModal } from '../modals.js';

export const APP_DISPLAY_VERSION = '1.0.9';
const DEFAULT_UPDATE_REPO = 'mikkya2123-ship-it/Perihel-Releases';

export const CHANGELOG = [
  {
    version: '1.0.9',
    get tag() {
      return t('Релизы Perihel', 'Perihel Releases');
    },
    get title() {
      return t(
        'Переезд обновлений на Perihel-Releases и поддержка редиректов',
        'Moved updates to Perihel-Releases with redirect support'
      );
    },
    sections: [
      {
        get heading() {
          return t('Обновления', 'Updates');
        },
        get items() {
          return [
            t(
              'Источник обновлений по умолчанию переведён на mikkya2123-ship-it/Perihel-Releases. Если у вас был вручную сохранён старый Helios-Releases, он автоматически переключится на новый.',
              'Default update repository moved to mikkya2123-ship-it/Perihel-Releases. Legacy Helios-Releases entries upgrade automatically.'
            ),
            t(
              'Резервная проверка при HTTP 403 / 429 теперь берёт имя репозитория из реального URL после редиректа GitHub, поэтому переименования больше не ломают загрузку установщика.',
              'The HTTP 403 / 429 web fallback now resolves the repository name from the final redirected GitHub URL so renames never break installer detection.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.8',
    get tag() {
      return t('Большое обновление', 'Major release');
    },
    get title() {
      return t(
        'Теперь Perihel (ранее Helios) + собственный оптимизатор Minecraft',
        'Now Perihel (formerly Helios) + native Minecraft optimizer'
      );
    },
    sections: [
      {
        get heading() {
          return t('Почему сменили название', 'Why we renamed');
        },
        get items() {
          return [
            t(
              'Мы правда не хотели расставаться с именем Helios, но выяснилось, что уже существует известный Minecraft-лаунчер с таким же названием на Electron (dscalzi/HeliosLauncher). Чтобы никого не путать и не давать повода для обвинений в копировании, проект переехал на Perihel — независимый лаунчер со своим кодом на Rust + Tauri.',
              'We genuinely did not want to let go of the name Helios, but discovered an existing well-known Electron Minecraft launcher with the same name (dscalzi/HeliosLauncher). To avoid confusion or claims of copying, the project moved to Perihel — an independent Rust + Tauri launcher.'
            ),
            t(
              'Все ваши сборки, миры, моды, скины и настройки из старого Helios подхватываются автоматически из той же папки без переустановки.',
              'All existing instances, worlds, mods, skins, and settings from Helios are detected and kept automatically with zero migration hassle.'
            ),
            t(
              'Старые коды обмена сборок HELIOS1-... продолжают работать наряду с новыми PERIHEL1-....',
              'Legacy HELIOS1-... share codes continue to work alongside new PERIHEL1-... codes.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Свой движок оптимизации (без чужих модов)', 'Native optimizer engine (no extra mods)');
        },
        get items() {
          return [
            t(
              'Новая вкладка «Оптимизация» в каждой сборке: 4 профиля (Выкл / Минимальное / Баланс / Максимальное), автоопределение CPU, GPU, ОЗУ и диска с рекомендацией под ваш ПК.',
              'New Optimizer tab inside every instance: 4 profiles (Off / Minimal / Balanced / Maximum), automatic CPU, GPU, RAM, and disk detection with a recommendation for your PC.'
            ),
            t(
              'Умный генератор JVM/GC-флагов (G1GC, Generational ZGC на Java 21+, ParallelGC) с динамическим размером региона и защитой от конфликтов с ручными аргументами.',
              'Smart JVM/GC flag generator (G1GC, Generational ZGC on Java 21+, ParallelGC) with dynamic region sizing and conflict protection for custom arguments.'
            ),
            t(
              'Поддержка Windows DirectX (закрепление дискретной видеокарты для java.exe), приоритет процесса и отключение EcoQoS только на время игры.',
              'Windows DirectX High-Performance GPU routing for java.exe, process priority boost, and EcoQoS/Power Throttling disabled only while Minecraft runs.'
            ),
            t(
              'Усыпление эффектов самого Perihel во время игры (пауза WebGL-шейдеров, снега, гирлянды и CSS-анимаций) и безопасный тюнер options.txt с бэкапом и откатом в один клик.',
              'Sleeps Perihel visual effects during gameplay (pauses WebGL shaders, snow, garland, and CSS animations) plus a safe options.txt graphics tuner with backup and 1-click rollback.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Обновления', 'Updates');
        },
        get items() {
          return [
            t(
              'Добавлен резервный способ проверки релизов через страницу GitHub, когда срабатывает лимит GitHub API (HTTP 403 / 429).',
              'Added a GitHub web-redirect fallback when checking for updates hits GitHub API rate limits (HTTP 403 / 429).'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.7.addition',
    get tag() {
      return t('Праздничное дополнение', 'Holiday addition');
    },
    get title() {
      return t('Полноэкранное новогоднее поздравление от Helios', 'Fullscreen New Year greeting from Helios');
    },
    sections: [
      {
        get heading() {
          return t('Новый год 2027', 'New Year 2027');
        },
        get items() {
          return [
            t(
              'При первом запуске в новогодние дни (20 декабря — 14 января) открывается полноэкранная открытка в стиле Helios с 3D-Дедом Морозом, живым снегопадом и плавной анимацией.',
              'On first launch during the holidays (Dec 20 – Jan 14), a fullscreen Helios-style greeting card opens with a 3D Santa, drifting snowfall, and gentle breathing motion.'
            ),
            t(
              'Поздравление можно закрыть кнопкой «В лаунчер», крестиком или Esc/Enter — и переоткрыть в любой момент кнопкой ниже.',
              'Dismiss it with “Enter launcher”, the close button, or Esc/Enter — and replay it anytime using the button below.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.7',
    get title() {
      return t(
        'Импорт из других лаунчеров, CurseForge .zip, коды сборок, Discord RPC, автобэкапы и дизайн',
        'Launcher import, CurseForge .zip, share codes, Discord RPC, auto-backups & visuals'
      );
    },
    sections: [
      {
        get heading() {
          return t('Импорт и обмен сборками', 'Import & sharing');
        },
        get items() {
          return [
            t(
              'Перенос сборок из Prism Launcher, Freesm Launcher, Modrinth App, TLauncher и Legacy Launcher с выбором компонентов (моды, миры, конфиги, ресурспаки, шейдеры, options.txt, servers.dat) и произвольной папки.',
              'Import instances from Prism Launcher, Freesm Launcher, Modrinth App, TLauncher, and Legacy Launcher with selective components (mods, worlds, configs, resource packs, shaders, options.txt, servers.dat) or a custom folder.'
            ),
            t(
              'Перенос офлайн-профилей из Prism / Freesm с точным UUID, чтобы не терялись инвентарь и приваты на серверах.',
              'Import offline profiles from Prism / Freesm preserving their exact UUID so server inventories and claims stay intact.'
            ),
            t(
              'Единая кнопка «Импорт / Код» теперь принимает и .mrpack, и модпаки CurseForge .zip (manifest.json, overrides/, докачка с проверкой SHA-1 и список прямых ссылок для ручной загрузки, если API недоступен или ограничен автором).',
              'Unified “Import / Code” button now handles both .mrpack and CurseForge .zip modpacks (manifest.json, overrides/, SHA-1 verified downloads, and direct links when the API key is missing or distribution is restricted).'
            ),
            t(
              'Кнопка «Поделиться» создаёт короткий код HELIOS1-... или лёгкий файл .hpack с модами, конфигами и сервером для servers.dat.',
              '“Share” generates a compact HELIOS1-... code or a lightweight .hpack file with mods, optional configs, and a server entry for servers.dat.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Discord, миры и фиксы', 'Discord, worlds & fixes');
        },
        get items() {
          return [
            t(
              'Отключаемый Discord Rich Presence через локальный IPC-пайп: статус «Играет в Helios · <сборка>», версия Minecraft, загрузчик и таймер (требуется ваш Discord Application ID в Настройках или HELIOS_DISCORD_CLIENT_ID).',
              'Toggleable Discord Rich Presence over local IPC pipe showing “Playing Helios · <instance>”, Minecraft version, loader, and elapsed timer (requires your Discord Application ID in Settings or HELIOS_DISCORD_CLIENT_ID).'
            ),
            t(
              'Автокопии миров при выходе из игры и перед запуском с настраиваемым лимитом автокопий на мир (1–20; ручные копии не удаляются) и уведомлениями.',
              'Auto-backups on game exit and launch with a configurable per-world limit (1–20; manual backups are never pruned) and toast notifications.'
            ),
            t(
              'Исправлена проверка ключа CurseForge (через /v1/mods/search вместо кэшированного /v1/categories) и очистка имени файла .hpack от запрещённых символов Windows.',
              'Fixed CurseForge key validation (/v1/mods/search instead of cached /v1/categories) and sanitized .hpack save filenames for Windows.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Оформление', 'Visuals');
        },
        get items() {
          return [
            t(
              'Выпадающие списки Liquid Glass теперь раскрываются плавной каплей прямо из кнопки с исправленной рамкой и поведением при частых кликах.',
              'Liquid Glass pickers now expand as a smooth droplet directly from their button, with fixed hover borders and rapid-click stability.'
            ),
            t(
              'В новогодней теме добавлен физический снег на кнопках и карточках (на 2D Canvas, реагирует на курсор) и реалистичная гирлянда с плавной сменой режимов и лёгким покачиванием.',
              'Added physical 2D Canvas snow across buttons and cards in the New Year theme (reacts to cursor) and realistic fairy lights with smooth crossfading modes and gentle sway.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.6',
    get title() {
      return t('Поддержка CurseForge и подсветка обновлений в шапке окна', 'CurseForge catalog support & titlebar update glow');
    },
    sections: [
      {
        get heading() {
          return t('Каталог модов', 'Mod catalog');
        },
        get items() {
          return [
            t(
              'В SolsticeMods добавлен официальный каталог CurseForge API v1 с переключателем «Все / Modrinth / CurseForge» и метками MR / CF на карточках.',
              'Added the official CurseForge API v1 catalog in SolsticeMods with an “All / Modrinth / CurseForge” switcher and MR / CF badges.'
            ),
            t(
              'Поиск, просмотр версий, рекурсивная установка зависимостей, проверка SHA-1, обновление модов и откаты теперь работают для обоих источников.',
              'Search, version browsing, recursive required dependencies, SHA-1 checks, updates, and rollbacks now work across both sources.'
            ),
            t(
              'Автопочинка вылетов и синхронизация с серверами автоматически ищут мод на CurseForge, если его нет на Modrinth (при добавленном ключе).',
              'Crash autofix and server sync automatically fall back to CurseForge when a mod is missing on Modrinth (when an API key is configured).'
            ),
            t(
              'В Настройках добавлена карточка CurseForge API: бесплатный ключ с console.curseforge.com хранится локально и шифруется через Windows DPAPI.',
              'Added a CurseForge API card in Settings: your free key from console.curseforge.com is stored locally and encrypted with Windows DPAPI.'
            ),
            t(
              'Если автор ограничил прямое скачивание через API CurseForge, Helios честно показывает причину и открывает ссылку на страницу мода.',
              'When an author restricts direct API downloads on CurseForge, Helios explains why and offers a direct link to the mod page.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Обновления и интерфейс', 'Updates & interface');
        },
        get items() {
          return [
            t(
              'При выходе новой версии кнопка версии в левом верхнем углу окна подсвечивается плавной переливающейся рамкой, а правее появляется кнопка «Вышла обнова X.Y.Z».',
              'When a new release is available, the top-left version pill glows with a soft shimmering border and shows an adjacent “Update X.Y.Z” button.'
            ),
            t(
              'Поправлены выравнивание селекта сортировки в SolsticeMods, ссылка на console.curseforge.com в Настройках и скрытие пустого прогресс-бара в окне обновлений.',
              'Fixed sort dropdown alignment in SolsticeMods, kept the console.curseforge.com link on one line in Settings, and hid the empty progress bar in the update modal before downloading.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.5',
    get title() {
      return t('Живые WebGL-шейдеры, английский язык, ускорение загрузок и отчёты об ошибках', 'Live WebGL shaders, English UI, faster downloads & error reporting');
    },
    sections: [
      {
        get heading() {
          return t('Оформление и шейдеры', 'Visuals & shaders');
        },
        get items() {
          return [
            t(
              'Три живых WebGL-шейдера для экрана запуска: чёрная дыра в «Обсерватории», северное сияние в «Новом годе» и вращающийся 3D-остров с водопадом и светлячками в стиле Minecraft.',
              'Three live WebGL launch shaders: a black hole in Observatory, an aurora borealis over snowy pines in New Year, and a rotating 3D voxel island with a waterfall and fireflies in Minecraft.'
            ),
            t(
              'В настройках добавлен переключатель «Шейдер фона»: при отключении или без WebGL возвращается прежний ANSI-арт.',
              'Added a “Launch background shader” toggle in Settings; turning it off or lacking WebGL falls back to the classic ANSI artwork.'
            ),
            t(
              'В теме Minecraft убраны кривые обводки иконок, выровнены тени текста, добавлена виньетка на фон и дооформлены карточки серверов, скинов и модальных окон.',
              'In the Minecraft theme, fixed crooked icon strokes, snapped text shadows to whole pixels, added a background vignette, and styled server, skin, and modal cards.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Язык, скорость и диагностика', 'Language, speed & diagnostics');
        },
        get items() {
          return [
            t(
              'Добавлен английский язык интерфейса (RU / EN) с переключением в настройках без сброса прокрутки.',
              'Added English UI localization (RU / EN) with a Settings switcher that preserves scroll position.'
            ),
            t(
              'Ускорена подготовка и загрузка: единая очередь скачивания клиента, библиотек, ресурсов и Java, параллельное обновление модов, кэш списков загрузчиков на 15 минут, HTTP/2 и кэш уже проверенных файлов (SHA-1/SHA-512) для быстрых повторных запусков.',
              'Faster preparation and downloads: unified queue for client, libraries, assets, and Java, parallel mod updates, 15-minute loader metadata caching, HTTP/2, and a persistent SHA-1/SHA-512 stat cache for quick repeat launches.'
            ),
            t(
              'Обезличенные отчёты об ошибках и вылетах (без ника, UUID, токенов, IP, адресов серверов и имени пользователя Windows): в настройках можно посмотреть пример отправляемых данных или полностью отключить отправку.',
              'Anonymized crash and error reports (no nickname, UUID, tokens, IP, server hostnames, or Windows username): Settings lets you inspect a sample payload or disable reporting completely.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.4',
    get title() {
      return t('Серверы, проверка модов до входа, автоочистка и вкладка модов', 'Servers, pre-join mod check, smart cleanup & Mods tab');
    },
    sections: [
      {
        get heading() {
          return t('Серверы и совместимость', 'Servers & compatibility');
        },
        get items() {
          return [
            t(
              'Новый раздел «Серверы»: Aternos, exaroton, Pterodactyl, SFTP/папка и локальные серверы с живым пингом, консолью, двусторонней сверкой модов, экспортом архивов и хранением ключей через DPAPI.',
              'New Servers section: manage Aternos, exaroton, Pterodactyl, SFTP/folder, and local servers with live ping, console, two-way mod sync, archive export, and DPAPI key storage.'
            ),
            t(
              'Проверка модов до входа: читает список модов и точные версии прямо из пинга Forge (FML3/FML2/FML1) и предлагает исправить всё одной кнопкой ещё до запуска игры.',
              'Pre-join mod check: reads server mod lists and exact versions from Forge pings (FML3/FML2/FML1) and fixes mismatches in one click before launching.'
            ),
            t(
              'Единый авторазбор вылетов и киков: читает latest.log и debug.log, распознаёт отказ модов на стороне сервера, редирект динамического адреса Aternos и точные версии каналов.',
              'Unified crash and kick analyzer: reads latest.log and debug.log, detects server-side mod rejections, dynamic Aternos address redirects, and exact channel versions.'
            ),
            t(
              'При запуске под локальным профилем Helios один раз добавляет 29 проверенных серверов без лицензии (online-mode=false) прямо в servers.dat игры — без перезаписи ваших серверов, иконок и удалений.',
              'When launching with a local profile, Helios once seeds 29 verified offline-mode servers (online-mode=false) into servers.dat without overwriting your servers, icons, or deletions.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('Моды и интерфейс', 'Mods & interface');
        },
        get items() {
          return [
            t(
              'Умная очистка модов: находит битые архивы, дубликаты, моды от другого загрузчика и лишние библиотеки, безопасно переносит их в .helios/disabled_mods с возможностью отката.',
              'Smart mod cleanup: finds broken archives, duplicates, wrong-loader mods, and unused libraries, safely moving them to .helios/disabled_mods so you can restore them anytime.'
            ),
            t(
              'Вкладка «Моды» в строке «Обзор | Моды | Миры и копии | Скриншоты» каждого инстанса: поиск, фильтры по типу, очистка и удаление любых установленных файлов (включая добавленные вручную .jar).',
              'Mods tab in each instance bar (Overview | Mods | Worlds & backups | Screenshots): search, type filters, cleanup, and removal of any installed file (including manually added .jar files).'
            ),
            t(
              'Единый скруглённый стиль панелей вкладок, исправленный статус оффлайн/онлайн Aternos и аккуратные правки для тем Minecraft и «Новый год».',
              'Unified rounded tab bars, fixed Aternos online/offline status detection, and visual refinements for the Minecraft and New Year themes.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.3',
    get title() {
      return t('Расширенный разбор вылетов и автопочинка модов', 'Expanded crash analyzer & automatic mod repair');
    },
    sections: [
      {
        get heading() {
          return t('Новое и исправленное', 'New & fixed');
        },
        get items() {
          return [
            t(
              'Анализ сразу объединяет свежие crash-reports, helios-*.log, latest.log и debug.log — ошибки больше не теряются между логами.',
              'Crash analysis now combines recent crash-reports, helios-*.log, latest.log, and debug.log so errors are no longer split across logs.'
            ),
            t(
              'Находит все недостающие и устаревшие моды за раз (до 12) для Fabric, Quilt, Forge 1.7.10–1.20.4 и NeoForge, включая подмодули Fabric API, языковой провайдер kotlinforforge и блок предложений Fabric.',
              'Detects all missing and outdated mods at once (up to 12) across Fabric, Quilt, Forge 1.7.10–1.20.4, and NeoForge, including Fabric API submodules, kotlinforforge, and Fabric suggestion blocks.'
            ),
            t(
              'Пакетное исправление в окне вылета: кнопка «Исправить всё автоматически» по очереди ставит нужные моды, безопасно отключает битые файлы/дубликаты в .helios/disabled_mods и позволяет сразу перезапустить игру.',
              'Batch repair in the crash dialog: "Fix all automatically" installs required mods, disables broken files and duplicates in .helios/disabled_mods, and lets you relaunch right away.'
            ),
            t(
              'Сканирование папки mods/ на повреждённые JAR, моды от другого загрузчика и дубликаты Fabric/Quilt.',
              'Scans mods/ for corrupted JAR files, wrong-loader mods, and Fabric/Quilt duplicates.'
            ),
            t(
              'Точный подбор в SolsticeMods (не ставит случайный мод, если нет хорошего совпадения), автопереключение Quilt → Fabric при отсутствии сборки и безопасная замена старых неотслеживаемых дубликатов.',
              'Stricter SolsticeMods matching (skips weak guesses), automatic Quilt → Fabric fallback when no build exists, and safe replacement of old untracked duplicates.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.2',
    get title() {
      return t('Новая минималистичная иконка приложения', 'New minimalist app icon');
    },
    sections: [
      {
        get heading() {
          return t('Обновлено', 'Updated');
        },
        get items() {
          return [
            t(
              'Новая векторная иконка Helios — изометрический куб с затмением — во всех размерах для Windows (панель задач, окно, ярлык и установщик).',
              'New vector Helios icon — an isometric eclipsed cube — across all Windows sizes (taskbar, window, shortcut, and installer).'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0.1',
    get title() {
      return t('Исправления Forge 1.12.2, зависимостей и автопочинки', 'Forge 1.12.2, dependency & auto-repair fixes');
    },
    sections: [
      {
        get heading() {
          return t('Исправления', 'Fixes');
        },
        get items() {
          return [
            t(
              'Предзагрузка библиотек Forge/NeoForge до запуска установщика — Forge 1.12.2 больше не падает по таймауту TLS на Java 8.',
              'Pre-downloads Forge/NeoForge libraries before running the installer, fixing Forge 1.12.2 TLS timeouts on Java 8.'
            ),
            t(
              'Исправлен запуск старых версий Minecraft (≤ 1.12.2): добавлен отсутствовавший -cp ${classpath} для launchwrapper.',
              'Fixed launching legacy Minecraft versions (≤ 1.12.2) by adding the missing -cp ${classpath} argument for launchwrapper.'
            ),
            t(
              'Установка модов, пресетов и автопочинка теперь рекурсивно доустанавливают все обязательные зависимости.',
              'Mod installs, presets, and auto-repair now recursively install all required dependencies.'
            ),
            t(
              'Разбор вылетов определяет отсутствие главного класса и популярные библиотеки (MixinBooter, Fabric API, Cloth Config, Architectury API, GeckoLib, Curios, Fabric Language Kotlin) с кнопкой автоматической установки.',
              'Crash analysis detects missing main classes and popular libraries (MixinBooter, Fabric API, Cloth Config, Architectury API, GeckoLib, Curios, Fabric Language Kotlin) with one-click install.'
            ),
            t(
              'Убран остаточный фокус на кнопке сворачивания окна.',
              'Removed lingering focus outline on the window minimize button.'
            ),
          ];
        },
      },
    ],
  },
  {
    version: '1.0',
    get title() {
      return t('Крупный релиз Helios', 'Major Helios release');
    },
    sections: [
      {
        get heading() {
          return t('Новое', 'New');
        },
        get items() {
          return [
            t(
              'Автоматическая проверка и установка обновлений прямо внутри лаунчера (из Helios-Releases).',
              'Automatic in-app update checks and installation from Helios-Releases.'
            ),
            t(
              'Умный разбор вылетов Minecraft простым русским языком с кнопками быстрого исправления.',
              'Plain-language Minecraft crash analyzer with quick-fix buttons.'
            ),
            t(
              'Обновление всех модов в 1 клик с автоматической точкой отката и автокопией миров.',
              'One-click update for all mods with an automatic rollback point and world backup.'
            ),
            t(
              'Вкладки «Миры и копии» и «Скриншоты» в карточке каждого инстанса, запуск прямо в мир (Quick Play) и копирование скринов в буфер обмена.',
              'Worlds & backups and Screenshots tabs on every instance, Quick Play directly into a world, and one-click screenshot copying.'
            ),
            t(
              'Избранные серверы на главном экране с живым пингом, онлайном и быстрым входом.',
              'Favorite servers on the Play screen with live ping, player count, and instant join.'
            ),
            t(
              'Умный подбор оперативной памяти под ваш ПК, пресеты модов при создании сборки и свой скин под каждый инстанс.',
              'Smart RAM recommendations based on your PC, starter mod presets, and per-instance skins.'
            ),
            t(
              'Экспорт и импорт сборок в формате .mrpack одним файлом и расширенная статистика времени в игре.',
              'Single-file .mrpack instance export/import and expanded playtime stats.'
            ),
          ];
        },
      },
      {
        get heading() {
          return t('База лаунчера', 'Core launcher');
        },
        get items() {
          return [
            t(
              'Сворачиваемое боковое меню, каталог скинов с 3D-просмотром, тема «Новый год» с ANSI-ёлкой и гирляндой.',
              'Collapsible sidebar, skin catalog with 3D preview, and the New Year theme with an ANSI tree and garland.'
            ),
            t(
              'Кастомная полоса прокрутки, обновлённый ползунок памяти и подсказки для локального профиля.',
              'Custom scrollbar, refined memory slider, and local profile tips.'
            ),
          ];
        },
      },
    ],
  },
];

export function openChangelogModal(ctx) {
  const legacyHeliosVersions = new Set(['1.0.0', '1.0.1', '1.0.2', '1.0.3', '1.0.4', '1.0.5', '1.0.6', '1.0.7', '1.0.7.addition']);
  const releasesHtml = CHANGELOG.map(
    (rel) => `<article class="changelog-release">
      <div class="changelog-release-head">
        <span class="changelog-ver">${legacyHeliosVersions.has(rel.version) ? 'Helios' : 'Perihel'} ${esc(rel.version)}</span>
        ${rel.tag ? `<span class="changelog-tag">${esc(rel.tag)}</span>` : ''}
      </div>
      <h3 class="changelog-title">${esc(rel.title)}</h3>
      ${rel.sections
        .map(
          (sec) => `<div class="changelog-section">
            <div class="changelog-section-head">${esc(sec.heading)}</div>
            <ul class="changelog-list">
              ${sec.items.map((item) => `<li>${esc(item)}</li>`).join('')}
            </ul>
          </div>`
        )
        .join('')}
    </article>`
  ).join('');

  const customRepo = ctx.data?.settings?.updateRepo || '';
  const activeRepo = customRepo || DEFAULT_UPDATE_REPO;
  let unlistenProgress = null;
  let updating = false;

  const modal = openModal({
    className: 'modal-changelog',
    labelledBy: 'changelog-title',
    onClose: () => {
      try {
        unlistenProgress?.();
      } catch {}
      unlistenProgress = null;
    },
    html: `<header class="modal-head">
        <div>
          <h2 id="changelog-title" class="modal-title changelog-modal-title">${t('Что нового в Perihel', "What's new in Perihel")} <span class="changelog-modal-ver">${esc(APP_DISPLAY_VERSION)}</span></h2>
          <p class="modal-sub">${t('Список изменений и установка свежих версий прямо внутри Perihel.', 'Release notes and in-app updates for Perihel.')}</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="${t('Закрыть', 'Close')}">${icon('x', 17)}</button>
      </header>
      <div class="modal-body changelog-body">
        <div class="update-box" data-update-box hidden></div>
        ${releasesHtml}
        <details class="update-repo-details" style="margin-top:14px">
          <summary>${icon('sliders', 13)} ${t(`Другой источник обновлений (сейчас: ${esc(activeRepo)})`, `Custom update source (current: ${esc(activeRepo)})`)}</summary>
          <div class="update-repo-row">
            <input class="input" id="upd-repo-input" placeholder="${esc(DEFAULT_UPDATE_REPO)}" value="${esc(customRepo)}" spellcheck="false" autocomplete="off">
            <button type="button" class="btn btn-ghost btn-sm" data-save-repo>${icon('check', 14)} ${t('Сохранить', 'Save')}</button>
          </div>
          <p class="field-hint">${t('Оставьте поле пустым, чтобы использовать официальный репозиторий релизов', 'Leave blank to use the official release repository')} <code>${esc(DEFAULT_UPDATE_REPO)}</code>.</p>
        </details>
      </div>
      <footer class="modal-foot changelog-foot">
        <span class="changelog-status muted" data-update-status>${t(`Источник: ${esc(activeRepo)}`, `Source: ${esc(activeRepo)}`)}</span>
        <div class="changelog-foot-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-open-ny-greeting>${icon('sparkles', 14)} ${t('Открытка 2027', '2027 card')}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-check-updates>${icon('refresh', 14)} ${t('Проверить обновления', 'Check for updates')}</button>
          <button type="button" class="btn btn-primary btn-sm" data-close>${t('Готово', 'Done')}</button>
        </div>
      </footer>`,
  });

  const el = modal.el;
  const box = el.querySelector('[data-update-box]');
  const statusEl = el.querySelector('[data-update-status]');
  const repoInput = el.querySelector('#upd-repo-input');
  const checkBtnEl = el.querySelector('[data-check-updates]');

  const renderResult = (res) => {
    box.hidden = false;
    if (res.hasUpdate) {
      const canInstallInApp = Boolean(res.assetUrl && res.assetName);
      box.className = 'update-box is-new';
      box.innerHTML = `${icon('sparkles', 17)}
        <div class="update-box-body">
          <strong>${t(`Доступна версия ${esc(res.latestVersion)}`, `Version ${esc(res.latestVersion)} available`)}${res.releaseName ? ` · ${esc(res.releaseName)}` : ''}</strong>
          <p class="muted">${t(`Текущая: ${esc(res.currentVersion)}`, `Current: ${esc(res.currentVersion)}`)}${res.publishedAt ? ` · ${esc(fmtDate(res.publishedAt))}` : ''}${res.assetSize ? ` · ${esc(fmtBytes(res.assetSize))}` : ''}</p>
          ${res.releaseNotes ? `<pre class="update-notes">${esc(res.releaseNotes)}</pre>` : ''}
          <div class="update-progress" data-upd-prog hidden>
            <div class="task-bar"><i data-upd-fill style="width:0%"></i></div>
            <span class="muted" data-upd-label>${t('Подготовка…', 'Preparing…')}</span>
          </div>
          <div class="update-box-actions">
            ${canInstallInApp ? `<button type="button" class="btn btn-primary btn-sm" data-install-update>${icon('download', 14)} ${t('Скачать и установить', 'Download & install')}</button>` : ''}
            ${res.htmlUrl ? `<button type="button" class="btn btn-ghost btn-sm" data-open-release="${esc(res.htmlUrl)}">${icon('external', 14)} ${t('Страница релиза', 'Release page')}</button>` : ''}
          </div>
        </div>`;
      statusEl.textContent = t(`Найдено обновление: ${res.latestVersion}`, `Update available: ${res.latestVersion}`);
      return;
    }
    box.className = 'update-box is-ok';
    box.innerHTML = `${icon('check', 17)}<div>${t(`<strong>У вас актуальная версия (${esc(res.currentVersion)}).</strong> Последний релиз в <code>${esc(res.repo)}</code>: ${esc(res.latestVersion || res.currentVersion)}.`, `<strong>You're up to date (${esc(res.currentVersion)}).</strong> Latest release in <code>${esc(res.repo)}</code>: ${esc(res.latestVersion || res.currentVersion)}.`)}</div>`;
    statusEl.textContent = t('Обновлений нет', 'Up to date');
  };

  const runCheck = async (btn, silentError = false) => {
    if (updating) return;
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `${icon('refresh', 14, 'spin')} ${t('Проверяем…', 'Checking…')}`;
    statusEl.textContent = t('Проверяем релизы…', 'Checking releases…');
    try {
      const res = await ctx.api.invoke('check_updates');
      if (!el.isConnected) return;
      ctx.setAvailableUpdate?.(res);
      renderResult(res);
    } catch (error) {
      if (!el.isConnected) return;
      const msg = normalizeError(error);
      if (!silentError) {
        box.hidden = false;
        box.className = 'update-box is-error';
        box.innerHTML = `${icon('alert', 17)}<div><strong>${t('Не удалось проверить обновления.', 'Could not check for updates.')}</strong> ${esc(msg)}</div>`;
      } else {
        box.hidden = false;
        box.className = 'update-box is-info';
        box.innerHTML = `${icon('info', 17)}<div>${esc(msg)}</div>`;
      }
      statusEl.textContent = t('Релизов пока нет', 'No releases yet');
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.innerHTML = orig;
      }
    }
  };

  const startInAppUpdate = async (btn) => {
    if (updating) return;
    updating = true;
    btn.disabled = true;
    if (checkBtnEl) checkBtnEl.disabled = true;
    modal.setLocked?.(true);
    const taskId = `update-${Date.now()}`;
    const progWrap = el.querySelector('[data-upd-prog]');
    const fillEl = el.querySelector('[data-upd-fill]');
    const labelEl = el.querySelector('[data-upd-label]');
    if (progWrap) progWrap.hidden = false;
    btn.innerHTML = `${icon('refresh', 14, 'spin')} ${t('Скачиваем…', 'Downloading…')}`;
    statusEl.textContent = t('Загрузка обновления…', 'Downloading update…');

    try {
      unlistenProgress = await ctx.api.listen('download-progress', (ev) => {
        if (!ev || ev.taskId !== taskId || !el.isConnected) return;
        const pct = Math.max(0, Math.min(100, Number(ev.percent) || 0));
        if (fillEl) fillEl.style.width = `${pct}%`;
        if (labelEl) {
          labelEl.textContent = ev.total > 0
            ? `${ev.label || t('Скачиваем…', 'Downloading…')} (${t(`${fmtBytes(ev.current || 0)} из ${fmtBytes(ev.total)}`, `${fmtBytes(ev.current || 0)} of ${fmtBytes(ev.total)}`)})`
            : ev.label || t('Скачиваем…', 'Downloading…');
        }
      });
      await ctx.api.invoke('download_and_run_update', { taskId });
      ctx.toast(t('Запускаем установщик обновления… Perihel закроется.', 'Launching update installer… Perihel will close.'), 'success', 5000);
      statusEl.textContent = t('Запускаем установщик…', 'Launching installer…');
    } catch (error) {
      updating = false;
      modal.setLocked?.(false);
      if (checkBtnEl) checkBtnEl.disabled = false;
      btn.disabled = false;
      btn.innerHTML = `${icon('download', 14)} ${t('Повторить загрузку', 'Retry download')}`;
      const msg = normalizeError(error);
      if (labelEl) labelEl.textContent = msg;
      statusEl.textContent = t('Ошибка загрузки', 'Download failed');
      ctx.toast(msg, 'error', 7000);
    } finally {
      try {
        unlistenProgress?.();
      } catch {}
      unlistenProgress = null;
    }
  };

  el.addEventListener('click', async (event) => {
    const saveBtn = event.target.closest('[data-save-repo]');
    if (saveBtn) {
      saveBtn.disabled = true;
      try {
        const data = await ctx.api.invoke('save_update_repo', { repo: repoInput.value.trim() });
        ctx.applyBootstrap(data);
        const saved = data.settings.updateRepo;
        repoInput.value = saved;
        statusEl.textContent = t(`Источник: ${saved || DEFAULT_UPDATE_REPO}`, `Source: ${saved || DEFAULT_UPDATE_REPO}`);
        ctx.toast(saved ? t('Источник обновлений сохранён.', 'Update source saved.') : t('Восстановлен официальный Perihel-Releases.', 'Restored official Perihel-Releases.'), 'success', 2600);
      } catch (error) {
        ctx.toast(normalizeError(error), 'error');
      } finally {
        saveBtn.disabled = false;
      }
      return;
    }
    const nyBtn = event.target.closest('[data-open-ny-greeting]');
    if (nyBtn) {
      modal.close();
      ctx.openNewYearGreeting?.();
      return;
    }
    const checkBtn = event.target.closest('[data-check-updates]');
    if (checkBtn) {
      await runCheck(checkBtn, false);
      return;
    }
    const installBtn = event.target.closest('[data-install-update]');
    if (installBtn) {
      await startInAppUpdate(installBtn);
      return;
    }
    const openBtn = event.target.closest('[data-open-release]');
    if (openBtn) {
      void ctx.openExternal(openBtn.dataset.openRelease);
    }
  });

  // Automatically check Perihel-Releases when opening the version window.
  if (checkBtnEl) void runCheck(checkBtnEl, true);
}
