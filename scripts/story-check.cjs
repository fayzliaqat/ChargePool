const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdir } = require("node:fs/promises");
const { chromium } = require("playwright");

const base = process.env.CHARGEPOOL_URL || `http://127.0.0.1:${process.env.CHARGEPOOL_PORT || 4173}`;
const screenshotDir = process.env.CHARGEPOOL_STORY_SCREENSHOTS;
const storySelector = "#story[data-story]";
const stageSelector = `${storySelector} [data-stage]`;
const steps = [
  { id: "deposit", progress: 0.10, evidence: /\b600\b/ },
  { id: "review", progress: 0.34, evidence: /\b6\b.*\b60\b/is },
  { id: "settle", progress: 0.61, evidence: /\b180\b/ },
  { id: "verify", progress: 0.86, evidence: /original receipt.*6 kWh.*matches.*edited receipt.*7 kWh.*doesn.t match/is }
];

function chapter(page, id) {
  return page.locator(`${stageSelector} [data-chapter="${id}"]`);
}

async function capture(page, name) {
  if (screenshotDir) {
    await page.screenshot({ path: path.join(screenshotDir, name + ".png"), animations: "disabled" });
  }
}

async function goToStoryProgress(page, progress) {
  await page.locator(storySelector).evaluate((story, progress) => {
    const stage = story.querySelector("[data-stage]");
    const travel = story.getBoundingClientRect().height - stage.getBoundingClientRect().height;
    const top = Number.parseFloat(getComputedStyle(stage).top) || 0;
    window.scrollTo({
      top: window.scrollY + story.getBoundingClientRect().top - top + travel * progress,
      behavior: "instant"
    });
  }, progress);
}

async function expectChapter(page, id) {
  await page.waitForFunction(({ stageSelector, id }) =>
    document.querySelector(stageSelector)?.dataset.active === id, { stageSelector, id });
  const drawing = chapter(page, id).locator(".diagram .diagram-surface");
  await drawing.waitFor();
  assert.ok(await drawing.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= innerHeight + 1;
  }), `Chapter ${id} diagram is clipped by the viewport`);
  for (const step of steps.filter(step => step.id !== id)) {
    assert.equal(await chapter(page, step.id).isVisible(), false, `Inactive chapter ${step.id} is visible`);
  }
}

async function expectNoOverflow(page) {
  const viewport = page.viewportSize();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    `Horizontal overflow at ${viewport.width} × ${viewport.height}`
  );
}

async function openHomepage(page) {
  const response = await page.goto(base, { waitUntil: "domcontentloaded" });
  assert.equal(response.status(), 200);
  await page.getByRole("heading", { level: 1, name: /Every charge\.\s*Accounted for\./i }).waitFor();
  await page.getByRole("link", { name: "Open demo", exact: true }).first().waitFor();
  const hero = page.getByRole("img", { name: /electric car plugged into a charging station/i });
  await hero.evaluate(async image => {
    await image.decode();
    if (image.naturalWidth < 1) throw new Error("The homepage illustration failed to load.");
  });
}

function watchStoryMedia(page) {
  const requests = [];
  page.on("request", request => {
    if (/\/(?:media\/story\/|assets\/[^/]+\.(?:mp4|webm))/i.test(new URL(request.url()).pathname)) {
      requests.push(request.url());
    }
  });
  return requests;
}

async function checkVisibleCopy(page) {
  const copy = await page.locator("body").innerText();
  const removed = [
    /\bCPT\b/i,
    /\bEV charging settlements\b/i,
    /local prototype using/i,
    /\b0[1-3]\s*\/\s*03\b/,
    /local EVM\s*·\s*test credits/i,
    /University of Management and Technology/i
  ];
  for (const pattern of removed) assert.doesNotMatch(copy, pattern);
  assert.match(copy, /\bcredits\b/i);
  const fonts = await page.locator("h1, main h2, main p, .site-nav a").evaluateAll(nodes =>
    nodes.map(node => getComputedStyle(node).fontFamily.split(",")[0].replaceAll('"', "").toLowerCase()));
  assert.ok(fonts.length > 4);
  assert.deepEqual([...new Set(fonts)], ["georgia"], "Homepage should use the hero typeface consistently");
  assert.equal(await page.locator("video, canvas, img[src*='/media/story/']").count(), 0);
}

async function expectProgressChange(page, previous, direction) {
  const next = await page.waitForFunction(({ stageSelector, previous, direction }) => {
    const stage = document.querySelector(stageSelector);
    const value = Number.parseFloat(getComputedStyle(stage).getPropertyValue("--chapter-progress"));
    return Number.isFinite(value) && value >= 0 && value <= 1 &&
      (previous === null || (value - previous) * direction > 0.035) ? { value } : null;
  }, { stageSelector, previous, direction });
  return (await next.jsonValue()).value;
}

