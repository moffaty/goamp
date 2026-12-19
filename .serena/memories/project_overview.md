# GOAMP: обзор проекта

Winamp-подобный десктопный плеер: Webamp (UI) + Tauri v2 (Rust-бэкенд) + Go P2P-сайдкар (libp2p).
YouTube-стриминг через yt-dlp (протокол `goampaudio://`), локальные файлы, автоплей и рекомендации,
скробблинг (Last.fm / ListenBrainz), радио, чарты, P2P-обмен вкусами и аудио (сидинг выключен по умолчанию).

## Структура
- `src/`: фронтенд на TypeScript (vite, без фреймворка).
  - `core/`: `GoampCore`, `EventBus`, интерфейсы `IFeature` / `ISource` / `IRenderer`, `UIRegistry`, `KVStorage`.
  - `features/`: autoplay, charts, history, p2p, playlists, radio, recommendations, scrobble (плагины через IFeature).
  - `sources/`: local, youtube (ISource). `renderers/webamp/`: Webamp как IRenderer.
  - Тесты лежат рядом с кодом (`*.test.ts`), setup в `src/__test__/setup.ts`.
- `src-tauri/src/`: Rust. Команды в `commands/*.rs` и в модулях верхнего уровня; все регистрируются
  в `lib.rs` через `tauri::generate_handler![...]` (около 108 команд). БД SQLite в `db/mod.rs`.
  `verify/`: верификационный гейт (harness.rs с `GATE_COMMANDS`, registration.rs, golden/, scenarios/, stand.rs).
- `goamp-node/`: Go-сайдкар (`cmd/goamp-node`, `cmd/goamp-relay`), свой go.mod (Go 1.25).
- `e2e/`: Playwright (tests/, golden/, shim/, fixtures/). Артефакты в `e2e/artifacts/`.
- `openspec/`: спеки (`specs/`) и изменения (`changes/`) — процесс через скиллы opsx / openspec-*.
