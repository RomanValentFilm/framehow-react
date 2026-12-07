// THE SHELL'S VIEW CONTROLLER (6 Nov 2026): the stock Capacitor one, plus the
// app's own plugins registered here — the documented place for plugins that
// live inside the app rather than in a package. Main.storyboard points at this
// class. The web app reaches the camera as window.Capacitor.Plugins.FramehowCamera.

import Capacitor
import UIKit
import WebKit

class FramehowViewController: CAPBridgeViewController, UIScribbleInteractionDelegate {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FramehowCameraPlugin())
        noHandwritingIntoFields()
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(keyboardComes(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardStands(_:)), name: UIResponder.keyboardDidShowNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardStands(_:)), name: UIResponder.keyboardDidChangeFrameNotification, object: nil)
        nc.addObserver(self, selector: #selector(keyboardGoes(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    // HOW MUCH OF THE WINDOW THE KEYBOARD REALLY COVERS (7 Dec, Roman's log
    // 20:37–20:38): after a pencil tap the keyboard plugin told the page
    // "height 0" while the keyboard stood there 422 high — so the page made no
    // room. The frame iPadOS gives is the truth; the page is told that, as
    // 'fhShellKeyboard', and trusts it over the plugin from the first one on.
    private func covered(_ note: Notification) -> Int {
        guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let v = view, let w = v.window else { return 0 }
        let inView = v.convert(end, from: w.screen.coordinateSpace)
        let overlap = v.bounds.intersection(inView)
        // Only a keyboard that sits on the bottom edge takes room; a floating one covers nothing for good.
        if overlap.isNull || overlap.maxY < v.bounds.maxY - 1 { return 0 }
        return Int(overlap.height.rounded())
    }
    private func tellHeight(_ px: Int) {
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('fhShellKeyboard',{detail:\(px)}))", completionHandler: nil)
        }
    }
    @objc private func keyboardStands(_ note: Notification) { tellHeight(covered(note)) }
    @objc private func keyboardGoes(_ note: Notification) { tellHeight(0) }

    // NO HANDWRITING INTO TEXT FIELDS — A TRY (7 Dec 2026, Roman's iPad, a pencil
    // paired): one pencil tap on a text field and iPadOS gives the SMALL floating
    // keyboard — for finger taps too, for the rest of the session; pinching it
    // open does not dock it. His log: the shell reports "height 0" for it, so the
    // page (rightly) makes no room. The same is reported for Safari and for other
    // web-page-in-an-app shells (Apple forum thread 848865), with no cure given.
    //
    // Framehow has no use for handwriting-into-fields ("Scribble"): the pencil
    // DRAWS here, text is typed. So the web view is asked not to take it:
    //   (1) a Scribble interaction of our own on the web view and on WebKit's
    //       content view, whose delegate says "do not begin";
    //   (2) WebKit's own "indirect" Scribble interaction — the one that offers
    //       the page's fields to the pencil — is taken off the content view.
    // Whether iPadOS then brings the docked keyboard is NOT known; it is read
    // from the log line below on his iPad. Drawing is untouched: it is the
    // page's own canvas, not a text field.
    private var refused = Set<ObjectIdentifier>()

    private func noHandwritingIntoFields() {
        guard let web = webView else { return }
        var views: [UIView] = [web, web.scrollView]
        views.append(contentsOf: web.scrollView.subviews)
        var taken = 0, put = 0
        for v in views {
            for i in v.interactions where String(describing: type(of: i)).contains("IndirectScribble") {
                v.removeInteraction(i)
                taken += 1
            }
            if !refused.contains(ObjectIdentifier(v)) {
                v.addInteraction(UIScribbleInteraction(delegate: self))
                refused.insert(ObjectIdentifier(v))
                put += 1
            }
        }
        if taken > 0 || put > 0 {
            say("handwriting into fields refused on \(put) view(s); \(taken) of WebKit's own taken off")
        }
    }

    func scribbleInteraction(_ interaction: UIScribbleInteraction, shouldBeginAt location: CGPoint) -> Bool {
        return false
    }

    // Each time the keyboard comes: WebKit may have made a new content view (and
    // put its own interaction back), so the refusal is renewed; and what iPadOS
    // thinks is written to the app's log — the only way to see whether this helps.
    @objc private func keyboardComes(_ note: Notification) {
        noHandwritingIntoFields()
        let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
        tellHeight(covered(note))
        say("keyboard comes — iPadOS expects the pencil: \(UIScribbleInteraction.isPencilInputExpected ? "YES" : "no") · keyboard \(Int(frame.width))x\(Int(frame.height)) at \(Int(frame.minX)),\(Int(frame.minY))")
    }

    /// One line into the web app's own log (it listens for 'fhShellSays').
    private func say(_ text: String) {
        let safe = text.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('fhShellSays',{detail:'\(safe)'}))", completionHandler: nil)
        }
        print("FRAMEHOW SHELL: \(text)")
    }
}
