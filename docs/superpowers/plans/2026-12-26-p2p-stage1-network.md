# P2P, этап 1 «Сеть»: план работ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** трек, которого больше нет на YouTube, приходит с компьютера другого участника из другой сети, а выключенный P2P не открывает ни одного соединения.

**Architecture:** узел `goamp-node` остаётся отдельным процессом с HTTP API на 127.0.0.1. Сетевая часть (libp2p) создаётся и убирается на ходу обёрткой `Switch` по командам плеера. Плеер (Rust) хранит согласия и решает, что узлу можно; окно только показывает.

**Tech Stack:** Go 1.25, go-libp2p 0.48, go-libp2p-kad-dht 0.39; Rust, Tauri 2; TypeScript, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-p2p-design.md`

Этап делится на четыре PR. Каждый вливается отдельно и полезен сам.

| PR | Что даёт | Задачи |
|---|---|---|
| A. Тишина | Выключенный P2P молчит, есть переключатель локальной сети | 1–3 |
| B. Интернет | Узлы находят друг друга без нашего сервера | 4–5 |
| C. Передача | Файл кусками, с проверкой и докачкой | 6–8 |
| D. Поиск | Что раздаётся, «Поискать в сети», перенос плейлистов | 9–13 |

Этап 0 (связь на пяти парах сетей) нужен до слияния B: если напрямую соединится меньше половины, B начинается с хранилища с открытым адресом.

## Global Constraints

- Всё выключено по умолчанию. Проверка согласия в Rust, не только в окне.
- Когда всё выключено, узел не открывает ни одного соединения и не ищет соседей.
- Прежние согласия, на раздачу и на вкусы, действуют только для локальной сети. Для интернета плеер спрашивает заново.
- Музыка не идёт через ретранслятор.
- Отдающий: не больше 3 передач сразу, предел скорости 5 Мбит/с по умолчанию.
- Без ответа из сети ничего не скачивается без подтверждения.
- Сеть спрашивается только по кнопке. «Искать и при воспроизведении» это отдельный переключатель.
- Файл не больше 256 МБ.
- Каждая строка для человека через `t()` и с переводом в `src/i18n/ru.ts`, на «вы».
- Новая команда Tauri: регистрация в `src-tauri/src/lib.rs`, ответ в `e2e/shim/tauri.ts`, если зовётся при запуске.
- Репозиторий открытый: в тестах и текстах нет настоящих адресов и имён.

## Review Focus

1. **Переключатель нажали несколько раз подряд.** Остаётся последнее состояние, порты не копятся (задача 1).
2. **Узел упал и перезапустился.** Он узнаёт настройки заново и до этого молчит (задача 2).
3. **Участник отключился на середине файла.** Докачка с другого участника, без начала заново (задача 7).
4. **Участник прислал не тот размер, лишние куски или бесконечный ответ.** Передача обрывается, файл не сохраняется (задача 7).
5. **У песни нет артиста или название из одних знаков.** Ключ имени не строится, чужая песня не находится (задача 9).

---

## PR A. Тишина

### Task 1: сеть узла включается и выключается на ходу

**Files:**
- Create: `goamp-node/sdk/node/switch.go`
- Test: `goamp-node/sdk/node/switch_test.go`
- Modify: `goamp-node/sdk/interfaces.go`, `goamp-node/cmd/goamp-node/main.go`

**Interfaces:**
- Produces:
  - `type Network struct { LAN bool }` с тегом `json:"lan"` (поле `Internet` добавит задача 4);
  - `func NewSwitch(cfg Config) (*Switch, error)`: ошибка, если `PrivKey` пуст;
  - `func (s *Switch) SetNetwork(ctx context.Context, want Network) error`;
  - `func (s *Switch) Network() Network`;
  - `Switch` реализует `sdk.Node`; `sdk.Node` получает `SetNetwork` и `Network` через тип `sdk.Network`.

`Switch` держит текущий `*P2PNode` или `nil` под мьютексом. `ID()` считается из ключа и не требует сети. Настройка раздачи запоминается и передаётся новому узлу до `Start`.

- [ ] **Step 1: тесты**
  - `TestSwitchStartsSilent`: после `NewSwitch` `Network()` равен `{LAN:false}`, `Peers()` пуст, число сокетов процесса не выросло (`/proc/self/net` не годится, считать через `Addrs()` внутреннего узла: он `nil`).
  - `TestSwitchOnAndOff`: `SetNetwork({LAN:true})`, адрес узла слушается; `SetNetwork({})`, соединение на тот же адрес отвергается.
  - `TestSwitchRepeatedKeepsOne`: 20 параллельных вызовов с разными значениями, затем `SetNetwork({})`; ни один адрес, который был выдан, не слушается.
  - `TestSwitchKeepsSharing`: `SetSharing(true)` при выключенной сети, затем включение; второй узел получает трек. Обратный случай: `SetSharing(false)`, второй узел не получает.
  - `TestSwitchOffAnswers`: при выключенной сети `GetContent` отдаёт трек из архива, чужой трек даёт ошибку, `ProvideContent` сохраняет в архив и не возвращает ошибку, `PublishProfile` возвращает `ErrOffline`.
- [ ] **Step 2:** `cd goamp-node && go test ./sdk/node/ -run TestSwitch`, ожидается ошибка сборки: `undefined: NewSwitch`.
- [ ] **Step 3:** реализовать `switch.go`.
- [ ] **Step 4:** та же команда с `-race`, ожидается `ok`.
- [ ] **Step 5:** `main.go` создаёт `Switch` вместо `node.New` и не вызывает `Start`. Коммит.

### Task 2: плеер говорит узлу, что можно

**Files:**
- Modify: `goamp-node/api/server.go`, `goamp-node/api/content_handlers.go`, `goamp-node/api/health.go`
- Test: `goamp-node/api/content_handlers_test.go`
- Create: `src-tauri/src/p2p_consent.rs`
- Modify: `src-tauri/src/commands/youtube.rs`, `src-tauri/src/aggregator.rs`, `src-tauri/src/node_client.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `sdk.Network`, `SetNetwork` из задачи 1.
- Produces:
  - `POST /network` с телом `{"lan":bool}`, ответ 204; без поля `lan` ответ 400;
  - `pub fn lan(db: &Db) -> bool` (настройка `p2p_lan`, `"1"` значит да);
  - `pub fn seed(db: &Db) -> bool`, `pub fn taste(db: &Db) -> bool`: согласие есть **и** сеть включена;
  - `pub fn migrate(db: &Db)`: если `p2p_lan` не задан, он становится `"1"`, когда включена раздача или вкусы, иначе `"0"`;
  - `pub async fn push(app)`: шлёт узлу сеть и раздачу;
  - команды `get_p2p_lan() -> bool`, `set_p2p_lan(enabled: bool)`.

