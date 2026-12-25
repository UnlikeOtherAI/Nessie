import Foundation

enum JournalMode { case submit, check, retry }

let preparationRefusals: Set<String> = [
    "FINANCE_NATIVE_INVALID_REQUEST", "FINANCE_NATIVE_STALE_ISSUER",
    "FINANCE_NATIVE_STALE_DRAFT", "FINANCE_NATIVE_STALE_CORRECTION",
    "FINANCE_NATIVE_ISSUER_MISMATCH", "FINANCE_NATIVE_SERIES_CONFLICT",
    "FINANCE_NATIVE_UNSUPPORTED_NUMBERING", "FINANCE_NATIVE_INCOMPLETE_ISSUER_PROFILE",
    "FINANCE_NATIVE_RULES_REFUSED", "FINANCE_NATIVE_ISSUE_SOURCE_CHANGED",
    "FINANCE_NATIVE_ISSUE_DRAFT_ALREADY_ISSUED"
]

struct FinanceJournal {
  let session: FinanceSession
  let ledger: String
  let target: String
  let action: String
  var sharedActions = [String: String]()

  // Initial issuer setup allocates the ledger. A concurrent setup can change which ledger
  // discovery returns. Recovery must still find the original attempt by business.
  var ledgerField: String?
  private func ledgerID(_ state: ChatValue) -> String {
    ledgerField.map { state[$0].text } ?? ledger
  }

  private var slot: FinanceSlot {
    FinanceDeviceStore.slot(api: session.api, sessionID: session.sessionID,
                            key: "operation/" + (ledgerField == nil ? ledger : "setup") + "/" + action + "/" + target)
  }

  // Related actions may share a single outstanding slot. A result must name the exact requested object.
  private func operation(_ attempt: ChatValue) throws -> String {
    if sharedActions.isEmpty { return action }
    let name = attempt["operation"].text
    guard let field = sharedActions[name], UUID(uuidString: attempt["command"].atField(field).text) != nil,
      attempt["receipt"] == .null || attempt["receipt"]["resultId"] == attempt["command"].atField(field)
    else { throw DraftStateError("mismatch") }
    return name
  }

  func read() async throws -> ChatValue {
    guard session.active, !session.sessionID.isEmpty else { throw DraftStateError("storage") }
    guard let bytes = try await FinanceDeviceStore.operations.read(slot) else { return .null }
    let value = try JSONDecoder().decode(ChatValue.self, from: bytes)
    let ledger = ledgerID(value)
    guard UUID(uuidString: ledger) != nil, value["target"].text == target,
      value["ledger"].text == ledger, value["action"].text == action
    else { throw DraftStateError("corrupt") }
    let attempt = value["attempt"]
    if attempt != .null {
      let action = try operation(attempt)
      let command = attempt["command"]
      guard UUID(uuidString: command["key"].text) != nil, command["ledgerId"].text == ledger,
        command["contractVersion"] == .number(1),
        try FinanceCommitment.hash(action, command: command) == attempt["hash"].text,
        try attempt["receipt"] == .null
          || FinanceCommitment.matches(attempt["receipt"], action: action, command: command)
      else { throw DraftStateError("mismatch") }
    }
    return value
  }

  func save(_ value: ChatValue, replacing expected: ChatValue) async throws -> ChatValue {
    guard session.active, !session.sessionID.isEmpty else { throw DraftStateError("storage") }
    let data = value.settingField("ledger", .string(ledgerID(value))).settingField("target", .string(target))
      .settingField("action", .string(action))
    let bytes = try data.documentData()
    let previous = expected == .null ? nil : try expected.documentData()
    try await FinanceDeviceStore.operations.replace(slot, expected: previous, bytes: bytes)
    return data
  }

  func stage(_ command: ChatValue, review: ChatValue, previous: ChatValue,
             name: String? = nil) async throws -> ChatValue {
    guard previous["attempt"] == .null, command["ledgerId"].text == ledgerID(previous),
      UUID(uuidString: command["key"].text) != nil else { throw DraftStateError("mismatch") }
    let entry = ChatValue.object(["command": command, "review": review])
      .settingField("operation", name.map(ChatValue.string))
    let hash = try FinanceCommitment.hash(operation(entry), command: command)
    let attempt = entry.settingField("hash", .string(hash))
    return try await save(previous.settingField("attempt", attempt), replacing: previous)
  }

  /// A retry must use the retained command. Never submit a newly constructed body for a pending key.
  func finish(_ pending: ChatValue, endpoint: String, method: String = "POST", mode: JournalMode,
              current: () -> Bool) async throws -> ChatValue {
    let stored = try await read()
    let original = stored["attempt"]
    let action = try operation(original)
    let command = original["command"]
    guard current(), original != .null, stored == pending else { throw DraftStateError("mismatch") }
    let prefix = "/api/v1/finance/native/"
    var receipt = ChatValue.null
    if mode != .submit {
      let query = ["ledgerId": command["ledgerId"].text, "action": action]
      let path = financePath(prefix + "operations/" + command["key"].text, query)
      let result = try await session.api.get(path)
      guard current(), result["customerAvailability"].text == "not_asserted",
        let recovered = result.documentFields["receipt"] else { throw DraftStateError("pending") }
      receipt = recovered
    }
    if receipt == .null {
      guard original["receipt"] == .null else { throw DraftStateError("mismatch") }
      guard mode != .check else { throw DraftStateError("retryReady") }
      let verified = try await read()
      guard verified == pending, current(), let fields = command.documentJSON as? [String: Any]
      else { throw DraftStateError("mismatch") }
      let response = try await session.api.get(prefix + endpoint, method, fields)
      receipt = response["receipt"]
    }
    guard current(), try FinanceCommitment.matches(receipt, action: action, command: command)
    else { throw DraftStateError("mismatch") }
    let updated = pending.settingField("attempt.receipt", receipt)
    _ = try operation(updated["attempt"])
    return try await save(updated, replacing: pending)
  }
}
