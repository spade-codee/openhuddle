// AI meeting notes (hosts): summary, decisions, action items and open questions, written by the
// server's configured model from the live-caption transcript this device collected.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hostCall } from '../lib';
import { useMeeting } from './MeetingContext';
import { Markdown } from '../markdown';
import type { useCaptions } from '../captions/useCaptions';

type Props = {
  token: string;
  room: string;
  captions: ReturnType<typeof useCaptions>;
  onPostToChat: (text: string) => Promise<unknown>;
  onClose: () => void;
};

type Result = { markdown: string; model: string; parts: number; at: number; lines: number };

// Notes survive closing the panel for the rest of the call.
let lastResult: Result | null = null;

export default function NotesPanel({ token, room, captions, onPostToChat, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { e2eeKey } = useMeeting();
  const [result, setResult] = useState<Result | null>(lastResult);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  async function generate() {
    const transcript = captions.transcriptLines();
    if (!transcript.length) return;
    setBusy(true);
    setElapsed(0);
    setError('');
    setNote('');
    try {
      const out = await hostCall<{ markdown: string; model: string; parts: number }>(token, 'notes', { transcript, language: i18n.resolvedLanguage });
      lastResult = { ...out, at: Date.now(), lines: transcript.length };
      setResult(lastResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = t('notes.fileTitle', { room });
  const asFile = () => `# ${title}\n\n${result!.markdown}\n\n---\n_${t('notes.footer', { model: result!.model })}_\n`;

  return (
    <aside className="side-panel notes-panel" aria-label={t('notes.title')}>
      <div className="chat-head">
        <strong>✨ {t('notes.title')}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <div className="poll-scroll">
        {!captions.transcriptSize && !result ? (
          <div className="notes-empty">
            <p>{t('notes.howItWorks')}</p>
            {!captions.on && (
              <button className="btn primary" onClick={captions.toggle}>
                {t('captions.on')}
              </button>
            )}
            {captions.on && <p className="muted small">{t('notes.waitingForSpeech')}</p>}
          </div>
        ) : (
          <>
            <div className="notes-actions">
              <button className="btn primary" onClick={generate} disabled={busy || !captions.transcriptSize}>
                {busy ? t('notes.writing', { s: elapsed }) : result ? t('notes.regenerate') : t('notes.generate')}
              </button>
              <span className="muted small">{t('notes.lines', { count: captions.transcriptSize })}</span>
            </div>
            {error && <p className="error">{error}</p>}
            {result && (
              <>
                <Markdown source={result.markdown} />
                <p className="muted small">
                  {t('notes.meta', { model: result.model, time: new Date(result.at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }), count: result.lines })}
                </p>
                <div className="notes-actions">
                  <button
                    className="btn ghost small"
                    onClick={() => navigator.clipboard.writeText(asFile()).then(() => setNote(t('notes.copied')), () => setNote(''))}
                  >
                    {t('notes.copy')}
                  </button>
                  <button
                    className="btn ghost small"
                    onClick={() => {
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(new Blob([asFile()], { type: 'text/markdown;charset=utf-8' }));
                      a.download = `openhuddle-${room}-notes.md`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                    }}
                  >
                    {t('notes.download')}
                  </button>
                  <button
                    className="btn ghost small"
                    onClick={() => onPostToChat(`📝 ${title}\n\n${result.markdown}`.slice(0, 2000)).then(() => setNote(t('notes.posted')), (e) => setError((e as Error).message))}
                  >
                    {t('notes.postToChat')}
                  </button>
                </div>
                {note && <p className="muted small" role="status">{note}</p>}
              </>
            )}
            <p className={`small notes-privacy ${e2eeKey ? 'warn' : 'muted'}`}>{e2eeKey ? t('notes.privacyE2ee') : t('notes.privacy')}</p>
          </>
        )}
      </div>
    </aside>
  );
}
