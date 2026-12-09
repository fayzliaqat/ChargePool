const express = require("express");
const path = require("node:path");
const { mkdir, readFile, writeFile } = require("node:fs/promises");
const {
  JsonRpcProvider, ContractFactory, parseUnits, formatUnits, randomBytes,
  hexlify, keccak256, toUtf8Bytes, ZeroHash
} = require("ethers");
const defaultStation = require("../data/station.json");
const homeStation = require("../data/home-station.json");
const { receiptFor, receiptHash, buildTree } = require("./evidence.cjs");
const { createDemoAccess } = require("./demo-auth.cjs");

const project = path.resolve(__dirname, "..");
const units = value => formatUnits(value, 18);
const stationConfigs = [defaultStation, homeStation];
const stations = stationConfigs.map(({ id, name, area, kind }) => ({ id, name, area, kind }));
const roleLabels = {
  driver: "Driver", simulator: "Meter operator", resolver: "Dispute resolver",
  charger: "Charger owner", parking: "Parking host", energy: "Energy supplier",
  platform: "Platform", operator: "Station admin", repair: "Maintenance vendor"
};
const agreementFields = { SessionAgreement: [
  { name: "sessionId", type: "bytes32" },
  { name: "driver", type: "address" },
  { name: "tariffVersion", type: "uint32" },
  { name: "deposit", type: "uint256" },
  { name: "deadline", type: "uint64" }
] };

function credits(value, allowZero = false) {
  const text = String(value ?? "");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) throw new Error("Enter a credit amount with up to two decimal places.");
  const amount = parseUnits(text, 18);
  if (amount === 0n && !allowZero) throw new Error("Amount must be positive.");
  return amount;
}

