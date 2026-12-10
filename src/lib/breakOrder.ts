// BREAKS RIGHT ABOVE EACH OTHER HAVE AN ORDER OF THEIR OWN (10 December, Roman:
// "I could not move the breaks in between each other, if there are 2 or more
// breaks just above each other … this has to be done!!!" — and his own word for
// the cure: "maybe it's break a, b, c, d … in that position").
//
// A break is kept as "stands before shot number N" (`position`). Two breaks
// before the same shot had nothing that said which comes first: the arrows and
// the drag could carry a break past a SHOT, never past the other BREAK.
//
// Now each break also carries its place among the breaks of its position
// (`rank`: 0 is the top one). It is written INTO the break, so it travels with
// it to every device — the order of a list does not travel reliably (a story
// flow's breaks are sent one by one). A break made before today has no rank and
// stands where the list has it, after the ranked ones of its position.
//
// Nothing here knows the app: plain lists in, plain lists out.

export interface PlacedBreak { id: string; position: number; rank?: number }

/** The breaks as they stand on the page: by position, then by their rank there. */
export function inOrder<T extends PlacedBreak>(breaks: readonly T[]): T[] {
  return breaks
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (x.b.position - y.b.position)
      || ((x.b.rank ?? 1e6 + x.i) - (y.b.rank ?? 1e6 + y.i))
      || (x.i - y.i))
    .map((x) => x.b);
}

/** Where each break goes when one of them is moved one step by its arrow.
 *  Only the breaks that change are in the answer. `lastPosition` is the number
 *  of shots (a break may stand after the last one). */
export function stepBreak(breaks: readonly PlacedBreak[], id: string, dir: 'up' | 'down',
                          lastPosition: number): Map<string, { position: number; rank: number }> {
  const out = new Map<string, { position: number; rank: number }>();
  const all = inOrder(breaks);
  const me = all.find((b) => b.id === id);
  if (!me) return out;
  const here = all.filter((b) => b.position === me.position);
  const k = here.indexOf(me);
  const write = (list: PlacedBreak[], position: number) =>
    list.forEach((b, r) => { if (b.position !== position || b.rank !== r) out.set(b.id, { position, rank: r }); });

  // past the break next to it, when there is one on that side
  if (dir === 'up' && k > 0) {
    const next = [...here]; [next[k - 1], next[k]] = [next[k], next[k - 1]];
    write(next, me.position); return out;
  }
  if (dir === 'down' && k < here.length - 1) {
    const next = [...here]; [next[k], next[k + 1]] = [next[k + 1], next[k]];
    write(next, me.position); return out;
  }
  // past a shot: up, it arrives UNDER the breaks already standing there; down, ABOVE them
  const to = dir === 'up' ? me.position - 1 : me.position + 1;
  if (to < 0 || to > lastPosition) return out;
  const there = all.filter((b) => b.position === to);
  write(here.filter((b) => b !== me), me.position);
  write(dir === 'up' ? [...there, me] : [me, ...there], to);
  return out;
}

/** After a drag: from the cards as they now stand on the page (a shot, or a
 *  break by its id), where each break stands and which place it has there. */
export function placesFromThePage(items: readonly ({ shot: true } | { breakId: string })[]):
    Map<string, { position: number; rank: number }> {
  const out = new Map<string, { position: number; rank: number }>();
  let shots = 0, rank = 0;
  for (const it of items) {
    if ('shot' in it) { shots++; rank = 0; continue; }
    out.set(it.breakId, { position: shots, rank: rank++ });
  }
  return out;
}
