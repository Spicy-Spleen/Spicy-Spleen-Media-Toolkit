// The Stream Deck grid preview (spec section 6): the source's frame placed on the master canvas
// exactly as the tools do (scaled to cover, centre-cropped), with every key window outlined and
// the gaps darkened, so alignment is visible before exporting. Numbers come from deckProfiles.ts.

import { gapRects, keyRects, type DeckProfile } from "../../../recipes/deckProfiles";

interface Props {
  profile: DeckProfile;
  /** A frame of the source as a data: URL; without it, a plain canvas. */
  frame: string | null;
  /** Stencil styles show what the PNG will look like instead. */
  style?: "mask" | "white" | "template";
}

export function DeckPreview({ profile, frame, style }: Props) {
  const { w, h } = profile.canvas;
  const keys = keyRects(profile);
  const gaps = gapRects(profile);
  const stencil = style !== undefined;
  return (
    <figure className="deck-preview">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${profile.label} key layout`}>
        {stencil ? (
          <rect x={0} y={0} width={w} height={h} className="deck-checker" />
        ) : frame ? (
          <image href={frame} x={0} y={0} width={w} height={h} preserveAspectRatio="xMidYMid slice" />
        ) : (
          <rect x={0} y={0} width={w} height={h} className="deck-empty" />
        )}
        {style === "white" && <rect x={0} y={0} width={w} height={h} fill="#fff" />}
        {style === "template" && <rect x={0} y={0} width={w} height={h} fill="#fff" />}
        {(style === undefined || style === "mask") &&
          gaps.map((g, i) => <rect key={i} x={g.x} y={g.y} width={g.w} height={g.h} className={stencil ? "deck-gap-solid" : "deck-gap"} />)}
        {keys.map((k) => (
          <g key={`${k.row}-${k.col}`}>
            {style === "white" && <rect x={k.x} y={k.y} width={k.size} height={k.size} className="deck-checker" />}
            {style === "template" && <rect x={k.x} y={k.y} width={k.size} height={k.size} fill="#000" />}
            {!stencil && <rect x={k.x} y={k.y} width={k.size} height={k.size} className="deck-key" />}
            {!stencil && (
              <text x={k.x + 8} y={k.y + 26} className="deck-key-label">
                r{k.row}_c{k.col}
              </text>
            )}
          </g>
        ))}
      </svg>
      <figcaption>
        {profile.label} · key {profile.key} px, first key at {keys[0].x},{keys[0].y}
        {profile.status !== "official" && <strong className={`deck-status ${profile.status}`}> Older layout</strong>}
      </figcaption>
    </figure>
  );
}
