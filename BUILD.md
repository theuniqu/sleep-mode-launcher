# Сборка

Нужны Windows, Node.js 22.18+ и интернет.

```
npm ci
npm ci --prefix next
npm run dev      # запуск из исходников
npm test         # тесты
npm run dist     # установщик: next/dist/Sleep.Mode.Launcher-Setup-<версия>.exe
```

- `next/` — лаунчер: Electron, React, TypeScript (устройство описано в `next/README.md`).
- `installer/` — окно установщика.
- `assets/` — логотип, шрифты, обои.
- `tools/` — создание значков и обоев.

Данные игрока лежат в `%APPDATA%\Sleep Mode Launcher\` и в репозиторий не попадают. Токены, ключ ИИ и прокси шифруются через Windows DPAPI.
