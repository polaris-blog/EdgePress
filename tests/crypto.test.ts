import { describe, expect, it } from "vitest";
import {
  DEFAULT_PBKDF2_ITERATIONS,
  hashPassword,
  resolvePbkdf2Iterations,
  verifyPassword,
} from "../src/worker/lib/crypto";

describe("password work factor", () => {
  it("defaults when unset or invalid", () => {
    expect(resolvePbkdf2Iterations(undefined)).toBe(DEFAULT_PBKDF2_ITERATIONS);
    expect(resolvePbkdf2Iterations("")).toBe(DEFAULT_PBKDF2_ITERATIONS);
    expect(resolvePbkdf2Iterations("abc")).toBe(DEFAULT_PBKDF2_ITERATIONS);
    expect(resolvePbkdf2Iterations("-5")).toBe(DEFAULT_PBKDF2_ITERATIONS);
  });

  it("keeps the Workers Free plan CPU budget", () => {
    // 10,000 iterations measured ~5.7ms; the Free plan allows 10ms/invocation.
    expect(DEFAULT_PBKDF2_ITERATIONS).toBe(10_000);
  });

  it("stores the iteration count inside the hash and verifies it", async () => {
    const hash = await hashPassword("correct horse battery staple", 10_000);
    expect(hash.startsWith("pbkdf2$10000$")).toBe(true);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });

  it("clamps extreme values into a usable range", () => {
    expect(resolvePbkdf2Iterations("1")).toBe(10_000);
    expect(resolvePbkdf2Iterations("10000000")).toBe(600_000);
    expect(resolvePbkdf2Iterations("10000")).toBe(10_000);
    expect(resolvePbkdf2Iterations("310000.9")).toBe(310_000);
  });
});
