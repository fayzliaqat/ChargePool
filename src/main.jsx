import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChargingDoodle, DemoIcon } from "./demo-art.jsx";
import "./style.css";

const statuses = ["Unknown", "Awaiting reading", "Under review", "Disputed", "Settled", "Refunded"];
const eventNames = {
  TariffCreated: "Rates updated", SessionOpened: "Deposit held", ReadingSubmitted: "Reading submitted",
  SessionDisputed: "Session disputed", SessionSettled: "Session settled", SessionRefunded: "Deposit refunded",
  EntitlementClaimed: "Balance withdrawn", MaintenanceProposed: "Maintenance proposed",
  MaintenanceApproved: "Partner approval recorded", MaintenanceExecuted: "Repair payment approved",
  ReceiptRootPublished: "Receipt batch saved"
};
const amount = value => new Intl.NumberFormat("en", { maximumFractionDigits: 3 }).format(Number(value));
const creditPrice = value => `${amount(value)} ${Number(value) === 1 ? "credit" : "credits"}`;
const short = (value, left = 8) => `${value.slice(0, left)}…${value.slice(-5)}`;
const pktClock = new Intl.DateTimeFormat("en-PK", {
  timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true
});
const time = seconds => seconds ? pktClock.formatToParts(seconds * 1000)
  .map(part => part.type === "dayPeriod" ? part.value.toUpperCase() : part.value).join("") + " PKT" : "—";

async function request(path, body, station) {
  const query = station ? `?station=${encodeURIComponent(station)}` : "";
  const res = await fetch(`/api/${path}${query}`, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "The local service could not complete this action.");
  return data;
}

function Status({ code }) {
  return <span className={`status status-${code}`}>{statuses[code]}</span>;
}

function Metric({ label, value, detail, icon }) {
  return <div className="metric">
    <div className="metric-top"><DemoIcon name={icon}/><span>{label}</span></div>
    <strong><span className="metric-number">{amount(value)}</span> credits</strong>
    {detail && <small>{detail}</small>}
  </div>;
}

function Input({ name, label, initial, min = 0, step = 1, max, type = "number" }) {
  return <label>{label}<input required name={name} type={type} defaultValue={initial} min={min} max={max} step={step}/></label>;
}

function Panel({ title, subtitle, children, icon, badge }) {
  return <section className="panel">
    <div className="panel-title">{icon && <DemoIcon name={icon}/>}<h2>{title}</h2>
      {badge && <span className="example-badge">{badge}</span>}
    </div>
    {subtitle && <p className="muted subtitle">{subtitle}</p>}
    {children}
  </section>;
}

