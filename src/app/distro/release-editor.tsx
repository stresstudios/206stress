import { describeMeta } from "@/lib/distro/file-check";
import { formatBytes } from "@/lib/delivery-rules";
import { RELEASE_TYPES, TYPE_LABEL, type DistroFile } from "@/lib/distro/rules";
import type { ReleaseBundle } from "@/lib/distro/server";
import {
  addTrack,
  deleteRelease,
  deleteTrack,
  moveTrack,
  saveRelease,
  saveTrack,
} from "./actions";
import { DistroUploader } from "./distro-uploader";
import { SplitsEditor } from "./splits-editor";

export const DISTRO_NOTICES: Record<string, string> = {
  saved: "Saved.",
  track_added: "Track added.",
  track_deleted: "Track deleted.",
  moved: "Track moved.",
  submitted:
    "Submitted. We'll review it and email you when it's approved or if anything needs changing.",
  incomplete:
    "It isn't ready to submit yet. Fix the items listed under Submit.",
  bad_isrc:
    "That ISRC isn't valid (it looks like USABC2400001). Leave it blank and one will be assigned.",
  bad_upc: "That UPC is too long. Leave it blank and one will be assigned.",
  too_many_tracks: "A release can have up to 50 tracks.",
  cant_delete: "This release can't be deleted at this stage.",
  deleted: "Release deleted.",
  error: "Something went wrong saving that. Try again.",
  approved: "Approved. The artist has been emailed.",
  changes_requested: "Changes requested. The artist has been emailed.",
  delivered: "Marked delivered. The artist has been emailed.",
  live: "Marked live. The artist has been emailed.",
  not_ready: "It can't be approved until everything under Submit is complete.",
  note_added: "Note added.",
  need_note: "Write what needs changing; it's emailed to the artist.",
};

const GENRES = [
  "Hip-Hop/Rap",
  "R&B/Soul",
  "Pop",
  "Electronic",
  "Dance",
  "Afrobeats",
  "Latin",
  "Reggae",
  "Rock",
  "Alternative",
  "Indie",
  "Country",
  "Gospel",
  "Christian",
  "Jazz",
  "Blues",
  "Singer/Songwriter",
  "Folk",
  "Metal",
  "Punk",
  "K-Pop",
  "Soundtrack",
  "Classical",
  "Instrumental",
  "World",
  "Children's Music",
  "Spoken Word",
  "Comedy",
];
const LANGUAGES = [
  "English",
  "Spanish",
  "Instrumental (no vocals)",
  "French",
  "Portuguese",
  "Korean",
  "Japanese",
  "German",
  "Italian",
  "Hindi",
  "Arabic",
  "Tagalog",
  "Swahili",
  "Yoruba",
];

const field =
  "w-full rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink disabled:opacity-70";
const label = "block space-y-1 text-sm text-ink/85";
const hint = "block text-xs text-bark";
const primary =
  "cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep";
const quiet =
  "cursor-pointer rounded-md border border-edge px-2.5 py-1 text-xs text-bark hover:text-ink disabled:cursor-not-allowed disabled:opacity-40";

function FileLine({ f }: { f: DistroFile }) {
  return (
    <p className="text-xs text-bark">
      {f.file_name} · {formatBytes(f.size_bytes)}
      {describeMeta(f.meta) ? ` · ${describeMeta(f.meta)}` : ""} ·{" "}
      <a
        href={`/api/distro/files/${f.id}?download=1`}
        className="text-leaf underline"
      >
        Download
      </a>
    </p>
  );
}

/**
 * The whole release, as forms. `editable` decides whether the fields can be
 * changed; the server actions check again on save.
 */
