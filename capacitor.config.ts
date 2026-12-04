import type { CapacitorConfig } from '@capacitor/cli';

// THE FRAMEHOW iPHONE/iPAD SHELL (Capacitor 8, 4 Nov 2026).
// It loads the web app from the server — decided 4 Nov (licence agreement 3.3.1 B
// allows interpreted code as long as the app's purpose stays the same): every dev
// deploy shows up in the app at once, nothing is bundled. Switch `url` to
// https://framehow.com/app/ for the live app. The native camera comes as a plugin.
const config: CapacitorConfig = {
  appId: 'com.framehow.ios',
  appName: 'Framehow',
  webDir: 'dist/app',
  server: {
    // THE LIVE APP (3 Dec, item 20 — before the App Store build): was the dev address
    // https://dev.framehow-react.pages.dev/app/ ; put that back only for a test build.
    url: 'https://framehow.com/app/',
    cleartext: false,
  },
  plugins: {
    Keyboard: {
      // THE KEYBOARD LIES OVER THE PAGE, AS IN SAFARI (Roman, 4 Nov): the shell
      // used to shrink the page to the strip above the keys — in landscape
      // the sticky bars alone filled it, no field to see, nothing to scroll.
      // 'none' = the page keeps its height and the visual viewport shrinks,
      // which is what keyboardRoom.ts (13 Oct) is built for.
      resize: 'none',
    },
  },
  ios: {
    // The page runs under the clock ('automatic' only insets the SCROLL, so a
    // sticky top row stuck behind the clock). The iPhone-portrait CSS pads the
    // top row by the full safe area; its fill (#202020) continues behind the
    // clock (Roman, 4 Nov).
    contentInset: 'never',
    backgroundColor: '#202020',
    // OFFLINE START (4 Dec): the page's service worker runs in the web view only for
    // the addresses in Info.plist's WKAppBoundDomains (framehow.com, localhost); this
    // switch belongs to it. Side effect: the web view itself goes nowhere else.
    limitsNavigationsToAppBoundDomains: true,
  },
};

export default config;
