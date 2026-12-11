// The shared Excalidraw canvas. Loaded lazily (it's big), only when a whiteboard is open.
// Sync: send changed elements to the server (throttled); apply remote elements with Excalidraw's
// own version rule, remembering the versions we've seen so remote changes never echo back.
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToBlob, reconcileElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { apiCall } from '../lib';
import type { WhiteboardControls } from './useWhiteboard';

// Excalidraw's own menus follow the app language.
const EXCALIDRAW_LANG: Record<string, string> = { en: 'en', fr: 'fr-FR', es: 'es-ES', pt: 'pt-BR', de: 'de-DE' };

type El = { id: string; version: number; versionNonce: number; isDeleted?: boolean; [k: string]: unknown };

const FLUSH_MS = 120;

export default function WhiteboardCanvas(props: {
  token: string;
  board: WhiteboardControls;
  canDraw: boolean;
  isHost: boolean;
  canClose: boolean;
}) {
  const { t, i18n } = useTranslation();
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
          ✏️ {t('whiteboard.title')}{state.openedBy ? ` · ${t('whiteboard.openedBy', { name: state.openedBy })}` : ''}
          {!canDraw && <span className="muted"> · {t('whiteboard.viewOnly')}</span>}
        </span>
        <span className="wb-actions">
          {isHost && (
            <label className="check small">
              <input type="checkbox" checked={state.hostsOnly} onChange={(e) => board.hostSettings({ hostsOnly: e.target.checked })} />
              {t('whiteboard.hostsOnly')}
            </label>
          )}
          {isHost && (
            <button className="linkish" onClick={() => board.hostSettings({ clear: true })}>
              {t('whiteboard.clear')}
            </button>
          )}
          <button className="linkish" onClick={exportPng}>
            {t('whiteboard.savePng')}
          </button>
          {canClose && (
            <button className="btn ghost small" onClick={() => board.setOpen(false)}>
              {t('controls.closeWhiteboard')}
            </button>
          )}
        </span>
      </div>
      {(sendError || board.error) && <div className="toast wb-toast">{sendError || board.error}</div>}
      <div className="wb-canvas">
        {initial === null ? (
          <div className="center-screen muted">{t('meeting.loadingWhiteboard')}</div>
        ) : (
          <Excalidraw
            excalidrawAPI={setApi}
            langCode={EXCALIDRAW_LANG[i18n.resolvedLanguage ?? 'en'] ?? 'en'}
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
