// Bottom control bar: mic, camera, screen share, hand, reactions, chat, device settings, leave.
// Shortcuts: Ctrl/Cmd+D mic, Ctrl/Cmd+E camera, Alt+Y raise/lower hand.
import { mod as modKey, useCommands } from '../commands';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocalParticipant, useMediaDeviceSelect, useParticipantAttribute, useRoomContext, useTrackToggle } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { BreakoutIcon, CaptionsIcon, MoreIcon, SparkleIcon, PenIcon, PollIcon, CamIcon, CamOffIcon, ChatIcon, GearIcon, HandIcon, LeaveIcon, MicIcon, MicOffIcon, RecordIcon, ScreenIcon, SmileIcon } from './Icons';
import type { RecordingControls } from './useRecording';
import { apiCall, hostCall } from '../lib';
import { useMeeting } from './MeetingContext';
import { REACTIONS } from './Reactions';
import { BACKGROUNDS, blurSupported, thumbUrl, useBackgroundBlur } from './useBackgroundBlur';
import { NoiseMode, useNoiseSuppression } from './useNoiseSuppression';
import LanguagePicker from './LanguagePicker';
import type { useCaptions } from '../captions/useCaptions';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl';
// Phones and some browsers can't share their screen.
const canShareScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices;

type Props = {
  chatOpen: boolean;
  unread: number;
  onToggleChat: () => void;
  onReact: (emoji: string) => void;
  recording: RecordingControls;
  /** host/co-host in the main room only */
  breakouts: { open: boolean; toggle: () => void } | null;
  polls: { open: boolean; unseen: number; toggle: () => void };
  /** AI meeting notes (hosts, when the server has a model configured). */
  notes?: { open: boolean; toggle: () => void } | null;
  whiteboard: { active: boolean; disabled: boolean; toggle: () => void };
  captions: ReturnType<typeof useCaptions>;
};

