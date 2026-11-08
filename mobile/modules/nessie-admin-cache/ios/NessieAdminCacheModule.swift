import ExpoModulesCore
import Foundation

public final class NessieAdminCacheModule: Module {
    public func definition() -> ModuleDefinition {
        Name("NessieAdminCache")
        Function("bootstrap") { () throws -> String in
            let owner = Bundle(for: NessieAdminCacheModule.self)
            guard let bundleURL = Bundle.main.url(forResource: "NessieAdminDocument", withExtension: "bundle")
                    ?? owner.url(forResource: "NessieAdminDocument", withExtension: "bundle"),
                  let bundle = Bundle(url: bundleURL),
                  let url = bundle.url(forResource: "bootstrap", withExtension: "json"),
                  let data = try? Data(contentsOf: url),
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: String],
                  let script = payload["script"], let policy = payload["policy"] else {
                throw NSError(domain: "NessieAdminCache", code: 1)
            }
            let nonce = UUID().uuidString.lowercased()
            let csp = policy.replacingOccurrences(of: "__NESSIE_NONCE__", with: nonce)
            let escaped = script.replacingOccurrences(of: "</script", with: "<\\/script")
            let encodedPolicy = try JSONSerialization.data(withJSONObject: csp, options: .fragmentsAllowed)
            guard let policyJSON = String(data: encodedPolicy, encoding: .utf8) else {
                throw NSError(domain: "NessieAdminCache", code: 2)
            }
            let setup = "globalThis.__nessieNativeAdminCachePolicy={nonce:'" + nonce + "',csp:" + policyJSON + "};"
            return """
            <!doctype html><html><head><meta name="nessie-native-admin-document" content="1">
            <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
            <meta http-equiv="Content-Security-Policy" content="\(csp)">
            <title>Nessie</title></head><body><script nonce="\(nonce)">\(setup)\(escaped)
            NessieAdminDocument.start();</script></body></html>
            """
        }
    }
}
