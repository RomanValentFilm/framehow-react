// HOW MANY REAL PIXELS ONE UNIT OF THE PAGE IS (30 Nov 2026).
//
// index.html lays every phone out 320 wide and lets the phone stretch that to
// its glass ("one layout on every phone"). Text, buttons and photos are drawn
// by the browser at the glass's own pixels, so they stay as sharp as ever. A
// surface the app paints itself (the scribble layer, the MAX view) is as sharp
// as the number of pixels it is given — and that number was "the size on the
// page × the phone's density". With the page stretched, that would be too few
// by the stretch, and the lines would come out soft on a big phone (Roman: "if
// yes, then this is a wrong fix"). So the stretch is counted in: every such
// surface gets exactly the pixels of the glass it covers, as before.
export function screenStretch(): number {
  const by = Number((window as unknown as { __fhFit?: { by?: number } }).__fhFit?.by);
  return by > 0 ? by : 1;
}
export function screenDensity(): number {
  return (window.devicePixelRatio || 1) * screenStretch();
}
