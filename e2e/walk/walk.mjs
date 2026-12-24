// Walks GOAMP the way a new user would and writes down what they would see.
// Not a test: nothing here passes or fails. It leaves screenshots and a report
// for whoever reviews the product (see docs/agents/walkthrough.md).
//
//   node e2e/walk/walk.mjs            both languages
//   node e2e/walk/walk.mjs --lang ru  one language
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const PORT = 5198
const URL_ = `http://localhost:${PORT}/`
const OUT = 'e2e/artifacts/walk'
const only = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : null
const LANGS = only ? [only] : ['en', 'ru']

// The whole-queue answer of a returning user.
const row = (id, title) => ({
  id, title, artist: 'Band', duration: 10, source: 'local', source_id: '/fixtures/sample.wav',
  position: 0, album: '', original_title: '', original_artist: '', cover: '', genre: '',
})
// What the backend really says when things go wrong.
const FAILURES = {
  'search-bot-check': 'yt-dlp error: ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser',
  'search-offline': 'yt-dlp error: ERROR: unable to download API page: Failed to resolve host (getaddrinfo failed)',
  'search-ytdlp-missing': 'Failed to run yt-dlp (/opt/yt-dlp): No such file or directory (os error 2)',
  'search-too-many': 'yt-dlp error: HTTP Error 429: Too Many Requests',
}

/** Runs in the page: what is on screen and what looks wrong about it. */
function inspect() {
  const shown = (e) => e.offsetWidth > 0 && e.offsetHeight > 0 && getComputedStyle(e).visibility !== 'hidden'
  const windows = [...document.querySelectorAll('.goamp-skin-window, #main-window, #playlist-window, #equalizer-window, #goamp-context-menu')].filter(shown)
  const problems = []
  const boxes = windows.map((w) => ({ name: w.id || w.querySelector('.gen-top-title')?.getAttribute('aria-label') || w.className, r: w.getBoundingClientRect(), menu: w.id === 'goamp-context-menu' }))
  for (const { name, r } of boxes) {
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
      problems.push(`off screen: ${name} (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)})`)
    }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]
    if (a.menu || b.menu) continue
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left)
    const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
    if (w > 4 && h > 4) problems.push(`overlap: ${a.name} and ${b.name} (${Math.round(w)}x${Math.round(h)})`)
  }
  for (const w of windows) for (const e of w.querySelectorAll('button, .gr-hint, .gr-msg, .gr-row-title, .gr-tab, label')) {
    if (shown(e) && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible') {
      problems.push(`cut off: "${e.textContent.trim().slice(0, 50)}"`)
    }
  }
  // Text nodes of GOAMP's own windows (Webamp draws its own in the skin's English).
  const texts = new Set()
  for (const root of document.querySelectorAll('.goamp-skin-window, #goamp-context-menu, #goamp-autoplay-status, .gr-lcd')) {
    if (!shown(root)) continue
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const n = walk.currentNode
      if (n.parentElement && shown(n.parentElement) && !['STYLE', 'SCRIPT'].includes(n.parentElement.tagName)) {
        const s = n.textContent.replace(/\s+/g, ' ').trim()
        if (s) texts.add(s)
      }
    }
    for (const e of root.querySelectorAll('[placeholder], [title], [aria-label]')) {
      for (const a of ['placeholder', 'title', 'aria-label']) if (shown(e) && e.getAttribute(a)) texts.add(e.getAttribute(a).trim())
    }
  }
  return { problems, texts: [...texts] }
}

