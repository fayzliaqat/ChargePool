const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const solc = require("solc");

const HOUR = 3600;
const DAY = 24 * HOUR;
const credit = ethers.parseEther;
const hash = ethers.id;
const agreementTypes = {
  SessionAgreement: [
    { name: "sessionId", type: "bytes32" },
    { name: "driver", type: "address" },
    { name: "tariffVersion", type: "uint32" },
    { name: "deposit", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
};

const reading = {
  energyWh: 8200,
  minutes: 60,
  receiptHash: hash("delivery receipt for session 001"),
};

async function latestTime() {
  return (await ethers.provider.getBlock("latest")).timestamp;
}

async function advance(seconds) {
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
}

async function deployObservedToken(signer) {
  const source = "ObservedCredit.sol";
  const input = {
    language: "Solidity",
    sources: { [source]: { content: readFileSync(join(__dirname, "fixtures", source), "utf8") } },
    settings: { outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const imports = (name) => ({ contents: readFileSync(require.resolve(name), "utf8") });
  const output = JSON.parse(solc.compile(JSON.stringify(input), { import: imports }));
  const errors = (output.errors ?? []).filter((entry) => entry.severity === "error");
  if (errors.length) throw new Error(errors.map((entry) => entry.formattedMessage).join("\n"));
  const { abi, evm } = output.contracts[source].ObservedCredit;
  return new ethers.ContractFactory(abi, "0x" + evm.bytecode.object, signer).deploy();
}

async function deployFixture(useObservedCredit = false) {
  const [
    owner, driver, simulator, resolver, energyOwner, platform,
    chargerOwner, parkingOwner, technician, outsider,
  ] = await ethers.getSigners();

  const token = useObservedCredit ? await deployObservedToken(owner) : await ethers.deployContract("TestCredit");
  await token.waitForDeployment();
  const pool = await ethers.deployContract("ChargePool", [
    await token.getAddress(), simulator.address, resolver.address,
    [chargerOwner.address, parkingOwner.address], [6500, 3500], 2,
  ]);
  await pool.waitForDeployment();

  const poolAddress = await pool.getAddress();
  const { chainId } = await ethers.provider.getNetwork();
  const domain = { name: "ChargePool", version: "1", chainId, verifyingContract: poolAddress };

  // 40 credits/kWh and 3 credits/minute. Commission and reserve use service revenue.
  await pool.createTariff(credit("40"), credit("3"), 1000, 500, energyOwner.address, platform.address);
  await token.mint(driver.address, credit("1200"));
  await token.connect(driver).approve(poolAddress, credit("1200"));

  return {
    token, pool, poolAddress, domain, owner, driver, simulator, resolver,
    energyOwner, platform, chargerOwner, parkingOwner, technician, outsider,
  };
}

async function signAgreement(fixture, changes = {}, signer = fixture.driver) {
  const agreement = {
    sessionId: hash("session-001"),
    driver: fixture.driver.address,
    tariffVersion: 1,
    deposit: credit("600"),
    deadline: (await latestTime()) + HOUR,
    ...changes,
  };
  const signature = await signer.signTypedData(fixture.domain, agreementTypes, agreement);
  return { agreement, signature };
}

async function openSigned(fixture, signed, payer = fixture.driver) {
  const { agreement, signature } = signed;
  return fixture.pool.connect(payer).openSession(
    agreement.sessionId, agreement.tariffVersion, agreement.deposit, agreement.deadline, signature,
  );
}

async function openSession(fixture, changes = {}) {
  const signed = await signAgreement(fixture, changes);
  await openSigned(fixture, signed);
  return signed.agreement.sessionId;
}

async function submitReading(fixture, id, values = reading, submitter = fixture.simulator) {
  const { energyWh, minutes, receiptHash } = values;
  return fixture.pool.connect(submitter).submitReading(id, energyWh, minutes, receiptHash);
}

async function settledSession(fixture) {
  const id = await openSession(fixture);
  await submitReading(fixture, id);
  await advance(DAY);
  await fixture.pool.settle(id);
  return id;
}

function merkleParent(first, second) {
  const pair = BigInt(first) < BigInt(second) ? [first, second] : [second, first];
  return ethers.keccak256(ethers.concat(pair));
}

describe("ChargePool", function () {
  let f;

  beforeEach(async function () {
    f = await deployFixture();
  });

  describe("versioned tariff and signed deposit", function () {
    it("holds the agreed deposit and rejects replay even after settlement", async function () {
      const signed = await signAgreement(f);
      await openSigned(f, signed);
      expect(await f.token.balanceOf(f.poolAddress)).to.equal(credit("600"));
      expect(await f.token.balanceOf(f.driver.address)).to.equal(credit("600"));
      await expect(openSigned(f, signed)).to.be.reverted;
      await submitReading(f, signed.agreement.sessionId);
      await advance(DAY);
      await f.pool.settle(signed.agreement.sessionId);

      // An unexpired signature was already rejected, and a freshly signed copy
      // of the same ID must also be rejected after settlement.
      await expect(openSigned(f, await signAgreement(f))).to.be.reverted;
    });

    it("rejects a stale signature, a different signer, and modified terms", async function () {
      const expired = await signAgreement(f, { deadline: (await latestTime()) - 1 });
      const wrongSigner = await signAgreement(f, {}, f.outsider);
      const valid = await signAgreement(f);
      await expect(openSigned(f, expired)).to.be.reverted;
      await expect(openSigned(f, wrongSigner)).to.be.reverted;
      await expect(openSigned(f, valid, f.outsider)).to.be.reverted;
      await expect(openSigned(f, {
        ...valid, agreement: { ...valid.agreement, deposit: credit("601") },
      })).to.be.reverted;
      await expect(openSigned(f, {
        ...valid, agreement: { ...valid.agreement, sessionId: hash("session-002") },
      })).to.be.reverted;
      expect(await f.token.balanceOf(f.poolAddress)).to.equal(0n);
      await openSigned(f, valid);
    });

    it("settles under the original terms when a later tariff is published", async function () {
      const id = await openSession(f);
      await expect(f.pool.connect(f.outsider).createTariff(
        credit("80"), credit("6"), 500, 1500, f.outsider.address, f.platform.address,
      )).to.be.reverted;
      await f.pool.createTariff(
        credit("80"), credit("6"), 500, 1500, f.outsider.address, f.platform.address,
      );
      const staleTariff = await signAgreement(f, { sessionId: hash("stale tariff session") });
      await expect(openSigned(f, staleTariff)).to.be.reverted;
      await submitReading(f, id);
      await advance(DAY);
      await f.pool.settle(id);
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(credit("328"));
      expect(await f.pool.claimable(f.outsider.address)).to.equal(0n);
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("92"));
    });

    it("rejects invalid tariff allocations and unknown versions", async function () {
      await expect(f.pool.createTariff(
        credit("40"), credit("3"), 9000, 2000, f.energyOwner.address, f.platform.address,
      )).to.be.reverted;
      await expect(openSigned(f, await signAgreement(f, { tariffVersion: 99 }))).to.be.reverted;
      expect(await f.token.balanceOf(f.poolAddress)).to.equal(0n);
    });

    it("binds the agreement signature to the chain and contract", async function () {
      const signed = await signAgreement(f);
      for (const domain of [
        { ...f.domain, chainId: f.domain.chainId + 1n },
        { ...f.domain, verifyingContract: f.outsider.address },
      ]) {
        const signature = await f.driver.signTypedData(domain, agreementTypes, signed.agreement);
        await expect(openSigned(f, { agreement: signed.agreement, signature })).to.be.reverted;
      }
      await openSigned(f, signed);
    });
  });

  describe("accepted readings and withdrawals", function () {
    it("holds the deposit in review, then assigns every credit exactly once", async function () {
      const id = await openSession(f);
      expect(await f.pool.totalEscrowed()).to.equal(credit("600"));
      await expect(submitReading(f, id, reading, f.outsider)).to.be.reverted;
      await submitReading(f, id);
      expect((await f.pool.getSession(id)).status).to.equal(2n);
      expect((await f.pool.getSession(id)).proposedBill).to.equal(credit("508"));
      await expect(submitReading(f, id)).to.be.reverted;
      await expect(f.pool.settle(id)).to.be.reverted;
      expect(await f.pool.claimable(f.driver.address)).to.equal(0n);

      await advance(DAY);
      await f.pool.connect(f.outsider).settle(id);
      const settled = await f.pool.getSession(id);
      expect(settled.status).to.equal(4n);
      expect(settled.finalBill).to.equal(credit("508"));
      expect(settled.finalReceiptHash).to.equal(reading.receiptHash);

      // 328 energy + 180 service, where 18 is commission and 9 is reserve.
      const expectedBalances = [
        [f.driver, "92"],
        [f.energyOwner, "328"],
        [f.platform, "18"],
        [f.chargerOwner, "99.45"],
        [f.parkingOwner, "53.55"],
      ];
      const releaseTotal = expectedBalances.reduce((sum, [, amount]) => sum + credit(amount), 0n);
      expect(await f.pool.reserveBalance()).to.equal(credit("9"));
      expect(releaseTotal + await f.pool.reserveBalance()).to.equal(credit("600"));
      expect(await f.pool.totalEscrowed()).to.equal(0n);
      expect(await f.pool.totalClaimable()).to.equal(releaseTotal);
      for (const [wallet, amount] of expectedBalances) {
        expect(await f.pool.claimable(wallet.address)).to.equal(credit(amount));
      }

      await expect(f.pool.settle(id)).to.be.reverted;
      await expect(f.pool.connect(f.outsider).withdraw()).to.be.reverted;
      for (const [wallet, amount] of expectedBalances) {
        const before = await f.token.balanceOf(wallet.address);
        await f.pool.connect(wallet).withdraw();
        expect(await f.pool.claimable(wallet.address)).to.equal(0n);
        expect(await f.token.balanceOf(wallet.address)).to.equal(before + credit(amount));
        await expect(f.pool.connect(wallet).withdraw()).to.be.reverted;
      }
      expect(await f.token.balanceOf(f.poolAddress)).to.equal(credit("9"));
      expect(await f.pool.totalClaimable()).to.equal(0n);
    });

    it("allocates tiny rounding differences to a partner without losing credits", async function () {
      await f.pool.createTariff(1n, 1n, 0, 0, f.energyOwner.address, f.platform.address);
      const id = await openSession(f, { tariffVersion: 2, deposit: 7n });
      await submitReading(f, id, { ...reading, energyWh: 1000, minutes: 1 });
      await advance(DAY);
      await f.pool.settle(id);
      expect(await f.pool.claimable(f.driver.address)).to.equal(5n);
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(1n);
      expect(await f.pool.claimable(f.chargerOwner.address)).to.equal(0n);
      expect(await f.pool.claimable(f.parkingOwner.address)).to.equal(1n);
      expect(await f.token.balanceOf(f.poolAddress)).to.equal(7n);
    });

    it("clears the withdrawal entitlement before calling the external token", async function () {
      const observed = await deployFixture(true);
      await observed.token.observe(observed.poolAddress);
      await settledSession(observed);
      await observed.pool.connect(observed.driver).withdraw();
      expect(await observed.token.checkedClearedClaim()).to.equal(true);
      expect(await observed.token.balanceOf(observed.driver.address)).to.equal(credit("692"));
    });
  });

  describe("dispute and timeout", function () {
    it("lets the driver pause settlement and only the resolver accept a corrected reading", async function () {
      const id = await openSession(f);
      await submitReading(f, id);
      await expect(f.pool.connect(f.outsider).dispute(id)).to.be.reverted;
      await f.pool.connect(f.driver).dispute(id);
      const correctedHash = hash("accepted corrected receipt");
      await expect(f.pool.connect(f.driver).resolve(id, 7000, 40, correctedHash)).to.be.reverted;
      await advance(DAY);
      await expect(f.pool.settle(id)).to.be.reverted;
      await f.pool.connect(f.resolver).resolve(id, 7000, 40, correctedHash);
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("200"));
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(credit("280"));
      await expect(f.pool.refundExpired(id)).to.be.reverted;
    });

    it("returns the entire deposit after an unresolved dispute expires", async function () {
      const id = await openSession(f);
      await submitReading(f, id);
      await f.pool.connect(f.driver).dispute(id);
      await expect(f.pool.refundExpired(id)).to.be.reverted;
      await advance(2 * DAY);
      await f.pool.connect(f.outsider).refundExpired(id);
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("600"));
      expect(await f.pool.reserveBalance()).to.equal(0n);
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(0n);
      await expect(f.pool.refundExpired(id)).to.be.reverted;
      await expect(f.pool.connect(f.resolver).resolve(id, 7000, 40, reading.receiptHash)).to.be.reverted;
    });

    it("releases an expired session that never received a reading", async function () {
      const id = await openSession(f);
      await expect(f.pool.refundExpired(id)).to.be.reverted;
      await advance(DAY);
      await f.pool.refundExpired(id);
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("600"));
      await expect(submitReading(f, id)).to.be.reverted;
    });

    it("cannot settle an over-budget report without a correction", async function () {
      const id = await openSession(f, { deposit: credit("400") });
      await submitReading(f, id);
      expect((await f.pool.getSession(id)).status).to.equal(3n);
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(0n);
      // A normal settle path must never allocate more than the deposited credits.
      await advance(DAY);
      await expect(f.pool.settle(id)).to.be.reverted;
      await expect(f.pool.connect(f.resolver).resolve(id, 8200, 60, reading.receiptHash)).to.be.reverted;
      await expect(f.pool.connect(f.resolver).resolve(id, 8201, 1, reading.receiptHash)).to.be.reverted;
      await f.pool.connect(f.resolver).resolve(id, 7000, 30, hash("within-budget receipt"));
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("30"));
      expect(await f.pool.claimable(f.energyOwner.address)).to.equal(credit("280"));
    });

    it("holds inconsistent readings and permits an accepted zero delivery", async function () {
      const id = await openSession(f);
      await expect(submitReading(f, id, { ...reading, receiptHash: ethers.ZeroHash })).to.be.reverted;
      await submitReading(f, id, { ...reading, minutes: 0 });
      expect((await f.pool.getSession(id)).status).to.equal(3n);
      await expect(f.pool.connect(f.resolver).resolve(id, 1, 0, reading.receiptHash)).to.be.reverted;
      await f.pool.connect(f.resolver).resolve(id, 0, 0, hash("corrected zero delivery"));
      expect(await f.pool.claimable(f.driver.address)).to.equal(credit("600"));
      expect(await f.pool.reserveBalance()).to.equal(0n);
    });
  });

  describe("reserve maintenance", function () {
    it("requires distinct partner approvals and pays only from the available reserve", async function () {
      await settledSession(f);
      const create = f.pool.connect(f.chargerOwner);
      const evidence = hash("charger socket replacement invoice");
      await expect(f.pool.connect(f.outsider).proposeMaintenance(
        f.technician.address, credit("4"), evidence,
      )).to.be.reverted;
      await expect(create.proposeMaintenance(f.technician.address, credit("10"), evidence)).to.be.reverted;
      const id = await create.proposeMaintenance.staticCall(f.technician.address, credit("4"), evidence);
      await create.proposeMaintenance(f.technician.address, credit("4"), evidence);

      await expect(f.pool.executeMaintenance(id)).to.be.reverted;
      await expect(create.approveMaintenance(id)).to.be.reverted;
      await expect(f.pool.connect(f.outsider).approveMaintenance(id)).to.be.reverted;
      await f.pool.connect(f.parkingOwner).approveMaintenance(id);
      await f.pool.executeMaintenance(id);
      expect(await f.pool.reserveBalance()).to.equal(credit("5"));
      expect(await f.pool.claimable(f.technician.address)).to.equal(credit("4"));
      await expect(f.pool.executeMaintenance(id)).to.be.reverted;
      await f.pool.connect(f.technician).withdraw();
      expect(await f.token.balanceOf(f.technician.address)).to.equal(credit("4"));
    });

    it("rechecks available funds when competing approved proposals are executed", async function () {
      await settledSession(f);
      const create = f.pool.connect(f.chargerOwner);
      const ids = [];
      for (const description of ["first invoice", "second invoice"]) {
        const args = [f.technician.address, credit("6"), hash(description)];
        const id = await create.proposeMaintenance.staticCall(...args);
        await create.proposeMaintenance(...args);
        await f.pool.connect(f.parkingOwner).approveMaintenance(id);
        ids.push(id);
      }
      await f.pool.executeMaintenance(ids[0]);
      await expect(f.pool.executeMaintenance(ids[1])).to.be.reverted;
      expect(await f.pool.reserveBalance()).to.equal(credit("3"));
      expect(await f.pool.claimable(f.technician.address)).to.equal(credit("6"));
    });
  });

  describe("receipt integrity", function () {
    it("accepts the included receipt and rejects a modified receipt or proof", async function () {
      await settledSession(f);
      const leaf = reading.receiptHash;
      const sibling = hash("independent second receipt");
      const root = merkleParent(leaf, sibling);
      await expect(f.pool.connect(f.outsider).publishReceiptRoot(root)).to.be.reverted;

      // The publisher is the authorised simulator. An ID comes from the same call.
      const publisher = f.pool.connect(f.simulator);
      const batch = await publisher.publishReceiptRoot.staticCall(root);
      await publisher.publishReceiptRoot(root);
      await expect(publisher.publishReceiptRoot(root)).to.be.reverted;
      await expect(publisher.publishReceiptRoot(ethers.ZeroHash)).to.be.reverted;
      expect(await f.pool.receiptRoots(batch)).to.equal(root);
      expect(await f.pool.verifyReceipt(batch, leaf, [sibling])).to.equal(true);
      expect(await f.pool.verifyReceipt(batch, sibling, [leaf])).to.equal(true);
      expect(await f.pool.verifyReceipt(batch, hash("modified receipt"), [sibling])).to.equal(false);
      expect(await f.pool.verifyReceipt(batch, leaf, [hash("incorrect sibling")])).to.equal(false);
      expect(await f.pool.verifyReceipt(batch, leaf, [])).to.equal(false);
    });
  });
});
