import { FormEvent, useState } from 'react';
import { api, day, password, setPassword, usePoll } from './api';
import { Bubbles, Message } from './Chat';

const REASON: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Asked for later',
  CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready',
};
const LANG: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
const STATUS: Record<string, string> = {
  needs_human: 'Needs you', waiting: 'No reply yet', active: 'Talking', saving: 'Saving to TMS', resolved: 'Resolved', closed: 'Closed', opted_out: 'Opted out',
};
const OUTCOME: Record<string, string> = {
  reattempt: 'Re-attempt booked', address: 'Address updated', 'payment-mode': 'Switched to prepaid', rto: 'Returning to seller',
  opted_out: 'Opted out', closed_politely: 'Closed politely',
};
const SOURCE: Record<string, string> = { live: 'Live', eval: 'Eval tests', demo: 'Demo' };

const pct = (v: number | null) => (v === null ? '–' : `${v}%`);
const rupees = (v: number | null) => (v === null ? '–' : `₹${v === 0 ? 0 : v.toFixed(v < 1 ? 3 : 2)}`);
const span = (s: number | null) => (s === null ? '–' : s < 90 ? `${Math.round(s)} sec` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} hr`);

export function Console() {
  const [ok, setOk] = useState(!!password);
  return ok ? <Desk onLocked={() => { setPassword(''); setOk(false); }} /> : <Gate onOpen={() => setOk(true)} />;
}

function Gate({ onOpen }: { onOpen: () => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPassword(value);
    try {
      await api('/ops/sync');
      onOpen();
    } catch (x) {
      setPassword('');
      setError((x as Error).message);
    }
  }
  return (
    <main className="gate">
      <h1>NDR Rescue</h1>
      <p>Failed deliveries, and the chats that save them.</p>
      <form onSubmit={submit}>
        <label>Ops password<input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoFocus /></label>
        <button className="primary" disabled={!value}>Open the desk</button>
      </form>
      {error && <p className="error">{error}</p>}
    </main>
  );
}

function Desk({ onLocked }: { onLocked: () => void }) {
  const [f, setF] = useState<Record<string, string>>({ status: '', reason: '', language: '', source: '', search: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<'chats' | 'numbers'>('chats');
  const [demo, setDemo] = useState(false);
  const query = new URLSearchParams(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v)).toString();
  const list = usePoll<any>(`/ops/conversations?${query}`);
  const m = usePoll<any>(`/ops/metrics${f.source ? `?source=${f.source}` : ''}`, 6000);
  const sync = usePoll<any>('/ops/sync', 15000);
  if (list.error?.status === 401 || list.error?.status === 403) return <Gate onOpen={() => { list.reload(); m.reload(); }} />;

  const set = (k: string) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const pick = (k: string, all: string, o: Record<string, string>) => (
    <select value={f[k]} onChange={set(k)} aria-label={all}>
      <option value="">{all}</option>
      {Object.entries(o).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const t = m.data?.total;
  const rows = list.data?.rows || [];
  return (
    <div className={`desk ${open ? 'has-open' : ''}`}>
      <header className="top">
        <h1>NDR Rescue</h1>
        <nav>
          <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')}>Chats</button>
          <button className={tab === 'numbers' ? 'on' : ''} onClick={() => setTab('numbers')}>Numbers</button>
        </nav>
        <span className="sync">
          {!sync.data ? '' : !sync.data.connected ? 'TMS key not set' : sync.data.last?.error ? 'TMS sync failed, retrying' : sync.data.last ? `TMS synced ${day(sync.data.last.at)}` : 'First TMS sync running'}
        </span>
        <button onClick={() => setDemo(true)}>New test delivery</button>
        <button className="quiet" onClick={onLocked}>Lock</button>
      </header>

      <section className="tiles" aria-label="Key numbers">
        <Tile label="Rescued" value={pct(t?.rescued_pct ?? null)} note={t ? `${t.rescued} of ${t.contacted}` : ''} hero />
        <Tile label="Contacted" value={t?.contacted ?? '–'} note={t ? `${pct(t.reply_pct)} replied` : ''} />
        <Tile label="Resolved" value={t?.resolved ?? '–'} note={t ? `${t.returned} returned to seller` : ''} />
        <Tile label="Median time to resolve" value={span(t?.median_seconds ?? null)} note="Target: under 2 hours" />
        <Tile label="AI cost per rescue" value={rupees(t?.cost_per_rescue_inr ?? null)} note="Limit: ₹10" />
        <button className={`tile ask ${t?.needs_human ? 'hot' : ''}`} onClick={() => { setTab('chats'); setF({ ...f, status: 'needs_human' }); setPage(1); }}>
          <span>Needs you</span><strong>{t?.needs_human ?? '–'}</strong><small>Show these chats</small>
        </button>
      </section>

      {tab === 'numbers' ? <Numbers data={m.data} /> : (
        <div className="split">
          <section className="list" aria-label="Chats">
            <div className="filters">
              <input type="search" placeholder="Search name or AWB" value={f.search} onChange={set('search')} aria-label="Search name or AWB" />
              {pick('status', 'All statuses', STATUS)}
              {pick('reason', 'All reasons', REASON)}
              {pick('language', 'All languages', LANG)}
              {pick('source', 'All sources', SOURCE)}
            </div>
            <ul>
              {rows.map((c: any) => (
                <li key={c.id}>
                  <button className={open === c.id ? 'on' : ''} onClick={() => setOpen(c.id)}>
                    <span className="who"><b>{c.customer || 'Customer'}</b><time>{day(c.last_at)}</time></span>
                    <span className="snippet">{c.last_message}</span>
                    <span className="tags">
                      <em className={`st ${c.status}`}>{c.human ? 'You are chatting' : STATUS[c.status]}</em>
                      <span>{REASON[c.reason_code] || c.reason_code}</span><span>{LANG[c.language]}</span><span>{c.brand}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {list.data && !rows.length && <p className="empty">No chats match. {query === 'page=1' ? 'They appear here as the TMS reports failed deliveries.' : 'Try clearing a filter.'}</p>}
            {list.data && list.data.total > 50 && (
              <footer>
                <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
                <span>{(page - 1) * 50 + 1}–{Math.min(page * 50, list.data.total)} of {list.data.total}</span>
                <button disabled={page * 50 >= list.data.total} onClick={() => setPage(page + 1)}>Next</button>
              </footer>
            )}
          </section>
          {open ? <Detail key={open} id={open} onClose={() => setOpen(null)} onChange={() => { list.reload(); m.reload(); }} /> : <section className="detail none"><p>Choose a chat to read it, take over, or fix its outcome.</p></section>}
        </div>
      )}
      {demo && <Demo onClose={() => setDemo(false)} onMade={(id) => { setDemo(false); setTab('chats'); setOpen(id); list.reload(); }} />}
    </div>
  );
}

const Tile = ({ label, value, note, hero }: { label: string; value: string | number; note?: string; hero?: boolean }) => (
  <div className={`tile ${hero ? 'hero' : ''}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
);

