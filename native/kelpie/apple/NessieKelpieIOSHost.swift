#if os(iOS)
import Foundation
import KelpieBrowser
import UIKit

/// One main Nessie scene owns authentication. Other scenes only display its browser.
@MainActor
public final class NessieKelpieIOSHost {
    public static let shared = NessieKelpieIOSHost()
    private let presentation = NessieKelpieIOSPresentation()
    private var controller: NessieKelpieController?
    private var nonce: UUID?
    private var observers: [NSObjectProtocol] = []
    private init() {
        presentation.onClose = { [weak self] in self?.controller?.hide() }
        observers = [
            NotificationCenter.default.addObserver(
                forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.controller?.suspendForMemoryPressure(background: true) }
            },
            NotificationCenter.default.addObserver(
                forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.controller?.suspendForMemoryPressure(background: false) }
            },
        ]
    }

    public func connectMain(_ window: UIWindow) { presentation.mainWindow = window }

    public func disconnectMain(_ window: UIWindow) {
        guard presentation.mainWindow === window else { return }
        controller?.retire()
        presentation.mainWindow = nil
    }

    public func prepare(emit: @escaping (String) -> Void) -> String? {
        retire()
        // App-bound domains disable arbitrary-site WebKit automation process-wide.
        // Do not advertise a partial browser while the host still requires that policy.
        guard Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") == nil,
              presentation.mainWindow?.windowScene != nil else { return nil }
        let nonce = UUID()
        self.nonce = nonce
        controller = NessieKelpieController(nonce: nonce, presentation: presentation) { [weak self] message in
            guard let self, self.nonce == nonce else { return }
            if ["signIn", "signOut"].contains(message["action"] as? String ?? "") { self.presentation.revealHost() }
            guard let data = try? JSONSerialization.data(withJSONObject: message),
                  let text = String(data: data, encoding: .utf8) else { return }
            emit(text)
        }
        return nonce.uuidString.lowercased()
    }

    public func receive(_ text: String) async throws {
        let data = Data(text.utf8)
        guard data.count <= 24_576, let controller else { throw KelpieUOASession.Failure(status: 401) }
        try await controller.receive(data)
    }

    public func retire(binding: String) {
        guard nonce?.uuidString.lowercased() == binding else { return }
        retire()
    }

    private func retire() {
        nonce = nil
        controller?.retire()
        controller = nil
    }

    func connectedExternal(_ scene: UIWindowScene) { presentation.connected(scene) }
    func disconnectedExternal(_ scene: UIWindowScene) { presentation.disconnected(scene) }
}

@objc(NessieKelpieExternalSceneDelegate)
public final class NessieKelpieExternalSceneDelegate: UIResponder, UIWindowSceneDelegate {
    public func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, session.role == .windowExternalDisplayNonInteractive else { return }
        NessieKelpieIOSHost.shared.connectedExternal(scene)
    }
    public func sceneDidDisconnect(_ scene: UIScene) {
        guard let scene = scene as? UIWindowScene else { return }
        NessieKelpieIOSHost.shared.disconnectedExternal(scene)
    }
}
#endif
