import CryptoKit
import Foundation

struct LegalEvidence {
  let filename: String
  let statement: ChatValue
  let source: ChatValue

  static func read(_ session: FinanceSession, document: NumberedDocument, ticket: String, file: ChatValue,
                   signed: Bool) async throws -> Self {
    let metadata = try await session.evidenceMetadata(ticket: ticket, file: file)
    guard metadata["mime"].text == "application/json", let size = Int(metadata["sizeBytes"].text),
      (2...32768).contains(size) else { throw DraftStateError("invalid") }
    let path = "/api/v1/finance/drafts/evidence/ticket/" + ticket + "/files/" + file.id
    let bytes = try await session.api.bytes(path)
    let statement = try parse(bytes)
    guard session.active, bytes.count == size, document.accepts(statement, signed: signed)
    else { throw DraftStateError("mismatch") }
    let source = ChatValue.object(["attachmentId": .string(file.id),
                                   "source": .reference(["kind": "ticket", "id": ticket]),
                                   "sha256": .string(hash(bytes))])
    return Self(filename: file["filename"].text, statement: statement, source: source)
  }

  static func original(_ session: FinanceSession, source: ChatValue) async throws -> Data {
    let ticket = source["source"].id
    let id = source["attachmentId"].text
    guard source["source"]["kind"].text == "ticket", UUID(uuidString: ticket) != nil, UUID(uuidString: id) != nil
    else { throw URLError(.badURL) }
    let bytes = try await session.api.bytes("/api/v1/finance/drafts/evidence/ticket/" + ticket + "/files/" + id)
    guard session.active, hash(bytes) == source["sha256"].text else { throw DraftStateError("mismatch") }
    _ = try parse(bytes)
    return bytes
  }

  private static func hash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  private static func parse(_ bytes: Data) throws -> ChatValue {
    guard (2...32768).contains(bytes.count), String(data: bytes, encoding: .utf8) != nil
    else { throw DraftStateError("invalid") }
    let value = try JSONDecoder().decode(ChatValue.self, from: bytes)
    let keys = Set(value.documentFields.keys)
    let kind = value["kind"].text
    switch kind {
    case "availability":
      let methods = ["existing_transmission": "transmitted", "recipient_availability": "recipient_available",
                     "reasonable_recipient_effort": "effort_recorded", "planned": "planned",
                     "preparation": "prepared", "issuer_download": "downloaded"]
      let method = value["method"].text
      let planned = method == "planned"
      let time = value[planned ? "plannedFor" : "occurredAt"].text
      guard keys == ["kind", "target", "artifact", "attemptId", "recipient", "method", "outcome",
                     "occurredAt", "plannedFor", "observation"],
        let success = methods[method], [success, "failed", "unknown"].contains(value["outcome"].text),
        UUID(uuidString: value["attemptId"].text) != nil, (1...2000).contains(value["observation"].text.utf16.count),
        (1...500).contains(value["recipient"]["destination"].text.utf16.count),
        value[planned ? "occurredAt" : "plannedFor"] == .null, time.hasSuffix("Z"), workDate(time) != nil
      else { throw DraftStateError("invalid") }
    case "responsibility":
      guard keys == ["kind", "target", "referenceId", "role", "subject", "signature", "declaration", "statement"],
        ["transaction_responsible", "accounting_entry_responsible"].contains(value["role"].text),
        (1...2000).contains(value["statement"].text.utf16.count), value["declaration"].text == "accepted",
        value["signature"].text == "authenticated_application_record" else { throw DraftStateError("invalid") }
    case "retention":
      guard workDate(value["occurredAt"].text) != nil, !value["explanation"].text.isEmpty
      else { throw DraftStateError("invalid") }
    default: throw DraftStateError("invalid")
    }
    return value
  }
}

extension NumberedDocument {
  var missingRoles: [String] {
    let roles = state["responsibilities"]
    var result = [String]()
    if roles["transactionRecordId"] == .null { result.append("transaction_responsible") }
    if roles["accountingRecordId"] == .null { result.append("accounting_entry_responsible") }
    return result
  }

  func template(_ file: ChatValue) -> ChatValue {
    .object([
      "kind": .string("availability"), "target": target, "artifact": Self.reference(file),
      "attemptId": .string(UUID().uuidString.lowercased()),
      "recipient": .object(["economicDebtorHash": detail["economicDebtorHash"], "destination": .string("")]),
      "method": .string(""), "outcome": .string(""), "occurredAt": .null, "plannedFor": .null,
      "observation": .string("")
    ])
  }

  func declaration(_ role: String, text: String) -> ChatValue {
    .object([
      "kind": .string("responsibility"), "target": target, "referenceId": detail["responsibilityReference"],
      "subject": detail["responsibleSubject"], "role": .string(role),
      "signature": .string("authenticated_application_record"), "declaration": .string("accepted"),
      "statement": .string(text)
    ])
  }

  func record(_ file: LegalEvidence, session: FinanceSession, current: () -> Bool) async throws {
    let statement = file.statement
    guard accepts(statement) else { throw DraftStateError("mismatch") }
    let previous = statement["kind"].text == "availability" ? latest(statement) : .null
    if previous != .null {
      let last = previous["statement"]
      guard statement != last, ["failed", "unknown"].contains(last["outcome"].text),
        ["method", "artifact", "recipient"].allSatisfy({ statement[$0] == last[$0] })
      else { throw DraftStateError("mismatch") }
    }
    let intent = ChatValue.object([
      "contractVersion": .number(1), "ledgerId": .string(ledger), "statement": statement, "evidence": file.source,
      "expectedAttemptRevision": previous == .null ? .number(0) : previous["revision"]
    ])
    try await commit(session, action: kind + "." + statement["kind"].text + ".record",
                     intent: intent, final: false, current: current)
  }
}
