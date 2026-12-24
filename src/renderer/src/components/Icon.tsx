// Simple line icons (inline SVG, drawn in the current text color).

const PATHS: Record<string, string> = {
  home: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10",
  shrink: "M1 12h8M6 9l3 3-3 3M23 12h-8M18 9l-3 3 3 3M12 5v14",
  publish: "M12 16V4M7 9l5-5 5 5M4 15v5h16v-5",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  checker: "M4 4h4v4H4zM12 4h4v4h-4zM8 8h4v4H8zM16 8h4v4h-4zM4 12h4v4H4zM12 12h4v4h-4zM8 16h4v4H8zM16 16h4v4h-4z",
  audio: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 21 21",
  // Open-end wrench with a hexagonal jaw, head top-right (owner, 2026-11-25): proportions measured from
  // the owner's reference picture. Made by scripts/wrench-icon.py 17.6.
  wrench: "M20.58 7.14L17.91 9.81L15.59 9.81L14.19 8.41L14.19 6.09L16.86 3.42A5.47 5.47 0 0 0 10.2 10.61L3.2 17.61L6.39 20.8L13.39 13.8A5.47 5.47 0 0 0 20.58 7.14Z",
  // Symmetric 8-tooth gear centred on 12,12 (the old one sat 1 unit right of centre; owner, 2026-11-24).
  gear: "M9.9 5.32L10.37 2.74L13.63 2.74L14.1 5.32A7 7 0 0 1 15.23 5.79L17.39 4.3L19.7 6.61L18.21 8.77A7 7 0 0 1 18.68 9.9L21.26 10.37L21.26 13.63L18.68 14.1A7 7 0 0 1 18.21 15.23L19.7 17.39L17.39 19.7L15.23 18.21A7 7 0 0 1 14.1 18.68L13.63 21.26L10.37 21.26L9.9 18.68A7 7 0 0 1 8.77 18.21L6.61 19.7L4.3 17.39L5.79 15.23A7 7 0 0 1 5.32 14.1L2.74 13.63L2.74 10.37L5.32 9.9A7 7 0 0 1 5.79 8.77L4.3 6.61L6.61 4.3L8.77 5.79A7 7 0 0 1 9.9 5.32ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  fileAdd: "M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14h6",
  folder: "M3 6h6l2 2h10v11H3z",
  check: "M5 12l5 5 9-10",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z",
  checkCircle: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  warn: "M12 3 2 20h20zM12 10v4M12 17v.5",
  x: "M6 6l12 12M18 6 6 18",
  xCircle: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6",
  skip: "M5 12h12M13 7l5 5-5 5M20 5v14",
  dots: "M12 5v.5M12 12v.5M12 19v.5",
  download: "M12 4v11M7 10l5 5 5-5M4 20h16",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  chevron: "M9 6l6 6-6 6",
  film: "M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4",
  shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM8.5 12l2.5 2.5 4.5-5",
  play: "M7 4l13 8-13 8z",
  /** Clip Cutter: open scissors. */
  scissors: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.4 7.6 20 18M8.4 16.4 20 6",
  pause: "M7 4h3v16H7zM14 4h3v16h-3z",
  retry: "M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5",
  /** Name for Kodi: a TV set with an antenna. */
  tv: "M3 8h18v12H3zM8 3l4 5 4-5M7 20v1.5M17 20v1.5",
  /** Sample & Compare: a frame split in two (your file | the sample). */
  compare: "M3 5h18v14H3zM12 5v14M7 10l-2 2 2 2M17 10l2 2-2 2",
};

export function Icon({ name, size = 20, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  const filled = name === "play" || name === "pause";
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? ""} />
    </svg>
  );
}
