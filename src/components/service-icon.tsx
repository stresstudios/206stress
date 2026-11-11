/**
 * Solid glyphs for the price-list grid. Chosen by keywords in the service
 * name so new services added in the database still get a sensible picture;
 * anything unrecognised gets the leaf.
 */
const GLYPHS: { match: RegExp; body: React.ReactNode }[] = [
  {
    // Studio microphone on a stand.
    match: /track|record/i,
    body: (
      <>
        <rect x="36" y="6" width="28" height="48" rx="14" />
        <path d="M26 40a24 24 0 0 0 48 0" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        <rect x="47.5" y="64" width="5" height="22" />
        <rect x="30" y="86" width="40" height="6" rx="3" />
        <path d="M40 22h20M40 32h20" stroke="#fff" strokeWidth="2.5" />
      </>
    ),
  },
  {
    // Mixing desk faders.
    match: /mix/i,
    body: (
      <>
        {[22, 50, 78].map((x, i) => (
          <g key={x}>
            <rect x={x - 2.5} y="10" width="5" height="80" rx="2.5" />
            <rect x={x - 12} y={[26, 56, 38][i]} width="24" height="14" rx="3" />
            <path d={`M${x - 7} ${[33, 63, 45][i]}h14`} stroke="#fff" strokeWidth="2" />
          </g>
        ))}
      </>
    ),
  },
  {
    // A finished record.
    match: /master/i,
    body: (
      <>
        <circle cx="50" cy="50" r="42" />
        <circle cx="50" cy="50" r="30" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="22" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="13" fill="#fff" />
        <circle cx="50" cy="50" r="3" />
      </>
    ),
  },
  {
    // Clapperboard.
    match: /video|film/i,
    body: (
      <>
        <rect x="10" y="40" width="80" height="48" rx="4" />
        <path d="M10 22l78-14 3 14-78 14z" />
        <path d="M24 20l8 12M42 17l8 12M60 14l8 12M78 10l6 12" stroke="#fff" strokeWidth="4" />
      </>
    ),
  },
  {
    // Phone playing a clip.
    match: /reel|clip|tiktok|insta/i,
    body: (
      <>
        <rect x="28" y="6" width="44" height="88" rx="8" />
        <path d="M43 36v28l22-14z" fill="#fff" />
        <rect x="43" y="12" width="14" height="3" rx="1.5" fill="#fff" />
      </>
    ),
  },
  {
    // Headphones.
    match: /podcast|broadcast|stream/i,
    body: (
      <>
        <path d="M16 62V50a34 34 0 0 1 68 0v12" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
        <rect x="8" y="54" width="20" height="34" rx="8" />
        <rect x="72" y="54" width="20" height="34" rx="8" />
      </>
    ),
  },
  {
    // Camera.
    match: /photo|shoot|camera/i,
    body: (
      <>
        <path d="M8 30h20l7-10h30l7 10h20v52H8z" />
        <circle cx="50" cy="54" r="18" fill="#fff" />
        <circle cx="50" cy="54" r="11" />
        <circle cx="80" cy="40" r="3" fill="#fff" />
      </>
    ),
  },
];

export function ServiceIcon({ name, className = "" }: { name: string; className?: string }) {
  const glyph = GLYPHS.find((g) => g.match.test(name));
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" fill="currentColor" className={className}>
      {glyph?.body ?? <path d="M10 90C10 40 40 10 90 10c0 50-30 80-80 80z" />}
    </svg>
  );
}
