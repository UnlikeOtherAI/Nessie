import ExpoModulesCore
import NessieKelpieHost

public final class NessieKelpieModule: Module {
    public func definition() -> ModuleDefinition {
        Name("NessieKelpie")
        Events("onHostRequest")
        AsyncFunction("prepare") { (promise: Promise) in
            MainActor.assumeIsolated {
                let nonce = NessieKelpieIOSHost.shared.prepare { [weak self] message in
                    self?.sendEvent("onHostRequest", ["message": message])
                }
                promise.resolve(nonce.map { ["protocolVersion": 1, "nonce": $0] })
            }
        }.runOnQueue(.main)
        AsyncFunction("receive") { (text: String, promise: Promise) in
            Task { @MainActor in
                do { try await NessieKelpieIOSHost.shared.receive(text); promise.resolve(nil) }
                catch { promise.reject("ERR_KELPIE", "Native browser unavailable") }
            }
        }.runOnQueue(.main)
        AsyncFunction("retire") { MainActor.assumeIsolated { NessieKelpieIOSHost.shared.retire() } }.runOnQueue(.main)
        OnDestroy { Task { @MainActor in NessieKelpieIOSHost.shared.retire() } }
    }
}
