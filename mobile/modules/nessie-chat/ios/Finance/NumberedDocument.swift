import Foundation

struct NumberedDocument {
  let detail: ChatValue
  var command: ChatValue { detail["preparedCommand"] }
  var target: ChatValue { detail["preparation"]["target"] }
  var state: ChatValue { detail["state"] }
  var ledger: String { command["ledgerId"].text }
  var kind: String { target["documentKind"].text }
  var id: String { target["documentId"].text }
  var issued: Bool { state["lifecycle"].text == "issued" }
  var number: String { detail["number"].text }
  var records: [ChatValue] { state["records"].items }
  var files: [ChatValue] { detail["artifacts"].items.filter { $0["format"].text == "pdf" } }
  var currentPDFs: [ChatValue] { files.filter { $0["renderVersion"].text == FinanceArtifact.renderVersion } }

  static func read(_ session: FinanceSession, ledger: String, kind: String, id: String) async throws -> Self {
    let query = ["ledgerId": ledger, "kind": kind]
    let path = financePath("/api/v1/finance/native/preparations/" + id, query)
    let data = try await session.api.get(path)
    let document = Self(detail: data)
    let state = document.state
    let command = document.command
    let reference = data["preparation"]
    let expected = try FinanceCommitment.hash(kind + ".prepare", command: command)
    let states = ["issued", "prepared", "availability_outcome_unknown", "recorded_issue_awaiting_finalization"]
    guard session.active, document.id == id, document.kind == kind, document.ledger == ledger,
      FinanceTeamRead(session: session).selected(command["issuer"]),
      document.target["kind"].text == "document", document.target["version"] == .number(1),
      UUID(uuidString: command[kind == "invoice" ? "draftId" : "originalInvoiceId"].text) != nil,
      document.target == state["target"], state["preparationOperationId"] == reference["operationId"],
      UUID(uuidString: reference["operationId"].text) != nil, reference["inputHash"].text == expected,
      states.contains(state["lifecycle"].text), LedgerAddress.day(data["issueDate"].text), !document.number.isEmpty,
      state["legalSequence"].text == "0" || FinanceCommitment.sequence(state["legalSequence"].text),
      case .array(let files) = data["artifacts"], files.allSatisfy({ FinanceArtifact.valid($0, document: id) }),
      Set(files.map { $0["artifactId"].text }).count == files.count, case .array = state["records"],
      case .array = state["preparationRecords"], Set(document.records.map(\.id)).count == document.records.count
    else { throw URLError(.badServerResponse) }
    return document
  }

  static func reference(_ artifact: ChatValue) -> ChatValue {
    .object(["id": artifact["artifactId"], "version": artifact["documentVersion"], "sha256": artifact["sha256"]])
  }

  func accepts(_ statement: ChatValue, signed: Bool = false) -> Bool {
    guard statement["target"] == target else { return false }
    if statement["kind"].text == "responsibility" {
      return (!issued || signed) && detail["issuingCountryCode"].text == "CZ"
        && statement["referenceId"] == detail["responsibilityReference"] && detail["responsibilityReference"] != .null
        && statement["subject"] == detail["responsibleSubject"]
    }
    let methods = ["existing_transmission", "recipient_availability", "reasonable_recipient_effort", "planned"]
    return !issued && statement["kind"].text == "availability" && methods.contains(statement["method"].text)
      && statement["recipient"]["economicDebtorHash"] == detail["economicDebtorHash"]
      && currentPDFs.contains { Self.reference($0) == statement["artifact"] }
  }

  func latest(_ statement: ChatValue) -> ChatValue {
    records.filter {
      $0["statement"]["kind"].text == "availability" && $0["statement"]["attemptId"] == statement["attemptId"]
    }.max { $0["revision"].count < $1["revision"].count } ?? .null
  }

  func candidate(_ row: ChatValue) -> ChatValue? {
    let statement = row["statement"]
    guard !issued, statement["kind"].text == "availability", accepts(statement),
      latest(statement).id == row.id, UUID(uuidString: row.id) != nil,
      ["transmitted", "recipient_available"].contains(statement["outcome"].text),
      String(statement["occurredAt"].text.prefix(10)) == detail["issueDate"].text else { return nil }
    let roles = state["responsibilities"]
    let ids = detail["issuingCountryCode"].text == "CZ"
      ? [roles["transactionRecordId"], roles["accountingRecordId"]] : []
    guard ids.allSatisfy({ UUID(uuidString: $0.text) != nil }) else { return nil }
    return .object([
      "artifact": statement["artifact"], "availabilityRecordIds": .array([row["id"]]),
      "responsibilityRecordIds": .array(ids), "contractVersion": .number(1), "ledgerId": .string(ledger),
      "documentKind": .string(kind), "preparation": detail["preparation"], "preparedCommand": command,
      "expectedLegalSequence": state["legalSequence"]
    ])
  }

  func commit(_ session: FinanceSession, action: String, intent: ChatValue, final: Bool,
              current: () -> Bool) async throws {
    let input = ChatValue.object(["subject": detail["responsibleSubject"], "intent": intent])
    let digest = Array(try FinanceCommitment.hash(action, command: input))
    let key = String(digest[0..<8]) + "-" + String(digest[8..<12]) + "-4" + String(digest[13..<16])
      + "-8" + String(digest[17..<20]) + "-" + String(digest[20..<32])
    let request = intent.settingField("key", .string(key))
    let path = "/api/v1/finance/native/legal/" + (final ? "finalize" : "records")
    guard current(), let body = request.documentJSON as? [String: Any] else { throw CancellationError() }
    let receipt = try await session.api.get(path, "POST", body)["receipt"]
    guard current(), !final || receipt["resultId"].text == id,
      try FinanceCommitment.matches(receipt, action: action, command: request)
    else { throw DraftStateError("mismatch") }
  }
}
