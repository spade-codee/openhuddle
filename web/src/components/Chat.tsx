// In-call chat panel. Messages travel over LiveKit data streams and are not stored on the server:
// people who join later won't see earlier messages. Supports private messages (sent only to one
// person's device) and file sharing (sent peer-to-peer through the media server, never saved).
import { useTranslation } from 'react-i18next';
import { ClipboardEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useParticipants, type ReceivedChatMessage } from '@livekit/components-react';
import type { SendTextOptions } from 'livekit-client';
import { colorFor, initials } from '../lib';
import { formatBytes, isPreviewableImage, linkify, MAX_FILE_BYTES, MAX_FILES } from '../chatUtils';
import { FileIcon, PaperclipIcon, SendIcon } from './Icons';

export const DM_ATTR = 'oh-dm'; // attribute carrying the recipient's identity on private messages
// Marks a message that is only files: its text is just the file names, so receivers get it at all
// (a text stream with no text never reaches the other side) and the chat shows only the files.
export const FILES_ONLY_ATTR = 'oh-files-only';

type Props = {
  messages: ReceivedChatMessage[];
  send: (text: string, options?: SendTextOptions) => Promise<ReceivedChatMessage>;
  sending: boolean;
  onClose: () => void;
  /** message id -> recipient's name, for private messages this device sent */
  sentTo: Map<string, string>;
  /** Start a private message to this person (from the People panel). */
  initialTo?: string;
};

const MAX_LEN = 2000;
const EVERYONE = '';