Включение раздачи или вкусов включает и локальную сеть: согласие было дано на неё. Выключение сети сохраняет прежний выбор, но останавливает и раздачу, и вкусы.

- [ ] **Step 1: тесты Rust:** `everything_is_off_by_default`, `an_old_consent_keeps_the_local_network`, `turning_the_network_off_stops_sharing_but_remembers_it`, `turning_sharing_on_turns_the_network_on`. **Тесты Go:** `TestNetworkHandler` (204, 400, значение дошло до узла).
- [ ] **Step 2:** `cargo test p2p_consent`, `go test ./api/`, ожидаются ошибки сборки.
- [ ] **Step 3:** реализовать; `push` вызывается при каждом подключении к событиям узла (там, где сейчас `push_sharing`), значит и после перезапуска узла.
- [ ] **Step 4:** обе команды проходят, `cargo clippy --all-targets -- -D warnings` чист. Коммит.

### Task 3: переключатель и проверка тишины

**Files:**
- Modify: `src/settings/DataSettings.ts`, `src/i18n/ru.ts`, `e2e/shim/tauri.ts`, `src/youtube/seeding-service.ts`, `README.md`
- Test: `src/settings/DataSettings.test.ts`, `scripts/e2e-node.sh`

**Interfaces:**
- Consumes: команды `get_p2p_lan`, `set_p2p_lan`.
- Produces: `#if-lan` на вкладке «Данные», над раздачей и вкусами.

Тексты: «Local network» / «Локальная сеть»; подсказка «Finds GOAMP on other computers in your network. They see that GOAMP is on here» / «Находит GOAMP на других компьютерах вашей сети. Им видно, что GOAMP здесь включён».

- [ ] **Step 1: тесты окна:** включение раздачи отмечает и `#if-lan`; выключение `#if-lan` снимает отметки раздачи и вкусов на экране; ошибка команды возвращает отметку и показывает слова.
- [ ] **Step 2: проверка тишины** в `scripts/e2e-node.sh`: запущенный узел с выключенной сетью 20 секунд держит только `127.0.0.1` (`ss -tulpnH` по PID); после `POST /network {"lan":true}` появляются другие адреса; после `{"lan":false}` их снова нет.
- [ ] **Step 3:** обе проверки сначала падают, затем реализовать, затем проходят. Полный набор: `pnpm lint`, `pnpm test`, `pnpm e2e`, `cargo test`, `go test ./...`. Коммит, PR.

