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
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let script = payload["script"] as? String, let policy = payload["policy"] as? String else {
                throw NSError(domain: "NessieAdminCache", code: 1)
            }
            let descriptor = try payload["descriptor"].map { value in
                String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
            } ?? ""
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
            NessieAdminDocument.start(\(descriptor));</script></body></html>
            """
        }
        AsyncFunction("previewBlock") { (offset: Int) throws -> String in
            guard offset >= 0,
                  let bundleURL = Bundle.main.url(forResource: "NessieAdminDocument", withExtension: "bundle"),
                  let url = Bundle(url: bundleURL)?.url(forResource: "preview", withExtension: "gz")
            else { throw NSError(domain: "NessieAdminCache", code: 2) }
            let file = try FileHandle(forReadingFrom: url)
            defer { try? file.close() }
            try file.seek(toOffset: UInt64(offset))
            return try file.read(upToCount: 4 * 1024 * 1024)?.base64EncodedString() ?? ""
        }
    }
}
