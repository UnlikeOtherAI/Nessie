#if os(macOS)
import AppKit
import KelpieBrowser

/// Nessie supplies the window. Kelpie supplies every control and tab inside it.
@MainActor
final class NessieKelpieMacPresentation: NSObject, NessieKelpiePresentation, NSWindowDelegate {
    var onClose: (() -> Void)?
    private var window: NSWindow?
    private weak var browser: KelpieBrowserSession?

    func show(_ browser: KelpieBrowserSession) async throws {
        browser.setForeground(true)
        if let window { window.makeKeyAndOrderFront(nil); return }
        self.browser = browser
        let surface = browser.makeSurface(ownsWindowChrome: true)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 800),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Kelpie"
        window.minSize = NSSize(width: 640, height: 480)
        window.isReleasedWhenClosed = false
        window.contentViewController = surface.makeViewController()
        window.delegate = self
        window.center()
        self.window = window
        window.makeKeyAndOrderFront(nil)
        guard window.isVisible else { throw KelpieUOASession.Failure(status: 503) }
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
