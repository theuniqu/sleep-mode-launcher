# Сборка

Нужны Windows, Node.js 22.18+, Rust и интернет.

```
npm ci --prefix next
cd next && npx electron-vite build            # интерфейс
cd ../rust && cargo test                      # тесты
npx @tauri-apps/cli@2 build                   # установщик: rust/target/release/bundle/nsis
```

- `rust/` — лаунчер: Rust, Tauri (устройство и проверки описаны в `rust/README.md`).
- `next/src/renderer` — интерфейс: React, TypeScript.
- `next/src/main`, `installer/` — прежняя версия на Electron (3.x), выпусков больше не будет.
- `assets/` — логотип, шрифты, обои.
- `tools/` — создание значков и обоев.

Данные игрока лежат в `%APPDATA%\Sleep Mode Launcher Rust\`, игра и сборки после переноса — в `%APPDATA%\Sleep Mode Launcher\game`. В репозиторий они не попадают. Токены, ключ ИИ и прокси шифруются через Windows DPAPI.