async function walk(browser, lang) {
  const dir = `${OUT}/${lang}`
  mkdirSync(dir, { recursive: true })
  const steps = []
  let page, log

  async function start(setup = {}) {
    await page?.context().close()
    const context = await browser.newContext({ locale: lang === 'ru' ? 'ru-RU' : 'en-US', viewport: { width: 1280, height: 800 } })
    page = await context.newPage()
    log = []
    page.on('pageerror', (e) => log.push(`page error: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') log.push(`console: ${m.text().slice(0, 200)}`) })
    page.on('dialog', (d) => { log.push(`dialog: ${d.message()}`); void d.dismiss() })
    await page.route('**/*', (r) => (/^(http:\/\/localhost|data:|blob:)/.test(r.request().url()) ? r.continue() : r.abort()))
    await page.addInitScript((s) => {
      window.__E2E_OVERRIDES__ = s.overrides ?? {}
      window.__E2E_FAIL__ = s.fail ?? {}
      for (const [k, v] of Object.entries(s.storage ?? {})) localStorage.setItem(k, v)
    }, setup)
    await page.goto(URL_, { waitUntil: 'commit', timeout: 90_000 })
    await page.locator('#main-window').waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1200)
  }

  async function look(name, act) {
    log.length = 0
    const before = await page.evaluate(() => window.__E2E_REJECTIONS__.length)
    let broke = null
    try { await act?.() } catch (e) { broke = String(e.message).split('\n')[0] }
    await page.waitForTimeout(700)
    const file = `${String(steps.length + 1).padStart(2, '0')}-${name}.png`
    await page.screenshot({ path: `${dir}/${file}` })
    const seen = await page.evaluate(inspect)
    const refused = await page.evaluate((n) => window.__E2E_REJECTIONS__.slice(n).map((r) => r.command), before)
    steps.push({ name, file, ...seen, log: [...new Set(log)], refused: [...new Set(refused)], broke })
  }
  const key = (k) => page.keyboard.press(k)
  const closeAll = async () => { for (const x of await page.locator('.goamp-skin-window [class*=close]:visible').all()) await x.click({ timeout: 1500 }).catch(() => {}) }

  // 1. First start: nothing saved, nothing playing.
  await start()
  await look('first-start')
  await look('menu', () => page.locator('#main-window #option').click())
  await key('Escape')
  await closeAll()
  await look('welcome-closed')
  for (const [name, keys] of [
    ['search', 'Control+KeyY'], ['radio', 'Control+KeyI'], ['playlists', 'Control+KeyP'], ['library', 'Control+KeyB'],
    ['recommendations', 'Control+KeyE'], ['genres', 'Control+KeyG'], ['lyrics-nothing-playing', 'Control+KeyL'], ['skins', 'Control+KeyS'],
    ['settings-interface', 'Control+Comma'], ['settings-sound', 'Control+KeyD'], ['settings-scrobbling', 'Control+Shift+KeyL'],
    ['settings-youtube', 'Control+Shift+KeyY'], ['experiments', 'Control+Shift+Backquote'],
  ]) {
    await look(name, () => key(keys))
    await closeAll()
  }
  const menuItem = async (n) => { await page.locator('#main-window #option').click(); await page.locator('#goamp-context-menu [role=menuitem], #goamp-context-menu > div').filter({ hasText: n }).first().click() }
  await look('sleep-timer', () => menuItem(lang === 'ru' ? /таймер сна/i : /sleep timer/i))
  await closeAll()

  // 2. First music.
  await look('folder-playing', () => key('Control+KeyO'))
  await look('menu-playing', () => page.locator('#main-window #option').click())
  await key('Escape')
  await look('lyrics-playing', () => key('Control+KeyL'))
  await closeAll()
  await look('several-windows', async () => { await key('Control+KeyY'); await key('Control+KeyP'); await key('Control+KeyI') })
  await closeAll()

  // 3. Coming back.
  await start({ overrides: { load_session: [row('1', 'First'), row('2', 'Second')] }, storage: { 'goamp:session-index': '1' } })
  await look('second-start')
  await look('play-after-restart', () => page.locator('#main-window #play').click())

  // 4. When it goes wrong.
  for (const [name, message] of Object.entries(FAILURES)) {
    await start({ fail: { search_youtube: message } })
    await look(name, async () => {
      await key('Control+KeyY')
      await page.keyboard.type('some song')
      await key('Enter')
    })
  }
  await start({ fail: { scan_directory: 'Permission denied (os error 13)' } })
  await look('folder-denied', () => key('Control+KeyO'))
  await start({ overrides: { scan_directory: [] } })
  await look('folder-empty', () => key('Control+KeyO'))

  // 5. Leaving.
  await look('player-close', () => page.locator('#main-window #close').click({ force: true }))
  const sent = await page.evaluate(() => window.__E2E_CALLS__.map((c) => c.command).filter((c) => c.startsWith('window:')))
  steps.at(-1).log.push(`sent to the window: ${sent.join(', ') || 'nothing'}`)
  await page.context().close()
  return steps
}

/** Six steps to a picture, so a whole run can be looked at in a few reads. */
async function sheets(browser, lang, steps) {
  const page = await browser.newPage({ viewport: { width: 1940, height: 900 } })
  for (let i = 0; i < steps.length; i += 6) {
    const cells = steps.slice(i, i + 6).map(({ file }) => {
      const png = readFileSync(`${OUT}/${lang}/${file}`).toString('base64')
      return `<figure><figcaption>${file}</figcaption><img src="data:image/png;base64,${png}"></figure>`
    })
    await page.setContent(`<style>body{margin:0;display:flex;flex-wrap:wrap;gap:4px;background:#fff}
      figure{margin:0;width:640px;font:14px sans-serif}img{width:640px;background:#777}</style>${cells.join('')}`)
    await page.screenshot({ path: `${OUT}/${lang}-sheet-${i / 6 + 1}.png` })
  }
  await page.close()
}

/** Texts of the Russian run that are also in the English one, letters only. */
function untranslated(ru, en) {
  const english = new Set(en.flatMap((s) => s.texts))
  return [...new Set(ru.flatMap((s) => s.texts))].filter((t) => /[a-z]{3}/.test(t) && !/[а-яё]/i.test(t) && english.has(t))
}

mkdirSync(OUT, { recursive: true })
const server = spawn('node_modules/.bin/vite', ['--config', 'vite.e2e.config.ts', '--port', String(PORT)], { stdio: 'ignore' })
try {
  for (let i = 0; ; i++) {
    if (await fetch(URL_).then((r) => r.ok, () => false)) break
    if (i > 100) throw new Error('vite did not start')
    await new Promise((r) => setTimeout(r, 200))
  }
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
  // Vite bundles the dependencies on the first visit; do that once, before the walk.
  const warm = await browser.newPage()
  await warm.goto(URL_, { waitUntil: 'commit', timeout: 90_000 })
  await warm.locator('#main-window').waitFor({ timeout: 90_000 })
  await warm.close()
  console.log(`warmed up in ${Math.round(performance.now() / 1000)} s`)
  const runs = Object.fromEntries(await Promise.all(LANGS.map(async (l) => [l, await walk(browser, l)])))
  await Promise.all(Object.entries(runs).map(([l, steps]) => sheets(browser, l, steps)))
  await browser.close()

  const lines = ['# Walk report', '', 'Look at every screenshot; the notes below only catch what a script can.', '']
  if (runs.ru && runs.en) {
    lines.push('## The same text in both languages', '', 'Names, genres and formats belong here. Sentences do not.', '')
    lines.push(...untranslated(runs.ru, runs.en).map((t) => `- ${t}`), '')
  }
  for (const [lang, steps] of Object.entries(runs)) {
    lines.push(`## ${lang}`, '')
    for (const s of steps) {
      const notes = [
        ...(s.broke ? [`could not do the step: ${s.broke}`] : []), ...s.problems, ...s.log,
        ...(s.refused.length ? [`not in the browser build: ${s.refused.join(', ')}`] : []),
      ]
      lines.push(`- [${s.name}](${lang}/${s.file})`, ...notes.map((n) => `  - ${n}`))
    }
    lines.push('')
  }
  writeFileSync(`${OUT}/report.md`, lines.join('\n'))
  writeFileSync(`${OUT}/texts.json`, JSON.stringify(Object.fromEntries(Object.entries(runs).map(([l, st]) => [l, Object.fromEntries(st.map((s) => [s.name, s.texts]))])), null, 1))
  console.log(`${OUT}/report.md`)
} finally {
  server.kill()
}
