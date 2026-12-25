// Requests to the open services the catalogue is made from. Every answer is
// kept in the cache folder, so a run that was cut short goes on where it stopped.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export const CACHE = process.env.CATALOG_CACHE ?? '.catalog-cache'
const AGENT = 'GOAMP-catalog/1.0 ( https://github.com/moffaty/goamp )'
mkdirSync(CACHE, { recursive: true })

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const file = (name) => `${CACHE}/${name}.json`
export const has = (name) => existsSync(file(name))
export const read = (name, missing) => (has(name) ? JSON.parse(readFileSync(file(name), 'utf8')) : missing)
/** Written whole or not at all: a run may be stopped at any moment. */
export function write(name, value) {
  writeFileSync(`${file(name)}.part`, JSON.stringify(value))
  renameSync(`${file(name)}.part`, file(name))
}
export const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n))

const DAYS = 14
/** Notes when the collection began. An old cache would pass for new data. */
export function begin() {
  const at = read('started')?.at
  if (!at) return write('started', { at: new Date().toISOString() })
  if (Date.now() - Date.parse(at) > DAYS * 86_400_000) throw new Error(`The answers in ${CACHE} are from ${at.slice(0, 10)}. Delete that folder to collect anew`)
}

/** Asks about many things at once. A refused batch is halved until the bad one
 *  is alone; `null` for a whole batch means the service is wrong, not the ids. */
export async function batch(list, ask) {
  const tryAll = async (part) => {
    const answer = await ask(part)
    if (answer || part.length === 1) return answer
    const half = Math.ceil(part.length / 2)
    const both = [await tryAll(part.slice(0, half)), await tryAll(part.slice(half))].filter(Boolean)
    return both.length ? both.flat() : null
  }
  const answer = await tryAll(list)
  if (!answer && list.length > 1) throw new Error(`the service knows none of ${list.length} ids`)
  return answer ?? []
}

/** JSON from `url`; waits and tries again when the service is busy. `null` for "no such thing". */
export async function json(url, { tries = 6, timeout = 60_000, ...init } = {}) {
  let why = ''
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...init, headers: { 'User-Agent': AGENT, ...init.headers }, signal: AbortSignal.timeout(timeout) })
      if (r.status === 400 || r.status === 404) return null
      if (r.ok) return await r.json() // an error page with status 200 throws here
      why = `status ${r.status}`
      await sleep(1000 * (Number(r.headers.get('retry-after')) || 0))
    } catch (e) {
      why = e.name === 'TimeoutError' ? 'no answer in time' : e.message
    }
    await sleep(Math.min(30_000, 3000 * (i + 1)))
  }
  throw new Error(`${new URL(url).host}: ${why}`)
}

/** Rows of a Wikidata query, with entity addresses cut to their ids. */
export async function wikidata(query, tries) {
  const answer = await json('https://query.wikidata.org/sparql', {
    method: 'POST',
    body: new URLSearchParams({ query }),
    headers: { Accept: 'application/sparql-results+json' },
    timeout: 70_000,
    ...(tries && { tries }),
  })
  if (!answer) throw new Error('Wikidata refused the query')
  return answer.results.bindings.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v.value.replace('http://www.wikidata.org/entity/', '')])))
}

/** The same, asked once and then read from the cache. */
export async function cached(name, get) {
  if (has(name)) return read(name)
  const value = await get().catch((e) => { throw new Error(`${name}: ${e.message}`) })
  write(name, value)
  console.log(`  ${name}: ${Array.isArray(value) ? value.length : Object.keys(value).length}`)
  return value
}

/** Runs `job` over `list`, `n` at a time: Wikidata allows a few queries at once. */
export async function pool(list, n, job) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await job(list[i++]) }))
}
