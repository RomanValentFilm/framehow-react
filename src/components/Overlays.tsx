// Toast, rotate-msg, swipe-hint, hidden file inputs.

/** "Turn the device" — a phone on its corner between two curved arrows (30 Nov,
 *  Roman: "add an icon above the text... only for the ipad text when pressing 3x2
 *  in vertical"; later the same day: "also in vertical iphone"). Our own drawing;
 *  above the words of the 3x2 note, on iPad and iPhone. */
function TurnIcon() {
  return (
    <svg className="rotate-icon" viewBox="0 0 64 64" width="80" height="80" fill="none" stroke="#fff"
      strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g transform="translate(32 32) rotate(-45)"><rect x="-11" y="-19" width="22" height="38" rx="5" /></g>
      <path d="M54.5 26A15 15 0 0 0 39.5 11" /><path d="M39.5 11L43.7 14.5L43.7 7.5Z" fill="#fff" />
      <path d="M9.5 38A15 15 0 0 0 24.5 53" /><path d="M24.5 53L20.3 49.5L20.3 56.5Z" fill="#fff" />
    </svg>
  );
}

export function Overlays() {
  return (
    <>
      <div className="toast" id="toast"></div>
      <div className="rotate-msg" id="rotateMsg">
        <span>
          ROTATE SCREEN<br />FOR BEST VIEW
        </span>
      </div>
      <div className="rotate-msg" id="overviewPhoneMsg">
        <span>
          Full Overview<br />
          available only on your<br />
          Tablet or Desktop
        </span>
      </div>
      <div className="rotate-msg" id="camBlockedMsg">
        <span>
          Camera was blocked,<br />
          after you denied access 3 times.
          <br />
          <br />
          Close and reopen Framehow<br />
          to allow camera access again.
        </span>
      </div>
      <div className="rotate-msg" id="maxStripsMsg">
        <span id="maxStripsMsgText">
          You can fit maximum 2 STRIPS VIEW<br />
          on this device's screen.<br />
          <br />
          Please toggle-off a strip's red button<br />
          to select another one.
        </span>
      </div>
      <div className="rotate-msg" id="g3RotateMsg">
        <span>
          <TurnIcon />
          Please rotate the screen,<br />
          the 3×2 view is available<br />
          only in landscape view
        </span>
      </div>
      <div className="rotate-msg" id="sortRotateMsg">
        <span>
          Please rotate the screen<br />
          to edit the shooting order
        </span>
      </div>
      <div className="swipe-hint" id="swipeHint">
        <div className="swipe-hint-inner">
          <div className="swipe-label">Swipe over image</div>
          <div className="swipe-dir" style={{ fontSize: 36, fontWeight: 900 }}>
            ←&#8194;→
          </div>
          <div className="swipe-sub">to see versions</div>
        </div>
      </div>
      <input type="file" id="pdfInput" accept="application/pdf" className="hidden" />
      <input type="file" id="folderImgInput" accept="image/*" multiple className="hidden" />
      <input type="file" id="imgInput" accept="image/*" multiple className="hidden" />
      <input type="file" id="mainImgInput" accept="image/*" multiple className="hidden" />
      <input type="file" id="camFallbackInput" accept="image/*" capture="environment" className="hidden" />
    </>
  );
}