function readForm(event) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function SessionDetails({ s, state, act, busy }) {
  const data = { id: s.id };
  const expired = state.block.time >= s.openedAt + state.timings.session;
  const reviewReady = s.status === 2 && state.block.time >= s.reviewEndsAt;
  const disputeExpired = s.status === 3 && state.block.time >= s.disputeEndsAt;
  const advance = target => act("advance", { seconds: Math.max(1, target - state.block.time + 1) });
  function sendReading(event, action) {
    const fields = readForm(event);
    act(action, { ...data, wh: fields.wh, minutes: fields.minutes, force: fields.force === "on" });
  }
  return <article className="session">
    <div className="card-head"><div><strong title={s.id}>Session {s.id.slice(2, 10).toUpperCase()}</strong><small>Rate plan {s.tariffVersion} · {time(s.openedAt)}</small></div><Status code={s.status}/></div>
    <div className="facts">
      <span>Deposit <b>{amount(s.deposit)} credits</b></span>
      {s.payload && <span>Energy <b>{amount(s.energyWh / 1000)} kWh</b></span>}
      {s.payload && <span>Duration <b>{s.minutes} min</b></span>}
      {s.status >= 2 && s.status <= 4 && <span>{s.status === 4 ? "Final bill" : "Proposed bill"} <b>{amount(s.status === 4 ? s.finalBill : s.proposedBill)} credits</b></span>}
    </div>
    {s.status === 1 && !expired && <form className="inset" onSubmit={e => sendReading(e, "reading")}>
      <h3>Enter a charging reading</h3>
      <div className="pair"><Input name="wh" label="Requested energy (Wh)" initial="6000" min={1} max={100000}/>
      <Input name="minutes" label="Duration (min)" initial="60" min={1} max={240}/></div>
      <label className="check"><input type="checkbox" name="force"/> Use the full reading to test a dispute</label>
      <div className="actions"><button disabled={busy}><DemoIcon name="meter"/>Submit reading</button><button disabled={busy} type="button" className="secondary" onClick={() => advance(s.openedAt + state.timings.session)}>Skip to deposit expiry</button></div>
    </form>}
    {s.status === 1 && expired && <button disabled={busy} onClick={() => act("refund", data)}><DemoIcon name="refund"/>Refund expired deposit</button>}
    {s.status === 2 && <div className="inset">
      <h3>Driver review</h3><p className="muted">{reviewReady ? "Review ended." : `Dispute by ${time(s.reviewEndsAt)}`}</p>
      <div className="actions">
        {reviewReady ? <button disabled={busy} onClick={() => act("settle", data)}><DemoIcon name="split"/>Pay and split the bill</button> : <>
          <button disabled={busy} className="secondary" onClick={() => act("dispute", data)}><DemoIcon name="alert"/>Dispute reading</button>
          <button disabled={busy} className="secondary" onClick={() => advance(s.reviewEndsAt)}>Skip the review wait</button>
        </>}
      </div>
    </div>}
    {s.status === 3 && (disputeExpired ? <button disabled={busy} onClick={() => act("refund", data)}><DemoIcon name="refund"/>Refund disputed deposit</button> :
      <form className="inset" onSubmit={e => sendReading(e, "resolve")}>
        <h3>Correct the disputed bill</h3><p className="muted">Deadline {time(s.disputeEndsAt)}</p>
        <div className="pair"><Input name="wh" label="Agreed energy (Wh)" initial={Math.min(3000, s.energyWh)} max={s.energyWh}/>
        <Input name="minutes" label="Agreed time (min)" initial={Math.min(30, s.minutes)} max={s.minutes}/></div>
        <div className="actions"><button disabled={busy}><DemoIcon name="check"/>Confirm corrected bill</button><button className="secondary" disabled={busy} type="button" onClick={() => advance(s.disputeEndsAt)}>Skip to dispute deadline</button></div>
      </form>)}
    {s.allocation && <div className="inset allocation">
      <h3>Where the credits went</h3>
      {Object.entries({ "Energy supplier": "energy", "Platform fee": "commission", "Repair fund": "reserve",
        "Charger owner": "charger", "Parking host": "parking", "Driver refund": "refund" }).map(([label, key]) =>
        <div key={key}><span>{label}</span><b>{amount(s.allocation[key])} credits</b></div>)}
    </div>}
    {s.status === 5 && <p className="muted">{amount(s.deposit)} credits ready to withdraw.</p>}
  </article>;
}

function Sessions({ state, act, busy }) {
  const driver = state.wallets.find(wallet => wallet.role === "driver");
  return <div className="work-grid">
    <div>
      <Panel title="Start a session" icon="charge" badge="Example rates">
        <div className="tariff-line"><div><small>Energy per kWh</small><strong>{creditPrice(state.tariff.energy)}</strong></div>
          <div><small>Service per min</small><strong>{creditPrice(state.tariff.service)}</strong></div></div>
        <form onSubmit={event => act("open", { ...readForm(event), version: state.tariff.version })}>
          <Input name="deposit" label="Deposit (credits)" initial="600" min={0.01} max={99999} step="0.01"/>
          <label className="check"><input required type="checkbox"/> Accept rate plan {state.tariff.version}</label>
          <button disabled={busy}><DemoIcon name="sign"/>Agree and deposit</button>
        </form>
      </Panel>
      <Panel title="Driver wallet" icon="wallet">
        <div className="wallet-info"><span>Available <b>{amount(driver.balance)} credits</b></span><span>Ready to withdraw <b>{amount(driver.claimable)} credits</b></span></div>
        <button className="secondary" disabled={busy || Number(driver.claimable) === 0} onClick={() => act("withdraw", { role: "driver" })}><DemoIcon name="wallet"/>Withdraw driver credits</button>
      </Panel>
    </div>
    <Panel title="Charging sessions" icon="receipt">
      {state.sessions.length ? state.sessions.map(s => <SessionDetails key={s.id} {...{ s, state, act, busy }}/>) :
        <div className="empty">No sessions yet.</div>}
    </Panel>
  </div>;
}