function integer(value, min, max, label) {
  if (value === "" || value === null || value === undefined || typeof value === "boolean") {
    throw new Error(`Enter ${label} as a whole number.`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${label} must be between ${min} and ${max}.`);
  }
  return number;
}

async function deployStation({ station, provider, signers, addresses }) {
  const tokenArtifact = require("../artifacts/contracts/TestCredit.sol/TestCredit.json");
  const poolArtifact = require("../artifacts/contracts/ChargePool.sol/ChargePool.json");
  const admin = signers.operator;
  const token = await new ContractFactory(tokenArtifact.abi, tokenArtifact.bytecode, admin).deploy();
  await token.waitForDeployment();
  const pool = await new ContractFactory(poolArtifact.abi, poolArtifact.bytecode, admin).deploy(
    await token.getAddress(), addresses.simulator, addresses.resolver,
    [addresses.charger, addresses.parking], station.partners.map(partner => partner.shareBps),
    station.approvalThreshold
  );
  const deployment = await pool.deploymentTransaction().wait();
  const contractAddress = await pool.getAddress();
  const domain = { name: "ChargePool", version: "1", chainId: 31337, verifyingContract: contractAddress };
  const batchDir = path.join(project, "runtime", "batches", station.id);
  await mkdir(batchDir, { recursive: true });
  await (await token.mint(addresses.driver, credits("10000"))).wait();
  await (await pool.createTariff(credits(station.energyRate), credits(station.serviceRate),
    station.commissionBps, station.reserveBps, addresses.energy, addresses.platform)).wait();

  async function currentTime() {
    const block = await provider.getBlock("latest");
    return block.timestamp;
  }

  async function listSessions() {
    const openings = await pool.queryFilter(pool.filters.SessionOpened(), deployment.blockNumber);
    return Promise.all(openings.reverse().map(async event => {
      const id = event.args[0];
      const s = await pool.getSession(id);
      const status = Number(s.status);
      const tariff = await pool.getTariff(s.tariffVersion);
      const finalHash = s.finalReceiptHash;
      const final = status === 4 && finalHash !== ZeroHash;
      const recorded = s.receiptHash !== ZeroHash;
      const payload = final || recorded ? receiptFor(id, s.driver, s.tariffVersion,
        final ? s.acceptedWh : s.energyWh, final ? s.acceptedMinutes : s.elapsedMinutes) : null;
      let allocation = null;
      if (status === 4) {
        const [energy, service] = await pool.quoteBreakdown(s.tariffVersion, s.acceptedWh, s.acceptedMinutes);
        const commission = service * tariff.commissionBps / 10000n;
        const reserve = service * tariff.reserveBps / 10000n;
        const residual = service - commission - reserve;
        const charger = residual * BigInt(station.partners[0].shareBps) / 10000n;
        allocation = { energy: units(energy), commission: units(commission), reserve: units(reserve),
          charger: units(charger), parking: units(residual - charger), refund: units(s.deposit - s.finalBill) };
      }
      return {
        id, driver: s.driver, tariffVersion: Number(s.tariffVersion), status,
        openedAt: Number(s.openedAt), reviewEndsAt: Number(s.reviewEndsAt), disputeEndsAt: Number(s.disputeEndsAt),
        energyWh: Number(final ? s.acceptedWh : s.energyWh), minutes: Number(final ? s.acceptedMinutes : s.elapsedMinutes),
        deposit: units(s.deposit), proposedBill: units(s.proposedBill), finalBill: units(s.finalBill),
        payload, receiptHash: final ? finalHash : s.receiptHash, allocation
      };
    }));
  }

  async function countList(count, read) {
    return Promise.all(Array.from({ length: Number(await count) }, (_, i) => read(i + 1)));
  }

  async function state() {
    const block = await provider.getBlock("latest");
    const version = await pool.latestTariffVersion();
    const tariff = await pool.getTariff(version);
    const sessions = await listSessions();
    const [wallets, maintenance, batches, escrow, claimable, reserve, contractBalance, logs] = await Promise.all([
      Promise.all(Object.entries(roleLabels).map(async ([role, label]) => ({
        role, label, address: addresses[role],
        balance: units(await token.balanceOf(addresses[role])),
        claimable: units(await pool.claimable(addresses[role]))
      }))),
      countList(pool.maintenanceCount(), async id => {
        const m = await pool.getMaintenance(id);
        return { id, amount: units(m.amount), approvals: Number(m.approvals), executed: m.executed,
          evidenceHash: m.evidenceHash,
          chargerApproved: await pool.maintenanceApproved(id, addresses.charger),
          parkingApproved: await pool.maintenanceApproved(id, addresses.parking) };
      }),
      countList(pool.receiptBatchCount(), async id => ({ id, root: await pool.receiptRoots(id) })),
      pool.totalEscrowed(), pool.totalClaimable(), pool.reserveBalance(),
      token.balanceOf(contractAddress), provider.getLogs({ address: contractAddress, fromBlock: deployment.blockNumber })
    ]);
    return {
      station, stations, contractAddress, tokenAddress: await token.getAddress(),
      block: { number: block.number, time: block.timestamp, hash: block.hash, parentHash: block.parentHash, chainId: 31337 },
      timings: { session: Number(await pool.SESSION_TIMEOUT()) },
      tariff: { version: Number(version), energy: units(tariff.energyRate), service: units(tariff.serviceRatePerMinute),
        commissionBps: Number(tariff.commissionBps), reserveBps: Number(tariff.reserveBps) },
      sessions, wallets, maintenance, batches,
      totals: { escrow: units(escrow), claimable: units(claimable), reserve: units(reserve),
        contract: units(contractBalance), balanced: contractBalance === escrow + claimable + reserve },
      activity: logs.slice(-28).reverse().map(log => {
        const event = pool.interface.parseLog(log);
        return { name: event?.name || "Contract event", tx: log.transactionHash, block: log.blockNumber, index: log.index };
      })
    };
  }

  function as(role) {
    if (!Object.hasOwn(signers, role)) throw new Error("Unknown demo wallet.");
    return pool.connect(signers[role]);
  }

  async function sessionBody(body) {
    if (!/^0x[0-9a-f]{64}$/.test(body.id || "")) throw new Error("Select a session.");
    const s = await pool.getSession(body.id);
    if (!Number(s.status)) throw new Error("Session not found.");
    return s;
  }

  async function reading(body, disputed = false) {
    const s = await sessionBody(body);
    const readingWh = integer(body.wh, disputed ? 0 : 1, 100000, "Energy in Wh");
    const minutes = integer(body.minutes, disputed ? 0 : 1, 240, "Duration in minutes");
    const energyCap = Math.floor(station.powerKw * 1000 * minutes / 60);
    const cappedWh = Math.min(readingWh, energyCap);
    let wh = body.force || disputed ? readingWh : cappedWh;
    let elapsed = minutes;
    if (!body.force && !disputed) {
      // Find the longest feasible minute count first, then the highest feasible Wh.
      while (elapsed && await pool.quote(s.tariffVersion, 1, elapsed) > s.deposit) elapsed--;
      wh = Math.min(wh, Math.floor(station.powerKw * 1000 * elapsed / 60));
      let low = 0;
      let high = wh;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (await pool.quote(s.tariffVersion, mid, elapsed) <= s.deposit) low = mid;
        else high = mid - 1;
      }
      wh = low;
      if (!wh || !elapsed) throw new Error("The deposit is too small for this simulated reading. Use a larger deposit or wait for the unreported-session refund.");
    }
    const payload = receiptFor(body.id, s.driver, s.tariffVersion, wh, elapsed);
    return { wh, elapsed, hash: receiptHash(payload) };
  }

  const actions = {
    async open(body) {
      const deposit = credits(body.deposit);
      const version = integer(body.version, 1, 4294967295, "Tariff version");
      if (BigInt(version) !== await pool.latestTariffVersion()) throw new Error("The tariff changed. Refresh and review the latest rates.");
      if (await token.balanceOf(addresses.driver) < deposit) throw new Error("The driver's test credit balance is too low.");
      const id = hexlify(randomBytes(32));
      const deadline = (await currentTime()) + 600;
      const agreement = { sessionId: id, driver: addresses.driver, tariffVersion: version, deposit, deadline };
      const signature = await signers.driver.signTypedData(domain, agreementFields, agreement);
      await (await token.connect(signers.driver).approve(contractAddress, deposit)).wait();
      return as("driver").openSession(id, version, deposit, deadline, signature);
    },
    async reading(body) {
      const { wh, elapsed, hash } = await reading(body);
      return as("simulator").submitReading(body.id, wh, elapsed, hash);
    },
    async dispute(body) {
      await sessionBody(body);
      return as("driver").dispute(body.id);
    },
    async settle(body) {
      await sessionBody(body);
      return as("driver").settle(body.id);
    },
    async resolve(body) {
      const { wh, elapsed, hash } = await reading(body, true);
      return as("resolver").resolve(body.id, wh, elapsed, hash);
    },
    async refund(body) {
      await sessionBody(body);
      return as("driver").refundExpired(body.id);
    },
    async withdraw(body) {
      return as(body.role).withdraw();
    },
    async advance(body) {
      const seconds = integer(body.seconds, 1, 604800, "Seconds");
      await provider.send("evm_increaseTime", [seconds]);
      await provider.send("evm_mine", []);
      return null;
    },
    async tariff(body) {
      const energy = credits(body.energy);
      const service = credits(body.service, true);
      const commission = integer(body.commission, 0, 100, "Commission percentage");
      const reserve = integer(body.reserve, 0, 100, "Reserve percentage");
      return pool.createTariff(energy, service, commission * 100, reserve * 100, addresses.energy, addresses.platform);
    },
    async propose(body) {
      const note = String(body.note || "").trim();
      if (note.length < 3 || note.length > 280) throw new Error("Enter a maintenance note of 3 to 280 characters.");
      return as("charger").proposeMaintenance(addresses.repair, credits(body.amount), keccak256(toUtf8Bytes(note)));
    },
    async approve(body) {
      if (!["charger", "parking"].includes(body.role)) throw new Error("Select an infrastructure partner.");
      return as(body.role).approveMaintenance(integer(body.id, 1, 10000, "Proposal ID"));
    },
    async execute(body) {
      return as("charger").executeMaintenance(integer(body.id, 1, 10000, "Proposal ID"));
    },
    async batch() {
      const settled = (await listSessions()).filter(s => s.status === 4 && s.payload && receiptHash(s.payload) === s.receiptHash);
      if (settled.length < 2) throw new Error("Settle at least two sessions before publishing a batch.");
      const leaves = settled.map(s => s.receiptHash).sort();
      const { root } = buildTree(leaves);
      await writeFile(path.join(batchDir, root + ".json"), JSON.stringify(leaves));
      return as("simulator").publishReceiptRoot(root);
    },
    async verify(body) {
      const id = integer(body.batchId, 1, Number(await pool.receiptBatchCount()), "Batch ID");
      const s = await sessionBody(body);
      if (Number(s.status) !== 4 || s.finalReceiptHash === ZeroHash) throw new Error("Select a settled receipt.");
      const root = await pool.receiptRoots(id);
      const leaves = JSON.parse(await readFile(path.join(batchDir, root + ".json"), "utf8"));
      const tree = buildTree(leaves);
      if (tree.root !== root) throw new Error("Local batch data does not match the on-chain root.");
      const position = leaves.indexOf(s.finalReceiptHash);
      if (position < 0) throw new Error("This receipt is not in the selected batch.");
      const payload = receiptFor(body.id, s.driver, s.tariffVersion, s.acceptedWh, s.acceptedMinutes);
      if (body.tamper) payload[4]++;
      const hash = receiptHash(payload);
      const proof = tree.proof(position);
      return { valid: await pool.verifyReceipt(id, hash, proof) && hash === s.finalReceiptHash, hash, root, proof, payload };
    }
  };

  return { state, actions, contractInterface: pool.interface };
}

async function startServer({ rpc, port, host = "127.0.0.1", cloud = false, access = createDemoAccess({ port, cloud }) }) {
  const provider = new JsonRpcProvider(rpc, 31337, { staticNetwork: true, cacheTimeout: -1 });
  const signers = {};
  const addresses = {};
  const ledgers = new Map();
  try {
    let index = 0;
    for (const role of Object.keys(roleLabels)) {
      signers[role] = await provider.getSigner(index++);
      addresses[role] = signers[role].address;
    }
    // Deploy sequentially because both deployments use the same demo operator wallet.
    for (const station of stationConfigs) {
      ledgers.set(station.id, await deployStation({ station, provider, signers, addresses }));
    }
  } catch (error) {
    provider.destroy();
    throw error;
  }

  const app = express();
  app.disable("x-powered-by");
  access.install(app);
  app.use("/api", (request, response, next) => {
    const id = request.query.station ?? defaultStation.id;
    const ledger = ledgers.get(id);
    if (!ledger) return response.status(404).json({ error: "Demo station not found." });
    response.locals.ledger = ledger;
    next();
  });
  app.get("/api/state", async (_, response) => response.json(await response.locals.ledger.state()));
  let queue = Promise.resolve();
  app.post("/api/:action", (request, response, next) => {
    if (!access.acceptsWrite(request) || !request.is("application/json")) {
      return response.status(403).json({ error: "Open the demo site to perform this action." });
    }
    if (!Object.hasOwn(response.locals.ledger.actions, request.params.action)) {
      return response.status(404).json({ error: "Demo action not found." });
    }
    next();
  }, express.json({ limit: "16kb" }), async (request, response) => {
    const action = request.params.action;
    const { actions } = response.locals.ledger;
    // Serialize writes so two clicks cannot race a wallet nonce.
    const job = queue.then(async () => {
      const result = await actions[action](request.body || {});
      if (action === "verify") return result;
      return result ? { tx: (await result.wait()).hash } : { tx: null };
    });
    queue = job.catch(() => {});
    response.json(await job);
  });
  app.use("/api", (_, response) => response.status(404).json({ error: "Demo endpoint not found." }));
  app.use(express.static(path.join(project, "dist")));
  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.type === "entity.parse.failed" || error.type === "entity.too.large" || error.type === "parameters.too.many") {
      const status = error.status === 413 ? 413 : 400;
      const message = status === 413 ? "Request body is too large." : "Request body is invalid.";
      if (request.path === "/login") return response.status(status).type("text").send(message);
      return response.status(status).json({ error: message });
    }
    let message = error.reason || error.shortMessage || error.message;
    if (error.data) {
      const data = typeof error.data === "string" ? error.data : error.data.data;
      const contractInterface = response.locals.ledger?.contractInterface;
      try { message = contractInterface?.parseError(data)?.name.replace(/([a-z])([A-Z])/g, "$1 $2") || message; } catch {}
    }
    response.status(400).json({ error: String(message).slice(0, 300) });
  });
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => resolve(server));
    server.once("error", error => {
      provider.destroy();
      reject(error);
    });
    server.on("close", () => provider.destroy());
  });
}

module.exports = { startServer };
