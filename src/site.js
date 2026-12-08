import { initStory } from "./story-motion.js";

const toggle = document.querySelector(".menu-toggle");
const nav = document.querySelector(".site-nav");
const header = document.querySelector(".site-header");
header.classList.add("has-menu");
toggle.hidden = false;

function setMenu(open) {
  toggle.setAttribute("aria-expanded", String(open));
  header.toggleAttribute("data-menu", open);
}

toggle.addEventListener("click", () => setMenu(toggle.getAttribute("aria-expanded") !== "true"));
nav.addEventListener("click", event => {
  const link = event.target.closest("a");
  if (!link) return;
  setMenu(false);
  if (link.hash) {
    const destination = document.getElementById(link.hash.slice(1));
    if (destination) {
      destination.tabIndex = -1;
      destination.focus({ preventScroll: true });
    }
  }
});
header.addEventListener("keydown", event => {
  if (event.key === "Escape" && header.hasAttribute("data-menu")) {
    setMenu(false);
    toggle.focus();
  }
});

const disposeStory = initStory();
window.addEventListener("pagehide", event => {
  if (!event.persisted) disposeStory?.();
});