function Numbers({ data }: { data: any }) {
  if (!data) return <p className="empty">Loading</p>;
  const table = (title: string, rows: any[], names: Record<string, string>) => (
    <section className="table">
      <h2>{title}</h2>
      <table>
        <thead><tr><th>{title === 'By language' ? 'Language' : 'Failure reason'}</th><th>Contacted</th><th>Replied</th><th>Rescued</th><th>Rescued %</th><th>Returned</th><th>Needs you</th><th>Opted out</th><th>Median time</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}><th>{names[r.name] || r.name}</th><td>{r.contacted}</td><td>{pct(r.reply_pct)}</td><td>{r.rescued}</td>
              <td><span className="bar" style={{ '--w': `${r.rescued_pct || 0}%` } as any}>{pct(r.rescued_pct)}</span></td>
              <td>{r.returned}</td><td>{r.needs_human}</td><td>{r.opted_out}</td><td>{span(r.median_seconds)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
  const t = data.total;
  return (
    <div className="numbers">
      {table('By failure reason', data.byReason, REASON)}
      {table('By language', data.byLanguage, LANG)}
      <p>Re-attempts booked: {t.booked}. Corrected by the ops team: {t.corrected} ({pct(t.wrong_reschedule_pct)}).</p>
      <p className="hint">Rescued means the customer agreed to a new slot, address or online payment and the TMS accepted it. Whether the parcel was then delivered comes from the courier later.</p>
    </div>
  );
}

function Detail({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const { data: c, reload } = usePoll<any>(`/ops/conversations/${id}`, 3000);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [side, setSide] = useState<'timeline' | 'fix'>('timeline');
  if (!c) return <section className="detail none"><p>Loading</p></section>;

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try { await work(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); reload(); onChange(); }
  }
  const n = c.ndr;
  const stopped = c.status === 'opted_out';
  return (
    <section className="detail" aria-label="Chat">
      <header>
        <button className="back quiet" onClick={onClose}>Back</button>
        <div>
          <h2>{n.customer.name} <em className={`st ${c.status}`}>{STATUS[c.status]}</em></h2>
          <p>{c.awb} · {c.brand} · {n.items?.[0]?.name} · ₹{n.cod_amount} {n.payment_mode} · phone {n.customer.phone || 'not given'}</p>
          <p>{n.address.line1}, {n.address.city} {n.address.pincode}</p>
        </div>
        <a href={`/chat/${c.chat_token}`} target="_blank" rel="noreferrer">Open customer view</a>
      </header>
      {c.attention && <p className="attention"><b>{c.attention}.</b> Take over the chat or set the outcome.</p>}
      {c.outcome && !c.attention && <p className="outcome">{OUTCOME[c.outcome]}{c.corrected ? ', corrected by the ops team' : ''}</p>}
      <div className="panes">
        <div className="talk">
          <Bubbles messages={c.messages as Message[]} mine="agent" />
          {error && <p className="error">{error}</p>}
          {stopped ? <p className="stopped">This customer said STOP. Nobody can message them.</p> : c.human ? (
            <form onSubmit={(e) => { e.preventDefault(); void run(() => api(`/ops/conversations/${id}/messages`, { text })).then((ok) => ok && setText('')); }}>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write to the customer" aria-label="Write to the customer" />
              <button className="primary" disabled={!text.trim() || busy}>Send</button>
              <button type="button" disabled={busy} onClick={() => run(() => api(`/ops/conversations/${id}/takeover`, { on: false }))}>Hand back to agent</button>
            </form>
          ) : (
            <div className="takeover"><button className="primary" disabled={busy} onClick={() => run(() => api(`/ops/conversations/${id}/takeover`, { on: true }))}>Take over this chat</button><small>The agent stops replying until you hand it back.</small></div>
          )}
        </div>
        <aside>
          <nav>
            <button className={side === 'timeline' ? 'on' : ''} onClick={() => setSide('timeline')}>Timeline</button>
            <button className={side === 'fix' ? 'on' : ''} onClick={() => setSide('fix')}>Set outcome</button>
          </nav>
          {side === 'timeline' ? (
            <ol className="timeline">
              {c.timeline.map((e: any) => <li key={e.id} className={`${e.actor} ${e.kind}`}><time>{day(e.at)}</time><p>{e.summary}</p></li>)}
            </ol>
          ) : <Fix c={c} busy={busy} onSave={(b) => run(() => api(`/ops/conversations/${id}/action`, b)).then((ok) => { if (ok) setSide('timeline'); })} />}
        </aside>
      </div>
    </section>
  );
}

function bookableDays() {
  const now = Date.now() + 5.5 * 3600_000;
  return [0, 1, 2, 3].map((d) => new Date(now + d * 86400_000)).filter((d) => d.getUTCDay() !== 0)
    .map((d) => ({ value: d.toISOString().slice(0, 10), label: d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }) }));
}

