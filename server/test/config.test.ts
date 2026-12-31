import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const DB = "postgresql://u:p@localhost:5432/identra";
const PW = "correct-horse-battery";

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig({ DATABASE_URL: DB });
    expect(c).toMatchObject({ NODE_ENV: "development", PORT: 3000, LOG_LEVEL: "info", AUTH_METHODS: ["none"] });
  });

  it("parses and de-duplicates auth methods", () => {
    expect(loadConfig({ DATABASE_URL: DB, ADMIN_PASSWORD: PW, AUTH_METHODS: " basic, token,basic " }).AUTH_METHODS).toEqual([
      "basic",
      "token",
    ]);
  });

  it("refuses no-auth in production", () => {
    expect(() => loadConfig({ DATABASE_URL: DB, NODE_ENV: "production" })).toThrow(/not allowed when NODE_ENV=production/);
  });

  it("accepts real auth methods in production", () => {
    expect(loadConfig({ DATABASE_URL: DB, NODE_ENV: "production", AUTH_METHODS: "oauth2", ADMIN_PASSWORD: PW }).AUTH_METHODS).toEqual([
      "oauth2",
    ]);
  });

  it("requires an admin password of 12+ characters once authentication is on", () => {
    expect(() => loadConfig({ DATABASE_URL: DB, AUTH_METHODS: "basic" })).toThrow(/ADMIN_PASSWORD/);
    expect(() => loadConfig({ DATABASE_URL: DB, AUTH_METHODS: "basic", ADMIN_PASSWORD: "short" })).toThrow(/12 characters/);
  });

  it("refuses none mixed with other methods", () => {
    expect(() => loadConfig({ DATABASE_URL: DB, AUTH_METHODS: "none,basic" })).toThrow(/cannot be combined/);
  });

  it("refuses unknown methods, bad ports and missing database URL", () => {
    expect(() => loadConfig({ DATABASE_URL: DB, AUTH_METHODS: "jwt" })).toThrow(/AUTH_METHODS/);
    expect(() => loadConfig({ DATABASE_URL: DB, PORT: "70000" })).toThrow(/PORT/);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});
