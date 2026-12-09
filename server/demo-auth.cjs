const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const express = require("express");

const sessionLifetime = 6 * 60 * 60;
const digest = value => createHash("sha256").update(value).digest();

function readOrigin(value, variable, allowLoopbackHttp = false) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch {}
  const localHttp = allowLoopbackHttp && url?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || (url.protocol !== "https:" && !localHttp) || url.pathname !== "/" ||
      url.username || url.password || url.search || url.hash) {
    throw new Error(`${variable} must contain a valid HTTPS origin (no path, credentials, query or fragment).`);
  }
  return url.origin;
}

function loginPage(failed = false) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ChargePool demo access</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:20px;background:#0f211a;color:#f1f0e9;font:16px/1.5 Georgia,serif;color-scheme:dark}
main{width:min(100%,380px);padding:24px;background:#192f27;border:1px solid #597660;border-radius:12px}
h1{margin:0 0 16px;font-weight:400}form,label{display:grid;gap:8px}form{gap:14px}
input,button{font:inherit;border-radius:6px;padding:9px 12px;min-height:44px}
input{background:#132820;color:inherit;border:1px solid #6b8876;width:100%}
button{background:#c5e4a6;color:#193124;border:1px solid #c5e4a6;cursor:pointer;font-weight:bold}
:focus-visible{outline:2px solid #f2d389;outline-offset:3px}.error{color:#fac8bb}
</style></head><body><main><h1>ChargePool demo</h1>
${failed ? '<p class="error" role="alert">Incorrect password. Try again.</p>' : ""}
<form action="/login" method="post">
<label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
<button>Open demo</button></form></main></body></html>`;
}

function createDemoAccess({ port, cloud }) {
  const password = process.env.DEMO_PASSWORD || "";
  if (cloud && !password.trim()) throw new Error("Set DEMO_PASSWORD before starting the cloud demo.");
  if (Buffer.byteLength(password) > 1024) throw new Error("DEMO_PASSWORD is too long.");

  const renderOrigin = readOrigin(process.env.RENDER_EXTERNAL_URL, "RENDER_EXTERNAL_URL");
  const extraOrigin = readOrigin(process.env.DEMO_ORIGIN, "DEMO_ORIGIN",
    !renderOrigin && process.env.RENDER !== "true");
  if (cloud && !renderOrigin && !extraOrigin) {
    throw new Error("Set RENDER_EXTERNAL_URL or DEMO_ORIGIN before starting the cloud demo.");
  }
  const origins = new Set([renderOrigin, extraOrigin].filter(Boolean));
  if (!cloud) {
    origins.add(`http://127.0.0.1:${port}`);
    origins.add(`http://localhost:${port}`);
  }
  const sameOrigin = request => origins.has(request.get("origin"));
  const acceptsWrite = request => sameOrigin(request) || (!cloud && !request.get("origin"));

  function install(app) {
    app.get("/healthz", (_, response) => response.set("Cache-Control", "no-store").json({ status: "ok" }));
    if (!password) return;

    const secret = randomBytes(32);
    const passwordHash = digest(password);
    const cookieName = cloud ? "__Host-chargepool-session" : "chargepool-session";
    const cookieOptions = {
      httpOnly: true, secure: cloud, sameSite: "lax", path: "/", maxAge: sessionLifetime * 1000
    };
    const sign = payload => createHmac("sha256", secret).update(payload).digest();

    function validSession(request) {
      const prefix = cookieName + "=";
      const value = request.get("cookie")?.split(";").map(field => field.trim())
        .find(field => field.startsWith(prefix))?.slice(prefix.length);
      const parts = /^(\d{10,12})\.([\w-]{22})\.([\w-]{43})$/.exec(value || "");
      if (!parts) return false;
      const [, expires, nonce, signature] = parts;
      if (Number(expires) <= Math.floor(Date.now() / 1000)) return false;
      const supplied = Buffer.from(signature, "base64url");
      return timingSafeEqual(sign(`${expires}.${nonce}`), supplied);
    }

    app.use((_, response, next) => {
      response.set({
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY"
      });
      next();
    });
    app.get("/login", (request, response) => {
      if (validSession(request)) return response.redirect("/demo/");
      response.type("html").send(loginPage());
    });
    app.post("/login", (request, response, next) => {
      if (!sameOrigin(request) || !request.is("application/x-www-form-urlencoded")) {
        return response.status(403).type("text").send("Open the login page on the demo site.");
      }
      next();
    }, express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 1 }), (request, response) => {
      const submitted = request.body?.password;
      if (typeof submitted !== "string" || !timingSafeEqual(digest(submitted), passwordHash)) {
        return response.status(401).type("html").send(loginPage(true));
      }
      const payload = `${Math.floor(Date.now() / 1000) + sessionLifetime}.${randomBytes(16).toString("base64url")}`;
      response.cookie(cookieName, `${payload}.${sign(payload).toString("base64url")}`, cookieOptions);
      response.redirect(303, "/demo/");
    });
    app.use((request, response, next) => {
      if (validSession(request)) return next();
      if (/^\/api(?:\/|$)/i.test(request.path)) {
        return response.status(401).json({ error: "Sign in again to open the demo." });
      }
      if (request.method === "GET" || request.method === "HEAD") return response.redirect("/login");
      response.sendStatus(401);
    });
  }
  return { install, acceptsWrite };
}

module.exports = { createDemoAccess };
