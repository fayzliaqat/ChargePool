const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { randomBytes } = require("node:crypto");
const { Mnemonic } = require("ethers");
const { startServer } = require("../server/app.cjs");
const { createDemoAccess } = require("../server/demo-auth.cjs");

const cloud = process.argv.includes("--cloud") || process.env.RENDER === "true";
const host = cloud ? "0.0.0.0" : "127.0.0.1";
const rpcPort = Number(process.env.CHARGEPOOL_RPC_PORT || 8545);
const rpc = `http://127.0.0.1:${rpcPort}`;
const port = Number(cloud ? process.env.PORT || 10000 : process.env.CHARGEPOOL_PORT || 4173);
const hardhat = require.resolve("hardhat/internal/cli/bootstrap.js");
let chain;
let server;
let stopping = false;
let chainFailed = false;

async function run(entry, args) {
  const child = spawn(process.execPath, [entry, ...args], { stdio: "inherit" });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error(`Command exited with status ${code}`);
}

async function rpcReady() {
  try {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(500)
    });
    return (await response.json()).result === "0x7a69";
  } catch {
    return false;
  }
}

function stop() {
  if (stopping) return;
  stopping = true;
  server?.close();
  chain?.kill();
}

async function main() {
  if (![rpcPort, port].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535) || rpcPort === port) {
    throw new Error("Choose distinct PORT and CHARGEPOOL_RPC_PORT values between 1024 and 65535.");
  }
  const access = createDemoAccess({ port, cloud });
  if (await rpcReady()) throw new Error(`A local chain is already running on port ${rpcPort}. Stop it or set CHARGEPOOL_RPC_PORT.`);
  if (cloud) {
    for (const file of [
      "dist/demo/index.html",
      "artifacts/contracts/TestCredit.sol/TestCredit.json",
      "artifacts/contracts/ChargePool.sol/ChargePool.json"
    ]) {
      if (!existsSync(path.join(__dirname, "..", file))) {
        throw new Error("Cloud build is incomplete. Run npm run compile and npm run build during the build step.");
      }
    }
  } else {
    await run(hardhat, ["compile"]);
    await run(require.resolve("vite/package.json").replace(/package\.json$/, "bin/vite.js"), ["build"]);
  }
  if (stopping) return;
  const chainEnv = { ...process.env };
  delete chainEnv.DEMO_PASSWORD;
  if (cloud) chainEnv.CHARGEPOOL_NODE_MNEMONIC = Mnemonic.fromEntropy(randomBytes(16)).phrase;
  const nodeFlags = cloud ? ["--max-old-space-size=176"] : [];
  chain = spawn(process.execPath, [...nodeFlags, hardhat, "node", "--hostname", "127.0.0.1", "--port", String(rpcPort)],
    { stdio: "ignore", env: chainEnv, windowsHide: true });
  chain.on("error", () => { chainFailed = true; });
  chain.on("exit", () => {
    chainFailed = true;
    if (!stopping && server) {
      console.error("The local blockchain stopped.");
      process.exitCode = 1;
      stop();
    }
  });
  for (let attempt = 0; attempt < 125; attempt++) {
    if (stopping) return;
    if (chainFailed) throw new Error("The local blockchain did not start. Check that its RPC port is free.");
    if (await rpcReady()) {
      server = await startServer({ rpc, port, host, cloud, access });
      if (stopping || chainFailed) {
        server.close();
        if (chainFailed && !stopping) throw new Error("The local blockchain stopped during initialization.");
        return;
      }
      console.log(cloud ? `ChargePool is ready on port ${port}.` : `ChargePool is running at http://127.0.0.1:${port}`);
      return;
    }
    await delay(240);
  }
  throw new Error("The local blockchain did not become ready.");
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
if (process.connected) process.on("disconnect", stop);
main().catch(error => {
  console.error(cloud ? (error.shortMessage || (error.code ? "Cloud startup failed. Check the ports and build settings." : error.message)) : error.message);
  stop();
  process.exitCode = 1;
});
