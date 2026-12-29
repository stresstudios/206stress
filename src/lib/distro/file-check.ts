/**
 * Reads the headers of uploaded audio and artwork and checks them against
 * what distribution needs. Plain functions over the first bytes of a file,
 * so the browser can check a file before it uploads and the server can
 * check what actually landed in storage.
 *
 * Audio: WAV (PCM) or FLAC, 16 or 24-bit, 44.1 kHz or higher, mono or stereo.
 * Artwork: JPG or PNG, exactly 3000 × 3000, RGB colour.
 */

/** How much of the start of a file the checks need. */
export const HEAD_BYTES = 512 * 1024;

export const ARTWORK_SIZE = 3000;
export const MIN_SAMPLE_RATE = 44_100;
export const BIT_DEPTHS = [16, 24];
export const MAX_AUDIO_BYTES = 4_000_000_000;
export const MAX_ARTWORK_BYTES = 50_000_000;

export interface AudioInfo {
  format: "wav" | "flac";
  sampleRate: number;
  bitDepth: number;
  channels: number;
  /** "pcm", "float" or another WAV encoding; always "pcm" for FLAC. */
  encoding: string;
}

export interface ImageInfo {
  format: "jpeg" | "png";
  width: number;
  height: number;
  /** "rgb", "rgba", "gray", "cmyk", "indexed" ... */
  color: string;
}

export type Checked<T> = { ok: true; info: T } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

function view(b: Uint8Array) {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

/** Skips an ID3v2 tag some tools put in front of FLAC files. */
function skipId3(b: Uint8Array): number {
  if (b.length < 10 || ascii(b, 0, 3) !== "ID3") return 0;
  const size =
    ((b[6] & 0x7f) << 21) |
    ((b[7] & 0x7f) << 14) |
    ((b[8] & 0x7f) << 7) |
    (b[9] & 0x7f);
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

/** Reads the format of a WAV or FLAC file from its first bytes. */
export function readAudio(b: Uint8Array): Checked<AudioInfo> {
  if (b.length >= 12 && /^(RIFF|RF64)$/.test(ascii(b, 0, 4))) {
    if (ascii(b, 8, 4) !== "WAVE") return fail("This isn't a WAV file.");
    const dv = view(b);
    let at = 12;
    while (at + 8 <= b.length) {
      const id = ascii(b, at, 4);
      const size = dv.getUint32(at + 4, true);
      if (id === "fmt ") {
        if (at + 24 > b.length) break;
        const tagId = dv.getUint16(at + 8, true);
        const channels = dv.getUint16(at + 10, true);
        const sampleRate = dv.getUint32(at + 12, true);
        let bitDepth = dv.getUint16(at + 22, true);
        let code = tagId;
        // WAVE_FORMAT_EXTENSIBLE: the real format is in the sub-format GUID.
        if (tagId === 0xfffe && at + 8 + 26 <= b.length && size >= 24) {
          const valid = dv.getUint16(at + 26, true);
          if (valid) bitDepth = valid;
          code = dv.getUint16(at + 32, true);
        }
        const encoding =
          code === 1 ? "pcm" : code === 3 ? "float" : `code ${code}`;
        return {
          ok: true,
          info: { format: "wav", sampleRate, bitDepth, channels, encoding },
        };
      }
      at += 8 + size + (size % 2);
    }
    return fail("This WAV file has no readable format information.");
  }
  const start = skipId3(b);
  if (b.length >= start + 42 && ascii(b, start, 4) === "fLaC") {
    // The first metadata block is always STREAMINFO.
    const s = start + 8;
    if ((b[start + 4] & 0x7f) !== 0)
      return fail("This FLAC file has no readable format information.");
    const sampleRate = (b[s + 10] << 12) | (b[s + 11] << 4) | (b[s + 12] >> 4);
    const channels = ((b[s + 12] >> 1) & 0x07) + 1;
    const bitDepth = (((b[s + 12] & 0x01) << 4) | (b[s + 13] >> 4)) + 1;
    return {
      ok: true,
      info: { format: "flac", sampleRate, bitDepth, channels, encoding: "pcm" },
    };
  }
  return fail(
    "Upload a WAV or FLAC file. MP3, AAC, M4A and other compressed formats can't be distributed.",
  );
}

/** Why this audio can't be distributed, or null when it's fine. */
export function audioProblem(a: AudioInfo): string | null {
  if (a.encoding !== "pcm")
    return a.encoding === "float"
      ? "This WAV is 32-bit float. Export it again as 16 or 24-bit PCM."
      : "This WAV uses a compressed encoding. Export it again as 16 or 24-bit PCM.";
  if (!BIT_DEPTHS.includes(a.bitDepth))
    return `This file is ${a.bitDepth}-bit. Export it as 16 or 24-bit.`;
  if (a.sampleRate < MIN_SAMPLE_RATE)
    return `This file is ${formatRate(a.sampleRate)}. It needs to be 44.1 kHz or higher.`;
  if (a.channels < 1 || a.channels > 2)
    return `This file has ${a.channels} channels. Export it in stereo (or mono).`;
  return null;
}

/** Reads the size and colour model of a JPG or PNG from its first bytes. */
export function readImage(b: Uint8Array): Checked<ImageInfo> {
  const dv = view(b);
  if (
    b.length >= 26 &&
    b[0] === 0x89 &&
    ascii(b, 1, 3) === "PNG" &&
    ascii(b, 12, 4) === "IHDR"
  ) {
    const colorType = b[25];
    const color =
      (
        { 0: "gray", 2: "rgb", 3: "indexed", 4: "gray", 6: "rgba" } as Record<
          number,
          string
        >
      )[colorType] ?? "unknown";
    return {
      ok: true,
      info: {
        format: "png",
        width: dv.getUint32(16),
        height: dv.getUint32(20),
        color,
      },
    };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= b.length) {
      if (b[at] !== 0xff) return fail("This JPG file looks damaged.");
      const marker = b[at + 1];
      if (marker === 0xff) {
        at++; // fill byte
        continue;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        at += 2;
        continue;
      }
      const len = dv.getUint16(at + 2);
      const isFrame =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isFrame) {
        if (at + 10 > b.length) break;
        const components = b[at + 9];
        return {
          ok: true,
          info: {
            format: "jpeg",
            height: dv.getUint16(at + 5),
            width: dv.getUint16(at + 7),
            color:
              components === 3
                ? "rgb"
                : components === 1
                  ? "gray"
                  : components === 4
                    ? "cmyk"
                    : "unknown",
          },
        };
      }
      at += 2 + len;
    }
    return fail("Couldn't read this JPG's size. Export it again and retry.");
  }
  return fail("Upload the cover art as a JPG or PNG.");
}

