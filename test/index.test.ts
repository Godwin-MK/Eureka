import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";

describe("router", () => {
  it("rejects /api/auth/me without a session", async () => {
    const res = await SELF.fetch("https://example.com/api/auth/me");
    expect(res.status).toBe(401);
  });
});