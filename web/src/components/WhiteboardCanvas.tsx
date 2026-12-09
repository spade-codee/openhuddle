// The shared Excalidraw canvas. Loaded lazily (it's big), only when a whiteboard is open.
// Sync: send changed elements to the server (throttled); apply remote elements with Excalidraw's
// own version rule, remembering the versions we've seen so remote changes never echo back.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToBlob, reconcileElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { apiCall } from '../lib';
import type { WhiteboardControls } from './useWhiteboard';

type El = { id: string; version: number; versionNonce: number; isDeleted?: boolean; [k: string]: unknown };

const FLUSH_MS = 120;

export default function WhiteboardCanvas(props: {
  token: string;
  board: WhiteboardControls;
  canDraw: boolean;
  isHost: boolean;
  canClose: boolean;
}) {
  const { token, board, canDraw, isHost, canClose } = props;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [initial, setInitial] = useState<El[] | null>(null);
  const known = useRef(new Map<string, number>()); // id -> version we've sent or received
  const pending = useRef(new Map<string, El>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sendError, setSendError] = useState('');

  // Current scene for late joiners / reopening.
  useEffect(() => {
    let cancelled = false;
    apiCall<{ elements: El[] }>(token, 'me/whiteboard')
      .then(({ elements }) => {
        if (cancelled) return;
        elements.forEach((e) => known.current.set(e.id, e.version));
        setInitial(elements);
      })
      .catch(() => setInitial([]));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const flush = useCallback(async () => {
    timer.current = null;
    const batch = [...pending.current.values()];
    pending.current.clear();
    if (!batch.length) return;
    try {
      await apiCall(token, 'me/whiteboard/elements', { elements: batch });
      setSendError('');
    } catch (e) {
      setSendError((e as Error).message);
    }
  }, [token]);

  const onChange = useCallback(
    (elements: readonly El[]) => {
      if (!canDraw) return;
      for (const el of elements) {
        if (known.current.get(el.id) === el.version) continue;
        known.current.set(el.id, el.version);
        pending.current.set(el.id, el);
      }
      if (pending.current.size && !timer.current) timer.current = setTimeout(flush, FLUSH_MS);
    },
    [canDraw, flush],
  );

  // Remote changes → merge into the scene.
  useEffect(() => {
    if (!api) return;
    return board.subscribe((e) => {
      if (e.type === 'clear') {
        known.current.clear();
        api.updateScene({ elements: [] });
        return;
      }
      const remote = e.elements as El[];
      remote.forEach((r) => known.current.set(r.id, r.version));
      const local = api.getSceneElementsIncludingDeleted() as unknown as El[];
      const merged = reconcileElements(local as never, remote as never, api.getAppState() as never);
      api.updateScene({ elements: merged as never });
    });
  }, [api, board]);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const exportPng = async () => {
    if (!api) return;
    const blob = await exportToBlob({
      elements: api.getSceneElements(),
      appState: { ...api.getAppState(), exportBackground: true, viewBackgroundColor: '#ffffff' },
      files: api.getFiles(),
      mimeType: 'image/png',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `whiteboard-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const { state } = board;

  return (
    <div className="wb">
      <div className="wb-bar">
        <span>
          ✏️ Whiteboard{state.openedBy ? ` · opened by ${state.openedBy}` : ''}
          {!canDraw && <span className="muted"> · view only</span>}
        </span>
        <span className="wb-actions">
          {isHost && (
            <label className="check small">
              <input type="checkbox" checked={state.hostsOnly} onChange={(e) => board.hostSettings({ hostsOnly: e.target.checked })} />
              Only hosts draw
            </label>
          )}
          {isHost && (
            <button className="linkish" onClick={() => board.hostSettings({ clear: true })}>
              Clear
            </button>
          )}
          <button className="linkish" onClick={exportPng}>
            Save PNG
          </button>
          {canClose && (
            <button className="btn ghost small" onClick={() => board.setOpen(false)}>
              Close whiteboard
            </button>
          )}
        </span>
      </div>
      {(sendError || board.error) && <div className="toast wb-toast">{sendError || board.error}</div>}
      <div className="wb-canvas">
        {initial === null ? (
          <div className="center-screen muted">Loading whiteboard…</div>
        ) : (
          <Excalidraw
            excalidrawAPI={setApi}
            initialData={{ elements: initial as never, appState: { viewBackgroundColor: '#fdfaf6' } }}
            onChange={(els) => onChange(els as unknown as readonly El[])}
            viewModeEnabled={!canDraw}
            theme="light"
            UIOptions={{
              canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false, saveAsImage: false },
              tools: { image: false },
            }}
          />
        )}
      </div>
    </div>
  );
}
