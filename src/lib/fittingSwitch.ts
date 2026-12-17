// FITTING IS NOT PART OF FRAMEHOW (Roman, 3 December 2026).
//
// Fitting becomes an app of its own, later, on the same code and the same
// server. Until then Framehow has no door into it: no FITTING button in the
// start box, and a fitting project is not shown in the project list. Nothing
// is deleted — the projects stay on the server, the accounts are untouched,
// and the Fitting code stays in the app, asleep.
//
// ONE SWITCH, ASKED BY EVERY DOOR. Off for everybody. The simulator's tests
// make and open fitting projects through their own hooks, not through these
// doors, so they need no switch; test 87 turns it on once to prove the doors
// come back with it. The Fitting app will turn it on in its own build.
//
// The rule for later, in Roman's words: Framehow shows only Framehow projects,
// the Fitting app only fitting projects — same account, same server.
//
// THE DEV ADDRESS IS THE WORKSHOP (17 December, Roman: "I need to see what we
// have at this stage so I can describe the changes"). On dev.… the doors are
// open by themselves, on every device, with nothing to set — an iPad's
// home-screen app has no address bar and no console to set a switch in.
// The public address (framehow.com/app, and the App Store shell that loads it)
// stays shut exactly as before; so does a local build, which the tests run on.
// A device can still say so itself: fh_fitting = 'on' or 'off' wins.
export function fittingEnabled(): boolean {
  try {
    const said = localStorage.getItem('fh_fitting');
    if (said === 'on') return true;
    if (said === 'off') return false;
    return window.location.hostname.startsWith('dev.');
  } catch { return false; }
}
