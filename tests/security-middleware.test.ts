import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { requireAuth, requireRole } from "../src/worker/middleware/auth";
import { csrfGuard, noStore, securityHeaders } from "../src/worker/middleware/security";
import type { AppBindings, SessionUser } from "../src/worker/types";

const editor: SessionUser = {
  id: 2,
  username: "editor",
  email: "editor@example.com",
  display_name: "Editor",
  role: "editor",
  avatar_url: "",
  status: "active",
};

function appWith(user: SessionUser | null) {
  const app = new Hono<AppBindings>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    c.set("requestId", "test");
    await next();
  });
  app.use("/api/admin/*", csrfGuard());
  app.get("/api/admin/ping", requireAuth(), (c) => c.json({ ok: true, data: "pong" }));
  app.post("/api/admin/ping", requireRole(["super_admin", "administrator"]), (c) =>
    c.json({ ok: true, data: "pong" }),
  );
  app.get("/open", (c) => c.json({ ok: true }));
  return app;
}

function mutate(
  app: Hono<AppBindings>,
  init: { origin?: string; csrf?: string; header?: string; cookie?: string; method?: string } = {},
): Promise<Response> {
  const headers = new Headers();
  if (init.origin) headers.set("origin", init.origin);
  if (init.csrf !== undefined) {
    headers.set("cookie", init.cookie ?? `ep_csrf=${init.csrf}`);
  } else if (init.cookie) {
    headers.set("cookie", init.cookie);
  }
  if (init.header !== undefined) headers.set("x-csrf-token", init.header);
  return app.request("https://blog.example.com/api/admin/ping", {
    method: init.method ?? "POST",
    headers,
    body: init.method === "GET" ? undefined : "{}",
  });
}

describe("requireAuth / requireRole", () => {
  it("answers 401 without a session", async () => {
    const response = await appWith(null).request("https://blog.example.com/api/admin/ping");
    expect(response.status).toBe(401);
    expect((await response.json()).ok).toBe(false);
  });

  it("answers 403 when the role is too low", async () => {
    const response = await mutate(appWith(editor), { csrf: "t", header: "t" });
    expect(response.status).toBe(403);
  });

  it("allows a matching role", async () => {
    const admin: SessionUser = { ...editor, role: "administrator" };
    const response = await mutate(appWith(admin), { csrf: "t", header: "t" });
    expect(response.status).toBe(200);
  });
});

describe("csrfGuard", () => {
  it("lets safe methods through without a token", async () => {
    const response = await appWith(editor).request("https://blog.example.com/api/admin/ping");
    expect(response.status).toBe(200);
  });

  it("rejects a cross-origin mutation", async () => {
    const response = await mutate(appWith(editor), {
      origin: "https://evil.example",
      csrf: "token",
      header: "token",
    });
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("Origin");
  });

  it("rejects a mutation without the double-submit token", async () => {
    expect((await mutate(appWith(editor), { origin: "https://blog.example.com" })).status).toBe(403);
    expect(
      (await mutate(appWith(editor), { origin: "https://blog.example.com", csrf: "a", header: "b" })).status,
    ).toBe(403);
  });

  it("rejects a cross-site fetch even when the token matches", async () => {
    const app = appWith(editor);
    const response = await app.request("https://blog.example.com/api/admin/ping", {
      method: "POST",
      headers: {
        origin: "https://blog.example.com",
        cookie: "ep_csrf=token",
        "x-csrf-token": "token",
        "sec-fetch-site": "cross-site",
      },
      body: "{}",
    });
    expect(response.status).toBe(403);
  });

  it("accepts a same-origin mutation with matching tokens", async () => {
    const response = await mutate(appWith({ ...editor, role: "administrator" }), {
      origin: "https://blog.example.com",
      csrf: "token",
      header: "token",
    });
    expect(response.status).toBe(200);
  });
});

describe("securityHeaders / noStore", () => {
  it("sets hardening headers and a CSP for HTML", async () => {
    const app = new Hono<AppBindings>();
    app.use("*", securityHeaders());
    app.use("*", noStore());
    app.get("/page", (c) => c.html("<p>hi</p>"));
    app.get("/admin/", (c) => c.html("<p>admin</p>"));
    app.get("/api/thing", (c) => c.json({ ok: true }));

    const page = await app.request("https://blog.example.com/page");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(page.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(page.headers.get("strict-transport-security")).toContain("max-age=31536000");
    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("script-src-attr 'none'");

    const admin = await app.request("https://blog.example.com/admin/");
    expect(admin.headers.get("x-frame-options")).toBe("DENY");
    expect(admin.headers.get("cache-control")).toBe("no-store");

    const api = await app.request("https://blog.example.com/api/thing");
    expect(api.headers.get("cache-control")).toBe("no-store");
    expect(api.headers.get("content-security-policy")).toBeNull();
  });

  it("omits HSTS on plain HTTP", async () => {
    const app = new Hono<AppBindings>();
    app.use("*", securityHeaders());
    app.get("/page", (c) => c.html("<p>hi</p>"));
    const response = await app.request("http://blog.example.com/page");
    expect(response.headers.get("strict-transport-security")).toBeNull();
  });
});
