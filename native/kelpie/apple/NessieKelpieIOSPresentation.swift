#if os(iOS)
import KelpieBrowser
import UIKit

/// Nessie owns the container and Close action; the complete browser remains SDK-owned.
@MainActor
final class NessieKelpieIOSPresentation: NSObject, NessieKelpiePresentation, UIAdaptivePresentationControllerDelegate {
    var onClose: (() -> Void)?
    weak var mainWindow: UIWindow?
    weak var externalScene: UIWindowScene?
    private var visible = false
    var isVisible: Bool { visible }
    private var generation = UUID()
    private var browser: KelpieBrowserPresentation?
    private var container: UIViewController?
    private var navigation: UINavigationController?
    private var accessory: AnyObject?
    private weak var accessoryOwner: UIViewController?

    func show(_ session: KelpieBrowserSession) async throws {
        guard let mainWindow, !mainWindow.isHidden, mainWindow.windowScene != nil,
              let root = mainWindow.rootViewController else { throw KelpieUOASession.Failure(status: 503) }
        if browser?.session !== session { close(); browser = KelpieBrowserPresentation(session: session) }
        visible = true
        session.setScenePhase(.active)
        registerAccessory(on: root)
        if let externalScene { browser?.present(in: externalScene); return }
        if navigation?.presentingViewController != nil { return }
        var presenter = root
        while let presented = presenter.presentedViewController { presenter = presented }
        guard !presenter.isBeingDismissed else { throw KelpieUOASession.Failure(status: 503) }
        let container = UIViewController()
        container.title = "Kelpie"
        container.navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(userClosed))
        let navigation = UINavigationController(rootViewController: container)
        navigation.modalPresentationStyle = .fullScreen
        navigation.presentationController?.delegate = self
        self.container = container
        self.navigation = navigation
        browser?.attach(to: container)
        await withCheckedContinuation { continuation in
            presenter.present(navigation, animated: true) { continuation.resume() }
        }
        // An external scene can connect while the local presentation animation is pending.
        // A move of this same controller is a successful presentation, not a terminal close.
        guard isPresented(session) else { throw KelpieUOASession.Failure(status: 503) }
    }

    func connected(_ scene: UIWindowScene) {
        externalScene = scene
        guard visible, let browser else { return }
        hideLocal()
        browser.present(in: scene)
    }

    func disconnected(_ scene: UIWindowScene) {
        guard externalScene === scene else { return }
        externalScene = nil
        guard visible, let browser else { return }
        browser.detach()
        let attempt = generation
        Task { [weak self] in
            guard let self, self.visible, self.generation == attempt, self.browser === browser else { return }
            try? await self.show(browser.session)
        }
    }

    func revealHost() { hide(); mainWindow?.makeKeyAndVisible() }

    func hide() {
        generation = UUID()
        visible = false
        browser?.session.setScenePhase(.background)
        browser?.detach()
        hideLocal()
    }

    func close() {
        visible = false
        generation = UUID()
        if #available(iOS 27.0, *), let registration = accessory as? UISceneAccessoryRegistration {
            accessoryOwner?.unregisterSceneAccessory(registration)
            externalScene = nil
        }
        accessory = nil
        accessoryOwner = nil
        browser?.detach()
        browser = nil
        hideLocal()
    }

    private func isPresented(_ session: KelpieBrowserSession) -> Bool {
        guard let browser, browser.session === session,
              let window = browser.viewController.viewIfLoaded?.window, !window.isHidden else { return false }
        if let externalScene, window.windowScene === externalScene { return true }
        return window === mainWindow && navigation?.presentingViewController != nil
    }

    private func hideLocal() {
        let navigation = navigation
        self.navigation = nil
        container = nil
        navigation?.presentationController?.delegate = nil
        navigation?.dismiss(animated: false)
    }

    private func registerAccessory(on root: UIViewController) {
        if #available(iOS 27.0, *), accessory == nil {
            let configuration = UISceneConfiguration()
            configuration.delegateClass = NessieKelpieExternalSceneDelegate.self
            accessory = root.registerSceneAccessory(.externalNonInteractive(sceneConfiguration: configuration))
            accessoryOwner = root
        }
    }

    @objc private func userClosed() { onClose?() }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { onClose?() }
}
#endif
