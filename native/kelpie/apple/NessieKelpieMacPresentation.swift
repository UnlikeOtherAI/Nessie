#if os(macOS)
import AppKit
import KelpieBrowser

/// Keep the browser identifiable in Nessie's Window menu as Kelpie changes tabs.
@MainActor
private final class NessieKelpieWindow: NSWindow {
    override var title: String {
        get { super.title }
        set {
            let suffix = " — Kelpie"
            if newValue.isEmpty || newValue == "Kelpie" {
                super.title = "Kelpie"
            } else {
                super.title = newValue.hasSuffix(suffix) ? newValue : newValue + suffix
            }
        }
    }
}

/// Nessie supplies the window. Kelpie supplies every control and tab inside it.
@MainActor
final class NessieKelpieMacPresentation: NSObject, NessieKelpiePresentation, NSWindowDelegate {
    var onClose: (() -> Void)?
    private var window: NSWindow?
    private weak var browser: KelpieBrowserSession?
    var isVisible: Bool { window?.isVisible == true }

    func show(_ browser: KelpieBrowserSession) async throws {
        if let window {
            try present(window, browser)
            return
        }
        self.browser = browser
        let surface = browser.makeSurface(ownsWindowChrome: true)
        let window = NessieKelpieWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 800),
                                       styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Kelpie"
        window.minSize = NSSize(width: 640, height: 480)
        window.isReleasedWhenClosed = false
        window.contentViewController = surface.makeViewController()
        window.delegate = self
        window.center()
        self.window = window
        try present(window, browser)
    }

    private func present(_ window: NSWindow, _ session: KelpieBrowserSession) throws {
        if NSApp.isHidden { NSApp.unhide(nil) }
        if window.isMiniaturized { window.deminiaturize(nil) }
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        guard window.isVisible else { throw KelpieUOASession.Failure(status: 503) }
        session.setForeground(true)
    }

    func hide() {
        browser?.setForeground(false)
        window?.orderOut(nil)
    }

    func close() {
        let closing = window
        window = nil
        closing?.delegate = nil
        closing?.close()
        closing?.contentViewController = nil
        browser = nil
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        onClose?()
        return false
    }
}
#endif
