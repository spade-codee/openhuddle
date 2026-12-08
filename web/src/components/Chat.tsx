// In-call chat panel. Messages travel over LiveKit data channels and are not stored on the server:
// people who join later won't see earlier messages.
import { FormEvent, useEffect, useRef, useState } from 'react';
import type { ReceivedChatMessage } from '@livekit/components-react';
import { colorFor, initials } from '../lib';
import { SendIcon } from './Icons';

type Props = {
  messages: ReceivedChatMessage[];
  send: (text: string) => Promise<unknown>;
  sending: boolean;
  onClose: () => void;
};

const MAX_LEN = 2000;

export default function Chat({ messages, send, sending, onClose }: Props) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  // Keep the newest message in view.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    try {
      setError('');
      await send(text.slice(0, MAX_LEN));
      setDraft('');
    } catch {
      setError('Message not sent. Check your connection.');
    }
  }

  return (
    <aside className="chat" aria-label="In-call chat">
      <div className="chat-head">
        <strong>In-call messages</strong>
        <button className="linkish" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="chat-list" ref={list} role="log" aria-live="polite">
        {messages.length === 0 && <p className="muted chat-empty">Messages are only visible to people in the call and disappear when it ends.</p>}
        {messages.map((m, i) => {
          const who = m.from?.name || m.from?.identity || 'Someone';
          const id = m.from?.identity || 'unknown';
          const prev = messages[i - 1];
          const grouped = prev && prev.from?.identity === m.from?.identity && m.timestamp - prev.timestamp < 60_000;
          return (
            <div key={m.id} className={`msg ${grouped ? 'grouped' : ''}`}>
              {!grouped && (
                <div className="msg-head">
                  <span className="mini-avatar" style={{ background: colorFor(id) }}>
                    {initials(who)}
                  </span>
                  <span className="msg-name">{m.from?.isLocal ? 'You' : who}</span>
                  <time className="muted">{new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              )}
              <p className="msg-body">{m.message}</p>
            </div>
          );
        })}
      </div>
      <form className="chat-form" onSubmit={submit}>
        <textarea
          ref={input}
          rows={1}
          value={draft}
          maxLength={MAX_LEN}
          placeholder="Send a message to everyone"
          aria-label="Message"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button className="send" type="submit" disabled={!draft.trim() || sending} aria-label="Send message">
          <SendIcon size={18} />
        </button>
      </form>
      {error && <p className="error chat-error">{error}</p>}
    </aside>
  );
}