export default function Controls({ chatOpen, unread, onToggleChat, onReact, recording, breakouts, polls, whiteboard, captions, notes }: Props) {
  const { t } = useTranslation();
  const room = useRoomContext();
  const { token, isHost: isOwner, e2eeKey } = useMeeting();
  const [leaveMenu, setLeaveMenu] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  async function endForAll() {
    setEnding(true);
    try {
      await hostCall(token, 'end', {});
      // The server closes the room; everyone (us included) is disconnected with "meeting ended".
    } catch (e) {
      setError((e as Error).message);
      setEnding(false);
      setLeaveMenu(false);
    }
  }
  const { localParticipant } = useLocalParticipant();
  const handUp = !!useParticipantAttribute('hand', { participant: localParticipant });
  const [handBusy, setHandBusy] = useState(false);
  const [tray, setTray] = useState(false);
  // Lives here (always mounted) so blur is re-applied whenever the camera comes back on.
  const blur = useBackgroundBlur();
  // Also always mounted, so noise removal follows the mic through mute/unmute and device switches.
  const noise = useNoiseSuppression();
  const mic = useTrackToggle({ source: Track.Source.Microphone });
  const cam = useTrackToggle({ source: Track.Source.Camera });
  const screen = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' },
  });
  const [settings, setSettings] = useState(false);
  const [more, setMore] = useState(false);

  // Escape closes whichever popup is open (settings, More, reactions, leave menu) and puts
  // keyboard focus back on the button that opened it.
  useEffect(() => {
    if (!settings && !more && !tray && !leaveMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const trigger = settings
        ? '.controls [data-popup="settings"]'
        : leaveMenu
          ? '.controls .leave'
          : tray
            ? '.controls [data-popup="reactions"]'
            : '.controls .more-btn';
      setSettings(false);
      setMore(false);
      setTray(false);
      setLeaveMenu(false);
      setConfirmEnd(false);
      document.querySelector<HTMLElement>(trigger)?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [settings, more, tray, leaveMenu]);
  const [error, setError] = useState('');

  async function toggle(tr: { toggle: () => Promise<unknown> }, what: string) {
    try {
      setError('');
      await tr.toggle();
    } catch (e) {
      // Closing the browser's screen picker without choosing is not an error worth showing.
      if ((e as Error)?.name === 'NotAllowedError' && what === 'screen') return;
      setError(t(`controls.failed.${what}`));
    }
  }

  async function toggleHand() {
    if (handBusy) return;
    setHandBusy(true);
    setError('');
    try {
      await apiCall(token, 'me/hand', { raised: !handUp });
    } catch (e) {
      setError((e as Error).message || t('controls.handFailed'));
    } finally {
      setHandBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]');
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyY' && !typing) {
        e.preventDefault();
        toggleHand();
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd') {
        e.preventDefault();
        toggle(mic, 'microphone');
      } else if (k === 'e') {
        e.preventDefault();
        toggle(cam, 'camera');
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // Everything here is also available from the command palette (⌘/Ctrl+K).
  const G = { av: t('palette.groups.av'), meeting: t('palette.groups.meeting'), react: t('palette.groups.react'), host: t('palette.groups.host') };
  useCommands('controls', [
    { id: 'mic', group: G.av, label: mic.enabled ? t('controls.muteMic') : t('controls.unmuteMic'), shortcut: `${modKey}D`, keywords: 'microphone audio', run: () => toggle(mic, 'microphone') },
    { id: 'cam', group: G.av, label: cam.enabled ? t('controls.camOff') : t('controls.camOn'), shortcut: `${modKey}E`, keywords: 'video webcam', run: () => toggle(cam, 'camera') },
    ...(canShareScreen ? [{ id: 'screen', group: G.av, label: screen.enabled ? t('controls.stopSharingLabel') : t('controls.shareScreenLabel'), keywords: 'present', run: () => toggle(screen, 'screen') }] : []),
    { id: 'settings', group: G.av, label: t('settings.title'), keywords: 'devices background noise blur language', run: () => setSettings(true) },
    { id: 'hand', group: G.meeting, label: handUp ? t('controls.lowerHandLabel') : t('controls.raiseHandLabel'), shortcut: 'Alt+Y', run: toggleHand },
    ...(captions.supported ? [{ id: 'cc', group: G.meeting, label: captions.on ? t('captions.off') : t('captions.on'), keywords: 'subtitles transcript', run: captions.toggle }] : []),
    { id: 'board', group: G.meeting, label: whiteboard.active ? t('controls.closeWhiteboard') : t('controls.openWhiteboard'), keywords: 'draw excalidraw', run: () => !whiteboard.disabled && whiteboard.toggle() },
    { id: 'polls', group: G.meeting, label: t('controls.polls'), keywords: 'vote survey', run: polls.toggle },
    ...(notes ? [{ id: 'notes', group: G.host, label: t('notes.title'), keywords: 'summary ai action items', run: notes.toggle }] : []),
    ...(breakouts ? [{ id: 'breakouts', group: G.host, label: t('controls.breakouts'), keywords: 'groups rooms', run: breakouts.toggle }] : []),
    ...(recording.available && !e2eeKey ? [{ id: 'rec', group: G.host, label: recording.active ? t('controls.stopRecording') : t('controls.startRecording'), run: recording.toggle }] : []),
    ...REACTIONS.map((e) => ({ id: `react-${e}`, group: G.react, label: t('controls.react', { emoji: e }), keywords: 'emoji reaction', run: () => onReact(e) })),
    { id: 'leave', group: G.meeting, label: t('controls.leaveLabel'), keywords: 'hang up exit quit', run: () => room.disconnect() },
  ]);

  return (
    <footer className="controls">
      {(error || recording.error) && <div className="toast">{error || recording.error}</div>}
      {settings && <DeviceSettings onClose={() => setSettings(false)} blur={blur} noise={noise} captions={captions} />}
      <button
        className={`round ${mic.enabled ? '' : 'off'}`}
        onClick={() => toggle(mic, 'microphone')}
        disabled={mic.pending}
        title={`${mic.enabled ? t('controls.mute') : t('controls.unmute')} (${mod}+D)`}
        aria-pressed={!mic.enabled}
        aria-label={mic.enabled ? t('controls.muteMic') : t('controls.unmuteMic')}
      >
        {mic.enabled ? <MicIcon /> : <MicOffIcon />}
      </button>
      <button
        className={`round ${cam.enabled ? '' : 'off'}`}
        onClick={() => toggle(cam, 'camera')}
        disabled={cam.pending}
        title={`${cam.enabled ? t('controls.stopVideo') : t('controls.startVideo')} (${mod}+E)`}
        aria-pressed={!cam.enabled}
        aria-label={cam.enabled ? t('controls.camOff') : t('controls.camOn')}
      >
        {cam.enabled ? <CamIcon /> : <CamOffIcon />}
      </button>
      <button
        className={`round ${handUp ? 'raised' : ''}`}
        onClick={toggleHand}
        disabled={handBusy}
        title={`${handUp ? t('controls.lowerHand') : t('controls.raiseHand')} (Alt+Y)`}
        aria-pressed={handUp}
        aria-label={handUp ? t('controls.lowerHandLabel') : t('controls.raiseHandLabel')}
      >
        <HandIcon />
      </button>
      <div className="tray-wrap">
        {tray && (
          <div className="reaction-tray" role="menu" aria-label={t('controls.sendReaction')}>
            {REACTIONS.map((e) => (
              <button key={e} role="menuitem" onClick={() => onReact(e)} aria-label={t('controls.react', { emoji: e })}>
                {e}
              </button>
            ))}
          </div>
        )}
        <button className={`round ${tray ? 'active' : ''}`} onClick={() => setTray((v) => !v)} data-popup="reactions" title={t('controls.reactions')} aria-expanded={tray} aria-label={t('controls.reactions')}>
          <SmileIcon />
        </button>
      </div>
      <button
        className={`round ${chatOpen ? 'active' : ''}`}
        onClick={onToggleChat}
        title={t('controls.chat')}
        aria-pressed={chatOpen}
        aria-label={unread ? t('controls.chatUnread', { count: unread }) : t('controls.chat')}
      >
        <ChatIcon />
        {unread > 0 && <span className="badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <button
        className={`round more-btn ${more ? 'active' : ''}`}
        onClick={() => setMore((v) => !v)}
        title={t('controls.more')}
        aria-expanded={more}
        aria-label={t('controls.more')}
      >
        <MoreIcon />
        {!more && polls.unseen > 0 && <span className="badge">{polls.unseen}</span>}
      </button>
      {/* On wide screens these sit in the bar; on phones they open from "More" as a sheet. */}
      <div className={`more-actions ${more ? 'open' : ''}`} onClick={(e) => (e.target as HTMLElement).closest('button:not(.more-keep)') && setMore(false)}>
      {canShareScreen && (
        <button
          className={`round ${screen.enabled ? 'active' : ''}`}
          onClick={() => toggle(screen, 'screen')}
          disabled={screen.pending}
          title={screen.enabled ? t('controls.stopSharing') : t('controls.shareScreen')}
          aria-pressed={screen.enabled}
          aria-label={screen.enabled ? t('controls.stopSharingLabel') : t('controls.shareScreenLabel')}
        >
          <ScreenIcon />
        </button>
      )}
      {captions.supported && (
        <button
          className={`round ${captions.on ? 'active' : ''}`}
          onClick={captions.toggle}
          title={captions.on ? t('captions.off') : t('captions.on')}
          aria-pressed={captions.on}
          aria-label={captions.on ? t('captions.off') : t('captions.on')}
        >
          <CaptionsIcon />
          {!captions.on && captions.othersOn && captions.transcribing && <span className="dot" title={t('captions.beingCaptioned')} />}
        </button>
      )}
      <button
        className={`round ${whiteboard.active ? 'active' : ''}`}
        onClick={whiteboard.toggle}
        disabled={whiteboard.disabled}
        title={whiteboard.active ? t('controls.closeWhiteboard') : t('controls.openWhiteboard')}
        aria-pressed={whiteboard.active}
        aria-label={whiteboard.active ? t('controls.closeWhiteboard') : t('controls.openWhiteboard')}
      >
        <PenIcon />
      </button>
      <button
        className={`round ${polls.open ? 'active' : ''}`}
        onClick={polls.toggle}
        title={t('controls.polls')}
        aria-pressed={polls.open}
        aria-label={polls.unseen ? t('controls.pollsNew', { count: polls.unseen }) : t('controls.polls')}
      >
        <PollIcon />
        {polls.unseen > 0 && <span className="badge">{polls.unseen}</span>}
      </button>
      {notes && (
        <button
          className={`round ${notes.open ? 'active' : ''}`}
          onClick={notes.toggle}
          title={t('notes.title')}
          aria-pressed={notes.open}
          aria-label={t('notes.title')}
        >
          <SparkleIcon />
        </button>
      )}
      {breakouts && (
        <button
          className={`round ${breakouts.open ? 'active' : ''}`}
          onClick={breakouts.toggle}
          title={t('controls.breakouts')}
          aria-pressed={breakouts.open}
          aria-label={t('controls.breakouts')}
        >
          <BreakoutIcon />
        </button>
      )}
      {recording.available && !e2eeKey && (
        <button
          className={`round ${recording.active ? 'recording' : ''}`}
          onClick={recording.toggle}
          disabled={recording.busy}
          title={recording.active ? t('controls.stopRecording') : t('controls.record')}
          aria-pressed={recording.active}
          aria-label={recording.active ? t('controls.stopRecording') : t('controls.startRecording')}
        >
          <RecordIcon />
        </button>
      )}
      <button className={`round ${settings ? 'active' : ''}`} onClick={() => {
          setSettings((s) => !s);
          setMore(false);
        }} title={t('settings.title')} aria-label={t('settings.title')} data-popup="settings" aria-expanded={settings}>
        <GearIcon />
      </button>
      </div>
      <div className="leave-wrap">
        {leaveMenu && (
          <div className="leave-menu" role="menu">
            {!confirmEnd ? (
              <>
                <button role="menuitem" className="btn ghost" onClick={() => room.disconnect()}>
                  {t('controls.leaveLabel')}
                </button>
                <button role="menuitem" className="btn danger" onClick={() => setConfirmEnd(true)}>
                  {t('controls.endForAll')}
                </button>
              </>
            ) : (
              <>
                <p className="muted small">{t('controls.endConfirm')}</p>
                <button role="menuitem" className="btn danger" disabled={ending} onClick={endForAll}>
                  {ending ? t('controls.ending') : t('controls.endForAll')}
                </button>
                <button role="menuitem" className="btn ghost" onClick={() => setConfirmEnd(false)}>
                  {t('common.cancel')}
                </button>
              </>
            )}
          </div>
        )}
        <button
          className="btn danger leave"
          onClick={() => (isOwner ? (setLeaveMenu((v) => !v), setConfirmEnd(false)) : room.disconnect())}
          aria-label={t('controls.leaveLabel')}
          aria-haspopup={isOwner ? 'menu' : undefined}
          aria-expanded={isOwner ? leaveMenu : undefined}
        >
          <LeaveIcon /> {t('controls.leave')}
        </button>
      </div>
    </footer>
  );
}

function DeviceSettings({
  onClose,
  blur,
  noise,
  captions,
}: {
  onClose: () => void;
  blur: ReturnType<typeof useBackgroundBlur>;
  noise: ReturnType<typeof useNoiseSuppression>;
  captions: ReturnType<typeof useCaptions>;
}) {
  const { t } = useTranslation();
  const mics = useMediaDeviceSelect({ kind: 'audioinput' });
  const cams = useMediaDeviceSelect({ kind: 'videoinput' });
  const speakers = useMediaDeviceSelect({ kind: 'audiooutput' });
  // Choosing a speaker only works in Chromium-based browsers (and the desktop app).
  const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  return (
    <div className="settings-pop" role="dialog" aria-label={t('settings.title')}>
      <div className="settings-head">
        <strong>{t('settings.heading')}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <Picker label={t('devices.microphone')} sel={mics} />
      {noise.supported && (
        <label className="device-select">
          <span>
            {t('settings.noise')} <small className="muted">· {noise.busy ? t('common.loading') : t('settings.onDevice')}</small>
          </span>
          <select value={noise.mode} disabled={noise.busy} onChange={(e) => noise.choose(e.target.value as NoiseMode)}>
            <option value="off">{t('settings.noiseOff')}</option>
            <option value="standard">{t('settings.noiseStandard')}</option>
            <option value="enhanced">{t('settings.noiseEnhanced')}</option>
          </select>
        </label>
      )}
      {noise.error && <p className="error">{noise.error}</p>}
      {canPickSpeaker && <Picker label={t('devices.speaker')} sel={speakers} />}
      <Picker label={t('devices.camera')} sel={cams} />
      {blurSupported() && (
        <div className="bg-picker">
          <span className="bg-title">
            {t('settings.background')} <small className="muted">{blur.busy ? t('common.loading') : t('settings.onDeviceCap')}</small>
          </span>
          <div className="bg-options" role="radiogroup" aria-label={t('settings.background')}>
            <button
              role="radio"
              aria-checked={blur.effect === 'none'}
              className={`bg-opt text ${blur.effect === 'none' ? 'on' : ''}`}
              disabled={blur.busy}
              onClick={() => blur.choose('none')}
            >
              {t('settings.bgNone')}
            </button>
            <button
              role="radio"
              aria-checked={blur.effect === 'blur'}
              className={`bg-opt text blur ${blur.effect === 'blur' ? 'on' : ''}`}
              disabled={blur.busy}
              onClick={() => blur.choose('blur')}
            >
              {t('settings.bgBlur')}
            </button>
            {BACKGROUNDS.map((bg) => (
              <button
                key={bg.id}
                role="radio"
                aria-checked={blur.effect === `image:${bg.id}`}
                aria-label={t(`backgrounds.${bg.id}`, { defaultValue: bg.label })}
                title={t(`backgrounds.${bg.id}`, { defaultValue: bg.label })}
                className={`bg-opt ${blur.effect === `image:${bg.id}` ? 'on' : ''}`}
                disabled={blur.busy}
                onClick={() => blur.choose(`image:${bg.id}`)}
                style={{ backgroundImage: `url(${thumbUrl(bg.id)})` }}
              />
            ))}
          </div>
        </div>
      )}
      {blur.error && <p className="error">{blur.error}</p>}
      <div className="settings-section">
        <LanguagePicker className="row-switch" />
      </div>
      {captions.supported && (
        <div className="settings-section">
          <label className="switch row-switch">
            <span className="switch-text">
              {t('captions.share')}
              <small className="muted">{t('captions.shareHint')}</small>
            </span>
            <input type="checkbox" checked={captions.share} onChange={(e) => captions.setShare(e.target.checked)} />
            <span className="track" aria-hidden />
          </label>
          {captions.transcriptSize > 0 && (
            <button className="btn ghost small" onClick={captions.download}>
              {t('captions.download', { count: captions.transcriptSize })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Picker({ label, sel }: { label: string; sel: ReturnType<typeof useMediaDeviceSelect> }) {
  if (!sel.devices.length) return null;
  return (
    <label className="device-select">
      <span>{label}</span>
      <select value={sel.activeDeviceId} onChange={(e) => sel.setActiveMediaDevice(e.target.value)}>
        {sel.devices.map((d, i) => (
          <option key={d.deviceId || i} value={d.deviceId}>
            {d.label || `${label} ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );
}
