/**
 * Decorative vines and foliage, drawn as SVG so they scale, follow the
 * palette and add no image requests. Everything here is aria-hidden.
 *
 * Shapes come from a seeded generator rather than Math.random so the server
 * and browser always produce identical markup.
 */

const FOREST = "#1f5225";
const LEAF = "#0a8318";
const BARK = "#5a3a22";

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A pointed leaf of length `len` growing along +x from the origin. */
const leafPath = (len: number) =>
  `M0 0Q${r1(len * 0.45)} ${r1(-len * 0.38)} ${r1(len)} 0Q${r1(len * 0.45)} ${r1(len * 0.38)} 0 0z`;

const TILE_W = 90;
const TILE_H = 480;

/**
 * One repeatable length of climbing vine, as SVG markup. The stem makes a
 * whole number of waves over the tile and no leaf crosses its ends, so
 * copies stack seamlessly.
 */
function vineMarkup(seed: number): string {
  const rnd = seeded(seed);
  const mid = TILE_W / 2;
  const amp = 16;
  const wave = TILE_H / 2;
  const xAt = (y: number) => mid + amp * Math.sin((2 * Math.PI * y) / wave);
  const slopeAt = (y: number) => ((amp * 2 * Math.PI) / wave) * Math.cos((2 * Math.PI * y) / wave);

  let stem = `M${r1(xAt(0))} 0`;
  for (let y = 6; y <= TILE_H; y += 6) stem += `L${r1(xAt(y))} ${y}`;

  let leaves = "";
  let side = 1;
  for (let y = 34; y <= TILE_H - 34; y += 30 + Math.floor(rnd() * 14)) {
    const x = xAt(y);
    // Direction the stem is travelling, in degrees, then lean the leaf out.
    const along = (Math.atan2(1, slopeAt(y)) * 180) / Math.PI;
    const rot = along - side * (62 + rnd() * 22);
    const len = 22 + rnd() * 14;
    const fill = rnd() > 0.45 ? FOREST : LEAF;
    leaves +=
      `<g transform="translate(${r1(x)} ${y}) rotate(${r1(rot)})">` +
      `<path d="M0 0h5" stroke="${BARK}" stroke-width="1.4"/>` +
      `<g transform="translate(5 0)"><path d="${leafPath(len)}" fill="${fill}"/>` +
      `<path d="M0 0H${r1(len * 0.82)}" stroke="#fff" stroke-opacity=".45" stroke-width=".8"/></g></g>`;
    // A curling tendril now and then.
    if (rnd() > 0.7) {
      leaves += `<path d="M${r1(x)} ${y + 8}q${-side * 14} 4 ${-side * 12} 14q${side * 2} 7 ${side * 7} 3" fill="none" stroke="${LEAF}" stroke-width="1.1" stroke-linecap="round"/>`;
    }
    side = -side;
  }
  return `<path d="${stem}" fill="none" stroke="${BARK}" stroke-width="2.4" stroke-linecap="round"/>${leaves}`;
}

function dataUri(svg: string) {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const svgOpen = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;

const VERTICAL = [3, 17].map((seed) =>
  dataUri(`${svgOpen(TILE_W, TILE_H)}${vineMarkup(seed)}</svg>`),
);
// The same vine laid on its side (x and y swapped).
const HORIZONTAL = [8, 29].map((seed) =>
  dataUri(`${svgOpen(TILE_H, TILE_W)}<g transform="matrix(0 1 1 0 0 0)">${vineMarkup(seed)}</g></svg>`),
);

/** A vine climbing the full height of its positioned parent. */
export function VineColumn({ variant = 0, className = "" }: { variant?: 0 | 1; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none ${className}`}
      style={{ backgroundImage: VERTICAL[variant], backgroundRepeat: "repeat-y", width: TILE_W }}
    />
  );
}

/** A vine running the full width of its container, used as a divider. */
export function VineRow({ variant = 0, className = "" }: { variant?: 0 | 1; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none w-full ${className}`}
      style={{
        backgroundImage: HORIZONTAL[variant],
        backgroundRepeat: "repeat-x",
        backgroundPosition: "center",
        height: TILE_W,
      }}
    />
  );
}

/** A fern frond: a curved stem with paired leaflets that taper to the tip. */
export function Fern({ className = "", seed = 1 }: { className?: string; seed?: number }) {
  const rnd = seeded(seed);
  const leaflets: { x: number; y: number; rot: number; len: number }[] = [];
  const n = 16;
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    // Quadratic curve from the base (bottom-left) to the tip (top-right).
    const x = 2 * (1 - t) * t * 30 + t * t * 150 + 10;
    const y = (1 - t) * (1 - t) * 190 + 2 * (1 - t) * t * 90 + t * t * 14;
    const tangent =
      (Math.atan2(-200 * (1 - t) - 152 * t, 60 * (1 - t) + 240 * t) * 180) / Math.PI;
    const len = (1 - t * 0.8) * 46 * (0.85 + rnd() * 0.3);
    leaflets.push({ x, y, rot: tangent + 58, len }, { x, y, rot: tangent - 58 + 180, len });
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 200 200" className={`pointer-events-none ${className}`}>
      <path d="M10 190Q40 90 160 14" fill="none" stroke={BARK} strokeWidth="2.5" strokeLinecap="round" />
      {leaflets.map((l, i) => (
        <path
          key={i}
          d={leafPath(l.len)}
          transform={`translate(${r1(l.x)} ${r1(l.y)}) rotate(${r1(l.rot)})`}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

/** A single leaf, used as a list bullet. */
export function Leaf({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={className}>
      <path d="M2 14C2 6 6 2 14 2c0 8-4 12-12 12z" fill="currentColor" />
      <path d="M2.5 13.5 9 7" stroke="#fff" strokeWidth="1" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}
