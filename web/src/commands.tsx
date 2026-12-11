// Command palette (⌘/Ctrl+K) and keyboard-shortcut sheet (?). Components register what they can do
// with useCommands(); the palette lists everything that's currently available.
import { createContext, MutableRefObject, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { rank } from './fuzzy';

export type Command = {
  id: string;
  label: string;
  group: string;
  /** Shown on the right, e.g. "⌘D". */
  shortcut?: string;
  /** Extra words to match on. */
  keywords?: string;
  run: () => unknown;
};

type Registry = { add: (owner: string, ref: MutableRefObject<Command[]>) => void; remove: (owner: string) => void; openPalette: () => void; openShortcuts: () => void };
const Ctx = createContext<Registry | null>(null);

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const mod = isMac ? '⌘' : 'Ctrl+';

/** Register commands for as long as the calling component is mounted (latest closures are used). */
export function useCommands(owner: string, commands: Command[]) {
  const reg = useContext(Ctx);
  const ref = useRef(commands);
  ref.current = commands;
  useEffect(() => {
    if (!reg) return;
    reg.add(owner, ref);
    return () => reg.remove(owner);
  }, [reg, owner]);
}

export function usePalette() {
  const reg = useContext(Ctx);
  return { openPalette: () => reg?.openPalette(), openShortcuts: () => reg?.openShortcuts() };
}

const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable]');

export function CommandsProvider({ children }: { children: ReactNode }) {
  const owners = useRef(new Map<string, MutableRefObject<Command[]>>());
  const [open, setOpen] = useState<'palette' | 'shortcuts' | null>(null);
  const reg = useMemo<Registry>(
    () => ({
      add: (o, r) => owners.current.set(o, r),
      remove: (o) => owners.current.delete(o),
      openPalette: () => setOpen('palette'),
      openShortcuts: () => setOpen('shortcuts'),
    }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => (o === 'palette' ? null : 'palette'));
      } else if (e.key === '?' && !e.metaKey && !e.ctrlKey && !typingIn(e.target)) {
        e.preventDefault();
        setOpen((o) => (o === 'shortcuts' ? null : 'shortcuts'));
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const all = useCallback(() => [...owners.current.values()].flatMap((r) => r.current), []);

  return (
    <Ctx.Provider value={reg}>
      {children}
      {open === 'palette' && <Palette commands={all()} onClose={() => setOpen(null)} />}
      {open === 'shortcuts' && <Shortcuts commands={all()} onClose={() => setOpen(null)} />}
    </Ctx.Provider>
  );
}

function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const results = useMemo(() => rank(commands, q, (c) => `${c.label} ${c.group} ${c.keywords ?? ''}`), [commands, q]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (c?: Command) => {
    if (!c) return;
    onClose();
    // Let the palette close (and focus return) before the action opens anything.
    setTimeout(() => c.run(), 0);
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('palette.title')}>
        <input
          autoFocus
          className="palette-input"
          placeholder={t('palette.placeholder')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[sel] ? `cmd-${results[sel].id}` : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(results.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(results[sel]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <ul className="palette-list" id="palette-list" role="listbox" ref={list}>
          {results.length === 0 && <li className="palette-empty muted">{t('palette.none')}</li>}
          {results.map((c, i) => (
            <li
              key={c.id}
              id={`cmd-${c.id}`}
              role="option"
              aria-selected={i === sel}
              className={i === sel ? 'sel' : undefined}
              onMouseEnter={() => setSel(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                run(c);
              }}
            >
              <span className="palette-label">{c.label}</span>
              <span className="palette-group muted">{c.group}</span>
              {c.shortcut && <kbd>{c.shortcut}</kbd>}
            </li>
          ))}
        </ul>
        <div className="palette-foot muted small">{t('palette.foot')}</div>
      </div>
    </div>
  );
}

function Shortcuts({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const { t } = useTranslation();
  const rows = [
    ...commands.filter((c) => c.shortcut).map((c) => ({ label: c.label, key: c.shortcut! })),
    { label: t('palette.title'), key: `${mod}K` },
    { label: t('palette.shortcuts'), key: '?' },
  ];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette shortcuts" role="dialog" aria-modal="true" aria-label={t('palette.shortcuts')}>
        <div className="chat-head">
          <strong>⌨️ {t('palette.shortcuts')}</strong>
          <button className="linkish" onClick={onClose} autoFocus>
            {t('common.close')}
          </button>
        </div>
        <ul className="shortcut-list">
          {rows.map((r) => (
            <li key={r.label}>
              <span>{r.label}</span>
              <kbd>{r.key}</kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
