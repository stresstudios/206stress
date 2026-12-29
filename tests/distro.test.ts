import { describe, expect, it } from "vitest";
import { checkFile, describeMeta } from "@/lib/distro/file-check";
import {
  ADMIN_MOVES,
  canEdit,
  daysUntil,
  metadataCsv,
  normalizeIsrc,
  parseNames,
  releaseDateWarning,
  splitProblems,
  splitsTotal,
  submitProblems,
  toCsv,
  trackFileName,
  validIsrc,
  validUpc,
  type DistroFile,
  type Release,
  type Track,
} from "@/lib/distro/rules";

// ---- synthetic file headers -------------------------------------------

const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le32 = (n: number) => [
  n & 255,
  (n >> 8) & 255,
  (n >> 16) & 255,
  (n >>> 24) & 255,
];
const be32 = (n: number) => [
  (n >>> 24) & 255,
  (n >> 16) & 255,
  (n >> 8) & 255,
  n & 255,
];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function wav({
  rate = 44100,
  bits = 16,
  channels = 2,
  format = 1,
  extensible = false,
} = {}) {
  const block = (channels * bits) / 8;
  const fmt = extensible
    ? [
        ...le16(0xfffe),
        ...le16(channels),
        ...le32(rate),
        ...le32(rate * block),
        ...le16(block),
        ...le16(bits),
        ...le16(22),
        ...le16(bits),
        ...le32(3),
        ...le16(format),
        ...new Array(14).fill(0),
      ]
    : [
        ...le16(format),
        ...le16(channels),
        ...le32(rate),
        ...le32(rate * block),
        ...le16(block),
        ...le16(bits),
      ];
  const data = new Array(64).fill(0);
  return new Uint8Array([
    ...ascii("RIFF"),
    ...le32(4 + 8 + fmt.length + 8 + data.length),
    ...ascii("WAVE"),
    ...ascii("LIST"),
    ...le32(4),
    ...ascii("INFO"), // an extra chunk before fmt
    ...ascii("fmt "),
    ...le32(fmt.length),
    ...fmt,
    ...ascii("data"),
    ...le32(data.length),
    ...data,
  ]);
}

function flac({
  rate = 48000,
  bits = 24,
  channels = 2,
  samples = 48000 * 180,
} = {}) {
  // STREAMINFO: 16 bits min block, 16 max block, 24 min frame, 24 max frame,
  // then 20 rate, 3 channels-1, 5 bits-1, 36 total samples, 128 md5.
  const info = new Uint8Array(34);
  info.set([0x10, 0x00, 0x10, 0x00], 0);
  const packed =
    (BigInt(rate) << BigInt(44)) |
    (BigInt(channels - 1) << BigInt(41)) |
    (BigInt(bits - 1) << BigInt(36)) |
    BigInt(samples);
  for (let i = 0; i < 8; i++)
    info[10 + i] = Number((packed >> BigInt(56 - 8 * i)) & BigInt(255));
  return new Uint8Array([...ascii("fLaC"), 0x80, 0, 0, 34, ...info]);
}

function png({ w = 3000, h = 3000, colorType = 2, depth = 8 } = {}) {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    ...ascii("IHDR"),
    ...be32(w),
    ...be32(h),
    depth,
    colorType,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}

function jpeg({
  w = 3000,
  h = 3000,
  components = 3,
  progressive = false,
} = {}) {
  const sof = progressive ? 0xc2 : 0xc0;
  const comps = Array.from({ length: components }, (_, i) => [
    i + 1,
    0x11,
    0,
  ]).flat();
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    16,
    ...ascii("JFIF"),
    0,
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0, // APP0
    0xff,
    0xe2,
    0,
    6,
    1,
    2,
    3,
    4, // a small APP2 chunk to skip
    0xff,
    sof,
    0,
    8 + components * 3,
    8,
    (h >> 8) & 255,
    h & 255,
    (w >> 8) & 255,
    w & 255,
    components,
    ...comps,
  ]);
}

