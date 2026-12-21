/**
 * GOAMP's event log: errors and other notable events, written to a local file
 * and handed to any other sink that is registered.
 *
 * Every part of the app reports through `logEvent` (or `logError` in
 * errors.ts). Entries are batched and passed to each sink:
 *  - the local file in the app's log folder (always, in the desktop app);
 *  - a server, once one is configured with `setLogEndpoint` (off by default).
 *    The endpoint gets the same batches as JSON; see `httpSink` for the format.
 *
 * Messages are cleaned of the user's home folder before they are stored, so a
 * shared log does not carry the account name.
 */

export type LogLevel = 'error' | 'warn' | 'info'

export interface LogEntry {
  /** ISO time */
  ts: string
  level: LogLevel
  /** What happened, as a short stable name: "radio.load_tags", "uncaught" */
  event: string
  message?: string
  stack?: string
  context?: Record<string, string>
  /** App version and platform, so entries from many machines can be told apart */
  app: { version: string; platform: string }
}

export interface LogSink {
  name: string
  write(entries: LogEntry[]): void | Promise<void>
}

const RECENT = 200
const FLUSH_MS = 2000
const ENDPOINT_KEY = 'goamp:log-endpoint'

const sinks = new Map<string, LogSink>()
const recent: LogEntry[] = []
let queue: LogEntry[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let appInfo = { version: 'dev', platform: typeof navigator === 'undefined' ? 'unknown' : navigator.platform || 'unknown' }

/** Removes the user's home folder from paths in a message. */
export function scrub(text: string): string {
  return text
    .replace(/([A-Za-z]:\\Users\\)[^\\/\s"']+/g, '$1~')
    .replace(/(\/(?:home|Users)\/)[^/\s"']+/g, '$1~')
}

export function setAppInfo(info: Partial<LogEntry['app']>): void {
  appInfo = { ...appInfo, ...info }
}

export function addLogSink(sink: LogSink): void {
  sinks.set(sink.name, sink)
}

export function removeLogSink(name: string): void {
  sinks.delete(name)
}

/** The last entries of this session, newest last, for a bug report. */
export function recentEvents(): LogEntry[] {
  return [...recent]
}

export function logEvent(
  level: LogLevel,
  event: string,
  data: { error?: unknown; message?: string; context?: Record<string, string> } = {},
): LogEntry {
  const err = data.error
  const message = data.message ?? (err instanceof Error ? err.message : err == null ? undefined : String(err))
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(message ? { message: scrub(message).slice(0, 2000) } : {}),
    ...(err instanceof Error && err.stack ? { stack: scrub(err.stack).slice(0, 4000) } : {}),
    ...(data.context ? { context: data.context } : {}),
    app: appInfo,
  }
  recent.push(entry)
  if (recent.length > RECENT) recent.shift()
  queue.push(entry)
  // Errors go out at once, in case the app is about to close; the rest in batches.
  if (level === 'error') flushLog()
  else if (!timer) timer = setTimeout(flushLog, FLUSH_MS)
  return entry
}

/** Hands everything queued to every sink. A failing sink never stops the others. */
export function flushLog(): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (queue.length === 0) return
  const batch = queue
  queue = []
  for (const sink of sinks.values()) {
    try {
      const r = sink.write(batch)
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {})
    } catch {
      /* a sink that throws loses this batch, nothing else */
    }
  }
}

/** The local file, through the backend. Does nothing outside the desktop app. */
export function fileSink(invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>): LogSink {
  return { name: 'file', write: (entries) => invoke('log_append', { entries }) as Promise<void> }
}

/**
 * Sends batches to a server as `POST <url>` with body `{"entries": LogEntry[]}`
 * and `Content-Type: application/json`. The server should answer 2xx; any
 * other answer drops the batch (the local file still has it).
 */
export function httpSink(url: string, fetchFn: typeof fetch = fetch): LogSink {
  return {
    name: 'http',
    write: async (entries) => {
      await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
        keepalive: true,
      })
    },
  }
}

/** The server that gets the log, or null when none is set (the default). */
export function logEndpoint(): string | null {
  try {
    return localStorage.getItem(ENDPOINT_KEY)
  } catch {
    return null
  }
}

/** Turns sending to a server on (with its URL) or off (null). */
export function setLogEndpoint(url: string | null): void {
  try {
    if (url) localStorage.setItem(ENDPOINT_KEY, url)
    else localStorage.removeItem(ENDPOINT_KEY)
  } catch {
    /* no storage */
  }
  if (url) addLogSink(httpSink(url))
  else removeLogSink('http')
}

/** Registers the sinks for this run: the local file, and the server if one is set. */
export function initEventLog(invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>): void {
  addLogSink(fileSink(invoke))
  const url = logEndpoint()
  if (url) addLogSink(httpSink(url))
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushLog)
    window.addEventListener('beforeunload', flushLog)
  }
}
