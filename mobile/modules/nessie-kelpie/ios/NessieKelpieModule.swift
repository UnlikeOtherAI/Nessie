import ExpoModulesCore
import NessieKelpieHost

public final class NessieKelpieModule: Module {
    @MainActor private var binding: String?

    public func definition() -> ModuleDefinition {
        Name("NessieKelpie")
        Events("onHostRequest")
        AsyncFunction("prepare") { (promise: Promise) in
            MainActor.assumeIsolated {
                let nonce = NessieKelpieIOSHost.shared.prepare { [weak self] message in
                    self?.sendEvent("onHostRequest", ["message": message])
                }
                self.binding = nonce
                promise.resolve(nonce.map { ["protocolVersion": 1, "nonce": $0, "localBrowser": true] })
            }
        }.runOnQueue(.main)
        AsyncFunction("receive") { (text: String, promise: Promise) in
            Task { @MainActor in
                do {
                    try await NessieKelpieIOSHost.shared.receive(text)
                    promise.resolve(nil)
                } catch { promise.reject("ERR_KELPIE", "Native browser unavailable") }
            }
        }.runOnQueue(.main)
        AsyncFunction("pageSites") { (promise: Promise) in
            Task { @MainActor in promise.resolve(await EarlierPage.sites()) }
        }
        AsyncFunction("removePageSites") { (sites: [String], promise: Promise) in
            Task { @MainActor in
                await EarlierPage.remove(sites)
                promise.resolve(nil)
            }
        }
        AsyncFunction("retire") { MainActor.assumeIsolated { self.retireBinding() } }.runOnQueue(.main)
        OnDestroy { Task { @MainActor in self.retireBinding() } }
    }
    @MainActor private func retireBinding() {
        guard let binding else { return }
        NessieKelpieIOSHost.shared.retire(binding: binding)
        self.binding = nil
    }
}
