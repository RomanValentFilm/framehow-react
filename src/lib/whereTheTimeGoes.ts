// WHERE THE TIME GOES AFTER A REDRAW — A LOG LINE, NOTHING ELSE (13 Dec).
//
// Roman's iPad, 135 shots, up to four columns: after the fix of the row
// heights a tap on a strip / NEEDS / NOTES still sometimes takes one to two
// seconds — and sometimes, with the very same columns, a quarter second. His
// log ("then until the screen shows it: 481 + 2191") says only THAT the wait
// lies between the first and the second picture of the new page, not what the
// iPad is doing in it. Three guesses were made on 11 Dec and all three were
// wrong, so this measures instead:
//
//   for two and a half seconds after a redraw, every stop of the page longer
//   than 120 ms is written down with what it was —
//     · "the device drawing the page": between the app handing a picture over
//       and the device being free again (layout, paint, unpacking pictures);
//     · the app's own work that was marked (row heights, the device save, the
//       scroll put back, a redraw);
//     · and the log lines written during the stop, which name anything else.
//
// Nothing is done differently by this file. It can go when the wait is gone.

import { trace, setTraceHook } from './syncTrace';

type Span = [name: string, from: number, to: number];
const _marks: Span[] = [];
const _lines: [at: number, text: string][] = [];
let _watching = false;

/** Work of the app's own, to be named if the page stops during it (20 ms and up). */
export function markWork(name: string, from: number, to: number = performance.now()): void {
  if (!_watching || to - from < 20) return;
  _marks.push([name, from, to]);
  if (_marks.length > 80) _marks.shift();
}

export function watchAfterRedraw(why: string): void {
  if (_watching) return;
  _watching = true;
  _marks.length = 0; _lines.length = 0;
  const began = performance.now();
  const stops: [number, number][] = [];
  const draws: Span[] = [];
  let last = began;
  const beat = window.setInterval(() => {
    const now = performance.now();
    if (now - last > 120) stops.push([last, now]);
    last = now;
  }, 20);
  setTraceHook((msg) => { if (_lines.length < 60) _lines.push([performance.now(), msg.trim().slice(0, 44)]); });
  // The device is free again when a message posted from inside a frame arrives:
  // between the two lies its own work on that frame.
  const ch = new MessageChannel();
  let handedOver = 0;
  ch.port1.onmessage = () => { if (handedOver) draws.push(['the device drawing the page', handedOver, performance.now()]); handedOver = 0; };
  const frame = () => {
    if (!_watching) return;
    handedOver = performance.now();
    ch.port2.postMessage(0);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  window.setTimeout(() => {
    window.clearInterval(beat);
    setTraceHook(null);
    _watching = false;
    ch.port1.onmessage = null;
    const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));
    const said = stops.map(([a, b]) => {
      const inside: string[] = [];
      let named = 0;
      const sum = new Map<string, number>();
      for (const [name, c, d] of [...draws, ..._marks]) {
        const o = overlap(a, b, c, d);
        if (o >= 15) sum.set(name, (sum.get(name) ?? 0) + o);
      }
      sum.forEach((ms, name) => { inside.push(`${name} ${Math.round(ms)}`); named += ms; });
      const rest = Math.round(b - a - named);
      if (rest > 40) inside.push(`not named ${rest}`);
      const written = _lines.filter(([t]) => t >= a && t <= b + 5).map(([, l]) => `"${l}"`).slice(0, 4);
      return `+${Math.round(a - began)} for ${Math.round(b - a)} ms (${inside.join(' · ') || 'nothing named'}${written.length ? ` — written meanwhile: ${written.join(', ')}` : ''})`;
    });
    trace(`  after the redraw (${why}), 2.5 s watched — the page stopped: ${said.length ? said.join(' ‖ ') : 'never for more than 120 ms'}`);
  }, 2500);
}
