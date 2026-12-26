import { useEffect, useRef, useState } from 'react';

const store = {
  get: () => { try { return sessionStorage.getItem('ops') || ''; } catch { return ''; } },
  set: (v: string) => { try { sessionStorage.setItem('ops', v); } catch { /* private mode */ } },
};
export let password = store.get();
export const setPassword = (p: string) => { password = p; store.set(p); };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch('/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${password}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.message || 'Something went wrong. Please try again.');
  return j;
}

/** Fetches now and then every few seconds. Late answers to an old path are ignored. */
export function usePoll<T>(path: string | null, ms = 4000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [n, setN] = useState(0);
  const last = useRef(path);
  useEffect(() => {
    if (last.current !== path) { setData(null); last.current = path; }
    if (!path) return;
    let on = true;
    const load = () => api<T>(path).then(
      (d) => { if (on) { setData(d); setError(null); } },
      (e) => { if (on) setError(e); },
    );
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, ms);
    return () => { on = false; clearInterval(t); };
  }, [path, ms, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

export const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const day = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