---

**Изменено при работе, 2026-12-26.** Отдельной галочки «Локальная сеть» в PR A нет: без
раздачи и вкусов она ничего бы не давала. Сеть включена, пока включено хотя бы одно из
них (`p2p_consent::network`). Настройка `p2p_lan` и её галочка появляются в PR D вместе с
поиском по кнопке. Интерфейс узла вынесен в `sdk.Networked`, `SetNetwork` не принимает
контекст: сеть живёт дольше запроса.

## PR B. Интернет

### Task 4: узел в публичной сети

**Files:**
- Create: `goamp-node/sdk/node/internet.go`, `goamp-node/sdk/node/peers_file.go`
- Test: `goamp-node/sdk/node/internet_test.go`, `goamp-node/sdk/node/peers_file_test.go`
- Modify: `goamp-node/sdk/node/p2p_node.go`, `goamp-node/sdk/node/dht.go`, `goamp-node/sdk/node/switch.go`

**Interfaces:**
- Produces: поле `Internet bool` (`json:"internet"`) в `sdk.Network`; `Config.Entry []peer.AddrInfo` (точки входа, в тестах свои); `Config.PeersFile string`; `func savePeers(path string, ps []peer.AddrInfo) error`, `func loadPeers(path string) []peer.AddrInfo` (до 50 адресов).

Две таблицы: локальная с приставкой `/goamp/lan`, режим сервера; интернет со стандартной приставкой IPFS, режим клиента. Включена только сеть интернета: mDNS не запускается, частные адреса не объявляются. Настройки соединения из `cmd/p2p-probe` в ветке `feat/p2p-internet`: TCP и QUIC, `NATPortMap`, пробивание, два ретранслятора. Порт постоянный, записан рядом с ключом; занят, берётся свободный.

- [ ] **Step 1: тесты** на своих узлах в одном процессе: `TestInternetFindsThroughEntry` (два узла без mDNS находят друг друга через третий), `TestInternetOnlyHidesPrivateAddresses`, `TestLanOnlyNeverDialsEntry` (точка входа не получает ни одного соединения), `TestPeersFileSurvivesDamage`.
- [ ] **Step 2–4:** падают, реализовать, проходят с `-race`. Коммит.

### Task 5: согласие на интернет и ретранслятор

**Files:**
- Modify: `src-tauri/src/p2p_consent.rs`, `src/settings/DataSettings.ts`, `goamp-node/sdk/node/content_protocol.go`
- Test: рядом с каждым

**Interfaces:**
- Produces: настройки `p2p_internet`, `p2p_seed_scope` (`none|lan|all`); команды `get_p2p` и `set_p2p`, обе с `P2pChoice { lan, internet, seed }`. Значение «друзьям» появится в этапе 2. Вкусы через интернет не уходят до этапа 4: рассылка остаётся в локальной сети.

- [ ] **Step 1: тесты:** прежнее согласие на раздачу не раздаёт в интернет; передача через ретранслятор отклоняется с причиной `relay_only`; узел с `seed = lan` отвечает «нет такого» запросу с публичного адреса; вкусы не уходят соединению через интернет.
- [ ] **Step 2–4:** падают, реализовать, проходят. Окно согласия перечисляет то, что увидят другие: IP-адрес, постоянный номер узла, искомые песни. Коммит, PR.

**Изменено при работе, 2026-12-28.**

- Узел делится на две половины, у каждой свой порт: локальная сеть (`node.New`) и интернет
  (`node.NewInternet`). Кому можно отдавать, решает половина, а не адрес: роутер может
  подменить адрес чужого на домашний. Приставка `/goamp/lan` поэтому не нужна, и прежние
  версии остаются видны в локальной сети.
- Локальная половина не принимает и не звонит на адреса вне своей сети.
- Раздача: `POST /content/sharing` с `"internet":true`, без него только локальная сеть.
- Воспроизведение спрашивает только локальную сеть. Поиск в интернете появится в PR C.
- Согласия и галочки в PR B нет, плеер интернет не включает: без поиска она ничего бы не
  дала, а чужой файл до задач 6–8 играл бы без проверки. Команды `get_p2p`, `set_p2p` и
  окно согласия (задача 5) переходят в PR D.
- До слияния PR D нужно: полученное из локальной сети не раздавать в интернет (задача 10).

---

## PR C. Передача

### Task 6: описание файла и хранение

**Files:** Create `goamp-node/sdk/content/manifest.go`, `goamp-node/sdk/content/library.go` и тесты к ним.

