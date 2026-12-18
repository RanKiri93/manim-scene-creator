/**
 * Stroke icons for the Chalkboard primitives: 16px grid, `currentColor`, sized by the parent
 * (`Button` / `IconButton` set svg size). Decorative; the button carries the accessible name.
 */

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export const UndoIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M5 4 2.5 6.5 5 9" />
    <path d="M2.8 6.5H10a3.5 3.5 0 0 1 0 7H7" />
  </svg>
);

export const RedoIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M11 4l2.5 2.5L11 9" />
    <path d="M13.2 6.5H6a3.5 3.5 0 0 0 0 7h3" />
  </svg>
);

export const DuplicateIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <rect x="4.5" y="4.5" width="9" height="9" rx="1.5" />
    <path d="M2.5 11V3.5a1 1 0 0 1 1-1H11" />
  </svg>
);

export const CloseIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

export const PlusIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M8 3v10M3 8h10" />
  </svg>
);

export const PencilIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M10.5 2.5l3 3L6 13H3v-3z" />
    <path d="M9 4l3 3" />
  </svg>
);

export const ChevronRightIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </svg>
);

export const SearchIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <circle cx="7" cy="7" r="4" />
    <path d="M10 10l3.5 3.5" />
  </svg>
);

export const GridIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke} strokeWidth={1.3}>
    <path d="M2 5.5h12M2 10.5h12M5.5 2v12M10.5 2v12" />
  </svg>
);

export const AlignLeftIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2.5 2v12" />
    <path d="M5 4h8.5v2.5H5zM5 9.5h5V12H5z" />
  </svg>
);

export const AlignCenterXIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M8 2v2M8 6.5v3M8 12v2" />
    <path d="M3.5 4h9v2.5h-9zM5.5 9.5h5V12h-5z" />
  </svg>
);

export const AlignRightIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M13.5 2v12" />
    <path d="M2.5 4H11v2.5H2.5zM6 9.5h5V12H6z" />
  </svg>
);

export const AlignTopIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2 2.5h12" />
    <path d="M4 5h2.5v8.5H4zM9.5 5H12v5H9.5z" />
  </svg>
);

export const AlignCenterYIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2 8h2M6.5 8h3M12 8h2" />
    <path d="M4 3.5h2.5v9H4zM9.5 5.5H12v5H9.5z" />
  </svg>
);

export const AlignBottomIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2 13.5h12" />
    <path d="M4 2.5h2.5V11H4zM9.5 6H12v5H9.5z" />
  </svg>
);

export const SpaceYIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2.5 2h11M2.5 14h11" />
    <path d="M4.5 6.5h7v3h-7z" />
  </svg>
);

export const SpaceXIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <path d="M2 2.5v11M14 2.5v11" />
    <path d="M6.5 4.5h3v7h-3z" />
  </svg>
);

export const KeyboardIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <rect x="1.5" y="4" width="13" height="8.5" rx="1.5" />
    <path d="M4 6.8h.01M6.7 6.8h.01M9.3 6.8h.01M12 6.8h.01M5 10h6" />
  </svg>
);

export const LockIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </svg>
);

export const UnlockIcon = () => (
  <svg viewBox="0 0 16 16" {...stroke}>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" />
  </svg>
);
