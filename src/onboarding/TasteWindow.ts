/**
 * The first run, and the way back to it from Settings: the genres a user
 * likes, then artists that fit them, then what those artists have released
 * lately, and a card for each. The choice stays on this computer (taste.ts).
 *
 * The genre and artist screens are green whatever the skin; the releases and
 * the card follow the skin. The player steps aside while the window is open.
 */
import { openUrl } from '@tauri-apps/plugin-opener'
import { t, getLang } from '../i18n'
import { retroPanel, mountPanel, errorText, showLoadError, mobileStack } from '../webamp/retro-ui'
import { titleLetters } from '../webamp/skin-window'
import { escapeHtml as esc, wireEscape } from '../lib/ui-utils'
import { isMobile } from '../lib/platform'
import { hideAutoplayStatus, showStatus } from '../features/autoplay/autoplay-status'
import { loadCatalog } from './catalog'
import { BIG, buildCatalog, type Artist, type Catalog } from './catalog-model'
import { Feed, type Chunk } from './feed'
import { intro } from './intro'
import { HEIGHT, makeRoom, type Store } from './make-room'
import { CHECK, CROSS, PLAY, codeTexture, pic } from './pictures'
import { allReleases, releasesOf, type Release } from './releases'
import { loadTaste, saveTaste, tasteSeeds, type FollowedArtist } from './taste'
import { GREEN, TASTE_ID as ID, ensureTasteStyles } from './taste-styles'

/** What the screens can do with the player; each play rejects with a reason. */
export interface TasteActions {
  search(): void
  openFolder(): void
  /** Finds one song and plays it. */
  playSong(query: string): Promise<void>
  playArtist(name: string): Promise<void>
  /** Radio from these artists or genres. */
  radio(seeds: string[]): Promise<void>
  store?: Store
}
export interface TasteOptions {
  start?: 'genres' | 'releases'
  /** Falling code before the first screen. */
  intro?: boolean
  onClose?: () => void
}

type Lane = { ids: string[]; note?: string; more?: () => { ids: string[]; note?: string } | null }
/** The genres close to a picked one, under its row. Folds to one line without losing anything. */
interface Box { of: string; ids: string[]; brought: Map<string, string[]>; open: boolean }

const NEED = 3
const BATCH = 24 // divides by 3 and by 4 columns
const PICKED = '*' // the filter that shows only the picked artists

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'long' })
const releaseType = (type: string) => ({ Single: t('Single'), Album: t('Album'), EP: 'EP' })[type] ?? t('Other')
/** Takes from each list in turn, so a short list is not drowned by a long one. */
function weave(lists: string[][]): string[] {
  const out = new Set<string>()
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.add(l[i])
  return [...out]
}

let loading: Promise<Catalog> | null = null
const load = () => (loading ??= loadCatalog().then((c) => buildCatalog(c)).catch((e) => { loading = null; throw e }))
let closeOpen: (() => void) | null = null

const STEP = 'taste-step'

export const isTasteOpen = () => closeOpen !== null
export const closeTaste = () => closeOpen?.()

