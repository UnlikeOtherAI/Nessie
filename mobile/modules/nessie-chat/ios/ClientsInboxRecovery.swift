import CryptoKit
import SwiftUI

/// Keep only an unsettled request. The app replays it exclusively when its author asks to check delivery.
struct InboxSendReceipt {
  private let file: URL
  private let user: String
  init(_ api: ChatAPI, lane: String, id: String) throws {
    let scope = api.drafts.scope
    let identity = [api.endpoint.absoluteString, scope.organization, api.teamID, api.userID, lane, id]
    let hash = SHA256.hash(data: try JSONEncoder().encode(identity)).map { String(format: "%02x", $0) }.joined()
    user = api.userID
    file = PersonStore.item(hash, on: .inbox, user: user)
  }

  func save(_ body: [String: Any], lane: String, messageID: String = "", conversationID: String = "", files: [ChatDraftFile] = []) throws {
    let envelope: [String: Any] = ["request": body, "lane": lane, "messageId": messageID, "conversationId": conversationID,
      "files": files.map { ["id": $0.id, "filename": $0.filename] }]
    try PersonStore.open(file.deletingLastPathComponent(), user: user)
    try JSONSerialization.data(withJSONObject: envelope).write(to: file, options: [.atomic, .completeFileProtection])
  }
  func read() throws -> (body: [String: Any], lane: String, message: String, conversation: String, files: [ChatDraftFile])? {
    let bytes: Data
    do { bytes = try Data(contentsOf: file) }
    catch let error as CocoaError where error.code == .fileReadNoSuchFile { return nil }
    guard let record = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
      let request = record["request"] as? [String: Any], let lane = record["lane"] as? String,
      let key = (request["idempotencyKey"] ?? request["clientMessageId"] ?? request["requestId"]) as? String, UUID(uuidString: key) != nil
    else { throw CocoaError(.fileReadCorruptFile) }
    let files = try JSONDecoder().decode([ChatDraftFile].self, from: JSONSerialization.data(withJSONObject: record["files"] ?? []))
    return (request, lane, record["messageId"] as? String ?? "", record["conversationId"] as? String ?? "", files)
  }
  func clear() throws {
    do { try FileManager.default.removeItem(at: file) }
    catch let error as CocoaError where error.code == .fileNoSuchFile { }
  }
}

struct ClientsInboxFunding: View {
  let api: ChatAPI
  let unconfirmed: Bool
  @State private var capability = ChatValue.null
  @State private var busy = false
  @State private var delivered = false
  @State private var error = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if unconfirmed || capability["canManageBilling"].yes {
        Link(inboxText("billing.recovery.contactSupport"), destination: URL(string: "mailto:support@nessie.works")!)
      } else if capability != .null {
        Text(inboxText(delivered ? "billing.credits.fundingRequestDelivered" : "billing.recovery.smsMemberNext"))
        if !delivered {
          Button(inboxText("billing.credits.askForCredits")) {
            Task {
              guard !busy else { return }
              busy = true
              defer { busy = false }
              do {
                let result = try await api.get("/api/v1/billing-platform/billing/credits/funding-request", "POST", [:])
                delivered = result["delivered"].yes
                error = delivered ? "" : inboxText("billing.credits.fundingRequestNotDelivered")
              } catch { self.error = inboxReason(error) }
            }
          }.disabled(busy)
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red); Button(inboxText("tickets.retry")) { Task { await load() } } }
    }.task { await load() }
  }
  private func load() async {
    guard !unconfirmed else { return }
    do { capability = try await api.get("/api/v1/billing-platform/billing/capability"); error = "" }
    catch { self.error = inboxReason(error) }
  }
}
