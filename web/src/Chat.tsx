import { FormEvent, useEffect, useRef, useState } from 'react';
import { api, time, usePoll } from './api';

export interface Message { id: string; author: 'customer' | 'agent' | 'ops'; text: string; at: string }

export function Bubbles({ messages, mine, waiting }: { messages: Message[]; mine: 'customer' | 'agent'; waiting?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [messages.length, waiting]);
  return (
    <div className="bubbles" ref={box} aria-live="polite">
      {messages.map((m) => {
        const own = mine === 'customer' ? m.author === 'customer' : m.author !== 'customer';
        return (
          <div key={m.id} className={`bubble ${own ? 'own' : ''} ${m.author}`}>
            {m.author === 'ops' && <b>Support team</b>}
            <p>{m.text}</p>
            <time>{time(m.at)}</time>
          </div>
        );
      })}
      {waiting && <div className="bubble typing" aria-label="Typing"><i /><i /><i /></div>}
    </div>
  );
}

export function Chat({ token }: { token: string }) {
  const { data, error, reload } = usePoll<{ brand: string; optedOut: boolean; messages: Message[] }>(`/chat/${token}`, 3000);
  const [text, setText] = useState('');
  const [sending, setSending] = useState('');
  const [failed, setFailed] = useState('');

  async function send(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || sending) return;
    setText('');
    setFailed('');
    setSending(t);
    try {
      await api(`/chat/${token}`, { text: t });
    } catch {
      setText(t);
      setFailed('Message not sent. Check your connection and try again.');
    }
    setSending('');
    reload();
  }

  if (error?.status === 404) return <main className="gate"><h1>This chat link is not valid</h1><p>Please use the link from your latest message.</p></main>;
  const messages = data?.messages || [];
  const pending = sending && messages.at(-1)?.text !== sending ? [...messages, { id: 'pending', author: 'customer' as const, text: sending, at: new Date().toISOString() }] : messages;
  return (
    <main className="phone">
      <header>
        <span className="avatar">D</span>
        <div><b>Dellivery</b><small>{data ? `Your ${data.brand} order` : 'Loading'}</small></div>
      </header>
      <Bubbles messages={pending} mine="customer" waiting={!!sending} />
      {failed && <p className="error">{failed}</p>}
      {data?.optedOut ? <p className="stopped">You have stopped messages from us.</p> : (
        <form onSubmit={send}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message" maxLength={1000} autoFocus />
          <button disabled={!text.trim() || !!sending}>Send</button>
        </form>
      )}
    </main>
  );
}
