#if os(macOS)
import Foundation
import KelpieBrowser

public typealias NessieKelpieEmit = @convention(c) (UnsafePointer<CChar>?) -> Void
public typealias NessieKelpieComplete = @convention(c) (UnsafeMutableRawPointer?, Int32) -> Void

@MainActor
private enum NessieKelpieDesktop {
    static var controller: NessieKelpieController?

    static func prepare(nonce: UUID, emit: @escaping NessieKelpieEmit) {
        controller?.retire()
        let presentation = NessieKelpieMacPresentation()
        let controller = NessieKelpieController(nonce: nonce, presentation: presentation) { value in
            guard let data = try? JSONSerialization.data(withJSONObject: value),
                  let json = String(data: data, encoding: .utf8) else { return }
            json.withCString { emit($0) }
        }
        presentation.onClose = { [weak controller] in controller?.retire() }
        self.controller = controller
    }
}

@MainActor
private final class NessieKelpieCall {
    private var finished = false
    private let context: UnsafeMutableRawPointer?
    private let callback: NessieKelpieComplete

    init(context: UnsafeMutableRawPointer?, callback: @escaping NessieKelpieComplete) {
        self.context = context
        self.callback = callback
    }

    @discardableResult
    func finish(_ status: Int32) -> Bool {
        guard !finished else { return false }
        finished = true
        callback(context, status)
        return true
    }
}

@_cdecl("nessie_kelpie_prepare")
public func nessieKelpiePrepare(_ nonce: UnsafePointer<CChar>?, _ emit: NessieKelpieEmit?) -> Int32 {
    guard Thread.isMainThread, let nonce, let value = UUID(uuidString: String(cString: nonce)), let emit else { return 400 }
    return MainActor.assumeIsolated {
        NessieKelpieDesktop.prepare(nonce: value, emit: emit)
        return 0
    }
}

@_cdecl("nessie_kelpie_receive")
public func nessieKelpieReceive(_ json: UnsafePointer<CChar>?, _ context: UnsafeMutableRawPointer?, _ complete: NessieKelpieComplete?) {
    guard Thread.isMainThread, let json, let complete else { complete?(context, 400); return }
    let data = Data(String(cString: json).utf8)
    MainActor.assumeIsolated {
        guard data.count <= 24_576, let controller = NessieKelpieDesktop.controller else { complete(context, 401); return }
        let call = NessieKelpieCall(context: context, callback: complete)
        let deadline = Task { @MainActor in
            do { try await Task.sleep(nanoseconds: 20_000_000_000) } catch { return }
            if call.finish(504) { controller.retire() }
        }
        Task { @MainActor in
            defer { deadline.cancel() }
            do {
                try await controller.receive(data)
                call.finish(0)
            } catch let failure as KelpieUOASession.Failure {
                call.finish(Int32(failure.status))
            } catch is NessieKelpieGrant.Failure {
                call.finish(400)
            } catch is KelpieBrowserProfile.Failure {
                call.finish(409)
            } catch {
                call.finish(503)
            }
        }
    }
}

@_cdecl("nessie_kelpie_retire")
public func nessieKelpieRetire() {
    guard Thread.isMainThread else { return }
    MainActor.assumeIsolated {
        NessieKelpieDesktop.controller?.retire()
        NessieKelpieDesktop.controller = nil
    }
}
#endif