function Partners({ state, act, busy }) {
  return <div className="work-grid wide-left">
    <Panel title="Partner balances" icon="wallet">
      <div className="ownership-note">
        <DemoIcon name="charge"/>
        <p>One host can cover charging, parking and power.</p>
      </div>
      <div className="wallet-list">{state.wallets.filter(w => ["charger","parking","energy","platform","repair"].includes(w.role)).map(w =>
        <div className="wallet-row" key={w.role}><div><b>{w.label}</b><small title={w.address}>{short(w.address)}</small></div>
          <div><b>{amount(w.claimable)} credits</b><small>Ready to withdraw</small></div>
          <button className="secondary" disabled={busy || Number(w.claimable) === 0} onClick={() => act("withdraw", { role: w.role })}>Withdraw</button></div>)}</div>
    </Panel>
    <div>
      <Panel title="Repair fund" icon="repair" subtitle={`${amount(state.totals.reserve)} credits available`}>
        <form onSubmit={event => act("propose", readForm(event))}>
          <div className="pair"><Input name="amount" label="Payment amount (credits)" initial="10" min={0.01} max={99999} step="0.01"/>
            <Input name="note" label="What needs repair?" initial="Connector inspection" type="text"/></div>
          <button disabled={busy || Number(state.totals.reserve) === 0}><DemoIcon name="repair"/>Request a repair payment</button>
        </form>
      </Panel>
      <Panel title="Repair requests" icon="check">
        {state.maintenance.length ? [...state.maintenance].reverse().map(m => <article className="session" key={m.id}>
          <div className="card-head"><div><b>Request #{m.id} · {amount(m.amount)} credits</b><small title={m.evidenceHash}>Evidence {short(m.evidenceHash)}</small></div>
            <span className={`status status-${m.executed ? 4 : 2}`}>{m.executed ? "Payment set aside" : `${m.approvals} / 2 approved`}</span></div>
          {!m.executed && <div className="actions">
            <button className="secondary" disabled={busy || m.chargerApproved} onClick={() => act("approve", { id: m.id, role: "charger" })}>Approve as charger owner</button>
            <button className="secondary" disabled={busy || m.parkingApproved} onClick={() => act("approve", { id: m.id, role: "parking" })}><DemoIcon name="check"/>Approve as parking host</button>
            <button disabled={busy || m.approvals < 2 || Number(m.amount) > Number(state.totals.reserve)} onClick={() => act("execute", { id: m.id })}>Set aside repair payment</button>
          </div>}
        </article>) : <div className="empty compact">No maintenance requests yet.</div>}
      </Panel>
    </div>
  </div>;
}

