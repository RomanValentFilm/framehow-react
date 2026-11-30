// All modal markup — confirm/choice/label/text/export/pptx/crop/camera/fullscreen/etc.
// Imperative code in src/lib/modals.ts and src/lib/exports.ts manipulates these
// by ID (preserving the original DOM contract).

export function Modals() {
  return (
    <>
      <div className="startup-loading-line hidden" id="startupLoadingLine">
        <div className="bar"></div>
        <span className="startup-loading-text">Opening app…</span>
      </div>
      <div className="progress-overlay hidden" id="progressOverlay">
        <div className="progress-label" id="progressLabel">Loading PDF…</div>
        <div className="progress-bar-wrap">
          <div className="progress-bar" id="progressBar" style={{ width: '0%' }}></div>
        </div>
      </div>

      {/* Crop UI */}
      <div className="crop-overlay hidden" id="cropOverlay">
        <div className="crop-area" id="cropArea">
          <img id="cropImg" />
          <div className="crop-guide" id="cropGuide"></div>
        </div>
        <button className="camera-ratio-btn crop-ratio-btn" id="cropRatioBtn" type="button">RATIO</button>
        <div className="camera-ratio-menu hidden" id="cropRatioMenu"></div>
        <button className="camera-ratio-btn cam-mode-btn crop-mode-btn" id="cropModeBtn" type="button">FH CAM</button>
        <div className="cam-mode-menu hidden" id="cropModeMenu"></div>
        <div className="crop-controls">
          <button className="crop-btn" id="cropCancel">Cancel</button>
          <button className="crop-btn crop-btn-confirm" id="cropConfirm">Save</button>
        </div>
      </div>

      {/* Camera viewfinder */}
      <div className="camera-overlay hidden" id="cameraOverlay">
        <div className="camera-video-wrap" id="cameraVideoWrap">
          <video id="cameraVideo" autoPlay playsInline muted></video>
          <div className="camera-guide" id="cameraGuide"></div>
          <div className="exp-range-wrap" id="expWrap">
            <input type="range" id="expRange" min="-200" max="200" defaultValue="0" step="1" />
          </div>
          <div className="camera-controls">
            <button className="camera-cancel" id="cameraCancel">Cancel</button>
            <button className="camera-snap" id="cameraSnap"></button>
            <button className="camera-flip" id="cameraFlip">⟲</button>
          </div>
          <button className="camera-ratio-btn" id="cameraRatioBtn">RATIO</button>
          <div className="camera-ratio-menu hidden" id="cameraRatioMenu"></div>
          <button className="camera-ratio-btn cam-mode-btn" id="cameraModeBtn" type="button">FH CAM</button>
          <div className="cam-mode-menu hidden" id="cameraModeMenu"></div>
        </div>
      </div>

      {/* Overwrite content confirmation */}
      <div className="account-modal hidden" id="overwriteModal">
        <div className="account-card" style={{ textAlign: 'center' }}>
          <h2 style={{ marginBottom: '14px' }}>Are you sure you want to overwrite the current content?</h2>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn btn-accent" id="overwriteCancel">Cancel</button>
            <button className="btn" id="overwriteYes">Yes</button>
            <button className="btn" id="overwriteNewProject" style={{ background: '#333', borderColor: '#555' }}>New Project</button>
          </div>
        </div>
      </div>

      <div className="confirm-modal hidden" id="confirmModal">
        <div className="confirm-modal-box">
          <p id="confirmMsg"></p>
          <div className="confirm-modal-btns">
            <button className="btn" id="confirmNo">Cancel</button>
            <button
              className="btn"
              id="confirmYes"
              style={{ background: '#d52632', borderColor: '#d52632', color: '#fff' }}
            >
              Yes
            </button>
          </div>
        </div>
      </div>

      <div className="confirm-modal hidden" id="choiceModal">
        <div className="confirm-modal-box">
          <div id="choiceContent"></div>
        </div>
      </div>

      <div className="label-modal hidden" id="labelModal">
        <div className="label-modal-box">
          <p>You are changing the frame number.</p>
          <input type="text" id="labelModalInput" maxLength={20} placeholder="e.g. 1A, Scene 3..." autoComplete="one-time-code" />
          <div className="label-modal-btns">
            <button className="btn" id="labelCancel">Cancel</button>
            <button
              className="btn"
              id="labelOk"
              style={{ background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' }}
            >
              OK
            </button>
          </div>
        </div>
      </div>

      <div className="label-modal hidden" id="verLabelModal">
        <div className="label-modal-box">
          <p>Edit strip name</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0', justifyContent: 'center' }}>
            <span
              id="verLabelPrefix"
              style={{
                fontFamily: 'var(--mono)',
                fontSize: '16px',
                color: 'var(--text-muted)',
                background: 'var(--surface2)',
                border: '1px solid var(--border)',
                borderRight: 'none',
                borderRadius: 'var(--radius-sm) 0 0 var(--radius-sm)',
                padding: '8px 8px 8px 10px',
                whiteSpace: 'nowrap',
              }}
            />
            <input
              type="text"
              id="verLabelInput"
              maxLength={6}
              placeholder="version"
              autoComplete="one-time-code"
              style={{
                borderRadius: '0 var(--radius-sm) var(--radius-sm) 0',
                textAlign: 'left',
                width: '110px',
              }}
            />
          </div>
          <div className="label-modal-btns">
            <button className="btn" id="verLabelCancel">Cancel</button>
            <button
              className="btn"
              id="verLabelOk"
              style={{ background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' }}
            >
              OK
            </button>
          </div>
        </div>
      </div>

      <div className="text-modal hidden" id="textModal">
        <div className="text-modal-box">
          <textarea id="textModalArea" rows={5} placeholder="Enter text (max 5 lines)"></textarea>
          <div className="text-modal-colors" id="textModalColors"></div>
          <div className="text-modal-btns">
            <button className="btn" id="textModalCancel">Cancel</button>
            <button className="btn btn-accent" id="textModalOk">OK</button>
          </div>
        </div>
      </div>

      <div className="export-chooser hidden" id="exportChooser">
        <div className="export-chooser-box">
          <div className="export-chooser-title">Export as</div>
          <button className="export-fmt-btn" id="exportFmtPDF">
            <span className="export-fmt-icon">
              <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
                <rect x="2" y="0" width="16" height="20" rx="1.5" stroke="#ccc" strokeWidth="1.2" />
                <path d="M13 0L18 5" stroke="#ccc" strokeWidth="1" />
                <path d="M13 0L13 5L18 5" fill="#555" stroke="#ccc" strokeWidth="1" />
                <line x1="5" y1="9" x2="12" y2="9" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="5" y1="12" x2="13" y2="12" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="5" y1="15" x2="10" y2="15" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
            </span>
            <span>PDF</span>
          </button>
          <button className="export-fmt-btn" id="exportFmtPPTX">
            <span className="export-fmt-icon">
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                <rect x="0" y="0" width="22" height="15" rx="2" stroke="#ccc" strokeWidth="1.2" />
                <rect x="2" y="2" width="18" height="11" rx="0.5" fill="#555" stroke="none" />
                <line x1="5" y1="5" x2="14" y2="5" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <rect x="5" y="7" width="5" height="4" rx="0.5" fill="#aaa" opacity="0.5" />
                <rect x="12" y="7" width="5" height="4" rx="0.5" fill="#aaa" opacity="0.5" />
                <path d="M11 15L11 18" stroke="#ccc" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="4" y1="20" x2="18" y2="20" stroke="#ccc" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </span>
            <span>
              Keynote / PowerPoint
              <br />
              <span className="export-fmt-sub">.pptx — opens in both</span>
            </span>
          </button>
          <button className="export-fmt-btn" id="exportFmtImages">
            <span className="export-fmt-icon">
              <svg width="20" height="18" viewBox="0 0 20 18" fill="none">
                <rect x="4" y="0" width="16" height="12" rx="1.5" stroke="#ccc" strokeWidth="1" />
                <rect x="0" y="4" width="16" height="12" rx="1.5" fill="#2a2a2a" stroke="#ccc" strokeWidth="1.2" />
                <circle cx="5" cy="9" r="2" stroke="#aaa" strokeWidth="1" fill="none" />
                <path d="M0 14L5 10L9 13L12 10L16 14" stroke="#aaa" strokeWidth="1" strokeLinejoin="round" fill="none" />
              </svg>
            </span>
            <span>
              Images
              <br />
              <span className="export-fmt-sub">.jpg — individual frames</span>
            </span>
          </button>
          <button
            className="export-fmt-btn"
            id="exportFmtCancel"
            style={{ background: 'transparent', borderColor: 'var(--border)', marginTop: '4px' }}
          >
            <span className="export-fmt-icon">✕</span>
            <span style={{ color: 'var(--text-muted)' }}>Cancel</span>
          </button>
        </div>
      </div>

      <div className="export-modal hidden" id="exportModal">
        <div className="export-modal-box">
          <div className="exp-title">Export as PDF</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="exportProjectName" placeholder="Storyboard" autoComplete="one-time-code" />
          </div>
          <div className="exp-field">
            <label>Page header</label>
            <div className="exp-meta-grid">
              <input type="text" id="exportMetaOrder" placeholder="SHOOTING BOARD" autoComplete="one-time-code" />
              <input type="text" id="exportMetaUser" placeholder="YOUR NAME" autoComplete="one-time-code" />
              <input type="text" id="exportMetaVersion" placeholder="VERSION v1" autoComplete="one-time-code" />
              <input type="text" id="exportMetaDate" placeholder="Date" autoComplete="one-time-code" />
            </div>
          </div>
          <div className="exp-field" id="exportGroupPickerWrap" style={{ display: 'none' }}>
            <label>Select group to export</label>
            <div className="exp-group-picker" id="exportGroupPicker"></div>
          </div>
          <div className="exp-field">
            <label>Layout</label>
            <label className="exp-opt">
              <input type="radio" name="exportLayout" value="grid3x2" defaultChecked />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="5" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="28" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="51" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="5" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="28" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="51" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="5" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="28" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="51" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="5" y="46" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="28" y="46" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="51" y="46" width="20" height="3" rx="0.5" fill="#666" />
                </svg>
                <span className="exp-opt-text">
                  <strong>3&times;2 View</strong>
                  <span className="exp-sub">6 frames per page with descriptions</span>
                </span>
              </span>
            </label>
            <label className="exp-opt">
              <input type="radio" name="exportLayout" value="sortby" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="56" height="72" viewBox="0 0 56 72">
                  <rect x="0.5" y="0.5" width="55" height="71" rx="2" fill="#1c1c1c" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="5" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="7" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="7" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="7" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="12" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="7" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="10" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="7" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="10" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="21" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="23" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="23" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="23" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="28" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="23" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="26" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="23" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="26" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="37" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="39" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="39" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="39" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="44" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="39" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="42" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="39" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="42" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="53" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="55" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="55" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="55" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="60" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="55" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="58" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="55" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="58" width="5" height="1.3" rx="0.6" fill="#666" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Sort By</strong>
                  <span className="exp-sub">Story flow or shooting order, with breaks</span>
                </span>
              </span>
            </label>
            <div className="exp-inline-controls" id="exportSortOrderWrap" style={{ display: 'none' }}>
              <div className="exp-strip-picker" id="exportSortOrderPicker"></div>
            </div>
            <label className="exp-opt">
              <input type="radio" name="exportLayout" value="double" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="44" height="62" viewBox="0 0 44 62">
                  <rect x="0.5" y="0.5" width="43" height="61" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="4" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="4" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="4" y="18" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="18" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="4" y="32" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="32" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="4" y="46" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="46" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Main Frame + One Selected Strip (Frame Version)</strong>
                </span>
              </span>
            </label>
            <div className="exp-inline-controls" id="exportDoubleStripWrap" style={{ display: 'none' }}>
              <div className="exp-strip-picker" id="exportDoubleStripPicker"></div>
              <div className="exp-double-mode">
                {/* THE ORDER AND THE WORDS ARE ROMAN'S (30 Nov): tagged on top, then
                    starred, v1, last. v1 stays the one that is chosen to begin with (30 Oct):
                    every shot has a first version, not every shot has a tagged or starred one.
                    "last" = the last version in the row with a picture (v1 … v9 → v9). */}
                <label className="exp-strip-opt">
                  <input type="radio" name="exportDoubleMode" value="tagged" />
                  <span>Main Frame + 1st Tagged Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="exportDoubleMode" value="starred" />
                  <span>Main Frame + 1st Starred Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="exportDoubleMode" value="v1" defaultChecked />
                  <span>Main Frame + (v1) 1st Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="exportDoubleMode" value="last" />
                  <span>Main Frame + last captured Version</span>
                </label>
              </div>
            </div>
            <label className="exp-opt">
              <input type="radio" name="exportLayout" value="overview" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="4" width="32" height="19" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="40" y="4" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="4" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="40" y="14.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="14.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="4" y="29" width="32" height="19" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="40" y="29" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="29" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="40" y="39.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="39.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Full Overview</strong>
                  <span className="exp-sub">Main Frame + selected strips with their versions</span>
                </span>
              </span>
            </label>
          </div>
          <div className="exp-field" id="exportHiddenToggleWrap">
            <label className="exp-inline">
              <input type="checkbox" id="exportIncludeHidden" /> Include hidden frames
            </label>
          </div>
          <div className="exp-field" id="exportTextToggleWrap">
            <label className="exp-inline">
              <input type="checkbox" id="exportIncludeText" defaultChecked /> Include text descriptions for storyboard frames
            </label>
          </div>
          <div className="exp-field" id="exportNeedsToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="exportIncludeNeeds" /> Include NEEDS
            </label>
          </div>
          <div className="exp-field" id="exportNotesToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="exportIncludeNotes" /> Include NOTES
            </label>
          </div>
          <div className="exp-field" id="exportTablesToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="exportIncludeTables" /> Include TABLES
            </label>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="exportPaperLetter" /> US Letter paper (default A4)
            </label>
          </div>
          <div className="exp-field" id="exportOverviewStripWrap" style={{ display: 'none' }}>
            <label>SELECT STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker" id="exportOverviewStripPicker"></div>
          </div>
          <div className="exp-field" id="exportVersionPickerWrap" style={{ display: 'none' }}>
            <label>SELECT VERSIONS TO INCLUDE</label>
            <div className="exp-version-picker" id="exportVersionPicker"></div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="exportCancel">Cancel</button>
            <button className="btn btn-accent" id="exportGo">Export</button>
          </div>
        </div>
      </div>

      <div className="export-modal hidden" id="pptxModal">
        <div className="export-modal-box">
          <div className="exp-title">Export as Keynote / PowerPoint</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="pptxProjectName" placeholder="Storyboard" autoComplete="one-time-code" />
          </div>
          <div className="exp-field">
            <label>Page header</label>
            <div className="exp-meta-grid">
              <input type="text" id="pptxMetaOrder" placeholder="SHOOTING BOARD" autoComplete="one-time-code" />
              <input type="text" id="pptxMetaUser" placeholder="YOUR NAME" autoComplete="one-time-code" />
              <input type="text" id="pptxMetaVersion" placeholder="VERSION v1" autoComplete="one-time-code" />
              <input type="text" id="pptxMetaDate" placeholder="Date" autoComplete="one-time-code" />
            </div>
          </div>
          <div className="exp-field" id="pptxGroupPickerWrap" style={{ display: 'none' }}>
            <label>Select group to export</label>
            <div className="exp-group-picker" id="pptxGroupPicker"></div>
          </div>
          <div className="exp-field">
            <label>Layout</label>
            <label className="exp-opt">
              <input type="radio" name="pptxLayout" value="grid3x2" defaultChecked />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="5" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="28" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="51" y="5" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="5" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="28" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="51" y="20" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="5" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="28" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="51" y="31" width="20" height="13" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="5" y="46" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="28" y="46" width="20" height="3" rx="0.5" fill="#666" />
                  <rect x="51" y="46" width="20" height="3" rx="0.5" fill="#666" />
                </svg>
                <span className="exp-opt-text">
                  <strong>3&times;2 View</strong>
                  <span className="exp-sub">6 frames per slide with descriptions</span>
                </span>
              </span>
            </label>
            <label className="exp-opt">
              <input type="radio" name="pptxLayout" value="sortby" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="56" height="72" viewBox="0 0 56 72">
                  <rect x="0.5" y="0.5" width="55" height="71" rx="2" fill="#1c1c1c" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="5" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="7" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="7" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="7" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="12" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="7" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="10" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="7" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="10" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="21" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="23" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="23" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="23" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="28" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="23" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="26" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="23" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="26" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="37" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="39" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="39" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="39" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="44" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="39" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="42" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="39" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="42" width="5" height="1.3" rx="0.6" fill="#666" />
                  <rect x="4" y="53" width="48" height="13" rx="1.5" fill="#2c2c2c" stroke="#888" strokeWidth="0.8" />
                  <rect x="6" y="55" width="2.5" height="2" rx="0.4" fill="#bbb" />
                  <rect x="10" y="55" width="14" height="9" rx="0.8" fill="none" stroke="#ccc" strokeWidth="0.9" />
                  <rect x="25.5" y="55" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="25.5" y="60" width="7" height="4" rx="0.6" fill="#aaa" stroke="#777" strokeWidth="0.5" />
                  <rect x="34" y="55" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="34" y="58" width="6" height="1.3" rx="0.6" fill="#666" />
                  <rect x="43" y="55" width="7.5" height="1.3" rx="0.6" fill="#888" />
                  <rect x="43" y="58" width="5" height="1.3" rx="0.6" fill="#666" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Sort By</strong>
                  <span className="exp-sub">Story flow or shooting order, with breaks</span>
                </span>
              </span>
            </label>
            <div className="exp-inline-controls" id="pptxSortOrderWrap" style={{ display: 'none' }}>
              <div className="exp-strip-picker" id="pptxSortOrderPicker"></div>
            </div>
            <label className="exp-opt">
              <input type="radio" name="pptxLayout" value="double" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="8" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="8" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="4" y="28" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="22" y="28" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="44" y="8" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="56" y="8" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                  <rect x="44" y="28" width="15" height="10" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="56" y="28" width="18" height="10" rx="1" fill="#aaa" stroke="#666" strokeWidth="1.2" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Main Frame + One Selected Strip (Frame Version)</strong>
                </span>
              </span>
            </label>
            <div className="exp-inline-controls" id="pptxDoubleStripWrap" style={{ display: 'none' }}>
              <div className="exp-strip-picker" id="pptxDoubleStripPicker"></div>
              <div className="exp-double-mode">
                {/* THE ORDER AND THE WORDS ARE ROMAN'S (30 Nov): tagged on top, then
                    starred, v1, last. v1 stays the one that is chosen to begin with (30 Oct):
                    every shot has a first version, not every shot has a tagged or starred one.
                    "last" = the last version in the row with a picture (v1 … v9 → v9). */}
                <label className="exp-strip-opt">
                  <input type="radio" name="pptxDoubleMode" value="tagged" />
                  <span>Main Frame + 1st Tagged Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="pptxDoubleMode" value="starred" />
                  <span>Main Frame + 1st Starred Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="pptxDoubleMode" value="v1" defaultChecked />
                  <span>Main Frame + (v1) 1st Version</span>
                </label>
                <label className="exp-strip-opt">
                  <input type="radio" name="pptxDoubleMode" value="last" />
                  <span>Main Frame + last captured Version</span>
                </label>
              </div>
            </div>
            <label className="exp-opt">
              <input type="radio" name="pptxLayout" value="overview" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="4" y="4" width="32" height="19" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="40" y="4" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="4" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="40" y="14.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="14.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="4" y="29" width="32" height="19" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="40" y="29" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="29" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="40" y="39.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="39.5" width="14" height="8.5" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Full Overview</strong>
                  <span className="exp-sub">Main Frame + selected strips with their versions</span>
                </span>
              </span>
            </label>
          </div>
          <div className="exp-field" id="pptxHiddenToggleWrap">
            <label className="exp-inline">
              <input type="checkbox" id="pptxIncludeHidden" /> Include hidden frames
            </label>
          </div>
          <div className="exp-field" id="pptxTextToggleWrap">
            <label className="exp-inline">
              <input type="checkbox" id="pptxIncludeText" defaultChecked /> Include text descriptions
            </label>
          </div>
          <div className="exp-field" id="pptxNeedsToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="pptxIncludeNeeds" /> Include NEEDS
            </label>
          </div>
          <div className="exp-field" id="pptxNotesToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="pptxIncludeNotes" /> Include NOTES
            </label>
          </div>
          <div className="exp-field" id="pptxTablesToggleWrap" style={{ display: 'none' }}>
            <label className="exp-inline">
              <input type="checkbox" id="pptxIncludeTables" /> Include TABLES
            </label>
          </div>
          <div className="exp-field" id="pptxOverviewStripWrap" style={{ display: 'none' }}>
            <label>SELECT STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker" id="pptxOverviewStripPicker"></div>
          </div>
          <div className="exp-field" id="pptxVersionPickerWrap" style={{ display: 'none' }}>
            <label>SELECT VERSIONS TO INCLUDE</label>
            <div className="exp-version-picker" id="pptxVersionPicker"></div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="pptxCancel">Cancel</button>
            <button className="btn btn-accent" id="pptxGo">Export</button>
          </div>
        </div>
      </div>

      {/* Image export modal — group picker before export */}
      <div className="export-modal hidden" id="imageExportModal">
        <div className="export-modal-box">
          <div className="exp-title">Export as Images</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="imageExportProjectName" placeholder="Storyboard" autoComplete="one-time-code" />
          </div>
          <div className="exp-field" id="imageGroupPickerWrap" style={{ display: 'none' }}>
            <label>Select group to export</label>
            <div className="exp-group-picker" id="imageGroupPicker"></div>
          </div>
          <div className="exp-field">
            <label>SELECT STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker" id="imageStripPicker"></div>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="imageIncludeHiddenMain" /> Include hidden main frames
            </label>
          </div>
          <div className="exp-field">
            <label>SELECT VERSION FRAMES TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt">
                <input type="radio" name="imageVersionScope" value="starred" defaultChecked />
                <span>Starred frames only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="imageVersionScope" value="active" />
                <span>Active frames only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="imageVersionScope" value="all" />
                <span>All (including hidden versions)</span>
              </label>
            </div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="imageExportCancel">Cancel</button>
            <button className="btn btn-accent" id="imageExportGo">Export</button>
          </div>
        </div>
      </div>

      {/* Portrait (9:16) export chooser */}
      <div className="export-chooser hidden" id="portraitExportChooser">
        <div className="export-chooser-box">
          <div className="export-chooser-title">Export 9:16 Project</div>
          <button className="export-fmt-btn" id="portraitFmtPDF">
            <span className="export-fmt-icon">
              <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
                <rect x="2" y="0" width="16" height="20" rx="1.5" stroke="#ccc" strokeWidth="1.2" />
                <path d="M13 0L18 5" stroke="#ccc" strokeWidth="1" />
                <path d="M13 0L13 5L18 5" fill="#555" stroke="#ccc" strokeWidth="1" />
                <line x1="5" y1="9" x2="12" y2="9" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="5" y1="12" x2="13" y2="12" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="5" y1="15" x2="10" y2="15" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
            </span>
            <span>PDF</span>
          </button>
          <button className="export-fmt-btn" id="portraitFmtPPTX">
            <span className="export-fmt-icon">
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
                <rect x="0" y="0" width="22" height="15" rx="2" stroke="#ccc" strokeWidth="1.2" />
                <rect x="2" y="2" width="18" height="11" rx="0.5" fill="#555" stroke="none" />
                <line x1="5" y1="5" x2="14" y2="5" stroke="#aaa" strokeWidth="1.2" strokeLinecap="round" />
                <rect x="5" y="7" width="5" height="4" rx="0.5" fill="#aaa" opacity="0.5" />
                <rect x="12" y="7" width="5" height="4" rx="0.5" fill="#aaa" opacity="0.5" />
                <path d="M11 15L11 18" stroke="#ccc" strokeWidth="1.2" strokeLinecap="round" />
                <line x1="4" y1="20" x2="18" y2="20" stroke="#ccc" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </span>
            <span>
              Keynote / PowerPoint
              <br />
              <span className="export-fmt-sub">.pptx — opens in both</span>
            </span>
          </button>
          <button className="export-fmt-btn" id="portraitFmtImages">
            <span className="export-fmt-icon">
              <svg width="20" height="18" viewBox="0 0 20 18" fill="none">
                <rect x="4" y="0" width="16" height="12" rx="1.5" stroke="#ccc" strokeWidth="1" />
                <rect x="0" y="4" width="16" height="12" rx="1.5" fill="#2a2a2a" stroke="#ccc" strokeWidth="1.2" />
                <circle cx="5" cy="9" r="2" stroke="#aaa" strokeWidth="1" fill="none" />
                <path d="M0 14L5 10L9 13L12 10L16 14" stroke="#aaa" strokeWidth="1" strokeLinejoin="round" fill="none" />
              </svg>
            </span>
            <span>
              Images
              <br />
              <span className="export-fmt-sub">.jpg — individual frames</span>
            </span>
          </button>
          <button
            className="export-fmt-btn"
            id="portraitFmtCancel"
            style={{ background: 'transparent', borderColor: 'var(--border)', marginTop: '4px' }}
          >
            <span className="export-fmt-icon">✕</span>
            <span style={{ color: 'var(--text-muted)' }}>Cancel</span>
          </button>
        </div>
      </div>

      {/* Portrait (9:16) export settings modal — shared by PDF & PPTX */}
      <div className="export-modal hidden" id="portraitExportModal">
        <div className="export-modal-box">
          <div className="exp-title" id="portraitExportTitle">Export 9:16 as PDF</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="portraitExportName" placeholder="Storyboard" autoComplete="one-time-code" />
          </div>
          <div className="exp-field" id="portraitGroupPickerWrap" style={{ display: 'none' }}>
            <label>Select group to export</label>
            <div className="exp-group-picker" id="portraitGroupPicker"></div>
          </div>
          <div className="exp-field">
            <label>Layout</label>
            <label className="exp-opt">
              <input type="radio" name="portraitExportLayout" value="portrait5" defaultChecked />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="54" viewBox="0 0 76 54">
                  <rect x="0.5" y="0.5" width="75" height="53" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="9" y="4" width="10" height="18" rx="1" fill="none" stroke="#999" strokeWidth="1.1" />
                  <rect x="21" y="4" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="33" y="4" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="45" y="4" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="4" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <line x1="9" y1="26" x2="17" y2="26" stroke="#777" strokeWidth="0.7" strokeLinecap="round" />
                  <line x1="9" y1="29" x2="15" y2="29" stroke="#666" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="9" y1="32" x2="16" y2="32" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="9" y1="35" x2="13" y2="35" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="21" y1="26" x2="29" y2="26" stroke="#777" strokeWidth="0.7" strokeLinecap="round" />
                  <line x1="21" y1="29" x2="27" y2="29" stroke="#666" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="21" y1="32" x2="28" y2="32" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="21" y1="35" x2="25" y2="35" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="33" y1="26" x2="41" y2="26" stroke="#777" strokeWidth="0.7" strokeLinecap="round" />
                  <line x1="33" y1="29" x2="39" y2="29" stroke="#666" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="33" y1="32" x2="40" y2="32" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="33" y1="35" x2="37" y2="35" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="45" y1="26" x2="53" y2="26" stroke="#777" strokeWidth="0.7" strokeLinecap="round" />
                  <line x1="45" y1="29" x2="51" y2="29" stroke="#666" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="45" y1="32" x2="52" y2="32" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="45" y1="35" x2="49" y2="35" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="57" y1="26" x2="65" y2="26" stroke="#777" strokeWidth="0.7" strokeLinecap="round" />
                  <line x1="57" y1="29" x2="63" y2="29" stroke="#666" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="57" y1="32" x2="64" y2="32" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                  <line x1="57" y1="35" x2="61" y2="35" stroke="#555" strokeWidth="0.5" strokeLinecap="round" />
                </svg>
                <span className="exp-opt-text">
                  <strong>Main + 4 Versions</strong>
                  <span className="exp-sub">5 vertical frames per row, text &amp; table below</span>
                </span>
              </span>
            </label>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="portraitIncludeHidden" /> Include hidden frames
            </label>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="portraitIncludeText" /> Include text descriptions
            </label>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="portraitIncludeTable" /> Include table
            </label>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="portraitPaperLetter" /> US Letter paper (default A4)
            </label>
          </div>
          <div className="exp-field">
            <label>SELECT STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker" id="portraitStripPicker"></div>
          </div>
          <div className="exp-field">
            <label>SELECT VERSIONS TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt">
                <input type="radio" name="portraitVersionScope" value="starred" />
                <span>Starred only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="portraitVersionScope" value="visible" defaultChecked />
                <span>Visible only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="portraitVersionScope" value="all" />
                <span>All (including hidden versions)</span>
              </label>
            </div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="portraitExportCancel">Cancel</button>
            <button className="btn btn-accent" id="portraitExportGo">Export</button>
          </div>
        </div>
      </div>

      {/* Portrait (9:16) image export modal */}
      <div className="export-modal hidden" id="portraitImageExportModal">
        <div className="export-modal-box">
          <div className="exp-title">Export 9:16 as Images</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="portraitImageExportName" placeholder="Storyboard" autoComplete="one-time-code" />
          </div>
          <div className="exp-field" id="portraitImageGroupPickerWrap" style={{ display: 'none' }}>
            <label>Select group to export</label>
            <div className="exp-group-picker" id="portraitImageGroupPicker"></div>
          </div>
          <div className="exp-field">
            <label>SELECT STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker" id="portraitImageStripPicker"></div>
          </div>
          <div className="exp-field">
            <label className="exp-inline">
              <input type="checkbox" id="portraitImageIncludeHiddenMain" /> Include hidden main frames
            </label>
          </div>
          <div className="exp-field">
            <label>SELECT VERSION FRAMES TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt">
                <input type="radio" name="portraitImageVersionScope" value="starred" defaultChecked />
                <span>Starred frames only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="portraitImageVersionScope" value="active" />
                <span>Active frames only</span>
              </label>
              <label className="exp-strip-opt">
                <input type="radio" name="portraitImageVersionScope" value="all" />
                <span>All (including hidden versions)</span>
              </label>
            </div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="portraitImageExportCancel">Cancel</button>
            <button className="btn btn-accent" id="portraitImageExportGo">Export</button>
          </div>
        </div>
      </div>

      {/* FITTING export modal — PDF and Keynote share it (#502). Roman's text,
          10 September. Only for fitting projects; the 9:16 modal above stays. */}
      <div className="export-modal hidden" id="fittingExportModal">
        <div className="export-modal-box">
          <div className="exp-title" id="fittingExportTitle">Export as PDF</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="fittingExportName" placeholder="Fitting" autoComplete="one-time-code" />
          </div>
          <div className="exp-field">
            <label>LAYOUT</label>
            <label className="exp-opt">
              <input type="radio" name="fittingLayout" value="looks5" defaultChecked />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="40" viewBox="0 0 76 40">
                  <rect x="0.5" y="0.5" width="75" height="39" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="9" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="21" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="33" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="45" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <line x1="9" y1="29" x2="17" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="21" y1="29" x2="29" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="33" y1="29" x2="41" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="45" y1="29" x2="53" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="57" y1="29" x2="65" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                </svg>
                <span className="exp-opt-text">
                  <strong>5 LOOKS PHOTOS</strong>
                  <span className="exp-sub">5 photos per row, no talent photo</span>
                </span>
              </span>
            </label>
            <label className="exp-opt">
              <input type="radio" name="fittingLayout" value="talent4" />
              <span className="exp-opt-wrap">
                <svg className="exp-opt-icon" width="76" height="40" viewBox="0 0 76 40">
                  <rect x="0.5" y="0.5" width="75" height="39" rx="2" fill="#222" stroke="#555" strokeWidth="0.8" />
                  <rect x="9" y="6" width="10" height="18" rx="1" fill="none" stroke="#ddd" strokeWidth="1.3" />
                  <rect x="21" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="33" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="45" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <rect x="57" y="6" width="10" height="18" rx="1" fill="#aaa" stroke="#666" strokeWidth="0.9" />
                  <line x1="21" y1="29" x2="29" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="33" y1="29" x2="41" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="45" y1="29" x2="53" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                  <line x1="57" y1="29" x2="65" y2="29" stroke="#666" strokeWidth="0.6" strokeLinecap="round" />
                </svg>
                <span className="exp-opt-text">
                  <strong>TALENT PHOTO + 4 LOOKS PHOTOS</strong>
                  <span className="exp-sub">5 photos per row, the talent first</span>
                </span>
              </span>
            </label>
            <label className="exp-inline" style={{ marginTop: 6 }}>
              <input type="checkbox" id="fittingIncludeNotes" /> Include notes
            </label>
          </div>
          <div className="exp-field exp-block">
            <label>STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt"><input type="checkbox" id="fittingStripLooks" defaultChecked /> <span>LOOKS</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingStripRefs" /> <span>REFS</span></label>
            </div>
          </div>
          <div className="exp-field exp-block">
            <label>PHOTOS TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt"><input type="checkbox" id="fittingStars3" defaultChecked /> <span className="exp-stars">★★★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingStars2" defaultChecked /> <span className="exp-stars">★★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingStars1" defaultChecked /> <span className="exp-stars">★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingUnrated" /> <span>unrated</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingHidden" /> <span>hidden</span></label>
            </div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="fittingExportCancel">Cancel</button>
            <button className="btn btn-accent" id="fittingExportGo">Export</button>
          </div>
        </div>
      </div>

      {/* FITTING image export modal (#502) */}
      <div className="export-modal hidden" id="fittingImageExportModal">
        <div className="export-modal-box">
          <div className="exp-title">Export Images</div>
          <div className="exp-field">
            <label>Project name</label>
            <input type="text" id="fittingImageExportName" placeholder="Fitting" autoComplete="one-time-code" />
          </div>
          <div className="exp-field exp-block">
            <label>STRIPS TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgTalent" defaultChecked /> <span>TALENT</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgLooks" defaultChecked /> <span>LOOKS</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgRefs" /> <span>REFS</span></label>
            </div>
          </div>
          <div className="exp-field exp-block">
            <label>PHOTOS TO INCLUDE</label>
            <div className="exp-strip-picker">
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgStars3" defaultChecked /> <span className="exp-stars">★★★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgStars2" defaultChecked /> <span className="exp-stars">★★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgStars1" defaultChecked /> <span className="exp-stars">★</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgUnrated" /> <span>unrated</span></label>
              <label className="exp-strip-opt"><input type="checkbox" id="fittingImgHidden" /> <span>hidden</span></label>
            </div>
          </div>
          <div className="text-modal-btns">
            <button className="btn" id="fittingImageExportCancel">Cancel</button>
            <button className="btn btn-accent" id="fittingImageExportGo">Export</button>
          </div>
        </div>
      </div>
    </>
  );
}
