import { describe, it, expect } from "vitest";
import { errorReason, rawMessage } from "./errors";

describe("errorReason", () => {
  it("explains network failures in plain words", () => {
    expect(errorReason("error sending request for url (https://x)")).toMatch(/No connection/);
    expect(errorReason(new Error("operation timed out"))).toMatch(/too long/);
    expect(errorReason("HTTP status server error (503 Service Unavailable)")).toMatch(/not working/);
    expect(errorReason("Error: [e2e] no golden for command: radio_tags")).toMatch(/browser demo/);
  });

  it("keeps an error it does not know, without the Error: prefix", () => {
    expect(errorReason("Error: Error: station has no stream")).toBe("station has no stream");
    expect(rawMessage(new Error("Error: x"))).toBe("x");
  });

  it("never shows an empty reason", () => {
    expect(errorReason("")).toMatch(/Something went wrong/);
    expect(errorReason(undefined)).toMatch(/Something went wrong/);
  });

  it('explains what yt-dlp says', () => {
    expect(errorReason('yt-dlp error: ERROR: [youtube] x: Sign in to confirm you’re not a bot')).toContain('cookies.txt')
    expect(errorReason('download failed: ERROR: [youtube] x: Video unavailable')).toContain('not available')
    expect(errorReason('yt-dlp error: Traceback (most recent call last)')).toBe('Could not get this from the site. Try again later')
    expect(errorReason('No such file or directory (os error 2)')).toBe('The file or folder is not there any more')
  })

  it('tells no internet and a missing yt-dlp apart', () => {
    expect(errorReason('yt-dlp error: ERROR: Failed to resolve host (getaddrinfo failed)')).toContain('No connection')
    expect(errorReason('Failed to run yt-dlp (/x/yt-dlp): No such file or directory (os error 2)')).toContain('cannot start yt-dlp')
  })
})
