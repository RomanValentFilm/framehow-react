import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// THE TYPEFACE COMES WITH THE APP (A14, 9 Nov): DM Sans 300/400/500/700 and
// DM Mono 400/500 from the @fontsource packages, bundled by Vite — the same
// files Google served, now from framehow.com. Google no longer sees who opens
// Framehow, and the first paint does not wait for a second host.
import '@fontsource/dm-sans/300.css';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './styles/globals.css';
import App from './App';

// SAY HOW THE PHONE IS LAID OUT (30 Nov): index.html tells a phone to lay the
// page out 320 wide and stretch it; the log says what came of it on this device.
void import('./lib/syncTrace').then(({ trace }) => {
  const f = (window as any).__fhFit as { device: string; laidOut: number; by: number } | undefined;
  if (f) trace(`screen: device ${f.device} · laid out ${f.laidOut} wide${f.by !== 1 ? `, shown ×${f.by} (one layout on every phone)` : ''} · the page is ${window.innerWidth}×${window.innerHeight}`);
});

// A DESKTOP has one camera, ours: no FH CAM / PHONE CAM switch (24 Nov, Roman).
// The same rule as camMode.ts isDesktop — a device without touch.
if (!(navigator.maxTouchPoints > 1)) document.documentElement.classList.add('fh-desktop');

// THE FRAMEHOW APP: no glass bar (arrows + tick) above the keyboard (Roman, 4 Nov).
if ((window as any).Capacitor?.isNativePlatform?.()) {
  document.documentElement.classList.add('fh-shell');   // CSS: what only the iPhone app hides/shows
  // (the plugin's web side is not bundled: the shell registers it natively)
  (window as any).Capacitor?.Plugins?.Keyboard?.setAccessoryBarVisible?.({ isVisible: false });
}

// NO SUGGESTIONS, NO AUTOCORRECT, ANYWHERE (Roman, 4 Nov): on the iPhone in
// landscape the suggestion strip on top of the keyboard ate the last of the
// screen. Every field, present and future, gets the three attributes.
(() => {
  const quiet = (el: Element) => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable)) return;
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('spellcheck', 'false');
  };
  const sweep = (root: ParentNode) => root.querySelectorAll('input,textarea,[contenteditable]').forEach(quiet);
  sweep(document);
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n instanceof Element) { quiet(n); sweep(n); }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();

// THE FRAMEHOW APP (4 Nov): belt and braces for the script in index.html — in
// the shell the page runs under the clock and needs the real top inset.
if ((window as any).Capacitor?.isNativePlatform?.()) document.documentElement.classList.remove('fh-opaque-bar');

const TestPage = lazy(() => import('./TestPage'));
const isTestPage = window.location.hash === '#test';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isTestPage ? (
      <Suspense fallback={<div style={{ color: '#fff', padding: 40 }}>Loading test harness…</div>}>
        <TestPage />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>
);