**Interfaces:**
- Produces:
  - `type Manifest struct { V int; Artist, Title string; Duration float64; Format string; Size int64; Chunk int; Hashes [][]byte }`, `Chunk` равен 262144;
  - `func (m *Manifest) Bytes() []byte`, `func (m *Manifest) ID() string` (SHA-256 от `Bytes()`, hex), `func Parse(b []byte, id string) (*Manifest, error)`;
  - `type Library`: `Add(path string, m Manifest, keys []string) (id string, err error)`, `Remove(id string)`, `ByKey(key string) []string`, `Manifest(id string)`, `ReadChunk(id string, i int) ([]byte, error)`.

Файлы не копируются: хранится путь, размер и время изменения. Файл изменился, запись удаляется.

- [ ] **Step 1: тесты:** описание с чужим номером отвергается; размер не сходится с числом кусков, отвергается; изменённый файл больше не отдаётся; старый архив читается по прежним ключам.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит.

### Task 7: протокол `/goamp/content/2.0`

**Files:** Create `goamp-node/sdk/node/content2.go`, `content2_test.go`.

**Interfaces:**
- Consumes: `content.Library`, `content.Manifest`.
- Produces: `Lookup(ctx, key string) ([]Offer, error)`, где `Offer { Peer peer.ID; Manifest *content.Manifest }`; `Download(ctx, offers []Offer, dst string, progress func(done, total int64)) error`; `POST /content/lookup`, `POST /content/download`, `GET /content/download/{job}`, `DELETE /content/download/{job}`.

Кадр это 4 байта длины и JSON; запросы `{"op":"manifest","key":…}` и `{"op":"chunk","file":…,"i":…}`. Описание не больше 1 МБ. Готовые куски лежат в `<dst>.part` с битовой картой, на них продолжается докачка. Полученный файл в `Library` не попадает: дальше он раздаётся только по отдельному выбору.

Объявления: `func (n *P2PNode) AnnounceLibrary(ctx)` кладёт в таблицу ключи источника, имени и файла каждые 12 часов и при смене адреса. Только при раздаче «всем» и только когда есть адрес, по которому узел доступен.

- [ ] **Step 1: тесты:** обрыв на половине, затем докачка с другого участника (число полученных байтов не больше размера плюс один кусок); испорченный кусок берётся у другого, а участник больше не спрашивается; бесконечный ответ обрывается; четвёртая одновременная передача получает «занят»; скорость 5 Мбит/с выдержана с точностью 20%; без раздачи «всем» в таблице нет ни одного ключа; полученный файл не отдаётся третьему.
- [ ] **Step 2–4:** падают, реализовать, проходят с `-race`. Коммит.

### Task 8: проверка чужого файла отдельным процессом

**Files:** Create `src-tauri/src/audio_check.rs`; Modify `src-tauri/src/main.rs`.

**Interfaces:**
- Produces: `goamp --check-audio <путь>` печатает JSON `{ "duration": f64 }` или завершается с кодом 1; `pub async fn check(path: &Path, expected: f64) -> Result<(), String>`.

5 секунд и 256 МБ памяти (`setrlimit` на Unix, Job Object на Windows). Длительность расходится больше чем на 3 секунды или 2%, файл отвергается.

- [ ] **Step 1: тесты:** обычный файл проходит, текст с расширением `.webm` нет, зависший процесс убит за 5 секунд, неверная длительность отвергается.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит, PR.

**Изменено при работе, 2026-12-28 (задачи 6–8).**

- Протокол лежит в `transfer_protocol.go` и `transfer.go`. Вопросов три: `find` (ключ),
  `manifest` и `chunk` (номер файла). Узел предлагает `Share`, `Unshare`, `Lookup`,
  `Download` (`sdk.Exchange`), у API есть ещё `POST /content/share` и
  `DELETE /content/share/{file}`.
- Битовой карты нет: при докачке куски в `<файл>.part` сверяются с описанием заново.
- Место для отдачи занимает один ответ, а не всё соединение, и считается по адресу, а не по
  номеру узла: номер ничего не стоит. Всего 8 мест, по 2 на адрес. Из 5 Мбит/с на описания
  отведена восьмая часть.
- Занятый участник возвращается в очередь и пускает следующего. Если никого не осталось, один
  раз ищутся новые участники с тем же файлом.
- API узла требует токен, который приложение создаёт при запуске (`GOAMP_NODE_TOKEN`):
  иначе другая программа могла бы через узел читать и писать файлы.
- `--check-audio` печатает ещё и формат, длины может не быть. Ошибка «проверка не
  запустилась» отличается от «файл плохой»: в PR D за неё нельзя винить участника.
