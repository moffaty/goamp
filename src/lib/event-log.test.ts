import { describe, it, expect, vi, beforeEach } from "vitest";
import { addLogSink, removeLogSink, logEvent, flushLog, recentEvents, scrub, httpSink, setLogEndpoint, logEndpoint, type LogEntry } from "./event-log";

describe("event log", () => {
  let got: LogEntry[][];
  beforeEach(() => {
    got = [];
    addLogSink({ name: "test", write: (e) => { got.push(e); } });
    flushLog();
    got = [];
  });

  it("sends errors to every sink at once", () => {
    logEvent("error", "radio.load_tags", { error: new Error("boom") });
    expect(got).toHaveLength(1);
    expect(got[0][0]).toMatchObject({ level: "error", event: "radio.load_tags", message: "boom" });
    expect(got[0][0].stack).toBeTruthy();
    removeLogSink("test");
  });

  it("batches info entries until flushed", () => {
    logEvent("info", "a");
    logEvent("warn", "b");
    expect(got).toHaveLength(0);
    flushLog();
    expect(got[0].map((e) => e.event)).toEqual(["a", "b"]);
    removeLogSink("test");
  });

  it("keeps working when one sink throws", () => {
    addLogSink({ name: "bad", write: () => { throw new Error("disk full"); } });
    logEvent("error", "x");
    expect(got).toHaveLength(1);
    removeLogSink("bad");
    removeLogSink("test");
  });

  it("remembers recent entries for a bug report", () => {
    logEvent("info", "remember-me");
    expect(recentEvents().at(-1)?.event).toBe("remember-me");
    removeLogSink("test");
  });

  it("removes the account name from paths", () => {
    expect(scrub(String.raw`C:\Users\anna\AppData\x`)).toBe(String.raw`C:\Users\~\AppData\x`);
    expect(scrub("open /home/moffaty/music/a.mp3")).toBe("open /home/~/music/a.mp3");
    expect(scrub("/Users/anna/Library")).toBe("/Users/~/Library");
  });

  it("posts batches as JSON to a server", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true });
    await httpSink("https://logs.example/ingest", fetchFn as unknown as typeof fetch).write([{ event: "e" } as LogEntry]);
    expect(fetchFn).toHaveBeenCalledWith("https://logs.example/ingest", expect.objectContaining({ method: "POST", body: JSON.stringify({ entries: [{ event: "e" }] }) }));
  });

  it("sends to no server by default", () => {
    setLogEndpoint(null);
    expect(logEndpoint()).toBeNull();
    setLogEndpoint("https://logs.example/ingest");
    expect(logEndpoint()).toBe("https://logs.example/ingest");
    setLogEndpoint(null);
    removeLogSink("test");
  });
});
