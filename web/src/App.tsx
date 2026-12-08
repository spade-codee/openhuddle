import { useEffect, useState } from 'react';
import Home from './components/Home';
import PreJoin from './components/PreJoin';
import Meeting from './components/Meeting';
import Left from './components/Left';
import { JoinChoices, roomFromPath } from './lib';

type Stage = { kind: 'prejoin' } | { kind: 'meeting'; choices: JoinChoices } | { kind: 'left'; choices: JoinChoices; message?: string };

export default function App() {
  const [room, setRoom] = useState<string | null>(roomFromPath());
  const [stage, setStage] = useState<Stage>({ kind: 'prejoin' });

  useEffect(() => {
    const onPop = () => {
      setRoom(roomFromPath());
      setStage({ kind: 'prejoin' });
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    document.title = room ? `${room} · OpenHuddle` : 'OpenHuddle';
  }, [room]);

  if (!room) return <Home />;

  switch (stage.kind) {
    case 'prejoin':
      return <PreJoin room={room} onJoin={(choices) => setStage({ kind: 'meeting', choices })} />;
    case 'meeting':
      return <Meeting room={room} choices={stage.choices} onLeave={(message) => setStage({ kind: 'left', choices: stage.choices, message })} />;
    case 'left':
      return <Left room={room} message={stage.message} onRejoin={() => setStage({ kind: 'meeting', choices: stage.choices })} />;
  }
}
