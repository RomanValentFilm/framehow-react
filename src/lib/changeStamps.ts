// WHEN each frame and each version was changed on this device.
//
// The push stamps every row with `updated_at: now`, which is the moment of the
// PUSH. Two devices editing the same frame offline therefore arrive in the
// order they reconnected, and "newer wins" silently meant "last to reconnect
// wins" — the desktop overwriting an iPad change made half an hour later.
//
// So we keep the honest fact separately, exactly as project settings do: taken
// when the change is first SEEN LOCALLY, on the autosave that follows it. Never
// at push time, or everything made offline would look newest.
//
// Kept for ONE project, and carried in the local snapshot so a restart does not
// forget and start claiming everything changed just now.

import { markWork } from './whereTheTimeGoes';
import { useStore, blankNeeds, blankNote } from '../store/state';
import type { Frame, Version, Stroke } from '../store/state';
import { newVersionId } from './ids';

/**
 * IS THIS STRIP STILL EMPTY — as in, has anyone ever put anything in it (#358).
 *
 * True only for the single blank version the app makes for itself when a strip
 * is first shown, so the card has something to draw. Nobody made it. Anything at
 * all — a stroke, a picture, a note, a star, a setup tag, a hidden flag, or a
 * second version — makes it work, and work is both sent and kept.
 *
 * Deliberately narrow. A version that has ever reached the server keeps its
 * name, so nothing that already exists anywhere can be dropped by this.
 */
export function untouchedStrip(vs: Version[] | undefined): boolean {
  if (!vs || vs.length !== 1) return false;
  const v = vs[0];
  const stars = typeof v.stars === 'number' ? v.stars : (v.starred ? 1 : 0);
  return !v.serverVersionId
    && v.type === 'empty'
    && !(v.strokes && v.strokes.length > 0)
    && !v.bgImage
    && !v.r2Key
    && !v.note
    && !v.setupTagged
    && !v.hidden
    && !stars;
}

/** What the row looked like last time we looked, and when we first saw it that
 *  way. */
const _seen = new Map<string, { fp: string; at: number }>();
let _projectId: string | null | undefined;

/**
 * A frame's OWN content — not its versions, which are stamped separately, and
 * NOT its position (#294).
 *
 * Position used to be in here, which made moving a frame count as changing it.
 * A device that only rearranged therefore sent every frame's whole row stamped
 * "now", and could carry its own older notes over someone else's newer ones.
 * The arrangement is one item of its own now; this is only what is IN the frame.
 */
/**
 * WHAT A PICTURE LOOKS LIKE, SHORTLY (#333).
 *
 * A picture already in the cloud is known by its storage key, and that is
 * exact. One that is not yet uploaded was summarised by the first 40 characters
 * of its data — which is about thirty bytes, and image formats spend their
 * first thirty bytes on a fixed header. Two photographs from the same camera,
 * or two drawings exported at the same size, therefore looked identical.
 *
 * What that cost: retake a shot on the same frame while offline, and the frame
 * could read as unchanged, never upload, and be replaced by the old picture on
 * the next pull.
 *
 * The length plus a piece from the middle and a piece from the end costs
 * nothing to compute and cannot be fooled by a shared header.
 */
export function pictureFp(r2Key: string | undefined, src: string | undefined | null): string {
  if (r2Key) return r2Key;
  if (!src) return '';
  return `${src.length}:${src.slice(40, 64)}:${src.slice(-24)}`;
}

/**
 * WHAT A DRAWING LOOKS LIKE, SHORTLY (#333).
 *
 * It was the NUMBER of strokes. Erase one and draw another and the number is
 * the same, so the drawing read as unchanged and was never sent.
 *
 * Counting the points as well as the strokes, and taking the tail of the last
 * one, catches that without walking every point of every stroke twice.
 */
export function strokesFp(strokes: Stroke[] | undefined | null): string {
  if (!strokes || strokes.length === 0) return '0';
  let points = 0;
  for (const st of strokes) points += st.points?.length ?? (st.text ? st.text.length : 0);
  const last = strokes[strokes.length - 1];
  const tail = last?.points?.length
    ? `${last.points[last.points.length - 1]?.x},${last.points[last.points.length - 1]?.y}`
    : (last?.text ?? '');
  // THE COLOUR IS PART OF IT (5 Nov, Roman's phone log): WRITE, then open it
  // again and only change the colour — same text, same count, same tail, so
  // the fingerprint did not move, the change got no new time, and the push
  // went up stamped with the OLD time (fd75af@…931309 three pushes running).
  // The server keeps its row against an older-or-equal time, the next
  // heartbeat pulls "remote is newer", and the colour is back to what it was.
  // The text stroke is the one changed in place; a drawn stroke's colour is
  // fixed at birth and a new stroke changes the count.
  const text = strokes.find((st) => st.type === 'text');
  return `${strokes.length}:${points}:${tail}:${text?.color ?? ''}`;
}