export function ReleaseEditor({
  bundle,
  editable,
  back,
  canDelete,
}: {
  bundle: ReleaseBundle;
  editable: boolean;
  back: "/distro" | "/admin/distro";
  canDelete: boolean;
}) {
  const { release: r, tracks, files } = bundle;
  const ready = files.filter((f) => f.status === "ready");
  const art = ready.find((f) => f.kind === "artwork");
  const hidden = (
    <>
      <input type="hidden" name="releaseId" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );

  return (
    <div className="space-y-10">
      <section id="info" className="space-y-4">
        <h2 className="text-lg font-medium text-ink">Release info</h2>
        <form action={saveRelease} className="space-y-4">
          {hidden}
          <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              <span>Release title</span>
              <input
                name="title"
                defaultValue={r.title}
                required
                maxLength={200}
                className={field}
              />
            </label>
            <label className={label}>
              <span>
                Version <span className="text-bark">(optional)</span>
              </span>
              <input
                name="version"
                defaultValue={r.version}
                maxLength={100}
                placeholder="Deluxe, Remix, Live…"
                className={field}
              />
            </label>
            <label className={`${label} sm:col-span-2`}>
              <span>Main artist(s)</span>
              <input
                name="artists"
                defaultValue={r.artists.join(", ")}
                className={field}
              />
              <span className={hint}>
                Separate several with commas, exactly as they should appear in
                stores.
              </span>
            </label>
            <label className={label}>
              <span>Label</span>
              <input
                name="label"
                defaultValue={r.label}
                maxLength={200}
                className={field}
              />
              <span className={hint}>No label? Use your artist name.</span>
            </label>
            <label className={label}>
              <span>Release type</span>
              <select
                name="release_type"
                defaultValue={r.release_type}
                className={field}
              >
                {RELEASE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              <span>Genre</span>
              <input
                name="genre"
                list="distro-genres"
                defaultValue={r.genre}
                maxLength={80}
                className={field}
              />
            </label>
            <label className={label}>
              <span>Language</span>
              <input
                name="language"
                list="distro-languages"
                defaultValue={r.language}
                maxLength={80}
                className={field}
              />
            </label>
            <label className={label}>
              <span>Release date</span>
              <input
                name="release_date"
                type="date"
                defaultValue={r.release_date ?? ""}
                className={field}
              />
              <span className={hint}>
                At least 3 weeks out gives time for delivery to stores and
                playlist pitching.
              </span>
            </label>
            <label className={label}>
              <span>
                UPC <span className="text-bark">(optional)</span>
              </span>
              <input
                name="upc"
                inputMode="numeric"
                defaultValue={r.upc}
                maxLength={14}
                className={field}
              />
              <span className={hint}>
                Leave blank and one will be assigned.
              </span>
            </label>
            <label className={label}>
              <span>© line</span>
              <input
                name="c_line"
                defaultValue={r.c_line}
                maxLength={200}
                placeholder={`${new Date().getFullYear()} Your Name`}
                className={field}
              />
              <span className={hint}>
                Year and owner of the release and artwork.
              </span>
            </label>
            <label className={label}>
              <span>℗ line</span>
              <input
                name="p_line"
                defaultValue={r.p_line}
                maxLength={200}
                placeholder={`${new Date().getFullYear()} Your Name`}
                className={field}
              />
              <span className={hint}>
                Year and owner of the sound recordings.
              </span>
            </label>
          </fieldset>
          {editable && <button className={primary}>Save release info</button>}
        </form>
        <datalist id="distro-genres">
          {GENRES.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <datalist id="distro-languages">
          {LANGUAGES.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </section>

      <section id="artwork" className="space-y-3">
        <h2 className="text-lg font-medium text-ink">Cover art</h2>
        <p className="text-sm text-bark">
          A square JPG or PNG, exactly 3000 × 3000 pixels, in RGB colour. No
          website links, prices or social handles on the art.
        </p>
        <div className="flex flex-wrap items-start gap-4">
          {art ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/distro/files/${art.id}`}
              alt={`Cover art for ${r.title || "this release"}`}
              width={200}
              height={200}
              className="h-[200px] w-[200px] rounded-md border border-edge object-cover"
            />
          ) : (
            <div className="flex h-[200px] w-[200px] items-center justify-center rounded-md border border-dashed border-edge text-sm text-bark">
              No cover art yet
            </div>
          )}
          <div className="space-y-2">
            {art && <FileLine f={art} />}
            {editable && (
              <DistroUploader
                releaseId={r.id}
                kind="artwork"
                replacing={Boolean(art)}
              />
            )}
          </div>
        </div>
      </section>

      <section id="tracks" className="space-y-4">
        <h2 className="text-lg font-medium text-ink">Tracks</h2>
        <p className="text-sm text-bark">
          Audio must be WAV or FLAC, 16 or 24-bit, 44.1 kHz or higher. No MP3s.
          Each file is checked as it uploads.
        </p>
        {tracks.map((t, i) => {
          const audio = ready.find(
            (f) => f.kind === "audio" && f.track_id === t.id,
          );
          const thid = (
            <>
              <input type="hidden" name="trackId" value={t.id} />
              <input type="hidden" name="back" value={back} />
            </>
          );
          return (
            <div
              key={t.id}
              id={`track-${t.position}`}
              className="space-y-4 rounded-lg border border-edge p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium text-ink">
                  Track {t.position}
                  {t.title ? `: ${t.title}` : ""}
                  {t.explicit && (
                    <span className="ml-2 rounded bg-ink px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      E
                    </span>
                  )}
                </h3>
                {editable && (
                  <div className="flex gap-1">
                    <form action={moveTrack}>
                      {thid}
                      <input type="hidden" name="dir" value="up" />
                      <button
                        className={quiet}
                        disabled={i === 0}
                        aria-label={`Move track ${t.position} up`}
                      >
                        ↑
                      </button>
                    </form>
                    <form action={moveTrack}>
                      {thid}
                      <input type="hidden" name="dir" value="down" />
                      <button
                        className={quiet}
                        disabled={i === tracks.length - 1}
                        aria-label={`Move track ${t.position} down`}
                      >
                        ↓
                      </button>
                    </form>
                    <details className="relative">
                      <summary
                        className={`${quiet} list-none hover:text-red-700`}
                      >
                        Delete
                      </summary>
                      <form
                        action={deleteTrack}
                        className="absolute right-0 z-10 mt-1 w-56 space-y-2 rounded-md border border-edge bg-white p-3 text-xs shadow"
                      >
                        {thid}
                        <p>Delete track {t.position} and its audio?</p>
                        <button className="cursor-pointer rounded-md bg-red-700 px-3 py-1 text-white">
                          Yes, delete
                        </button>
                      </form>
                    </details>
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-md bg-moss/50 p-3">
                {audio ? (
                  <>
                    <audio
                      controls
                      preload="none"
                      src={`/api/distro/files/${audio.id}`}
                      className="w-full"
                    >
                      Your browser can&apos;t play this file. Download it
                      instead.
                    </audio>
                    <FileLine f={audio} />
                  </>
                ) : (
                  <p className="text-sm text-bark">No audio yet.</p>
                )}
                {editable && (
                  <DistroUploader
                    releaseId={r.id}
                    trackId={t.id}
                    kind="audio"
                    replacing={Boolean(audio)}
                  />
                )}
              </div>

              <form action={saveTrack} className="space-y-3">
                {thid}
                <fieldset
                  disabled={!editable}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <label className={label}>
                    <span>Title</span>
                    <input
                      name="title"
                      defaultValue={t.title}
                      maxLength={200}
                      className={field}
                    />
                  </label>
                  <label className={label}>
                    <span>
                      Version <span className="text-bark">(optional)</span>
                    </span>
                    <input
                      name="version"
                      defaultValue={t.version}
                      maxLength={100}
                      placeholder="Remix, Acoustic, Radio Edit…"
                      className={field}
                    />
                  </label>
                  <label className={label}>
                    <span>Artist(s)</span>
                    <input
                      name="artists"
                      defaultValue={t.artists.join(", ")}
                      className={field}
                    />
                    <span className={hint}>
                      Main and featured artists, separated by commas.
                    </span>
                  </label>
                  <label className={label}>
                    <span>Songwriter(s)</span>
                    <input
                      name="writers"
                      defaultValue={t.writers.join(", ")}
                      placeholder="Legal names"
                      className={field}
                    />
                    <span className={hint}>
                      Full legal names, separated by commas.
                    </span>
                  </label>
                  <label className={label}>
                    <span>
                      Producer(s) <span className="text-bark">(optional)</span>
                    </span>
                    <input
                      name="producers"
                      defaultValue={t.producers.join(", ")}
                      className={field}
                    />
                  </label>
                  <label className={label}>
                    <span>
                      ISRC <span className="text-bark">(optional)</span>
                    </span>
                    <input
                      name="isrc"
                      defaultValue={t.isrc}
                      maxLength={15}
                      placeholder="USABC2400001"
                      className={field}
                    />
                    <span className={hint}>
                      Leave blank and one will be assigned.
                    </span>
                  </label>
                  <label className="flex items-center gap-2 text-sm text-ink/85 sm:col-span-2">
                    <input
                      type="checkbox"
                      name="explicit"
                      defaultChecked={t.explicit}
                      className="h-4 w-4 accent-forest"
                    />
                    Explicit lyrics
                  </label>
                  <label className={`${label} sm:col-span-2`}>
                    <span>
                      Lyrics <span className="text-bark">(optional)</span>
                    </span>
                    <textarea
                      name="lyrics"
                      defaultValue={t.lyrics}
                      rows={4}
                      maxLength={20000}
                      className={field}
                    />
                  </label>
                </fieldset>
                {editable && (
                  <button className={primary}>Save track {t.position}</button>
                )}
              </form>
            </div>
          );
        })}
        {editable && (
          <form action={addTrack}>
            {hidden}
            <button className="cursor-pointer rounded-md border border-leaf px-4 py-2 text-sm text-leaf hover:bg-moss">
              Add a track
            </button>
          </form>
        )}
      </section>

      <section id="splits" className="space-y-3">
        <h2 className="text-lg font-medium text-ink">Royalty splits</h2>
        <p className="text-sm text-bark">
          Who gets paid from this release and what share. The shares must add up
          to exactly 100%.
        </p>
        <SplitsEditor
          releaseId={r.id}
          initial={r.splits}
          editable={editable}
          back={back}
        />
      </section>

      {canDelete && (
        <details className="border-t border-edge pt-4 text-sm">
          <summary className="cursor-pointer text-red-700 underline">
            Delete this release…
          </summary>
          <form action={deleteRelease} className="mt-2 space-y-2">
            {hidden}
            <p className="text-bark">
              This deletes the release, its tracks and all uploaded files. It
              can&apos;t be undone.
            </p>
            <button className="cursor-pointer rounded-md bg-red-700 px-4 py-2 text-white">
              Yes, delete it
            </button>
          </form>
        </details>
      )}
    </div>
  );
}

/** What still needs doing, and things worth a second look. */
export function Checklist({
  problems,
  warnings,
}: {
  problems: string[];
  warnings: string[];
}) {
  return (
    <div className="space-y-2">
      {problems.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-red-700">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-1 text-sm text-amber-800">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
