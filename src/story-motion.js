import { getBeat, getPacing } from "./story-timeline.js";

export function initStory(root = document.querySelector("#story[data-story]")) {
  const stage = root?.querySelector("[data-stage]");
  const chapters = [...(stage?.querySelectorAll("[data-chapter]") || [])];
  const progressBar = stage?.querySelector("[data-progress]");
  if (!stage || !chapters.length) return () => {};

  const narrow = window.matchMedia("(max-width: 760px)");
  const compact = window.matchMedia("(max-height: 580px)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const queries = [narrow, compact, reduced];
  let pacing;
  let animationId = 0;
  let top = 0;
  let travel = 1;
  let needsMeasure = true;

  function selectChapter(name) {
    if (stage.dataset.active === name) return;
    stage.dataset.active = name;
    for (const card of chapters) card.hidden = card.dataset.chapter !== name;
  }

  function update() {
    animationId = 0;
    if (!pacing) return;
    if (needsMeasure) {
      top = Number.parseFloat(getComputedStyle(stage).top) || 0;
      travel = Math.max(1, root.offsetHeight - stage.offsetHeight);
      needsMeasure = false;
    }
    const scroll = Math.min(1, Math.max(0, (top - root.getBoundingClientRect().top) / travel));
    const beat = getBeat(pacing, scroll);
    selectChapter(beat.chapter);
    stage.style.setProperty("--chapter-progress", beat.progress);
    if (progressBar) progressBar.style.transform = `scaleX(${scroll})`;
  }

  function schedule() {
    if (pacing && !animationId && !document.hidden) animationId = requestAnimationFrame(update);
  }

  function onResize() {
    needsMeasure = true;
    schedule();
  }

  function reset() {
    pacing = undefined;
    delete stage.dataset.active;
    delete root.dataset.storyReady;
    root.style.removeProperty("--story-travel");
    stage.style.removeProperty("--chapter-progress");
    progressBar?.style.removeProperty("transform");
    for (const chapter of chapters) chapter.hidden = false;
  }

  function configure() {
    if (compact.matches || reduced.matches) return reset();
    try {
      pacing = getPacing(chapters, narrow.matches ? "mobile" : "desktop");
    } catch {
      return reset();
    }
    root.style.setProperty("--story-travel", `${pacing.total}svh`);
    root.dataset.storyReady = "true";
    selectChapter(stage.dataset.active ?? chapters[0].dataset.chapter);
    onResize();
  }

  const resize = new ResizeObserver(onResize);
  resize.observe(stage);
  resize.observe(root);
  for (const query of queries) query.addEventListener("change", configure);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", schedule);
  configure();
  return () => {
    cancelAnimationFrame(animationId);
    resize.disconnect();
    for (const query of queries) query.removeEventListener("change", configure);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", schedule);
    reset();
  };
}
