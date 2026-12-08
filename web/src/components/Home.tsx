import { FormEvent, useState } from 'react';
import { createRoomCode, navigate, parseRoomInput } from '../lib';
import { Logo, PlusIcon } from './Icons';

export default function Home() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function startNew() {
    setBusy(true);
    setError('');
    try {
      navigate(`/${await createRoomCode()}`);
    } catch (e) {
      setError((e as Error).message || 'Could not reach the server.');
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const room = parseRoomInput(code);
    if (!room) return setError('Enter a meeting code like abc-defg-hij, or paste a meeting link.');
    navigate(`/${room}`);
  }

  return (
    <div className="home">
      <header className="topbar">
        <div className="brand">
          <Logo /> <span>OpenHuddle</span>
        </div>
      </header>
      <main className="home-main">
        <h1>Video meetings that belong to you.</h1>
        <p className="lede">Open source, self-hosted, no account needed. Start a meeting and share the link.</p>

        <div className="home-actions">
          <button className="btn primary big" onClick={startNew} disabled={busy}>
            <PlusIcon /> {busy ? 'Starting…' : 'New meeting'}
          </button>
          <form className="join-form" onSubmit={join}>
            <input
              aria-label="Meeting code or link"
              placeholder="Enter a code or link"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError('');
              }}
            />
            <button className="btn ghost" type="submit" disabled={!code.trim()}>
              Join
            </button>
          </form>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </main>
    </div>
  );
}