function Fix({ c, busy, onSave }: { c: any; busy: boolean; onSave: (b: any) => void }) {
  const days = bookableDays();
  const [v, setV] = useState<any>({ action: 'reattempt', date: days[Math.min(1, days.length - 1)].value, slot: 'morning', line1: c.ndr.address.line1, landmark: '', pincode: c.ndr.address.pincode, replace: false });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const booked = c.written.includes('reattempt');
  return (
    <form className="fix" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <label>Outcome<select value={v.action} onChange={set('action')}>
        <option value="reattempt">Book a re-attempt</option><option value="address">Update the address</option>
        <option value="prepaid">Switch to prepaid</option><option value="rto">Return to seller</option>
      </select></label>
      {v.action === 'reattempt' && <>
        <label>Day<select value={v.date} onChange={set('date')}>{days.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></label>
        <label>Slot<select value={v.slot} onChange={set('slot')}><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select></label>
        {booked && <label className="check"><input type="checkbox" checked={v.replace} onChange={set('replace')} />Replace the re-attempt already booked. Tell the courier hub, so the shipment is not on two runs.</label>}
      </>}
      {v.action === 'address' && <>
        <label>House and street<input value={v.line1} onChange={set('line1')} /></label>
        <label>Landmark<input value={v.landmark} onChange={set('landmark')} /></label>
        <label>Pincode<input value={v.pincode} onChange={set('pincode')} inputMode="numeric" maxLength={6} /></label>
      </>}
      {v.action === 'rto' && <p>The parcel goes back to the seller. Do this only if the customer is sure.</p>}
      <button className="primary" disabled={busy || (v.action === 'reattempt' && booked && !v.replace)}>{busy ? 'Saving' : 'Save to TMS'}</button>
    </form>
  );
}

function Demo({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [v, setV] = useState({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hi', customer_name: 'Kavya Sharma' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function make(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/ops/demo', v);
      window.open(`/chat/${r.chat_token}`, '_blank', 'noreferrer');
      onMade(r.id);
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }
  return (
    <div className="shade" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="New test delivery" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} onSubmit={make}>
        <h2>New test delivery</h2>
        <p>Creates a failed delivery in the TMS sandbox and opens the customer's chat.</p>
        <label>What went wrong<select autoFocus value={v.reason_code} onChange={(e) => setV({ ...v, reason_code: e.target.value })}>{Object.entries(REASON).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Customer's language<select value={v.language} onChange={(e) => setV({ ...v, language: e.target.value })}><option value="en">English</option><option value="hi">Hindi</option><option value="ta">Tamil</option></select></label>
        <label>Name<input value={v.customer_name} onChange={(e) => setV({ ...v, customer_name: e.target.value })} /></label>
        {error && <p className="error">{error}</p>}
        <div><button className="primary" disabled={busy}>{busy ? 'Creating' : 'Create and open chat'}</button><button type="button" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  );
}