export default function Chat({ messages, send, sending, onClose, sentTo, initialTo = EVERYONE }: Props) {
  const { t, i18n } = useTranslation();
  const participants = useParticipants();
  const others = participants.filter((p) => !p.isLocal);
  const [to, setTo] = useState(initialTo);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => setTo(initialTo), [initialTo]);
  // If the person we're messaging leaves, fall back to everyone.
  useEffect(() => {
    if (to && !others.some((p) => p.identity === to)) setTo(EVERYONE);
  }, [to, others]);

  useEffect(() => {
    input.current?.focus();
  }, [to]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const nameOf = useMemo(() => {
    const m = new Map(participants.map((p) => [p.identity, p.name || p.identity]));
    return (id: string) => m.get(id) || t('common.someone');
  }, [participants, t]);

  function addFiles(list: FileList | File[] | null) {
    if (!list) return;
    const incoming = [...list];
    const tooBig = incoming.find((f) => f.size > MAX_FILE_BYTES);
    if (tooBig) setError(t('chat.fileTooBig', { name: tooBig.name, max: formatBytes(MAX_FILE_BYTES) }));
    else setError('');
    setFiles((cur) => [...cur, ...incoming.filter((f) => f.size <= MAX_FILE_BYTES)].slice(0, MAX_FILES));
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if ((!text && !files.length) || sending || progress !== null) return;
    try {
      setError('');
      const options: SendTextOptions = {};
      if (to) {
        options.destinationIdentities = [to];
        options.attributes = { [DM_ATTR]: to };
      }
      if (files.length) {
        options.attachments = files;
        if (!text) options.attributes = { ...options.attributes, [FILES_ONLY_ATTR]: '1' };
        options.onProgress = (p) => setProgress(Math.round(p * 100));
        setProgress(0);
      }
      const body = text || files.map((f) => f.name).join(', ');
      const sent = await send(body.slice(0, MAX_LEN), options);
      if (to) sentTo.set(sent.id, nameOf(to)); // keep the name even if they leave later
      setDraft('');
      setFiles([]);
    } catch (e) {
      console.warn('[chat] send failed', e);
      setError(files.length ? t('chat.fileNotSent') : t('chat.notSent'));
    } finally {
      setProgress(null);
    }
  }

  const onPaste = (e: ClipboardEvent) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      addFiles(e.clipboardData.files);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };

  return (
    <aside
      className={`chat ${dragging ? 'dragging' : ''}`}
      aria-label={t('chat.label')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={onDrop}
    >
      <div className="chat-head">
        <strong>{t('chat.title')}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <div className="chat-list" ref={list} role="log" aria-live="polite">
        {messages.length === 0 && <p className="muted chat-empty">{t('chat.empty')}</p>}
        {messages.map((m, i) => {
          const who = m.from?.name || m.from?.identity || t('common.someone');
          const id = m.from?.identity || 'unknown';
          const dmTo = m.from?.isLocal ? sentTo.get(m.id) : m.attributes?.[DM_ATTR];
          const prev = messages[i - 1];
          const prevDm = prev && (prev.from?.isLocal ? sentTo.get(prev.id) : prev.attributes?.[DM_ATTR]);
          const grouped = prev && prev.from?.identity === m.from?.identity && m.timestamp - prev.timestamp < 60_000 && prevDm === dmTo;
          return (
            <div key={m.id} className={`msg ${grouped ? 'grouped' : ''} ${dmTo ? 'private' : ''}`}>
              {!grouped && (
                <div className="msg-head">
                  <span className="mini-avatar" style={{ background: colorFor(id) }}>
                    {initials(who)}
                  </span>
                  <span className="msg-name">{m.from?.isLocal ? t('common.you') : who}</span>
                  <time className="muted">{new Date(m.timestamp).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}</time>
                </div>
              )}
              {!grouped && dmTo && (
                <div className="msg-private">🔒 {m.from?.isLocal ? t('chat.privateTo', { name: dmTo }) : t('chat.privateFromThem')}</div>
              )}
              {m.message && !m.attributes?.[FILES_ONLY_ATTR] && (
                <p className="msg-body">
                  {linkify(m.message).map((s, k) =>
                    s.kind === 'link' ? (
                      <a key={k} href={s.href} target="_blank" rel="noopener noreferrer nofollow">
                        {s.text}
                      </a>
                    ) : (
                      s.text
                    ),
                  )}
                </p>
              )}
              {!!m.attachedFiles?.length && (
                <div className="msg-files">
                  {m.attachedFiles.map((f, k) => (
                    <Attachment key={k} file={f} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <form className="chat-compose" onSubmit={submit}>
        <label className="chat-to">
          <span>{t('chat.to')}</span>
          <select value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('chat.recipient')}>
            <option value={EVERYONE}>{t('chat.everyone')}</option>
            {others.map((p) => (
              <option key={p.identity} value={p.identity}>
                🔒 {p.name || p.identity}
              </option>
            ))}
          </select>
        </label>
        {!!files.length && (
          <ul className="chat-pending">
            {files.map((f, k) => (
              <li key={k}>
                <FileIcon size={14} /> <span className="fname">{f.name}</span> <span className="muted">{formatBytes(f.size)}</span>
                <button type="button" className="linkish" aria-label={t('chat.removeFile', { name: f.name })} onClick={() => setFiles((cur) => cur.filter((_, j) => j !== k))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {progress !== null && (
          <div className="chat-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
        <div className="chat-form">
          <button type="button" className="attach" onClick={() => picker.current?.click()} aria-label={t('chat.attach')} title={t('chat.attach')}>
            <PaperclipIcon size={18} />
          </button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => (addFiles(e.target.files), (e.target.value = ''))} />
          <textarea
            ref={input}
            rows={1}
            value={draft}
            maxLength={MAX_LEN}
            placeholder={to ? t('chat.placeholderTo', { name: nameOf(to) }) : t('chat.placeholder')}
            aria-label={t('chat.message')}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <button className="send" type="submit" disabled={(!draft.trim() && !files.length) || sending || progress !== null} aria-label={t('chat.send')}>
            <SendIcon size={18} />
          </button>
        </div>
      </form>
      {error && <p className="error chat-error">{error}</p>}
      {dragging && <div className="chat-drop">{t('chat.dropHere')}</div>}
    </aside>
  );
}

function Attachment({ file }: { file: File }) {
  const { t } = useTranslation();
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <a className={`file-chip ${isPreviewableImage(file) ? 'image' : ''}`} href={url} download={file.name} title={t('chat.download', { name: file.name })}>
      {isPreviewableImage(file) ? (
        <img src={url} alt={file.name} loading="lazy" />
      ) : (
        <>
          <FileIcon size={18} />
          <span className="fname">{file.name}</span>
          <span className="muted">{formatBytes(file.size)}</span>
        </>
      )}
    </a>
  );
}