/** Why this artwork can't be distributed, or null when it's fine. */
export function imageProblem(i: ImageInfo): string | null {
  if (i.width !== ARTWORK_SIZE || i.height !== ARTWORK_SIZE)
    return `Cover art must be exactly ${ARTWORK_SIZE} × ${ARTWORK_SIZE} pixels. This one is ${i.width} × ${i.height}.`;
  if (i.color === "rgba")
    return "This PNG has transparency. Export it as RGB with no transparency (or as a JPG).";
  if (i.color === "cmyk")
    return "This image is CMYK (print colours). Export it as RGB.";
  if (i.color !== "rgb")
    return `This image is ${i.color === "indexed" ? "indexed colour" : i.color === "gray" ? "grayscale" : "an unusual colour type"}. Export it as full RGB colour.`;
  return null;
}

/** Reads and checks a file's start. Returns what was read, or the problem. */
export function checkFile(
  kind: "audio" | "artwork",
  head: Uint8Array,
): Checked<AudioInfo | ImageInfo> {
  if (kind === "audio") {
    const r = readAudio(head);
    if (!r.ok) return r;
    const problem = audioProblem(r.info);
    return problem ? fail(problem) : r;
  }
  const r = readImage(head);
  if (!r.ok) return r;
  const problem = imageProblem(r.info);
  return problem ? fail(problem) : r;
}

export function formatRate(hz: number): string {
  return `${(hz / 1000).toFixed(hz % 1000 ? 1 : 0)} kHz`;
}

/** "24-bit / 48 kHz WAV, stereo" or "3000 × 3000 JPG". */
export function describeMeta(meta: Record<string, unknown>): string {
  if (typeof meta.sampleRate === "number") {
    const a = meta as unknown as AudioInfo;
    return `${a.bitDepth}-bit / ${formatRate(a.sampleRate)} ${a.format.toUpperCase()}, ${a.channels === 1 ? "mono" : "stereo"}`;
  }
  if (typeof meta.width === "number") {
    const i = meta as unknown as ImageInfo;
    return `${i.width} × ${i.height} ${i.format === "jpeg" ? "JPG" : "PNG"}`;
  }
  return "";
}
