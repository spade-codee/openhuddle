// Minimal inline icon set (stroke icons, 24px grid).
type P = { size?: number };
const base = (size = 22) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export const MicIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
export const MicOffIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.9 2.3M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 11 5.7M12 18v3M3 3l18 18" />
  </svg>
);
export const CamIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="6" width="13" height="12" rx="3" />
    <path d="M16 10.5l5-3v9l-5-3z" />
  </svg>
);
export const CamOffIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M16 16v1a1 1 0 0 1-1 1H6a3 3 0 0 1-3-3V9a3 3 0 0 1 2-2.8M9 6h4a3 3 0 0 1 3 3v1.5l5-3v9M3 3l18 18" />
  </svg>
);
export const LeaveIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M3 14.5c5-4.7 13-4.7 18 0l-2.2 2.3-3.3-1.5v-2.7a12 12 0 0 0-7 0v2.7l-3.3 1.5z" />
  </svg>
);
export const LinkIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
);
export const GearIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
);
export const UsersIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" />
  </svg>
);
export const PlusIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="6" width="13" height="12" rx="3" />
    <path d="M16 10.5l5-3v9l-5-3zM9.5 9v6M6.5 12h6" />
  </svg>
);
export const Logo = ({ size = 28 }: P) => (
  // Ember mark: a huddle seen from above, four people around one shared centre.
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
    <defs>
      <linearGradient id="oh-ember" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ff8a3d" />
        <stop offset="1" stopColor="#f0444c" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="18" fill="url(#oh-ember)" />
    <circle cx="32" cy="32" r="7.5" fill="#fff" />
    <g fill="#fff" fillOpacity=".94">
      <circle cx="32" cy="13.5" r="5" />
      <circle cx="50.5" cy="32" r="5" />
      <circle cx="32" cy="50.5" r="5" />
      <circle cx="13.5" cy="32" r="5" />
    </g>
    <g stroke="#fff" strokeOpacity=".55" strokeWidth="2.4" strokeLinecap="round" fill="none">
      <path d="M23.5 18.5a17 17 0 0 0-5 5" />
      <path d="M45.5 23.5a17 17 0 0 0-5-5" />
      <path d="M40.5 45.5a17 17 0 0 0 5-5" />
      <path d="M18.5 40.5a17 17 0 0 0 5 5" />
    </g>
  </svg>
);
export const ScreenIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="2.5" y="4" width="19" height="13" rx="2" />
    <path d="M8 21h8M12 17v4M9 10.5l3-3 3 3M12 7.5v6" />
  </svg>
);
export const ChatIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.8A8 8 0 1 1 21 12z" />
  </svg>
);
export const SendIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" />
  </svg>
);
export const HandIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M18 11V6.5a1.5 1.5 0 0 0-3 0V11M15 10.5v-6a1.5 1.5 0 0 0-3 0v6M12 10V5a1.5 1.5 0 0 0-3 0v7" />
    <path d="M18 8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.2a7 7 0 0 1-5-2.1L4.4 16.4a1.6 1.6 0 0 1 2.3-2.3L9 16.3V12" />
  </svg>
);
export const SmileIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" />
  </svg>
);
export const RecordIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4" fill="currentColor" />
  </svg>
);
export const BreakoutIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
  </svg>
);
export const PollIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M5 20V11M12 20V4M19 20v-6" />
  </svg>
);
export const PenIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
    <path d="M13.5 6.5l4 4" />
  </svg>
);

export const CaptionsIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6M17 10.2a2.2 2.2 0 1 0 0 3.6" />
  </svg>
);

export const MoreIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="5" cy="12" r="1.6" fill="currentColor" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    <circle cx="19" cy="12" r="1.6" fill="currentColor" />
  </svg>
);

export const SignalIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M4 20v-3M9 20v-7M14 20V9" />
    <path d="M19 20V5" opacity=".35" />
  </svg>
);

export const PaperclipIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2L9.9 17.4a1.8 1.8 0 0 1-2.6-2.6l8-8" />
  </svg>
);

export const FileIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </svg>
);

export const SparkleIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M12 3l1.8 4.9L18.7 9.7 13.8 11.5 12 16.4 10.2 11.5 5.3 9.7 10.2 7.9z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  </svg>
);