async function checkDesktop(page) {
  const media = watchStoryMedia(page);
  await openHomepage(page);
  await checkVisibleCopy(page);
  await expectNoOverflow(page);
  await capture(page, "desktop-opening");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Skip to content");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash.length > 0);
  assert.equal(await page.evaluate(() => document.getElementById(location.hash.slice(1))?.tagName), "MAIN");

  await page.getByRole("link", { name: "How it works", exact: true }).first().click();
  await page.waitForURL("**/#story");
  for (const step of steps) {
    await goToStoryProgress(page, step.progress);
    await expectChapter(page, step.id);
    assert.equal(await page.locator(stageSelector).evaluate(stage => getComputedStyle(stage).position), "sticky");
    assert.match(await chapter(page, step.id).innerText(), step.evidence);
    await capture(page, "desktop-" + step.id);
  }

  await goToStoryProgress(page, 0.08);
  await expectChapter(page, "deposit");
  const start = await expectProgressChange(page, null, 1);
  await goToStoryProgress(page, 0.17);
  const later = await expectProgressChange(page, start, 1);
  await expectChapter(page, "deposit");
  await goToStoryProgress(page, 0.08);
  await expectProgressChange(page, later, -1);

  await goToStoryProgress(page, steps[1].progress);
  await expectChapter(page, "review");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectChapter(page, "review");
  await page.setViewportSize({ width: 768, height: 900 });
  await goToStoryProgress(page, steps[2].progress);
  await expectChapter(page, "settle");
  await expectNoOverflow(page);
  await capture(page, "tablet-settlement");
  assert.deepEqual(media, [], "The diagram story should not fetch the previous video or frame sequence");

  const skip = page.getByRole("link", { name: /skip to.+example/i }).first();
  await skip.click();
  await page.waitForURL("**/#example");
  const table = page.locator("#example table");
  await table.waitFor();
  const numbers = await table.locator("tbody tr td:last-child").allTextContents();
  const parsed = numbers.map(number => Number(number.match(/\d+/)?.[0]));
  assert.deepEqual(parsed.sort((a, b) => a - b), [12, 18, 36, 54, 180, 300]);
  assert.equal(parsed.reduce((total, share) => total + share, 0), 600);
  assert.match(await table.locator("tfoot").innerText(), /\b600\b/);
  await capture(page, "tablet-example");
  const links = await page.getByRole("link", { name: "Open demo", exact: true }).all();
  assert.ok(links.length > 1, "Expected demo actions at the entry and end");
  for (const link of links) assert.equal(new URL(await link.getAttribute("href"), base).pathname, "/demo/");
  await links.at(-1).click();
  await page.waitForURL("**/demo/");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.getByRole("heading", { name: /start a session/i }).waitFor();
  await page.getByRole("link", { name: "ChargePool home", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/");
}

async function checkMobile(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await openHomepage(page);
    await expectNoOverflow(page);
    await capture(page, "mobile-opening");
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    const target = await menu.boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44, "Mobile menu target is below 44 px");
    await menu.press("Enter");
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    assert.ok(await menu.evaluate(button => button === document.activeElement));
    await menu.click();
    await page.locator("#site-nav").getByRole("link", { name: "How it works", exact: true }).click();
    await page.waitForURL("**/#story");
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await goToStoryProgress(page, steps[1].progress);
    await expectChapter(page, "review");
    await capture(page, "mobile-review");
    await goToStoryProgress(page, steps[2].progress);
    await expectChapter(page, "settle");
    await capture(page, "mobile-settle");
    await page.getByRole("link", { name: /skip to.+example/i }).first().click();
    await page.waitForURL("**/#example");
    assert.ok(await menu.evaluate(button => button.getBoundingClientRect().top >= 0 &&
      button.getBoundingClientRect().bottom <= innerHeight), "Header no longer visible after story");

    await page.setViewportSize({ width: 320, height: 680 });
    await expectNoOverflow(page);
    await goToStoryProgress(page, steps[2].progress);
    await expectChapter(page, "settle");
    await capture(page, "narrow-settlement");
    await page.setViewportSize({ width: 740, height: 390 });
    await checkStatic(page);
  } finally {
    await page.close();
  }
}

async function checkStatic(page) {
  for (const step of steps) await chapter(page, step.id).locator(".diagram .diagram-surface").waitFor();
  assert.notEqual(await page.locator(stageSelector).evaluate(stage => getComputedStyle(stage).position), "sticky");
  await expectNoOverflow(page);
}

async function checkFallback(browser, mode) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    ...(mode === "reduced-motion" ? { reducedMotion: "reduce" } : { javaScriptEnabled: false })
  });
  const media = watchStoryMedia(page);
  try {
    await openHomepage(page);
    await checkStatic(page);
    assert.deepEqual(media, []);
    await capture(page, mode);
  } finally {
    await page.close();
  }
}

async function main() {
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await checkDesktop(page);
    assert.deepEqual(errors, []);
    console.log("Passed: four diagrams, scroll progress, reverse scrolling, typography, copy, settlement amounts and demo route.");
    await checkMobile(browser);
    console.log("Passed: mobile menu, keyboard dismissal, chapter changes and width checks at 390, 320 and 740 × 390.");
    await checkFallback(browser, "reduced-motion");
    await checkFallback(browser, "no-javascript");
    console.log("Passed: all diagrams render without pinning in reduced-motion and JavaScript-disabled views.");
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
