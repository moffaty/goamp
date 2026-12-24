import { trackEvent, init as initAptabase } from "@aptabase/web";
import { logEvent } from "./event-log";
import * as Sentry from "@sentry/browser";
import { scrub } from "./event-log";
import { version } from "../../package.json";

const SENTRY_DSN =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_GOAMP_SENTRY_DSN) ?? "";

const APTABASE_KEY = "A-EU-4215436752";

const SETTING = "goamp:analytics";

/** Usage statistics are on unless the user turned them off in Settings. */
export function isAnalyticsEnabled(): boolean {
  return localStorage.getItem(SETTING) !== "0";
}

export function setAnalyticsEnabled(on: boolean): void {
  localStorage.setItem(SETTING, on ? "1" : "0");
}

/**
 * The only details an event may carry: counts and kinds. What the user plays,
 * searches for or names stays on their computer, whatever a caller passes.
 */
const ALLOWED = new Set(["source", "format", "count", "track_count", "tracks", "results"]);

function allowed(props: Record<string, string | number> = {}): Record<string, string | number> {
  return Object.fromEntries(Object.entries(props).filter(([key]) => ALLOWED.has(key)));
}

/** An error text without addresses, file paths and quoted names. */
export function anonymize(message: string): string {
  return scrub(message)
    .replace(/[a-z][a-z\d+.-]*:\/\/\S+/gi, "<url>")
    .replace(/(?:[A-Za-z]:\\|(?<![\w<])\/)[^\n"'`]*/g, "<path>")
    .replace(/"[^"\n]*"|«[^»\n]*»|“[^”\n]*”/g, "<name>")
    .slice(0, 200);
}

export function initAnalytics() {
  initAptabase(APTABASE_KEY, { host: "https://eu.aptabase.com" });

  if (SENTRY_DSN) {
    Sentry.init({
      dsn: SENTRY_DSN,
      // Errors go through trackError, which cleans them first.
      defaultIntegrations: false,
      release: `goamp@${version}`,
    });
  }
}

export function track(event: string, props?: Record<string, string | number>) {
  if (isAnalyticsEnabled()) trackEvent(event, allowed(props));
}

export function trackError(error: unknown, context?: Record<string, string>) {
  logEvent("error", context?.action ?? "error", { error, context });
  if (!isAnalyticsEnabled()) return;
  // The full error is in the local log only.
  const message = anonymize(error instanceof Error ? error.message : String(error));
  const action = context?.action ?? context?.type ?? "error";
  trackEvent("error", { message, action });
  Sentry.captureMessage(message, { extra: { action } });
}

// Global error handler
window.addEventListener("unhandledrejection", (e) => {
  trackError(e.reason, { type: "unhandled_promise" });
});

window.addEventListener("error", (e) => {
  if (/^ResizeObserver loop/i.test(e.message)) return;
  trackError(e.error || e.message, { type: "uncaught_error" });
});
