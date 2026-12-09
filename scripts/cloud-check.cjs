const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:net");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const password = randomBytes(24).toString("hex");

async function freePort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stop(child) {
  if (!child?.connected) return;
  const exit = once(child, "exit");
  child.disconnect();
  await exit;
}

async function main() {
  const port = await freePort();
  let rpcPort = await freePort();
  while (rpcPort === port) rpcPort = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, RENDER: "false", RENDER_EXTERNAL_URL: "", PORT: String(port),
    CHARGEPOOL_RPC_PORT: String(rpcPort), DEMO_PASSWORD: password, DEMO_ORIGIN: base, CHARGEPOOL_URL: base };
  const get = (endpoint, cookie) => fetch(base + endpoint, {
    redirect: "manual", headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(3000)
  });
  function login(value, origin = base) {
    return fetch(base + "/login", {
      method: "POST", redirect: "manual", headers: { Origin: origin },
      body: new URLSearchParams({ password: value })
    });
  }
  async function signIn() {
    const response = await login(password);
    assert.equal(response.status, 303);
    const cookie = response.headers.get("set-cookie");
    for (const attribute of ["__Host-chargepool-session=", "HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      assert.ok(cookie?.includes(attribute), "Session cookie is missing " + attribute);
    }
    return cookie.split(";")[0];
  }
  async function ledger(cookie, station) {
    const response = await get("/api/state" + (station ? "?station=" + station : ""), cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    return response.json();
  }

  let child;
  async function boot() {
    child = spawn(process.execPath, ["--max-old-space-size=144", "scripts/start.cjs", "--cloud"], {
      cwd: root, env, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true
    });
    let log = "";
    child.stdout.on("data", chunk => { log += chunk; });
    child.stderr.on("data", chunk => { log += chunk; });
    for (let attempt = 0; attempt < 240; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Cloud server exited during startup.");
      const response = await get("/healthz").catch(() => null);
      if (response?.ok) {
        await response.text();
        assert.ok(!log.includes(password) && !/private key|mnemonic/i.test(log), "Startup logs exposed wallet or password material.");
        return;
      }
      await delay(125);
    }
    throw new Error("Cloud server did not become ready.");
  }

  try {
    await boot();
    const guestPage = await get("/demo/");
    assert.equal(guestPage.status, 302);
    assert.equal(guestPage.headers.get("location"), "/login");
    assert.equal((await get("/api/state")).status, 401);
    assert.equal((await login("incorrect-password")).status, 401);
    assert.equal((await login(password, "https://other.example")).status, 403);
    const cookie = await signIn();
    const first = await ledger(cookie);
    for (const origin of [undefined, "https://other.example"]) {
      const response = await fetch(base + "/api/open", {
        method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
        body: JSON.stringify({ deposit: "600", version: 1 })
      });
      assert.equal(response.status, 403);
    }
    assert.equal((await get("/api/unknown", cookie)).status, 404);
    console.log("Passed: login gate, secure session cookie, origin rejection and API routing.");

    const browser = spawn(process.execPath, ["scripts/browser-check.cjs"], { cwd: root, env, stdio: "inherit" });
    const [code] = await once(browser, "exit");
    assert.equal(code, 0, "Password-protected browser workflow failed.");
    assert.ok((await ledger(cookie)).sessions.length > 0);

    await stop(child);
    await boot();
    assert.equal((await get("/api/state", cookie)).status, 401);
    const newCookie = await signIn();
    const restarted = await ledger(newCookie);
    const home = await ledger(newCookie, "lahore-home-595");
    assert.notEqual(restarted.contractAddress, first.contractAddress);
    for (const state of [restarted, home]) {
      assert.equal(state.sessions.length, 0);
      assert.equal(state.tariff.version, 1);
      assert.equal(state.wallets.find(wallet => wallet.role === "driver").balance, "10000.0");
    }
    console.log("Passed: restart rotated wallets and login cookies and initialized both ledgers.");
  } finally {
    await stop(child);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
