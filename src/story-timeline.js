// Each chapter gets its own distance, in small viewport height units.
export const chapterTravel = {
  deposit: { desktop: 54, mobile: 42 },
  review: { desktop: 58, mobile: 46 },
  settle: { desktop: 73, mobile: 56 },
  verify: { desktop: 55, mobile: 40 }
};

export function getPacing(chapters, mode) {
  let total = 0;
  const beats = chapters.map(chapter => {
    const name = chapter.dataset.chapter;
    const distance = chapterTravel[name]?.[mode];
    if (!(distance > 0)) throw new Error("Missing travel for " + name);
    const start = total;
    total += distance;
    return { name, start, end: total, distance };
  });
  return { beats, total };
}

export function getBeat({ beats, total }, progress) {
  const offset = progress * total;
  const beat = beats.find(item => offset < item.end) || beats.at(-1);
  return {
    chapter: beat.name,
    progress: Math.min(1, Math.max(0, (offset - beat.start) / beat.distance))
  };
}
