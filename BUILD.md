# Sleep Mode Launcher — сборка и устройство

## Запуск из исходников
```
npm install
npm start
```
Нужны Node.js 20+ и интернет (Electron скачается при установке). Если папка `node_modules/electron/dist` пуста, выполните `node node_modules/electron/install.js` ещё раз.

## Сборка Windows
```
npm run dist
```
Результат в `dist/`:
- `Sleep Mode Launcher-Setup-<версия>.exe` — установщик (выбор папки, ярлыки на рабочем столе и в «Пуск», запись в «Программы и компоненты», удаление). Права администратора не нужны.
- `win-unpacked/Sleep Mode Launcher.exe` — готовое приложение без установки. Node.js и среда разработки на компьютере пользователя не нужны.

Ассеты (логотип, иконки, обои) перегенерируются командой `npm run icons` (`tools/build-icons.js`).

## Структура
- `src/main/` — главный процесс: `main.js` (окно, трей), `ipc.js` (все обработчики), `store.js` (настройки, шифрование секретов через DPAPI), `preload.js` (разрешённые каналы).
- `src/main/core/` — движок без зависимости от Electron: `versions` (каталог Mojang), `java` (Temurin), `install` (клиент, библиотеки, ассеты), `launch` (команда запуска), `loaders` (Fabric, Quilt, Forge, NeoForge), `modrinth` (каталог Modrinth), `mods`, `msauth` (вход Microsoft), `game` (оркестратор), `net` (загрузка с проверкой хэшей).
- `src/renderer/` — интерфейс: `core.js` (состояние, роутер), `ui.js` (компоненты), `pages/*.js` (страницы), `styles.css` (дизайн-система).
- `tools/` — тесты и утилиты: `test-engine.js` (живая установка и запуск), `test-backend.js` (моды, версии загрузчиков), `build-icons.js` (ассеты).

## Где хранятся данные
`%APPDATA%\Sleep Mode Launcher\`: `settings.json`, `instances.json`, `accounts.json` (токены шифруются), папка `game\` (версии, библиотеки, ресурсы, Java, сборки). Путь к `game\` меняется в настройках. При обновлении лаунчера эти данные не затрагиваются; удаление лаунчера их тоже не удаляет.

## Вход через Microsoft
Нужен Client ID приложения Azure (публичный клиент), введите его в «Аккаунты». Mojang должна одобрить приложение для Minecraft API, иначе вход невозможен. Офлайн-аккаунты работают без этого.

## Проверки
```
node tools/test-engine.js <папка> 1.20.1 fabric 30     # скачать, установить, запустить
node tools/test-backend.js <папка>                       # моды Modrinth, версии Forge/NeoForge, статус
```