- Проверка уже работает для треков из локальной сети. На macOS процесс сам следит за своей
  памятью, системного предела там нет.
- Соседи в локальной сети иногда не соединялись: оба звонили одновременно. Теперь звонок
  повторяется.

---

## PR D. Поиск

### Task 9: ключ имени

**Files:** Modify `src-tauri/src/track_id.rs`; Create `src-tauri/src/name_key_vectors.json`.

**Interfaces:**
- Produces: `pub fn name_key(artist: &str, title: &str) -> Option<String>`, вид `name:v1:<sha256 hex>`.

Порядок приведения: NFKD без знаков ударения, нижний регистр, «ё» в «е», убрать `feat./ft.` с хвостом и скобки со словами official, video, audio, lyrics, remaster, visualizer, затем оставить только буквы и цифры через один пробел. Live, remix, cover и подобные **остаются**: это другая запись. Нет артиста или слов в названии, ключа нет.

- [ ] **Step 1: тест** `name_key_matches_the_vectors` по файлу с парами: 40 случаев, среди них кириллица, иероглифы, «???», пустой артист. Файл с векторами нельзя менять без новой версии ключа.
- [ ] **Step 2–4:** падает, реализовать, проходит. Коммит.

### Task 10: что именно раздаётся

**Files:** Create `src-tauri/src/p2p_shared.rs`, `src/p2p/SharedPanel.ts`; Modify меню трека, `src/settings/DataSettings.ts`.

**Interfaces:**
- Consumes: `name_key`, `content.Library` через `POST /content/share`, `DELETE /content/share/{file}`.
- Produces: таблица `p2p_shared(path, choice)`; команды `p2p_shared_list() -> Vec<Shared { path, artist, title, size }>`, `p2p_share_track(path, on: bool)`, `p2p_share_folders(paths: Vec<String>)`.

По умолчанию раздаётся скачанное, папки медиатеки нет, полученное из сети нет. Перед включением раздачи окно показывает число треков и список.

- [ ] **Step 1: тесты:** папка без отметки не попадает в список; «Не раздавать» сильнее отметки папки; полученное из сети в списке не появляется.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит.

### Task 11: «Поискать в сети»

**Files:** Create `src/p2p/network-search.ts`, `src-tauri/src/commands/p2p_search.rs`; Modify меню трека, `src/player/playback-errors.ts`, `src/playlists/PlaylistPanel.ts`.

**Interfaces:**
- Consumes: `name_key`, `/content/lookup`, `/content/download`, `audio_check::check`.
- Produces: `p2p_find(artist, title, duration, source_id) -> Vec<Offer { file, size, duration, peers, trusted }>`, `p2p_get(file) -> path`, событие `p2p-progress`.

- [ ] **Step 1: тесты:** без согласия кнопка предлагает включить сеть и ничего не ищет; размер показан до скачивания; «соединиться не удалось» и «ни у кого нет» это разные слова; «Не та песня» убирает файл и больше его не предлагает.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит.

### Task 12: перенос плейлистов из сети и сервисов сразу

**Files:** Modify `src/youtube/find-track.ts`, `src/youtube/external-import.ts`, `src/youtube/import-link.ts` и их тесты.

**Interfaces:**
- Consumes: `p2p_find`.
- Produces: `Found.source` получает `'network'`; итог «6 из сети, 14 с YouTube, 2 не найдены. Скачать 96 МБ из сети?».

- [ ] **Step 1: тесты:** сеть и сервисы спрашиваются одновременно; отказ от скачивания оставляет треки серыми; медленная сеть не держит перенос дольше 10 секунд на трек; «Найти недостающие» спрашивает и сеть; без согласия на сеть её не спрашивает никто.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит, PR.

### Task 13: «Искать и при воспроизведении»

**Files:** Modify `src-tauri/src/commands/youtube.rs` (`node_fetch`), `src-tauri/src/p2p_consent.rs`, `src/settings/DataSettings.ts`.

**Interfaces:**
- Produces: настройка `p2p_search_on_play`, выключена по умолчанию. `node_fetch` спрашивает сеть только с ней, а не при включённой раздаче, как сейчас.

- [ ] **Step 1: тесты:** с одной раздачей включение трека не шлёт узлу запроса; с переключателем играет тот источник, который ответил первым; текст согласия говорит, что участники увидят каждый включённый трек.
- [ ] **Step 2–4:** падают, реализовать, проходят. Коммит, PR.

## Приёмка этапа

- [ ] Трек, удалённый с YouTube, приходит с узла из другой сети.
- [ ] При всех выключенных переключателях перехват трафика за 10 минут не показывает ни одного соединения узла.