describe("audio file checks", () => {
  it("accepts 16 and 24-bit WAV at 44.1 kHz and up", () => {
    expect(checkFile("audio", wav()).ok).toBe(true);
    expect(checkFile("audio", wav({ bits: 24, rate: 96000 })).ok).toBe(true);
    expect(
      checkFile("audio", wav({ bits: 24, rate: 48000, extensible: true })).ok,
    ).toBe(true);
  });

  it("accepts 16 and 24-bit FLAC", () => {
    const r = checkFile("audio", flac());
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(describeMeta(r.info as never)).toBe(
        "24-bit / 48 kHz FLAC, stereo",
      );
    expect(checkFile("audio", flac({ bits: 16, rate: 44100 })).ok).toBe(true);
  });

  it("rejects a low sample rate, the wrong bit depth, float, surround or a lossy file", () => {
    const fail = (b: Uint8Array) => {
      const r = checkFile("audio", b);
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.error;
    };
    expect(fail(wav({ rate: 22050 }))).toMatch(/44\.1 kHz/);
    expect(fail(wav({ bits: 8 }))).toMatch(/16 or 24-bit/);
    expect(fail(wav({ bits: 32, format: 3 }))).toMatch(/float|16 or 24-bit/i);
    expect(fail(wav({ bits: 24, format: 3, extensible: true }))).toMatch(
      /float|16 or 24-bit/i,
    );
    expect(fail(wav({ channels: 6 }))).toMatch(/stereo|mono|channel/i);
    expect(fail(flac({ rate: 32000 }))).toMatch(/44\.1 kHz/);
    expect(
      fail(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb])),
    ).toMatch(/WAV or FLAC/);
    expect(fail(new Uint8Array(64))).toMatch(/WAV or FLAC/);
  });
});

describe("cover art checks", () => {
  it("accepts 3000 × 3000 RGB JPG and PNG", () => {
    expect(checkFile("artwork", jpeg()).ok).toBe(true);
    expect(checkFile("artwork", jpeg({ progressive: true })).ok).toBe(true);
    expect(checkFile("artwork", png()).ok).toBe(true);
  });

  it("rejects the wrong size, non-square, transparency, CMYK and grayscale", () => {
    const fail = (b: Uint8Array) => {
      const r = checkFile("artwork", b);
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.error;
    };
    expect(fail(jpeg({ w: 1400, h: 1400 }))).toMatch(/3000/);
    expect(fail(png({ w: 3000, h: 2000 }))).toMatch(/3000/);
    expect(fail(png({ colorType: 6 }))).toMatch(/transparen|RGB/i);
    expect(fail(jpeg({ components: 4 }))).toMatch(/CMYK|RGB/);
    expect(fail(jpeg({ components: 1 }))).toMatch(/gray|RGB/i);
    expect(fail(png({ colorType: 3 }))).toMatch(/RGB|indexed|palette/i);
    expect(fail(wav())).toMatch(/JPG or PNG/);
  });
});

// ---- release rules ---------------------------------------------------

const release = (over: Partial<Release> = {}): Release => ({
  id: "r1",
  owner_id: "u1",
  status: "draft",
  title: "Night Drive",
  version: "",
  artists: ["Kid Skyy"],
  label: "Stress Studios",
  release_type: "single",
  genre: "Hip-Hop/Rap",
  language: "English",
  release_date: "2027-03-01",
  c_line: "2027 Kid Skyy",
  p_line: "2027 Kid Skyy",
  upc: "",
  splits: [
    { name: "Kid Skyy", email: "k@example.com", role: "Artist", share: 100 },
  ],
  changes_note: "",
  submitted_at: null,
  approved_at: null,
  delivered_at: null,
  live_at: null,
  created_at: "",
  updated_at: "",
  ...over,
});
const track = (over: Partial<Track> = {}): Track => ({
  id: "t1",
  release_id: "r1",
  position: 1,
  title: "Night Drive",
  version: "",
  artists: ["Kid Skyy"],
  writers: ["Jordan Smith"],
  producers: [],
  isrc: "",
  explicit: false,
  lyrics: "",
  ...over,
});
const file = (over: Partial<DistroFile>): DistroFile => ({
  id: "f",
  release_id: "r1",
  track_id: null,
  kind: "artwork",
  r2_key: "distro/x",
  file_name: "a.jpg",
  content_type: "",
  size_bytes: 1,
  upload_id: null,
  status: "ready",
  meta: {},
  uploaded_by: "u1",
  created_at: "",
  completed_at: "",
  ...over,
});
const complete = [
  file({ id: "a" }),
  file({ id: "b", kind: "audio", track_id: "t1", file_name: "mix.wav" }),
];

