# Конвенции и чеклист "задача готова"

- Работа в ветках, PR в `master`. Коммиты в стиле conventional (`test(verify): ...`, `docs: ...`).
- Lefthook: pre-commit — tsc, vitest, cargo fmt --check; pre-push — плюс clippy -D warnings и cargo test.
- Хуки Claude: lock-файлы (Cargo.lock, pnpm-lock.yaml) руками не править; .rs форматируются cargo fmt после правки.
- Новая Tauri-команда: зарегистрировать в `lib.rs` generate_handler (иначе упадёт `verify::registration`);
  если она в гейте — добавить в `GATE_COMMANDS`, golden-ответ и форму аргументов (`make verify-golden`).
- Изменение ответа команды или аргументов `invoke()` ломает golden-проверки — это ожидаемо, обновлять осознанно.

Перед завершением: `pnpm lint`, `pnpm test`, для Rust — fmt/clippy/test, для Go — `make test-node`,
при касании IPC/UI — `make verify`.
