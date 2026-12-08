const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { startServer } = require("../server/app.cjs");

const rpcPort = Number(process.env.CHARGEPOOL_RPC_PORT || 8545);
const rpc = `http://127.0.0.1:${rpcPort}`;
const port = Number(process.env.CHARGEPOOL_PORT || 4173);
const hardhat = require.resolve("hardhat/internal/cli/bootstrap.js");
let chain;
let server;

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
  server?.close();
  chain?.kill();
}

async function main() {
  if (![rpcPort, port].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535) || rpcPort === port) {
    throw new Error("Choose distinct HTTP and RPC ports between 1024 and 65535.");
  }
  if (await rpcReady()) throw new Error(`A local chain is already running on port ${rpcPort}. Stop it or set CHARGEPOOL_RPC_PORT.`);
  await run(hardhat, ["compile"]);
  await run(require.resolve("vite/package.json").replace(/package\.json$/, "bin/vite.js"), ["build"]);
  chain = spawn(process.execPath, [hardhat, "node", "--hostname", "127.0.0.1", "--port", String(rpcPort)], { stdio: ["ignore", "pipe", "pipe"] });
  let lastOutput = "";
  for (const stream of [chain.stdout, chain.stderr]) {
    stream.on("data", chunk => { lastOutput = (lastOutput + chunk).slice(-2000); });
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    if (chain.exitCode !== null) throw new Error(lastOutput || "The local chain stopped.");
    if (await rpcReady()) {
      server = await startServer({ rpc, port });
      console.log(`ChargePool is running at http://127.0.0.1:${port}`);
      chain.on("exit", () => server.close());
      return;
    }
    await delay(200);
  }
  throw new Error(lastOutput || "The local chain did not start.");
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
main().catch(error => {
  console.error(error.message);
  stop();
  process.exitCode = 1;
});