function frameFp(f: Frame, _sortOrder: number, needs: string, notes: string): string {
  return [
    f.label, f.cropW, f.cropH, f.textContent,
    f.tableData ? JSON.stringify(f.tableData) : '',
    f.hidden ? 1 : 0, f.note ?? '', (f.scribbles?.length ?? 0),
    f.stripLabels ? JSON.stringify(f.stripLabels) : '',
    f.setupId ?? '', needs, notes,
    pictureFp(f.r2Key, f.src),
    strokesFp(f.strokes),
  ].join('|');
}

function versionFp(v: Version): string {
  return [
    v.label, v.type, v.hidden ? 1 : 0, Number(v.stars ?? 0), v.note ?? '',
    v.setupTagged ?? '',
    pictureFp(v.r2Key, v.bgImage),
    strokesFp(v.strokes),
  ].join('|');
}

/**
 * THE FIRST LOOK, taken when a project LOADS (#289).
 *
 * Everything on the device is written down as it currently stands, aged zero —
 * unknown, so merely opening a project cannot out-rank work done elsewhere.
 *
 * It has to happen at LOAD. It used to happen on the first save afterwards, and
 * that save waits two seconds after your last action — so a frame re-ordered in
 * the first moments was swallowed into the first look and recorded as "it was
 * always in that place". It then went up with no time on it, the server kept
 * its own order, and the re-order was lost without a word. Exactly the fault
 * fixed for the NEEDS categories in #264, in the frames' memory instead.
 */
export function seedContentStamps(projectId: string | null): void {
  _projectId = projectId;
  _seen.clear();
  stampChangedContent(projectId);      // first sight of everything = age unknown
}

/**
 * Note anything that changed since the last look, with the time we noticed.
 * Called from the local autosave.
 *
 * @param received  For work that has just arrived from the server: the time the
 *   OTHER device changed it, per `f/<id>` or `v/<id>`. Receiving is not
 *   changing (#265) — without this, a device that merely pulled stamped
 *   everything it received with the current time and then claimed to hold the
 *   newest edit of work it had only been handed.
 */
export function stampChangedContent(
  projectId?: string | null,
  received?: ReadonlyMap<string, number>,
): void {
  if (projectId !== undefined && projectId !== _projectId) {
    _seen.clear();
    _projectId = projectId;
  }

  const _stampFrom = performance.now();
  const s = useStore.getState();
  const now = Date.now();
  // The first look at a project is not a change. Everything is recorded as
  // unknown-age, so merely opening a project cannot out-rank real work done
  // elsewhere.
  const seeding = _seen.size === 0;

  const note = (key: string, fp: string) => {
    const prev = _seen.get(key);
    const cameFromServer = received?.get(key);
    // SOMETHING FIRST SEEN THROUGH A PULL WAS NOT MADE HERE, NOW (#510).
    //
    // With a `received` map this is the pull speaking. A frame it brings that
    // this device has never noted gets the server's time — and if the server
    // has none, ZERO, never "now". It was "now" when the memory was not empty
    // (another project had been open), so a fresh device opening a project
    // dated every untouched shot the moment it arrived, then pushed them all
    // as its own edits and beat the real one (run 209: the desktop's note on
    // shot 4, undone by an iPad that had only written on shot 1).
    // ...BUT ONLY FOR WHAT THE SERVER ACTUALLY SENT (#514, run 238). A pull's
    // stamp used to date EVERY changed fingerprint as the server's — and a
    // picture put on a shot just before an (offline, failed) pull was a local
    // change the server had never seen. Dated zero, it lost to an untouched
    // copy from the other device. A key the pull did not bring is local work:
    // it is dated now, as any other change.
    const sentByServer = received?.has(key) ?? false;
    if (!prev) _seen.set(key, { fp, at: cameFromServer ?? (sentByServer || seeding ? 0 : now) });
    else if (prev.fp !== fp) _seen.set(key, { fp, at: cameFromServer ?? (sentByServer ? 0 : now) });
  };

  s.frames.forEach((f, i) => {
    // An untouched needs/note state is nothing (#510, blankNeeds/blankNote).
    const needs = blankNeeds(s.frameNeeds[f.id]) ? '' : JSON.stringify(s.frameNeeds[f.id]);
    const notes = blankNote(s.frameNotes[f.id]) ? '' : JSON.stringify(s.frameNotes[f.id]);

    // A FRAME WITH NO SERVER ID STILL HAS A TIME (#395).
    //
    // This used to say `if (!f.serverFrameId) return;` — nothing that had never
    // been to the server was given a time at all. Which sounds harmless, and is
    // not: press NEW, type a name while the push is still in the air, and that
    // name is recorded nowhere. When the reply comes back the frame is given a
    // time for the first time — the moment it was NOTICED, not the moment you
    // typed it — and until then it goes up as zero, the oldest time there is,
    // and loses to the server's own copy. That is the name coming back.
    //
    // So it is filed under the LOCAL number in the meantime and moved across
    // when the id arrives, keeping the time. Roman's rule, plainly: everything
    // the app creates has a time. Not 1970 and not zero — the real moment.
    const key = f.serverFrameId ? `f/${f.serverFrameId}` : `l/${f.id}`;
    if (f.serverFrameId) {
      const waiting = _seen.get(`l/${f.id}`);
      if (waiting && !_seen.has(key)) _seen.set(key, waiting);
      if (waiting) _seen.delete(`l/${f.id}`);
    }
    note(key, frameFp(f, i, needs, notes));

    if (!f.serverFrameId) return;   // versions below are keyed by server id

    for (const stripId of Object.keys(s.stripVersions)) {
      const held = s.stripVersions[stripId]?.[f.id];
      // A NEW VERSION IS NAMED THE MOMENT IT IS WORK (#516).
      //
      // Change times are filed by server name, and a version had none until its
      // first push handed one out — so a version made here went up as time zero,
      // the oldest time there is, and lost to whatever the server held. Copies
      // made by tagging a picture into a setup were thrown out that way, and the
      // pills came and went. A blank placeholder in an untouched strip is not
      // work (#358) and stays nameless; everything else is named here, on this
      // device, and dated the moment it is noticed — as a shot is (#405).
      if (held && !untouchedStrip(held)) {
        for (const v of held) if (!v.serverVersionId) v.serverVersionId = newVersionId();
      }
      // ITS PLACE IS PART OF IT (#531): moving a version among its siblings
      // is a change to that version, dated now, or the server (which judges
      // per version by time) would keep the old place for a version whose
      // picture and marks did not change.
      (held ?? []).forEach((v, vi) => {
        if (v.serverVersionId) note(`v/${v.serverVersionId}`, `${versionFp(v)}|@${vi}`);
      });
    }
  });
  markWork('noting what changed (every shot looked at)', _stampFrom);
}

