const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdir } = require("node:fs/promises");
const { chromium } = require("playwright");

const base = process.env.CHARGEPOOL_URL || `http://127.0.0.1:${process.env.CHARGEPOOL_PORT || 4173}`;
const screenshotDir = path.join(__dirname, "../docs/screenshots");
const snapshots = process.argv.includes("--screenshots");
const publicStation = "lahore-jt-01";
const homeStation = "lahore-home-595";

function stateUrl(station) {
  const url = new URL("/api/state", base);
  if (station) url.searchParams.set("station", station);
  return url;
}

async function main() {
  if (snapshots) await mkdir(screenshotDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1380, height: 1000 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base + "/demo/");
    if (new URL(page.url()).pathname === "/login") {
      assert.ok(process.env.DEMO_PASSWORD, "Set DEMO_PASSWORD in the test environment to open the demo.");
      await page.getByLabel("Password", { exact: true }).fill(process.env.DEMO_PASSWORD);
      await page.getByRole("button", { name: "Open demo", exact: true }).click();
    }
    await page.getByRole("heading", { name: "Start a session", exact: true }).waitFor();
    // Use the page's same-origin requests so a protected demo keeps its session cookie.
    const readState = station => page.evaluate(async url => {
      const response = await fetch(url);
      return { status: response.status, data: await response.json() };
    }, stateUrl(station).href);
    const ledger = async station => {
      const { status, data } = await readState(station);
      assert.equal(status, 200);
      assert.equal(data.totals.balanced, true);
      return data;
    };
    const initial = await ledger();
    const homeInitial = await ledger(homeStation);
    assert.equal(initial.sessions.length, 0, "Start a fresh instance before the browser check.");
    assert.equal(homeInitial.sessions.length, 0, "The home charging ledger must also be fresh.");
    assert.equal(initial.station.id, publicStation);
    assert.equal(initial.station.name, "Aramco Charging Station, Johar Town");
    assert.equal(homeInitial.station.id, homeStation);
    assert.equal(homeInitial.station.name, "House No. 595, Sector A1");
    assert.notEqual(initial.contractAddress, homeInitial.contractAddress);
    assert.notEqual(initial.tokenAddress, homeInitial.tokenAddress);
    assert.equal((await readState("unknown-station")).status, 404);
    const button = name => page.getByRole("button", { name, exact: true });
    const first = () => page.locator(".session").first();
    const wait = text => page.getByText(text, { exact: true }).first().waitFor();
    const capture = name => snapshots && page.screenshot({ path: path.join(screenshotDir, name + ".png"), fullPage: true });
    const switchTo = name => button(name).click();
    const confirmed = () => page.getByText(/^Transaction confirmed/).waitFor();
    const stationPicker = page.getByRole("button", { name: /^Charging station:/ });
    const selectStation = async (id, rate) => {
      const name = id === homeStation ? homeInitial.station.name : initial.station.name;
      await stationPicker.click();
      await page.locator(".station-option").filter({ hasText: name }).click();
      await page.locator(".tariff-line").getByText(rate, { exact: true }).waitFor();
      assert.equal(await stationPicker.getAttribute("aria-label"), "Charging station: " + name);
    };
    const fund = async () => {
      await page.getByLabel("Deposit (credits)").fill("600");
      await page.getByLabel(/Accept rate plan/).check();
      await button("Agree and deposit").click();
      await first().getByText("Awaiting reading", { exact: true }).waitFor();
    };
    const submit = async (wh, minutes, force = false) => {
      await first().getByLabel("Requested energy (Wh)").fill(String(wh));
      await first().getByLabel("Duration (min)").fill(String(minutes));
      if (force) await first().getByLabel(/Use the full reading/).check();
      await first().getByRole("button", { name: "Submit reading", exact: true }).click();
    };

    assert.equal(await stationPicker.getAttribute("aria-label"), "Charging station: " + initial.station.name);
    await fund();
    let state = await ledger();
    assert.equal(state.totals.escrow, "600.0");
    assert.match(await first().locator(".card-head small").innerText(), /\b(?:0?[1-9]|1[0-2]):[0-5]\d\s*(?:am|pm)\b.*PKT/i);
    await capture("01-funded-session");
    await submit(6000, 60);
    await wait("Under review");
    await button("Skip the review wait").click();
    await button("Pay and split the bill").click();
    await first().getByText("Settled", { exact: true }).waitFor();
    state = await ledger();
    const firstSession = state.sessions[0];
    assert.equal(firstSession.finalBill, "420.0");
    assert.deepEqual(firstSession.allocation, {
      energy: "300.0", commission: "12.0", reserve: "18.0",
      charger: "54.0", parking: "36.0", refund: "180.0"
    });
    await capture("02-settled-session");
    console.log("Passed: typed agreement, 600 credits escrow, reading, review and 420 credits settlement.");

    await fund();
    await submit(20000, 60, true);
    await first().getByText("Disputed", { exact: true }).waitFor();
    await button("Confirm corrected bill").click();
    await first().getByText("Settled", { exact: true }).waitFor();
    state = await ledger();
    assert.equal(state.sessions[0].proposedBill, "1120.0");
    assert.equal(state.sessions[0].finalBill, "210.0");
    console.log("Passed: over-budget reading held, then resolved to 210 credits.");

    await switchTo("Partners");
    await button("Request a repair payment").click();
    await wait("1 / 2 approved");
    assert.equal(await button("Approve as charger owner").isEnabled(), false);
    assert.equal(await button("Set aside repair payment").isEnabled(), false);
    await button("Approve as parking host").click();
    await wait("2 / 2 approved");
    await button("Set aside repair payment").click();
    await wait("Payment set aside");
    state = await ledger();
    assert.equal(state.totals.reserve, "17.0");
    assert.equal(state.wallets.find(w => w.role === "repair").claimable, "10.0");
    await capture("03-partner-payout");
    await page.locator(".wallet-row").filter({ hasText: "Maintenance vendor" }).getByRole("button", { name: "Withdraw" }).click();
    await confirmed();
    assert.equal((await ledger()).wallets.find(w => w.role === "repair").balance, "10.0");
    console.log("Passed: two-wallet approval, reserve deduction and vendor withdrawal.");

    await switchTo("Audit");
    await button("Save receipt batch").click();
    await page.getByLabel("Receipt batch").locator("option").nth(1).waitFor({ state: "attached" });
    await button("Verify receipt").click();
    await wait("Receipt verified");
    await capture("04-merkle-verification");
    await button("Test an edited receipt").click();
    await wait("Altered receipt rejected");
    await capture("05-altered-receipt");
    const download = page.waitForEvent("download");
    await button("Download receipt").click();
    assert.match((await download).suggestedFilename(), /^chargepool-[0-9a-f]{8}\.json$/);
    console.log("Passed: Merkle anchor, valid proof, altered-reading rejection and receipt download.");

    await switchTo("Rates");
    await page.getByLabel("Energy (credits per kWh)").fill("55");
    await button("Save new rates").click();
    await wait("Current rates · v2");
    state = await ledger();
    assert.equal(state.tariff.energy, "55.0");
    assert.ok(state.sessions.every(s => s.tariffVersion === 1));
    await switchTo("Sessions");
    await fund();
    await button("Skip to deposit expiry").click();
    await button("Refund expired deposit").click();
    await first().getByText("Refunded", { exact: true }).waitFor();
    state = await ledger();
    assert.equal(state.sessions[0].tariffVersion, 2);
    assert.equal(state.totals.escrow, "0.0");
    await button("Withdraw driver credits").click();
    await confirmed();
    assert.equal((await ledger()).wallets.find(w => w.role === "driver").balance, "9370.0");
    console.log("Passed: tariff snapshot, no-reading timeout refund and driver withdrawal.");

    const publicBeforeSwitch = await ledger();
    await stationPicker.click();
    await capture("07-station-picker");
    await stationPicker.press("Escape");
    await selectStation(homeStation, "60 credits");
    assert.equal(await page.locator(".session").count(), 0, "Switching stations must show the selected ledger.");
    await page.locator(".tariff-line").getByText("2 credits", { exact: true }).waitFor();
    const homeBeforeSession = await ledger(homeStation);
    assert.equal(homeBeforeSession.tariff.energy, "60.0");
    assert.equal(homeBeforeSession.tariff.service, "2.0");
    await fund();
    await submit(6000, 60);
    await wait("Under review");
    await button("Skip the review wait").click();
    await button("Pay and split the bill").click();
    await first().getByText("Settled", { exact: true }).waitFor();
    const home = await ledger(homeStation);
    assert.equal(home.sessions.length, 1);
    assert.equal(home.sessions[0].finalBill, "480.0");
    assert.equal(home.sessions[0].allocation.refund, "120.0");
    await capture("06-home-charging");
    await switchTo("Rates");
    await page.getByLabel("Energy (credits per kWh)").fill("62");
    await button("Save new rates").click();
    await wait("Current rates · v2");
    assert.equal((await ledger(homeStation)).tariff.energy, "62.0");
    await switchTo("Sessions");

    await selectStation(publicStation, "55 credits");
    await first().getByText("Refunded", { exact: true }).waitFor();
    const publicAfterSwitch = await ledger();
    assert.deepEqual(publicAfterSwitch.sessions, publicBeforeSwitch.sessions);
    assert.deepEqual(publicAfterSwitch.totals, publicBeforeSwitch.totals);
    assert.equal(publicAfterSwitch.tariff.version, 2);
    assert.equal(home.tariff.version, 1);
    assert.equal(await page.locator(".session").count(), publicBeforeSwitch.sessions.length);
    console.log("Passed: station picker, home rate and settlement, and isolation of both ledgers.");

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ["Sessions", "Partners", "Audit", "Rates"]) {
        await switchTo(tab);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${tab} overflows at ${width}px`);
      }
    }
    assert.deepEqual(errors, []);
    console.log("Passed: all four views fit 390 px and 320 px viewports with no browser exceptions.");
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
