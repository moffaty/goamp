# Команды (запускать в WSL Ubuntu)

Node не в PATH в неинтерактивной оболочке. Перед командами:
`export PATH=/home/moffaty/.nvm/versions/node/v24.19.0/bin:$HOME/.cargo/bin:$HOME/go/bin:/usr/local/go/bin:$PATH`
(есть также v23.5.0; при вызове из Windows vitest запускать как
`node node_modules/vitest/vitest.mjs run <path>`, шим `.bin/vitest` из Windows не работает).

- `pnpm install --frozen-lockfile`, `make dev` (на WSL: `make dev-wsl`).
- Фронт: `pnpm lint` (tsc --noEmit), `pnpm test` (vitest), `pnpm build`.
- Rust: `make test-rust`, `pnpm lint:rust` (fmt --check + clippy -D warnings).
- Go: `make test-node`.
- Гейт: `make verify` (= verify-ipc L1 + verify-ui L2 в Playwright). Golden-файлы обновляются только вручную `make verify-golden`, CI их не пересоздаёт.
- Всё вместе: `make check` (то же, что CI).
- Сборка: `make build` (Linux), `make build-win` (cargo-xwin), `make release VERSION=x.y.z`.