describe("release rules", () => {
  it("a complete release has no problems", () => {
    expect(submitProblems(release(), [track()], complete)).toEqual([]);
  });

  it("lists what's missing", () => {
    const p = submitProblems(
      release({ title: "", c_line: "" }),
      [track({ writers: [] })],
      [complete[0]],
    );
    expect(p.join("\n")).toMatch(/release title/);
    expect(p.join("\n")).toMatch(/© line/);
    expect(p.join("\n")).toMatch(/songwriter/);
    expect(p.join("\n")).toMatch(/audio file/);
  });

  it("splits must total exactly 100%", () => {
    const s = (shares: number[]) =>
      shares.map((share, i) => ({ name: `P${i}`, email: "", role: "", share }));
    expect(splitsTotal(s([33.33, 33.33, 33.34]))).toBe(100);
    expect(splitProblems(s([50, 50]))).toEqual([]);
    expect(splitProblems(s([50, 40])).join()).toMatch(/100/);
    expect(splitProblems(s([60, 50])).join()).toMatch(/100/);
    expect(splitProblems([]).length).toBeGreaterThan(0);
  });

  it("validates ISRC and UPC", () => {
    expect(normalizeIsrc("us-abc-24-00001")).toBe("USABC2400001");
    expect(validIsrc("USABC2400001")).toBe(true);
    expect(validIsrc("USABC24001")).toBe(false);
    expect(validUpc("036000291452")).toBe(true); // GTIN-12 with a correct check digit
    expect(validUpc("036000291453")).toBe(false);
  });

  it("splits name lists on commas, semicolons and new lines", () => {
    expect(parseNames("A, B; C\n D ,, ")).toEqual(["A", "B", "C", "D"]);
  });

  it("only drafts and change requests are editable by the artist; admins always", () => {
    const artist = { id: "u1", admin: false, distro: true };
    expect(canEdit(artist, release())).toBe(true);
    expect(canEdit(artist, release({ status: "changes_requested" }))).toBe(
      true,
    );
    expect(canEdit(artist, release({ status: "submitted" }))).toBe(false);
    expect(canEdit({ ...artist, id: "other" }, release())).toBe(false);
    expect(
      canEdit(
        { id: "x", admin: true, distro: false },
        release({ status: "live" }),
      ),
    ).toBe(true);
    expect(ADMIN_MOVES.submitted).toContain("approved");
    expect(ADMIN_MOVES.draft).toEqual([]);
  });

  it("warns when the release date is close or past (Pacific days)", () => {
    // 11pm Pacific on Jan 1 is already Jan 2 in UTC: still Jan 1 here.
    const now = new Date("2027-01-02T07:00:00Z");
    expect(daysUntil("2027-01-02", now)).toBe(1);
    expect(releaseDateWarning("2027-03-01", now)).toBeNull();
    expect(releaseDateWarning("2027-01-10", now)).toMatch(/9 days away/);
    expect(releaseDateWarning("2026-12-30", now)).toMatch(/passed/);
  });

  it("export names and CSV are safe", () => {
    expect(
      trackFileName(track({ position: 3, title: "What/If?" }), {
        file_name: "x.FLAC",
      }),
    ).toBe("03 - What_If_.flac");
    expect(toCsv([["=HYPERLINK(1)", 'say "hi", ok']]).trim()).toBe(
      `'=HYPERLINK(1),"say ""hi"", ok"`,
    );
    const csv = metadataCsv(release(), [track()], complete);
    expect(csv.split(/\r?\n/)[0]).toMatch(/Release Title/i);
    expect(csv).toContain("Night Drive");
  });
});
