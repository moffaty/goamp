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
});