function Audit({ state, act, busy, proof, setProof }) {
  const settled = state.sessions.filter(s => s.status === 4);
  const [sessionId, setSessionId] = useState("");
  const [batchId, setBatchId] = useState("");
  const selected = sessionId || settled[0]?.id || "";
  const batch = batchId || state.batches.at(-1)?.id || "";
  const receipt = settled.find(s => s.id === selected);

  function saveReceipt() {
    const blob = new Blob([JSON.stringify({ receipt: receipt.payload, hash: receipt.receiptHash }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `chargepool-${receipt.id.slice(2, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="work-grid wide-left">
    <div>
      <Panel title="Receipt verification" icon="receipt">
        <div className="actions"><button disabled={busy || settled.length < 2} onClick={() => act("batch", {})}><DemoIcon name="batch"/>Save receipt batch</button><span className="muted">{settled.length} settled · {state.batches.length} batches</span></div>
        <div className="pair audit-fields">
          <label>Settled receipt<select value={selected} onChange={e => { setSessionId(e.target.value); setProof(null); }}><option value="" disabled>Select receipt</option>
            {settled.map(s => <option key={s.id} value={s.id}>{s.id.slice(2, 10).toUpperCase()} · {amount(s.finalBill)} credits</option>)}</select></label>
          <label>Receipt batch<select value={batch} onChange={e => { setBatchId(e.target.value); setProof(null); }}><option value="" disabled>Select batch</option>
            {state.batches.map(item => <option key={item.id} value={item.id}>Batch #{item.id} · {short(item.root)}</option>)}</select></label>
        </div>
        <div className="actions">
          <button disabled={busy || !selected || !batch} onClick={() => act("verify", { id: selected, batchId: batch })}><DemoIcon name="scan"/>Verify receipt</button>
          <button className="secondary" disabled={busy || !selected || !batch} onClick={() => act("verify", { id: selected, batchId: batch, tamper: true })}><DemoIcon name="alert"/>Test an edited receipt</button>
          <button className="secondary" disabled={!receipt} onClick={saveReceipt}><DemoIcon name="download"/>Download receipt</button>
        </div>
        {proof && <div className={`inset proof ${proof.valid ? "valid" : "invalid"}`}>
          <div className="proof-heading"><DemoIcon name={proof.valid ? "check" : "alert"}/><h3>{proof.valid ? "Receipt verified" : "Altered receipt rejected"}</h3></div>
          <details className="audit-details">
            <summary>Proof details</summary>
            <small>Receipt hash</small><code>{proof.hash}</code><small>Merkle root</small><code>{proof.root}</code>
            <small>Proof hashes ({proof.proof.length})</small>{proof.proof.map(hash => <code key={hash}>{hash}</code>)}
          </details>
        </div>}
      </Panel>
      <details className="panel blockchain-panel">
        <summary><DemoIcon name="lock"/>Blockchain details</summary>
        <dl className="definition">
        <dt>Chain ID</dt><dd>{state.block.chainId}</dd><dt>Block number</dt><dd>#{state.block.number}</dd>
        <dt>Block hash</dt><dd>{state.block.hash}</dd><dt>Parent hash</dt><dd>{state.block.parentHash}</dd>
        <dt>Escrow address</dt><dd>{state.contractAddress}</dd><dt>Test credit address</dt><dd>{state.tokenAddress}</dd>
        </dl>
      </details>
    </div>
    <Panel title="Transaction activity" icon="receipt">
      <div className="event-list">{state.activity.map(e => <div key={`${e.tx}-${e.index}`}><b>{eventNames[e.name] || e.name}</b>
        <small title={e.tx}>Block {e.block} · {short(e.tx, 12)}</small></div>)}</div>
    </Panel>
  </div>;
}

function Tariffs({ state, act, busy }) {
  const t = state.tariff;
  return <div className="work-grid">
    <Panel title={`Current rates · v${t.version}`} icon="sliders" badge="Example rates">
      <dl className="definition"><dt>Energy price</dt><dd>{creditPrice(t.energy)} per kWh</dd><dt>Service fee</dt><dd>{creditPrice(t.service)} per minute</dd>
        <dt>Platform fee</dt><dd>{t.commissionBps / 100}% of service fee</dd><dt>Repair fund</dt><dd>{t.reserveBps / 100}% of service fee</dd>
        <dt>Remaining service fee</dt><dd>60% charger owner, 40% parking host</dd></dl>
    </Panel>
    <Panel title="Update the rates" icon="sliders">
      <form key={t.version} onSubmit={event => act("tariff", readForm(event))}>
        <div className="pair"><Input name="energy" label="Energy (credits per kWh)" initial={t.energy} min={0.01} step="0.01"/>
          <Input name="service" label="Service (credits per min)" initial={t.service} step="0.01"/>
          <Input name="commission" label="Platform fee (%)" initial={t.commissionBps / 100} max={100}/>
          <Input name="reserve" label="Repair fund (%)" initial={t.reserveBps / 100} max={100}/></div>
        <button disabled={busy}><DemoIcon name="sliders"/>Save new rates</button>
      </form>
    </Panel>
  </div>;
}

const tabIcons = { Sessions: "charge", Partners: "wallet", Audit: "receipt", Rates: "sliders" };

function StationPicker({ state, blocked, onSelect }) {
  const picker = useRef(null);
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = event => { if (!picker.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return <div className="station-picker" ref={picker} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} className="station-choice" aria-label={`Charging station: ${state.station.name}`}
      aria-expanded={open} aria-controls="station-options" disabled={blocked} onClick={() => setOpen(!open)}>
      <DemoIcon name="charge"/><span>{state.station.name}</span>
    </button>
    <div id="station-options" className="station-options" hidden={!open}>
      {state.stations.map(station => <button key={station.id} type="button" className="station-option"
        aria-pressed={station.id === state.station.id} onClick={() => {
          setOpen(false);
          trigger.current?.focus();
          onSelect(station.id);
        }}>
        <DemoIcon name={station.kind === "home" ? "home" : "charge"}/>
        <span><strong>{station.name}</strong><small>{station.kind === "home" ? "Example home" : "Public station"}</small></span>
        {station.id === state.station.id && <DemoIcon name="check"/>}
      </button>)}
    </div>
  </div>;
}

function App() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [switchingStation, setSwitchingStation] = useState(false);
  const [tab, setTab] = useState("Sessions");
  const [notice, setNotice] = useState(null);
  const [proof, setProof] = useState(null);
  const stationId = state?.station.id;
  const blocked = busy || switchingStation;
  const refresh = async id => setState(await request("state", undefined, id));
  useEffect(() => { refresh().catch(error => setNotice({ error: error.message })); }, []);

  async function changeStation(id) {
    if (blocked || id === stationId) return;
    setSwitchingStation(true);
    setNotice(null);
    try {
      await refresh(id);
      setProof(null);
    } catch (error) {
      setNotice({ error: error.message });
    } finally {
      setSwitchingStation(false);
    }
  }

  async function act(action, body) {
    if (blocked) return;
    setBusy(true);
    setNotice(null);
    if (action === "verify") setProof(null);
    try {
      const result = await request(action, body, stationId);
      if (action === "verify") setProof(result);
      else {
        await refresh(stationId);
        setNotice(result.tx ? { tx: result.tx } : { text: "Demo time advanced." });
      }
    } catch (error) {
      setNotice({ error: error.message });
      await refresh(stationId).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header className="top"><div className="top-inner"><a className="brand" href="/" aria-label="ChargePool home"><span className="brand-mark" aria-hidden="true">↯</span>ChargePool</a>
    </div></header>
    <main>
      <section className="hero"><div className="hero-copy"><p className="eyebrow">{state?.station.area || "Lahore"}</p><h1>Charging settlements</h1></div>
        <div className="hero-visual" data-charging={busy}>
          <ChargingDoodle/>
          {state && <div className="station">
            {state.stations ? <StationPicker state={state} blocked={blocked} onSelect={changeStation}/> :
              <p className="notice">This preview is running an older server. Open the latest demo.</p>}
            {state.station.kind === "home" && <span>Example home near the sector park · {state.station.powerKw} kW</span>}
          </div>}
        </div>
      </section>
      {!state && <p className="notice" role="status">{notice?.error || "Loading your sessions…"}</p>}
      {state && <>
        <div className="metrics">
          <Metric label="Deposits held" icon="lock" value={state.totals.escrow}/>
          <Metric label="Ready to withdraw" icon="wallet" value={state.totals.claimable}/>
          <Metric label="Repair fund" icon="repair" value={state.totals.reserve}/>
          <Metric label="Total credits held" icon="charge" value={state.totals.contract} detail={state.totals.balanced ? undefined : "Balance mismatch"}/>
        </div>
        <nav aria-label="Dashboard sections">{Object.entries(tabIcons).map(([label, icon]) =>
          <button key={label} type="button" className={`tab ${tab === label ? "active" : ""}`} aria-current={tab === label ? "page" : undefined}
            onClick={() => { setNotice(null); setTab(label); }}><DemoIcon name={icon}/>{label}</button>)}</nav>
        <div className="status-line" aria-live="polite">
          {switchingStation ? <div className="notice">Switching station…</div> :
            busy ? <div className="notice">Saving to the blockchain…</div> : notice && <div className={`notice ${notice.error ? "error" : ""}`} title={notice.tx}>
            {notice.error || notice.text || `Transaction confirmed · ${short(notice.tx, 12)}`}</div>}
        </div>
        <div key={`${stationId}-${tab}`} className="tab-content">
          {tab === "Sessions" && <Sessions state={state} act={act} busy={blocked}/>}
          {tab === "Partners" && <Partners state={state} act={act} busy={blocked}/>}
          {tab === "Audit" && <Audit state={state} act={act} busy={blocked} proof={proof} setProof={setProof}/>}
          {tab === "Rates" && <Tariffs state={state} act={act} busy={blocked}/>}
        </div>
      </>}
    </main>
  </>;
}

createRoot(document.getElementById("root")).render(<App/>);
