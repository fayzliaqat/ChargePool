import React from "react";

const drawings = {
  home: <><path d="m3 11 9-8 9 8m-16-2v12h14V9m-9 12v-6h4v6"/><path d="M16 5V3h3v4"/></>,
  charge: <><rect x="3" y="3" width="10" height="17" rx="2"/><path d="M6 7h4m-2 3-2 4h4l-2 3m5-3h2c2 0 2 4 4 4 1 0 2-1 2-2V8m-2-3v3h4V5m-3 0V3m2 2V3"/></>,
  wallet: <><path d="M20 7V5a2 2 0 0 0-2-2L5 6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5"/><path d="M21 11h-5a2 2 0 0 0 0 4h5m-5-2h.01"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
  repair: <path d="M14 6a4 4 0 0 0-5 5l-5 5a2.1 2.1 0 0 0 3 3l5-5a4 4 0 0 0 5-5l-3 3-2-2 2-4Z"/>,
  receipt: <><path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z"/><path d="M8 7h8m-8 4h7m-7 4h4"/></>,
  sliders: <><path d="M4 6h6m4 0h6M4 12h11m4 0h1M4 18h2m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="8" cy="18" r="2"/></>,
  check: <><circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.4 2.5 4.6-5"/></>,
  alert: <><path d="M12 4 22 20H2L12 4Z"/><path d="M12 9v5m0 3h.01"/></>,
  sign: <><path d="M11 3H5v18h14v-7M8 7h3m-3 4h2m-2 6h7m-2-4 1-4 6-6 2 2-6 6-3 2Z"/></>,
  meter: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 14a5 5 0 0 1 10 0m-5 0 3-3m-6 5h6"/></>,
  split: <><path d="M4 12h6m0 0 4-6h6m-10 6 4 6h6m-2-14 2 2-2 2m0 8 2 2-2 2"/><circle cx="4" cy="12" r="1.5"/></>,
  refund: <><path d="m8 6-4 4 4 4m-4-4h10a4 4 0 0 1 0 8h-3"/><circle cx="16" cy="6" r="2"/></>,
  batch: <><rect x="8" y="4" width="12" height="13" rx="2"/><path d="M5 8H4v12h12v-1m-5-10h6m-6 4h6"/></>,
  scan: <><path d="M8 4H4v4m12-4h4v4m0 8v4h-4M4 16v4h4m-5-8h18m-13-3V7h8v2m-8 6v2h8v-2"/></>,
  download: <><path d="M12 4v11m-4-4 4 4 4-4M5 16v4h14v-4"/></>
};

export function DemoIcon({ name }) {
  return <svg className="demo-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {drawings[name]}
  </svg>;
}

export function ChargingDoodle() {
  return <svg className="console-doodle" viewBox="0 0 224 124" aria-hidden="true">
    <g fill="none" stroke="#7eb49c" strokeWidth="1.4" strokeLinecap="round" opacity=".5">
      <path d="M10 105h202m-9-20h7M8 92h12m20 21h34m64-1h32"/>
      <path d="M104 28h10m-5-5v10m-83 7h8m-4-4v8"/>
    </g>
    <g stroke="#a4d8be" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path fill="#285647" d="M26 68c8-5 15-21 29-24 10-3 31-4 42-1 13 3 21 11 28 21l13 5c5 2 6 6 6 12v10l-12 3H27c-7 0-10-5-10-10v-8c0-4 4-6 9-8Z"/>
      <path fill="#132d24" d="M38 67c6-8 12-15 20-17 9-2 26-3 35-1 10 2 17 8 23 16l-78 2Z"/>
      <path d="m81 50 1 16m0 5 1 17m6-14h9m-68-1-7 4m105-5h8"/>
      <circle fill="#11291f" cx="43" cy="91" r="12"/><circle fill="#11291f" cx="117" cy="91" r="12"/>
      <circle fill="#5f9a80" cx="43" cy="91" r="4"/><circle fill="#5f9a80" cx="117" cy="91" r="4"/>
      <path fill="#244b39" d="M175 103V38c0-5 3-8 8-8h13c5 0 8 3 8 8v65h-29Z"/>
      <rect x="181" y="39" width="16" height="13" rx="2" fill="#132d24"/>
      <path d="M185 46h8m-24 57h40"/>
    </g>
    <path fill="none" stroke="#8abea5" strokeWidth="2.3" strokeLinecap="round"
      d="M137 78c12-2 12 22 25 21 10-1 10-12 10-22 0-6 2-12 11-13"/>
    <path className="doodle-pulse" fill="none" stroke="#ebce82" strokeWidth="2.3" strokeLinecap="round"
      pathLength="100" d="M137 78c12-2 12 22 25 21 10-1 10-12 10-22 0-6 2-12 11-13"/>
    <circle cx="137" cy="78" r="3.2" fill="#ebce82"/>
    <circle cx="183" cy="64" r="3.2" fill="#ebce82"/>
    <g className="doodle-spark" fill="none" stroke="#ebce82" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m188 9-7 9h6l-3 8 11-11h-6l3-6m14 7h8m-4-4v8"/>
    </g>
  </svg>;
}
