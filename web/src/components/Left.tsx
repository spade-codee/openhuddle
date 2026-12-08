import { navigate } from '../lib';

export default function Left({ room, onRejoin }: { room: string; onRejoin: () => void }) {
  return (
    <div className="center-screen">
      <h2>You left the meeting</h2>
      <p className="muted">
        Meeting <code>{room}</code>
      </p>
      <div className="row">
        <button className="btn primary" onClick={onRejoin}>
          Rejoin
        </button>
        <button className="btn ghost" onClick={() => navigate('/')}>
          Back to home
        </button>
      </div>
    </div>
  );
}