/** Opens the window, in place of the one already open. */
export async function openTaste(actions: TasteActions, opts: TasteOptions = {}): Promise<void> {
  closeOpen?.()
  hideAutoplayStatus()
  ensureTasteStyles()
  const ready = load()
  ready.catch(() => {})

  let closed = false
  let room = makeRoom(actions.store, null)
  closeOpen = () => { closed = true; closeOpen = null; room.undo?.() }
  await new Promise((r) => setTimeout(r, 40)) // Webamp draws its new place
  if (closed) return

  let stopIntro: (() => void) | null = null
  let offEscape = () => {}
  const close = () => {
    if (closed) return
    closed = true
    closeOpen = null
    stopIntro?.()
    window.removeEventListener('resize', onResize)
    offEscape()
    mobileStack.remove(STEP)
    panel.style.display = 'none' // hidden first: the phone's Back button counts open windows
    ;(panel.closest('[data-goamp-skin]') ?? panel).remove()
    room.undo?.()
    opts.onClose?.()
  }
  closeOpen = close
  const { panel, body } = retroPanel({
    id: ID, title: t('Welcome to GOAMP'), width: room.width, onClose: () => leave(), closeId: `${ID}-close`, closeLabel: t('Close welcome'), prefer: ['right', 'left'],
  })
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', t('Welcome to GOAMP'))
  panel.style.height = `${room.height ?? HEIGHT}px`
  const ink = getComputedStyle(panel).getPropertyValue('--skin-text').trim() || GREEN
  panel.style.setProperty('--code-green', codeTexture(GREEN, 5, '#c4ffc4'))
  panel.style.setProperty('--code', codeTexture(ink, 5)); panel.style.setProperty('--code-w', '160px')
  panel.style.setProperty('--code-big', codeTexture(ink, 7)); panel.style.setProperty('--code-big-w', '224px')
  let cols = 4
  const fitCols = () => {
    cols = room.width < 440 ? 3 : 4
    panel.style.setProperty('--cols', String(cols))
    panel.classList.toggle('is-narrow', cols === 3)
  }
  fitCols()

  body.innerHTML = `
  <svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="tw-lift" color-interpolation-filters="sRGB"><feComponentTransfer>${['R', 'G', 'B'].map((c) => `<feFunc${c} type="gamma" amplitude="1.25" exponent="0.72" offset="-0.05"/>`).join('')}</feComponentTransfer></filter></svg>
  <div class="tw-screen" data-s="genres" data-m="focus" tabindex="-1">
    <div class="tw-head">
      <h2 role="status" data-m="ghint">${t("What music do you like")}</h2>
      <input class="gr-input" type="text" data-a="gsearch" autocomplete="off" aria-label="${t("Search for a genre")}" placeholder="${t("Genre, in English or Russian")}">
    </div>
    <div class="tw-scroll" data-m="gscroll"><div class="tw-wait" data-m="wait">${t("Loading genres")}</div><div data-m="genres" role="group" aria-label="${t("Genres")}"></div></div>
    <div class="tw-tray" data-m="tray" hidden></div>
    <div class="tw-foot">
      <div class="tw-quiet"><button type="button" class="gr-link" data-a="song">${t("Find a song")}</button><button type="button" class="gr-link" data-a="folder">${isMobile() ? t("Open Files") : t("Open a folder")}</button></div>
      <div class="tw-acts"><button type="button" class="gr-btn" data-a="skip">${t("Skip")}</button><button type="button" class="gr-btn tw-main" data-a="artists" disabled>${t("Pick a genre")}</button></div>
    </div>
  </div>
  <div class="tw-screen" data-s="picker" inert>
    <div class="tw-head">
      <div class="tw-line"><h2 role="status" data-m="hint"></h2><button type="button" class="gr-btn gr-btn--sm" data-a="home">${t("Back to genres")}</button></div>
      <input class="gr-input" type="text" data-a="search" autocomplete="off" aria-label="${t("Search for an artist")}" placeholder="${t("Artist name")}">
      <div class="gr-chips tw-filters" role="group" aria-label="${t("Picked genres")}" data-m="filters"></div>
    </div>
    <div class="tw-scroll" data-m="scroll"><div data-w="wall" role="group" aria-label="${t("Artists")}"></div></div>
    <div class="tw-foot">
      <button type="button" class="gr-link tw-count" data-a="picked" aria-pressed="false" title="${t("Show only the picked ones")}"></button><div class="tw-minis" data-m="minis"></div>
      <div class="tw-acts"><button type="button" class="gr-btn" data-a="cancel"></button><button type="button" class="gr-btn tw-main" data-a="done"></button></div>
    </div>
  </div>
  <div class="tw-screen" data-s="releases" inert>
    <div class="tw-scroll tw-pad" data-m="releases"></div>
    <div class="tw-foot"><span class="tw-gap" role="status" data-m="played"></span>
      <button type="button" class="gr-btn" data-a="more">${t("Add artists")}</button>
      <button type="button" class="gr-btn tw-main" data-a="mix">${t("Radio from my artists")}</button></div>
  </div>
  <div class="tw-screen" data-s="card" inert>
    <div class="tw-scroll tw-pad" data-m="card"></div>
  </div>`

  const $ = <T extends HTMLElement = HTMLElement>(s: string) => body.querySelector<T>(s)!
  const m = (n: string) => $(`[data-m="${n}"]`)
  const search = $<HTMLInputElement>('[data-a="search"]')
  const gsearch = $<HTMLInputElement>('[data-a="gsearch"]')

  // A picture that does not load leaves the initials under it.
  body.addEventListener('error', (e) => { if (e.target instanceof HTMLImageElement) e.target.remove() }, true)

  // --- one window, sliding content ---
  const TITLES: Record<string, string> = { genres: t('Welcome to GOAMP'), picker: t('Your artists'), releases: t('New releases'), card: t('Artist') }
  const ORDER = ['genres', 'picker', 'releases', 'card']
  let now = 'genres'
  let cardFrom = 'releases'
  let pickerFrom = 'genres'
  const step = {
    id: STEP,
    close: () => {
      const at = now
      escape()
      // Only the search was cleared: there is still a step to go.
      if (!closed && now === at) mobileStack.push(step)
    },
  }
  function go(next: string): void {
    if (next === now) return
    const from = $(`[data-s="${now}"]`)
    const to = $(`[data-s="${next}"]`)
    const dir = ORDER.indexOf(next) > ORDER.indexOf(now) ? 1 : -1
    now = next
    from.inert = true
    to.inert = false
    // Back on a phone goes one step back, and closes from the first.
    mobileStack.remove(STEP)
    if (isMobile() && (next === 'picker' || next === 'card')) mobileStack.push(step)
    panel.querySelector('.gen-top-title')!.innerHTML = titleLetters(TITLES[next])
    panel.setAttribute('aria-label', TITLES[next])
    if (!calm()) {
      const o = { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      from.classList.add('is-moving')
      from.animate([{ transform: 'none' }, { transform: `translateX(${-100 * dir}%)` }], o).onfinish = () => from.classList.remove('is-moving')
      to.animate([{ transform: `translateX(${100 * dir}%)` }, { transform: 'none' }], o)
    }
    const first = next === 'picker' ? search : next === 'genres' ? gsearch : to.querySelector<HTMLElement>('button, input')
    first?.focus({ preventScroll: true })
  }
  /** Closes onboarding and says where to find it again. */
  const leave = () => {
    if (closed) return
    const onboarding = now === 'genres' || now === 'picker'
    close()
    // After the player is back in its place: the line stands under it.
    // On the first start the card about the menu comes instead.
    if (onboarding && !opts.intro) setTimeout(() => showStatus(t('You can come back to this in Settings')), 60)
  }

  const onResize = () => {
    clearTimeout(resizing)
    resizing = window.setTimeout(async () => {
      if (closed) return
      room = makeRoom(actions.store, panel.closest('[data-goamp-skin]'), room.home?.())
      await new Promise((r) => setTimeout(r, 40))
      if (closed) return
      const was = cols
      fitCols()
      if (isMobile()) { if (was !== cols) relayout(); return } // the window itself follows the screen
      panel.style.width = `${room.width}px`
      panel.style.height = `${room.height ?? HEIGHT}px`
      panel.style.display = 'none' // shown again, the window looks for a free spot
      await Promise.resolve()
      await Promise.resolve()
      panel.style.display = 'flex'
      if (was !== cols) relayout()
    }, 200)
  }
  let resizing = 0
  let relayout = () => {}
  window.addEventListener('resize', onResize)

  // Escape clears the search, then goes one step back; from the first step it skips.
  let escape = () => leave()
  offEscape = wireEscape(panel, () => escape())
  mountPanel(panel)
  panel.style.display = 'flex'

  const screen = $('[data-s="genres"]')
  if (opts.intro && !calm()) {
    screen.inert = true
    screen.classList.add('is-moving') // seen under the code as it runs off
    // A failed load ends the intro too: the reason is on the screen under it.
    stopIntro = intro(body, ready, () => { stopIntro = null; screen.classList.remove('is-moving'); screen.inert = now !== 'genres'; if (!closed) screen.focus({ preventScroll: true }) })
  } else screen.focus({ preventScroll: true })

  body.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.a
    if (a === 'skip') leave()
    else if (a === 'song') { close(); actions.search() }
    else if (a === 'folder') { close(); actions.openFolder() }
  })

  let cat: Catalog
  for (;;) {
    try { cat = await load(); break } catch (error) {
      if (closed) return
      await new Promise<void>((retry) => showLoadError(m('wait'), { what: t('Could not load the genres'), error, context: 'taste.load', retry }))
      m('wait').textContent = t('Loading genres')
    }
  }
  if (closed) return
  m('wait').remove()

  // --- what the user has picked, kept between openings ---
  const taste = loadTaste()
  const here = (list: (string | null)[]) => new Set(list.filter((x): x is string => x !== null))
  const genres = here(taste.genres.map((g) => cat.findGenre(g.id, g.en)))
  let saved = here(taste.followed.map((a) => cat.find(a.id, a.mbid))) // followed artists
  let picks = taste.picks.length ? here(taste.picks.map((id) => cat.find(id))) : new Set(saved) // marked on the wall, kept until saved
  // Chosen once and gone from the catalogue since: still chosen.
  const goneGenres = taste.genres.filter((g) => !cat.findGenre(g.id, g.en))
  let gone: FollowedArtist[] = taste.followed.filter((a) => !cat.find(a.id, a.mbid))
  const remember = () => saveTaste({
    genres: [...goneGenres, ...[...genres].map((id) => ({ id, en: cat.genres.get(id)!.en }))],
    picks: [...picks],
    followed: [...gone, ...[...saved].map((id) => { const a = cat.artists.get(id)!; return { id, mbid: a.mbid, name: a.name, names: a.alt } })],
  })
  const nameOf = (g: string) => cat.genres.get(g)!.name

  // --- genres ---
  const photoGenre = (g: string) => {
    const a = cat.faces.get(g)!
    return `<button type="button" class="tw-tile" data-g="${g}" tabindex="-1" aria-pressed="${genres.has(g)}" title="${esc(nameOf(g))}">${pic(a.photo, nameOf(g))}<span class="tw-mark">${CHECK}</span><span class="tw-name"><span>${esc(nameOf(g))}</span></span></button>`
  }
  const lineGenre = (g: string) => {
    const who = cat.listOf(g).slice(0, 3).map((id) => cat.artists.get(id)!.name).join(', ')
    return `<button type="button" class="tw-genre" data-g="${g}" tabindex="-1" aria-pressed="${genres.has(g)}" title="${esc(`${nameOf(g)}: ${who}`)}"><span class="tw-g">${esc(nameOf(g))}</span><span class="tw-who">${esc(who)}</span>${CHECK}</button>`
  }
  const chip = (g: string) => `<button type="button" class="gr-btn gr-btn--sm" data-g="${g}" tabindex="-1" aria-pressed="${genres.has(g)}">${esc(nameOf(g))}</button>`
  const boxes = new Map<string, Box>()
  const boxOf = (g: string): Box => {
    let n = boxes.get(g)
    if (!n) boxes.set(g, (n = { of: g, ids: cat.near(g).slice(0, 8), brought: new Map(), open: false }))
    return n
  }
  const boxHead = (n: Box) => {
    const k = n.ids.filter((x) => genres.has(x)).length
    return `<span class="tw-g">${esc(t('Close to {name}', { name: nameOf(n.of) }))}${k ? `, ${esc(t('picked: {n}', { n: k }))}` : ''}</span><span class="tw-fold">${n.open ? t('Fold') : t('Unfold')}</span>`
  }
  const nearHtml = (n: Box) => `<div class="tw-near${n.open ? '' : ' is-folded'}" data-of="${n.of}" role="group" aria-label="${esc(t('Close to {name}', { name: nameOf(n.of) }))}"><button type="button" class="tw-near-head" data-a="fold" tabindex="-1" aria-expanded="${n.open}">${boxHead(n)}</button>${n.open ? `${n.ids.map(chip).join('')}<button type="button" class="gr-link" data-a="wider" tabindex="-1">${t("More")}</button>` : ''}</div>`
  const isBig = (c: Chunk) => !gquery && c.ids[0] === cat.order[0]
  /** Every picked genre in the list has its box under its row, and only picked ones do. */
  const syncBoxes = (c: Chunk): void => {
    if (!c.on) return
    c.el.querySelectorAll<HTMLElement>('.tw-near').forEach((x) => { if (!genres.has(x.dataset.of!)) x.remove() })
    if (listed) return // the search already lists the close ones below
    const tiles = [...c.el.querySelectorAll<HTMLElement>('.tw-tile, .tw-genre')]
    const row = isBig(c) ? cols : 2
    c.ids.forEach((g, i) => {
      if (!genres.has(g) || !boxOf(g).ids.length || c.el.querySelector(`.tw-near[data-of="${g}"]`)) return
      let at: Element = tiles[Math.min(tiles.length - 1, i - (i % row) + row - 1)]
      while (at.nextElementSibling?.classList.contains('tw-near')) at = at.nextElementSibling
      at.insertAdjacentHTML('afterend', nearHtml(boxOf(g)))
    })
  }
  const drawBox = (n: Box): HTMLElement | null => {
    const was = m('genres').querySelector<HTMLElement>(`.tw-near[data-of="${n.of}"]`)
    if (!was) return null
    was.insertAdjacentHTML('afterend', nearHtml(n))
    const now = was.nextElementSibling as HTMLElement
    was.remove()
    return now
  }
  const openBox = (g: string): void => boxes.forEach((n) => { const o = n.of === g; if (n.open !== o) { n.open = o; drawBox(n) } })
  let gquery = ''
  let plan: { ids: string[]; note?: string }[] = []
  const genreHtml = (c: Chunk) => {
    const big = isBig(c)
    const tiles = c.ids.map(big ? photoGenre : lineGenre)
    return `${c.note ? `<div class="tw-divider">${esc(c.note)}</div>` : ''}<div class="${big ? 'tw-wall' : 'tw-rows'}">${tiles.join('')}</div>`
  }
  const gfeed = new Feed(m('gscroll'), m('genres'), () => plan.shift() ?? null, genreHtml, syncBoxes)
  let listed = false
  /** By popularity: photos, then lines, with a heading where the genres get rarer. */
  function wholeList(): typeof plan {
    const out: typeof plan = [{ ids: cat.order.slice(0, BIG) }]
    const tiers: [number, string | undefined][] = [[BIG, undefined], [100, t('Less known')], [300, t('Rare')], [600, t('Very rare')]]
    tiers.forEach(([from, note], t) => {
      const to = tiers[t + 1]?.[0] ?? cat.order.length
      for (let i = from; i < to; i += BATCH) out.push({ ids: cat.order.slice(i, Math.min(to, i + BATCH)), note: i === from ? note : undefined })
    })
    return out
  }
  function startGenres(): void {
    listed = false
    if (!gquery) plan = wholeList()
    else {
      const { sure, maybe } = cat.findGenres(gquery)
      const hits = sure.length ? sure : maybe
      const close = weave(hits.slice(0, 3).map((g) => cat.near(g).slice(0, 12))).filter((g) => !hits.includes(g)).slice(0, 12)
      plan = []
      if (!hits.length) plan.push({ ids: cat.order.slice(0, BATCH), note: t('Nothing for "{q}". The most popular genres', { q: gquery }) })
      else {
        for (let i = 0; i < hits.length; i += BATCH) plan.push({ ids: hits.slice(i, i + BATCH), note: !i && !sure.length ? t('No exact match. Close to "{q}"', { q: gquery }) : undefined })
        listed = hits.length <= 2 && close.length > 0
        if (close.length) plan.push({ ids: close, note: t('Close genres') })
      }
    }
    gfeed.reset()
  }
  const ghint = (text = '') => { m('ghint').textContent = text || (genres.size ? t('You can pick more') : t('What music do you like')) }

  function syncGenres(): void {
    m('genres').querySelectorAll<HTMLElement>('[data-g]').forEach((b) => b.setAttribute('aria-pressed', String(genres.has(b.dataset.g!))))
    m('genres').querySelectorAll<HTMLElement>('.tw-near').forEach((x) => { x.firstElementChild!.innerHTML = boxHead(boxOf(x.dataset.of!)) })
    const n = genres.size
    const tray = m('tray')
    tray.hidden = !n
    tray.innerHTML = `<span role="status">${t("Picked: {n}", { n })}</span><div class="gr-chips" role="group" aria-label="${t("Picked genres")}">${[...genres].reverse().map((g) =>
      `<button type="button" class="gr-btn gr-btn--sm" data-drop-genre="${g}" title="${esc(t("Remove: {name}", { name: nameOf(g) }))}" aria-label="${esc(t("Remove: {name}", { name: nameOf(g) }))}">${esc(nameOf(g))}${CROSS}</button>`).join('')}</div>`
    const next = $<HTMLButtonElement>('[data-a="artists"]')
    next.disabled = !n
    next.textContent = n ? t('To the artists') : t('Pick a genre')
    remember()
  }
  /** The next genres for the box: the closest to `g` first, then those close to them, as far as the catalogue goes. */
  const closest = (g: string, n: Box, count: number): string[] => {
    const out: string[] = []
    const take = (x: string) => { if (x !== n.of && !n.ids.includes(x) && !out.includes(x) && !genres.has(x)) out.push(x); return out.length >= count }
    if (!cat.near(g).some(take)) for (const x of cat.around(g)) if (take(x)) break
    return out
  }
  function moreGenres(b: HTMLElement): void {
    const n = boxOf(b.closest<HTMLElement>('.tw-near')!.dataset.of!)
    const add = closest(n.of, n, 12)
    n.brought.forEach((ids, k) => n.brought.set(k, ids.filter((x) => !add.includes(x)))) // asked for: no longer leaves with another genre
    n.ids.push(...add)
    b.insertAdjacentHTML('beforebegin', add.map(chip).join(''))
    if (add.length < 12) b.remove()
    else b.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  }
  function foldGenres(b: HTMLElement): void {
    const n = boxOf(b.closest<HTMLElement>('.tw-near')!.dataset.of!)
    const top = b.getBoundingClientRect().top
    openBox(n.open ? '' : n.of)
    const box = m('genres').querySelector<HTMLElement>(`.tw-near[data-of="${n.of}"]`)!
    m('gscroll').scrollTop += box.querySelector('button')!.getBoundingClientRect().top - top // the line stays under the pointer
    box.querySelector('button')!.focus({ preventScroll: true })
    gfeed.fill()
  }
  function toggleGenre(b: HTMLElement): void {
    const g = b.dataset.g!
    const c = gfeed.chunkOf(b)
    const strip = b.closest<HTMLElement>('.tw-near')
    const on = !genres.delete(g)
    if (on) genres.add(g)
    gfeed.hold(b, () => {
      if (strip) {
        // Inside the box of close genres: what is close to this one joins it once, and leaves
        // with it. What the user has picked meanwhile stays.
        const n = boxOf(strip.dataset.of!)
        if (!on) {
          const drop = (from: string): void => (n.brought.get(from) ?? []).forEach((x) => {
            if (genres.has(x) || !n.ids.includes(x)) return
            n.ids.splice(n.ids.indexOf(x), 1)
            strip.querySelector(`[data-g="${x}"]`)?.remove()
            drop(x)
          })
          drop(g)
          return
        }
        if (!n.brought.has(g)) {
          n.brought.set(g, closest(g, n, 3))
        }
        const add = n.brought.get(g)!.filter((x) => !n.ids.includes(x))
        n.ids.splice(n.ids.indexOf(g) + 1, 0, ...add)
        b.insertAdjacentHTML('afterend', add.map(chip).join('')) // next to the one that brought them
        return
      }
      if (on) { boxes.delete(g); boxOf(g); openBox(g); boxOf(g).open = true } else boxes.delete(g)
      gfeed.chunks.forEach(syncBoxes)
    })
    if (strip) gfeed.hold(b, () => gfeed.chunks.forEach(syncBoxes)) // its own line in the list, if it is there
    // The box opens under the row: bring it into view when it is below the edge.
    const box = on && !strip ? c.el.querySelector<HTMLElement>(`.tw-near[data-of="${g}"]`) : null
    box?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
    ghint()
    syncGenres()
  }

  // --- the wall of artists ---
  let filter = ''
  let query = ''
  let wallFor = '' // the genres the wall was built for
  let lanes: Lane[] = []
  let turn = 0
  let seen = new Set<string>()
  let faces = new Set<string | null>() // a band and its singer may share one photo: show it once
  const shared = (id: string) => faces.has(cat.artists.get(id)!.photo)
  let notes: string[] = []
  let rest = false

  const label = (a: Artist) => (a.hint ? `${a.name} (${a.hint})` : a.name)
  const tileHtml = (id: string, fresh = false) => {
    const a = cat.artists.get(id)!
    return `<button type="button" class="tw-tile${fresh ? ' is-new' : ''}" data-id="${id}" tabindex="-1" aria-pressed="${picks.has(id)}" title="${esc(label(a))}">${pic(a.photo, a.name)}<span class="tw-mark">${CHECK}</span><span class="tw-name"><span>${esc(label(a))}</span></span></button>`
  }

  /** A genre's artists, those who fit several picked genres first; then its close genres, three at a time. */
  function genreLane(g: string): Lane {
    const fits = (id: string) => cat.artists.get(id)!.genres.filter((x) => genres.has(x)).length
    const ids = cat.listOf(g).map((id, i) => ({ id, at: i * 0.35 ** Math.max(0, fits(id) - 1) })).sort((a, b) => a.at - b.at).map((x) => x.id)
    const others = cat.around(g)
    let first = true
    return {
      ids,
      more: () => {
        const group: string[] = []
        const lists: string[][] = []
        while (group.length < 3) {
          const n = others.next()
          if (n.done) break
          if (genres.has(n.value) && !filter) continue // it has a place of its own on the wall
          const l = cat.listNear(g, n.value).filter((id) => !seen.has(id))
          if (l.length) { group.push(n.value); lists.push(l) }
        }
        if (!group.length) return null
        const names = group.map(nameOf).join(', ')
        const note = first ? t('That is everyone in {name}. Close genres next: {names}', { name: nameOf(g), names }) : t('Next to {name}: {names}', { name: nameOf(g), names })
        first = false
        return { ids: weave(lists), note }
      },
    }
  }
  /** The next artist nobody has seen yet; lanes take turns. */
  function take(): string | null {
    for (;;) {
      if (!lanes.length) {
        if (rest) return null
        rest = true
        lanes = [{ ids: cat.byFame, note: t('Other artists') }]
      }
      turn %= lanes.length
      const lane = lanes[turn]
      let id: string | undefined
      while (lane.ids.length && (seen.has((id = lane.ids[0])) || (!query && filter !== PICKED && shared(id)))) { lane.ids = lane.ids.slice(1); id = undefined }
      if (id && lane.ids.length) {
        lane.ids = lane.ids.slice(1)
        seen.add(id)
        if (cat.artists.get(id)!.photo) faces.add(cat.artists.get(id)!.photo)
        if (lane.note) notes.push(lane.note)
        lane.note = undefined
        turn++
        return id
      }
      const next = lane.more?.()
      if (next) { lane.ids = next.ids; lane.note = next.note } else lanes.splice(turn, 1)
    }
  }
  let carry: string[] = []
  /** Whole rows; a note starts a new block, so there is no hole above it. */
  function nextArtists(): { ids: string[]; note?: string } | null {
    const ids = carry
    carry = []
    let note = notes.splice(0).join('\n') || undefined
    while (ids.length < BATCH) {
      const id = take()
      if (!id) break
      if (notes.length) {
        // A list of its own (a search, one genre) ends before the note, even in mid-row.
        const full = lanes.length > 1 ? ids.length - (ids.length % cols) : ids.length
        carry = [...ids.splice(full), id]
        if (ids.length) break
        ids.push(...carry)
        carry = []
        note = [note, ...notes.splice(0)].filter(Boolean).join('\n')
        continue
      }
      ids.push(id)
    }
    return ids.length ? { ids, note } : null
  }
  const wall = $('[data-w="wall"]')
  const feed = new Feed(m('scroll'), wall, nextArtists, (c) =>
    `${c.note ? c.note.split('\n').map((n) => `<div class="tw-divider">${esc(n)}</div>`).join('') : ''}<div class="tw-wall">${c.ids.map((id) => tileHtml(id)).join('')}</div>`)

  function drawFilters(): void {
    const list = [...genres]
    m('filters').innerHTML = (list.length > 1 ? [['', t('All')], ...list.map((g) => [g, nameOf(g)])] : list.map((g) => ['', nameOf(g)]))
      .map(([g, l]) => `<button type="button" class="gr-btn gr-btn--sm" data-filter="${g}" aria-pressed="${filter === g}">${esc(l)}</button>`).join('')
  }
  function setFilter(g: string): void {
    filter = g
    drawFilters()
    $('[data-a="picked"]').setAttribute('aria-pressed', String(g === PICKED))
  }
  function startFeed(): void {
    seen = new Set(); faces = new Set(); notes = []; carry = []; turn = 0; rest = false; lastPick = null
    wallFor = [...genres].join()
    const all = () => [...genres].map(genreLane)
    if (query) {
      const { sure, maybe, exact, word } = cat.findArtists(query)
      const found = sure.length ? sure : maybe
      const steps: { ids: string[]; note?: string }[] = found.length
        ? [{ ids: weave(found.slice(0, exact ? 1 : 4).map((id) => cat.similar(id, exact ? 24 : 12, (o) => found.includes(o)))), note: t('Similar artists') }]
        : []
      lanes = [{ ids: found.length ? found : weave(all().map((l) => l.ids)), more: () => steps.shift() ?? null,
        note: sure.length ? (word ? undefined : t('Names like "{q}"', { q: query })) : found.length ? t('No exact name. Close to "{q}"', { q: query }) : t('Nobody for "{q}". Artists of your genres', { q: query }) }]
    } else if (filter === PICKED) {
      const steps = [{ ids: weave([...picks].map((id) => cat.similar(id, 12, (o) => picks.has(o)))), note: t('Similar to your choice') }]
      lanes = [{ ids: [...picks], more: () => steps.shift() ?? null }]
    } else lanes = filter ? [genreLane(filter)] : all()
    feed.reset()
    hint('')
  }

  let lastPick: HTMLElement | null = null // the tile the line above talks about
  m('scroll').addEventListener('scroll', () => {
    if (!lastPick) return
    const tile = lastPick.getBoundingClientRect()
    const view = m('scroll').getBoundingClientRect()
    if (!lastPick.isConnected || tile.bottom < view.top || tile.top > view.bottom) { lastPick = null; hint('') }
  }, { passive: true })

  /** How many came in beside the tile; -1 when the closest are on screen already. */
  function insertSimilar(tile: HTMLElement): number {
    const c = feed.chunkOf(tile)
    const bottom = m('scroll').getBoundingClientRect().bottom
    // Whoever is above or on screen stays put; those further down may move up here.
    const later = new Set(feed.chunks.slice(feed.chunks.indexOf(c)).flatMap((x) => (x.on
      ? [...x.el.querySelectorAll<HTMLElement>('.tw-tile')].filter((t) => t.getBoundingClientRect().top >= bottom).map((t) => t.dataset.id!) : x.ids)))
    const shown = new Set(feed.chunks.flatMap((x) => x.ids))
    if (query) {
      const [first] = cat.similar(tile.dataset.id!, 1, (o) => picks.has(o))
      if (shown.has(first) && !later.has(first)) return -1
    }
    const ids = cat.similar(tile.dataset.id!, cols - (c.ids.length % cols), (o) => picks.has(o) || (shown.has(o) ? !later.has(o) : shared(o)))
    for (const id of ids) {
      seen.add(id)
      if (!shown.has(id)) continue
      // Its old place goes to the next artist in turn, so the rows stay whole.
      const from = feed.chunks.find((x) => x.ids.includes(id))!
      const next = take()
      const old = from.el.querySelector(`[data-id="${id}"]`)
      if (next) { from.ids[from.ids.indexOf(id)] = next; if (old) old.outerHTML = tileHtml(next) }
      else { from.ids.splice(from.ids.indexOf(id), 1); old?.remove() }
    }
    c.ids.splice(c.ids.indexOf(tile.dataset.id!) + 1, 0, ...ids)
    tile.insertAdjacentHTML('afterend', ids.map((id) => tileHtml(id, true)).join(''))
    return ids.length
  }

  /** The line over the wall: what to do, or what has just changed. */
  function hint(text: string): void {
    m('hint').textContent = text || (pickerFrom === 'releases' ? t('Add or remove artists') : picks.size < NEED && !saved.size ? t('Pick at least three artists') : t('You can pick more'))
  }

  function sync(): void {
    wall.querySelectorAll<HTMLElement>('.tw-tile').forEach((t) => t.setAttribute('aria-pressed', String(picks.has(t.dataset.id!))))
    const n = picks.size
    const count = $<HTMLButtonElement>('[data-a="picked"]')
    count.textContent = t('Picked: {n}', { n })
    count.disabled = !n && filter !== PICKED
    const show = [...picks].slice(-3)
    m('minis').innerHTML = show.map((id) => {
      const a = cat.artists.get(id)!
      return `<button type="button" class="tw-mini" data-drop="${id}" title="${esc(t("Remove: {name}", { name: a.name }))}" aria-label="${esc(t("Remove: {name}", { name: a.name }))}">${pic(a.photo, a.name, true)}<span class="tw-mini-x">${CROSS}</span></button>`
    }).join('') + '<span class="tw-mini" aria-hidden="true"></span>'.repeat(3 - show.length)
    $('[data-a="cancel"]').textContent = pickerFrom === 'releases' ? t('Cancel') : t('Skip')
    const done = $<HTMLButtonElement>('[data-a="done"]')
    done.disabled = n < NEED && !saved.size
    done.textContent = pickerFrom === 'releases' ? t('Save') : done.disabled ? t('Pick {n} more', { n: NEED - n }) : t('Done')
    remember()
  }

  function toggle(tile: HTMLElement): void {
    const id = tile.dataset.id!
    if (picks.delete(id)) hint('')
    else {
      picks.add(id)
      const near = insertSimilar(tile)
      lastPick = tile
      hint(near < 0 ? t('Similar to {name} are below', { name: cat.artists.get(id)!.name }) : near ? t('Similar to {name} are next to it', { name: cat.artists.get(id)!.name }) : '')
    }
    sync()
  }
  /** The wall for the genres picked now; the same genres keep the wall and its place. */
  function showWall(from: 'genres' | 'releases'): void {
    pickerFrom = from
    if (wallFor !== [...genres].join() || filter === PICKED || query) {
      search.value = query = ''
      setFilter('')
      startFeed()
    } else hint('')
    sync()
    go('picker')
  }

  // --- releases and card ---
  let shown: { artist: string; title: string }[] = [] // what the "Listen" buttons on the screen play
  const relHtml = (r: Release, withArtist: boolean) => {
    const id = r.artists.map((x) => cat.byMbid.get(x)).find((x) => x && (!withArtist || saved.has(x)))
    const a = id ? cat.artists.get(id)! : null
    const name = a?.name ?? gone.find((x) => r.artists.includes(x.mbid))?.name ?? ''
    shown.push({ artist: name, title: r.title })
    return `<div class="tw-rel">${pic(r.cover, r.title, false, a?.photo ?? '')}<div class="tw-rel-text">
      <span class="tw-rel-title" title="${esc(r.title)}">${esc(r.title)}</span>
      ${withArtist ? (a ? `<button type="button" class="gr-link" data-card="${a.id}">${esc(name)}</button>` : `<span>${esc(name)}</span>`) : ''}
      <span>${releaseType(r.type)}, ${day(r.date)}</span></div>
      <button type="button" class="gr-btn" data-play="${shown.length - 1}" aria-label="${esc(t('Listen: {name}', { name: `${name}, ${r.title}` }))}">${PLAY}${t('Listen')}</button></div>`
  }
  const cardTile = (id: string) => {
    const a = cat.artists.get(id)!
    return `<button type="button" class="tw-tile" data-card="${id}" title="${esc(a.name)}">${pic(a.photo, a.name)}<span class="tw-name"><span>${esc(a.name)}</span></span></button>`
  }
  /** Fills `box` when the releases arrive, unless the screen shows something else by then. */
  function fillReleases(box: HTMLElement, get: () => Promise<Release[]>, withArtist: boolean, none: string): void {
    box.textContent = t('Loading')
    get().then((list) => {
      if (box.isConnected) box.innerHTML = list.length ? list.slice(0, 60).map((r) => relHtml(r, withArtist)).join('') : `<div class="tw-empty"><span>${none}</span></div>`
    }, (error) => {
      if (box.isConnected) showLoadError(box, { what: t('Could not load the new releases'), error, context: 'taste.releases', retry: () => fillReleases(box, get, withArtist, none) })
    })
  }

  function drawReleases(): void {
    shown = []
    const box = m('releases')
    const total = saved.size + gone.length
    if (!total) {
      box.innerHTML = `<h2>${t('New releases of your artists')}</h2><div class="tw-empty"><span>${t('You do not follow anyone yet. Pick some artists, and their new albums and singles will be here')}</span><button type="button" class="gr-btn" data-a="more">${t('Choose artists')}</button></div>`
    } else {
      box.innerHTML = `<h2 style="padding-bottom:8px">${t('New in the last month')}</h2><div data-m="fresh"></div>
        <h3 class="tw-sub">${t('Artists you follow: {n}', { n: total })}</h3><div class="tw-wall">${[...saved].map(cardTile).join('')}</div>${
        gone.length ? `<div class="gr-chips" style="padding-top:8px">${gone.map((a) => `<button type="button" class="gr-btn gr-btn--sm" data-gone="${esc(a.mbid)}" title="${t('Unfollow')}" aria-label="${t('Unfollow')}: ${esc(a.name)}">${esc(a.name)} ×</button>`).join('')}</div>` : ''}`
      const mbids = [...gone.map((a) => a.mbid), ...[...saved].map((id) => cat.artists.get(id)!.mbid)]
      fillReleases(m('fresh'), () => releasesOf(mbids), true, t('Your artists have released nothing in the last month. When they do, it will be here'))
    }
    $('[data-s="releases"] .tw-foot').style.display = total ? '' : 'none'
    m('played').textContent = ''
  }

  function drawCard(id: string): void {
    const a = cat.artists.get(id)!
    const on = saved.has(id)
    shown = []
    m('card').innerHTML = `<div class="tw-line" style="padding-bottom:8px"><span class="tw-gap"></span><button type="button" class="gr-btn gr-btn--sm" data-a="back">${t('Back')}</button></div><div class="tw-card">${pic(a.photo, a.name, true)}<div class="tw-card-side">
        <h2 class="tw-card-name">${esc(a.name)}</h2><span>${esc(a.genres.slice(0, 6).map(nameOf).join(', '))}</span><span class="tw-gap" role="status" data-m="cardmsg"></span>
        <button type="button" class="gr-btn" data-a="playartist" data-id="${id}">${PLAY}${t('Listen')}</button>
        <button type="button" class="gr-btn" data-a="follow" data-id="${id}">${on ? t('Unfollow') : t('Follow')}</button>
      </div></div>
      ${a.file ? `<div class="tw-credit">${t('Photo')}: <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(a.file.replace(/ /g, '_'))}">Wikimedia Commons</a>, ${esc(a.file)}</div>` : ''}
      <div class="tw-credit">${t('Data')}: MusicBrainz, ListenBrainz, Wikidata</div>
      <h3 class="tw-sub">${t('New releases')}</h3><div data-m="cardfresh"></div>
      <h3 class="tw-sub">${t('Similar artists')}</h3><div class="tw-wall">${cat.similar(id, cols * 2, () => false).map(cardTile).join('')}</div>`
    m('card').scrollTop = 0
    m('cardmsg').textContent = on ? t('You follow this artist') : ''
    fillReleases(m('cardfresh'), async () => (await allReleases()).filter((r) => r.artists.includes(a.mbid)), false, t('Nothing in the last month'))
  }
  const leaveCard = () => {
    if (cardFrom === 'releases') drawReleases()
    go(cardFrom)
  }
  /** Back to the releases without saving. */
  const cancel = () => { picks = new Set(saved); remember(); drawReleases(); go('releases') }
  /** Runs a play action and tells how it went on the line `at`. */
  const play = async (at: string, start: () => Promise<void>, done = t('Playing')) => {
    say(at, t('Finding tracks'))
    try { await start(); if (!closed) say(at, done) } catch (e) { if (!closed) say(at, errorText(e)) }
  }

  // --- clicks ---
  const say = (n: string, text: string) => { m(n).textContent = text }
  const clearSearch = () => { search.value = query = ''; startFeed(); search.focus() }
  const clearGenres = () => { gsearch.value = gquery = ''; startGenres(); gsearch.focus() }
  body.addEventListener('click', (e) => {
    const link = (e.target as HTMLElement).closest('a')
    if (link) { e.preventDefault(); openUrl(link.href).catch((err) => say('cardmsg', errorText(err))); return } // in the browser, not in the player
    const b = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!b) return
    const d = b.dataset
    if (d.a === 'fold') return foldGenres(b)
    if (d.a === 'wider') return moreGenres(b)
    if (d.g) toggleGenre(b)
    else if (d.dropGenre) {
      const g = d.dropGenre
      const shown = m('genres').querySelector<HTMLElement>(`:not(.tw-near) > [data-g="${g}"]`)
      if (shown) toggleGenre(shown)
      else { genres.delete(g); boxes.delete(g); gfeed.chunks.forEach(syncBoxes); syncGenres() }
      ghint(t('{name}: no longer picked', { name: nameOf(g) }))
      ;(m('tray').querySelector<HTMLElement>('button') ?? gsearch).focus({ preventScroll: true })
    } else if (d.gone) {
      gone = gone.filter((a) => a.mbid !== d.gone)
      remember()
      drawReleases()
    } else if (d.card) {
      if (now !== 'card') cardFrom = now
      drawCard(d.card)
      go('card')
    } else if (d.play) {
      const r = shown[Number(d.play)]
      void play(now === 'card' ? 'cardmsg' : 'played', () => actions.playSong(`${r.artist} ${r.title}`))
    } else if (d.filter !== undefined) {
      setFilter(d.filter)
      search.value = query = ''
      startFeed()
      m('filters').querySelector<HTMLElement>(`[data-filter="${d.filter}"]`)?.focus({ preventScroll: true })
    } else if (d.drop) {
      picks.delete(d.drop)
      hint(t('{name}: no longer picked', { name: cat.artists.get(d.drop)!.name }))
      sync()
      ;(m('minis').querySelector<HTMLElement>('button') ?? search).focus({ preventScroll: true })
    } else if (d.a === 'follow') {
      const id = d.id!
      if (!saved.delete(id)) saved.add(id)
      picks = new Set(saved)
      remember()
      b.textContent = saved.has(id) ? t('Unfollow') : t('Follow')
      say('cardmsg', saved.has(id) ? t('You follow this artist') : t('Unfollowed'))
    } else if (d.a === 'playartist') void play('cardmsg', () => actions.playArtist(cat.artists.get(d.id!)!.name))
    else if (d.id) toggle(b)
    else {
      const act: Record<string, () => void> = {
        artists: () => showWall('genres'),
        home: () => go('genres'),
        more: () => { picks = new Set(saved); showWall('releases') },
        picked: () => { search.value = query = ''; setFilter(filter === PICKED ? '' : PICKED); startFeed(); sync() },
        cancel: () => (pickerFrom === 'releases' ? cancel() : leave()),
        done: () => { saved = new Set(picks); remember(); drawReleases(); m('releases').scrollTop = 0; go('releases') },
        back: leaveCard,
        mix: () => void play('played', () => actions.radio(tasteSeeds()), t('Playing. Mark what you like: the radio learns from it')),
      }
      if (d.a) act[d.a]?.()
    }
  })
  let wait = 0
  const typed = (input: HTMLInputElement, run: (q: string) => void) => {
    input.addEventListener('focus', () => input.select()) // the next name replaces the last one
    input.addEventListener('input', () => { clearTimeout(wait); wait = window.setTimeout(() => run(input.value.trim()), 120) })
  }
  typed(search, (q) => { query = q; if (q) setFilter(''); startFeed() })
  typed(gsearch, (q) => { gquery = q; startGenres(); ghint() })

  escape = () => {
    if (now === 'card') leaveCard()
    else if (now === 'picker') query ? clearSearch() : pickerFrom === 'releases' ? cancel() : go('genres')
    else if (now === 'genres' && gquery) clearGenres()
    else leave()
  }
  relayout = () => { startGenres(); if (wallFor) startFeed(); if (now === 'releases') drawReleases() }
  startGenres()
  ghint()
  syncGenres()
  if (opts.start === 'releases') { drawReleases(); go('releases') }
  setTimeout(() => cat.index(), 3000) // names for the search, before anyone types
}