/** When this device last changed that frame. Undefined = we do not know, and
 *  the server falls back to the push time, which is no worse than before. */
/**
 * NEVER ANSWER "I DON'T KNOW" (#379).
 *
 * A frame this device has not changed used to report NOTHING, and nothing
 * cannot lose a comparison. So an untouched frame, sent up merely because the
 * device re-sends everything after a pull, could quietly overwrite a real edit
 * made on the other device — the server had no times to compare on either side
 * and fell back to whichever arrived last. Whoever reconnected last won, and
 * the other person's writing was gone without a word.
 *
 * Roman put it plainly: everything should carry a time, so there is always
 * something to compare. An untouched frame now says ZERO — the oldest time
 * there is — which loses to any real edit, everywhere, always. Nothing is added
 * to the database and nothing is asked of the other device.
 *
 * Note this is only about what we SEND. `frameChangedAt` is still the honest
 * answer to "when did I change this", and callers that need to know the
 * difference use it directly.
 */
export function frameChangedAtForSending(
  serverFrameId: string | undefined,
  localId?: number,
): number {
  const known = frameChangedAt(serverFrameId);
  if (known !== undefined) return known;
  // AND LOOK UNDER THE LOCAL NUMBER TOO (#397).
  //
  // #395 started recording a time for a frame that has no server id yet, filed
  // under `l/<localId>`. It did not teach the SENDER to look there, so a brand
  // new frame still went up as zero — `change times: 3d7c54@none` in Roman's
  // log, on the build that was supposed to have fixed it. Writing it down and
  // never reading it is worth nothing.
  // The local-number fallback added in #397 is gone (#405). It was built on a
  // number the pull hands out afresh every time, so by the moment it was read it
  // could belong to a different frame — which is how a rename landed on the
  // wrong one. A frame now has its server id from birth, so there is nothing
  // left to fall back to.
  void localId;
  return 0;
}

export function frameChangedAt(serverFrameId: string | undefined): number | undefined {
  if (!serverFrameId) return undefined;
  const hit = _seen.get(`f/${serverFrameId}`);
  return hit && hit.at > 0 ? hit.at : undefined;
}

/** The same for a version — see frameChangedAtForSending (#379). */
export function versionChangedAtForSending(serverVersionId: string | undefined): number {
  return versionChangedAt(serverVersionId) ?? 0;
}

export function versionChangedAt(serverVersionId: string | undefined): number | undefined {
  if (!serverVersionId) return undefined;
  const hit = _seen.get(`v/${serverVersionId}`);
  return hit && hit.at > 0 ? hit.at : undefined;
}

/** Carried in the local snapshot, so being offline over a restart still orders
 *  edits honestly. */
export function exportChangeStamps(): Record<string, { fp: string; at: number }> {
  return Object.fromEntries(_seen);
}

/**
 * ...AND WHOSE MEMORY IT IS (#523).
 *
 * The memory is kept for one project, and forgotten the moment a stamp is
 * asked for a different one. Importing a saved memory used to fill it in
 * without saying which project it belonged to — so the first stamp after a
 * restart, or after an unsent copy was put in place, saw "a different project"
 * and wiped it clean. Everything was then recorded as age unknown, and the
 * changes made offline went up with no time at all: Roman's iPad, back in the
 * office, sent its five renamed shots "@none", the server called them older
 * than its own, and the renames stayed on the iPad.
 */
export function importChangeStamps(
  m: Record<string, { fp: string; at: number }> | undefined,
  projectId?: string | null,
): void {
  if (projectId !== undefined) _projectId = projectId;
  if (!m) return;
  _seen.clear();
  for (const [k, v] of Object.entries(m)) _seen.set(k, v);
}
