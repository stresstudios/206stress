/**
 * Decorative forest artwork, drawn as inline SVG so it scales, themes with
 * the palette and adds no image requests. Everything here is aria-hidden.
 *
 * Shapes come from a seeded generator rather than Math.random so the server
 * and browser always produce identical markup.
 */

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

/** One pine as stacked triangles plus a trunk, standing on y = ground. */
function pine(cx: number, ground: number, height: number, width: number): string {
  const tiers = 4;
  const trunk = height * 0.12;
  let d = `M${r1(cx - width * 0.05)} ${ground}h${r1(width * 0.1)}v${r1(-trunk)}h${r1(-width * 0.1)}z`;
  for (let i = 0; i < tiers; i++) {
    const top = ground - height + (i * (height - trunk)) / (tiers + 1.5);
    const bottom = ground - trunk - ((tiers - 1 - i) * (height - trunk)) / (tiers + 1);
    const half = (width / 2) * ((i + 1.4) / (tiers + 0.4));
    d += `M${r1(cx)} ${r1(top)}L${r1(cx + half)} ${r1(bottom)}H${r1(cx - half)}z`;
  }
  return d;
}

function treeRow(seed: number, count: number, minH: number, maxH: number): string {
  const rnd = seeded(seed);
  const step = 1200 / count;
  let d = "";
  for (let i = 0; i <= count; i++) {
    const h = minH + rnd() * (maxH - minH);
    d += pine(i * step + (rnd() - 0.5) * step * 0.7, 200, h, h * (0.42 + rnd() * 0.14));
  }
  return d;
}

const BACK_ROW = treeRow(7, 30, 70, 170);
const FRONT_ROW = treeRow(23, 22, 50, 120);

/**
 * A two-layer pine tree line. `back` and `front` are Tailwind fill classes;
 * give `front` the colour of whatever sits below so the trees grow out of it.
 */
export function TreeLine({
  back,
  front,
  className = "",
}: {
  back: string;
  front: string;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 200"
      preserveAspectRatio="xMidYMax slice"
      className={`pointer-events-none block w-full ${className}`}
    >
      <path d={BACK_ROW} className={back} />
      <path d={FRONT_ROW} className={front} />
    </svg>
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
      <path
        d="M10 190Q40 90 160 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {leaflets.map((l, i) => (
        <path
          key={i}
          d={`M0 0Q${r1(l.len * 0.5)} ${r1(-l.len * 0.22)} ${r1(l.len)} 0Q${r1(l.len * 0.5)} ${r1(l.len * 0.22)} 0 0z`}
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
