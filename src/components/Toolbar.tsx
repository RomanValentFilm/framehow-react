import { APP_VERSION } from '../store/state';
// The change number, shown next to the version in the toolbar (#374). The
// version says WHEN a build was made; the change number says WHAT is in it, and
// that is the one worth reading. It used to be visible only inside the sync log,
// which meant three taps and a strip covering the buttons to answer "which build
// am I holding?".
import { SYNC_BUILD_TAG } from '../lib/syncTrace';
import { toggleSyncLog, logAllowedHere, testToolsHere } from '../lib/syncTrace';

export function Toolbar() {
  // Three taps on the version number turn the sync log on or off. The log used
  // to need ?fhsync=1 in the address, which a home-screen app has no way to
  // carry — so the iPad, where the sync trouble lives, could not show one.
  let taps = 0;
  let tapTimer: number | undefined;
  const tapVersion = () => {
    taps += 1;
    window.clearTimeout(tapTimer);
    tapTimer = window.setTimeout(() => { taps = 0; }, 1500);
    // FOUR TAPS (10 Dec, Roman: "shall we do 4 taps instead of 3?" — three can
    // happen by accident, and the log is on every device now).
    if (taps >= 4) {
      taps = 0;
      if (!logAllowedHere()) return;
      const on = toggleSyncLog();
      // Debug mode also decides whether the offline cache may run on the dev
      // address, and that is only read when the app starts (#274).
      // Hiding the strip does not leave debug mode — the offline cache keeps
      // working, so the app can be used with the buttons unobstructed (#275).
      if (on && testToolsHere()) alert('Log on — reload once if you want to test offline');
    }
  };

  return (
    <div className="toolbar" id="mainToolbar">
      <div className="logo">
        {/* The version number is hidden on an iPhone held upright, so the
            three taps land on the logo there too (24 Oct). */}
        <span onClick={tapVersion} style={{color:"inherit"}}>Frame<span>how</span></span>
        <span
          className="toolbar-version"
          onClick={tapVersion}
          title={testToolsHere() ? 'tap four times for the log' : undefined}
          style={{fontSize:'9px',color:'#555',marginLeft:'6px',letterSpacing:'0.02em',cursor:'pointer',padding:'4px'}}
        >{APP_VERSION} · {SYNC_BUILD_TAG}</span>
      </div>
      <span className="frame-badge" id="frameBadge">no frames</span>
      <span className="toolbar-project-name" id="toolbarProjectName">UNTITLED</span>
      <div className="toolbar-right">
        <div className="load-menu-wrap">
          <button className="btn btn-accent" id="mainMenuBtn">
            Menu ▾
          </button>
          <div className="load-menu" id="mainMenu">
            <button id="menuNewProject">New Project</button>
            <button id="menuLoadProject">Open Project</button>
            <button id="menuSaveProject">Save Project</button>
            <div
              style={{
                height: 20,
                background: '#000',
                margin: 0,
                borderTop: '1px solid var(--border)',
                borderBottom: 'none',
              }}
            />
            <button id="menuRestoreProject">Restore Project</button>
            <div
              style={{
                height: 20,
                background: '#000',
                margin: 0,
                borderTop: '1px solid var(--border)',
                borderBottom: 'none',
              }}
            />
            <button id="menuAdjustPdf">Adjust PDF Import</button>
            <div
              style={{
                height: 20,
                background: '#000',
                margin: 0,
                borderTop: '1px solid var(--border)',
                borderBottom: 'none',
              }}
            />
            <button id="menuCustomise">Customise</button>
            <button id="menuCamSetup">Cam Set Up</button>
            <div
              style={{
                height: 20,
                background: '#000',
                margin: 0,
                borderTop: '1px solid var(--border)',
                borderBottom: 'none',
              }}
            />
            <button id="menuAccount">
              Sign In
            </button>
            <div
              style={{
                height: 20,
                background: '#000',
                margin: 0,
                borderTop: '1px solid var(--border)',
                borderBottom: 'none',
              }}
            />
            <button id="menuExport">Export</button>
          </div>
        </div>
      </div>
    </div>
  );
}
