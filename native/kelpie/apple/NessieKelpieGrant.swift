import Foundation

/// A short-lived UOA grant. This value must stay in native process memory.
struct NessieKelpieGrant: Decodable {
    let issuer: String
    let subject: String
    let session: String
    let accessToken: String
    let expiresAt: Double
    let resource: String

    static let issuer = "https://authentication.unlikeotherai.com"
    static let resource = "https://api.nessie.works/api/kelpie/connect"

    static func decode(_ data: Data, now: Date = Date()) throws -> Self {
        let keys: Set<String> = ["issuer", "subject", "session", "accessToken", "expiresAt", "resource"]
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              Set(object.keys) == keys else { throw Failure.invalidGrant }
        let value = try JSONDecoder().decode(Self.self, from: data)
        let remaining = value.expiresAt / 1_000 - now.timeIntervalSince1970
        guard value.issuer == issuer, value.resource == resource,
              !value.subject.isEmpty, value.subject.utf8.count <= 256,
              value.session.utf8.count == 64,
              value.session.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              !value.accessToken.isEmpty, value.accessToken.utf8.count <= 16_384,
              remaining > 0, remaining <= 125 else { throw Failure.invalidGrant }
        return value
    }

    enum Failure: Error { case invalidGrant }
}
