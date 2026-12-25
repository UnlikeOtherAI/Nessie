import CryptoKit
import Foundation

struct FinanceArtifact {
  static let renderVersion = "finance-native-document-v3"
  let ledger: String
  let kind: String
  let documentID: String
  let format: String
  var locale: String?
  var exact: ChatValue?

  static func valid(_ artifact: ChatValue, document: String) -> Bool {
    artifact["documentId"].text == document && artifact["documentVersion"] == .number(1)
      && UUID(uuidString: artifact["artifactId"].text) != nil
      && artifact["sha256"].text.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil
      && ["pdf", "html"].contains(artifact["format"].text)
      && (1...16_777_216).contains(artifact["byteLength"].count)
      && artifact["customerAvailability"].text == "not_asserted"
  }

  func resolve(_ session: FinanceSession) async throws -> (String, ChatValue) {
    var data = ["ledgerId": ledger, "documentId": documentID, "kind": kind, "format": format]
    let artifact: ChatValue
    if let exact {
      artifact = exact
    } else {
      if let locale { data["locale"] = locale }
      artifact = try await session.api.get("/api/v1/finance/native/artifacts/prepare", "POST", data)
    }
    guard session.active, Self.valid(artifact, document: documentID), artifact["format"].text == format
    else { throw URLError(.badServerResponse) }
    data["locale"] = nil
    data["artifactId"] = artifact["artifactId"].text
    data["disposition"] = "download"
    return (financePath("native/artifacts/download", data), artifact)
  }

  static func verify(_ url: URL, artifact: ChatValue) async throws {
    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize
    guard size == artifact["byteLength"].count else { throw URLError(.badServerResponse) }
    let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
    let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    guard artifact["sha256"].text == digest else { throw URLError(.badServerResponse) }
  }
}
