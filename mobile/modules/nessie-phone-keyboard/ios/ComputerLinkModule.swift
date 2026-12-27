#if canImport(ExpoModulesCore)
import ExpoModulesCore

public class ComputerLinkModule: Module {
    private let link = ComputerLink()

    public func definition() -> ModuleDefinition {
        Name("NessieComputerLink")
        AsyncFunction("discover") { (milliseconds: Int) async -> [String: Any] in
            await self.link.discover(seconds: Double(min(max(milliseconds, 500), 15_000)) / 1000)
        }
        AsyncFunction("probe") { (host: String, port: Int) async -> String? in
            await self.link.probe(host: host, port: port)
        }
        AsyncFunction("pair") { (host: String, port: Int, id: String, fingerprint: String, code: String) async
            -> [String: Any] in
            await self.link.pair(host: host, port: port, id: id, fingerprint: fingerprint, code: code)
        }
        AsyncFunction("paired") { () async -> [String: Any]? in
            await self.link.paired()
        }
        AsyncFunction("connect") { () async -> [String: Any] in
            await self.link.connect()
        }
        AsyncFunction("type") { (text: String) async -> String in
            await self.link.type(text)
        }
        AsyncFunction("key") { (key: String) async -> String in
            await self.link.key(key)
        }
        AsyncFunction("forget") { () async in
            await self.link.forget()
        }
    }
}
#endif
