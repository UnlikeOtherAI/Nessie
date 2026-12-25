import Foundation

func disputeCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  documentCopy("disputes." + key, fields)
}

struct DisputeHistory {
  let coverage: ChatValue
  let total: ChatValue
  let rows: [DisputeEntry]
  var today: String { String(coverage["effectiveThrough"].text.prefix(10)) }
}

struct DisputeEntry: Identifiable {
  let dispute: ChatValue
  let resolution: ChatValue
  let amount: Decimal
  var id: String { dispute.id }
}

struct DisputePart {
  let label: String
  let spec: ChatValue
  let maximum: Decimal
}

struct InvoiceDisputes {
  let read: IssuedRead
  let invoice: ChatValue
  let firstDay: String
  private var path: String { "/api/v1/finance/native/invoices/" + invoice.id + "/disputes" }
  private var scope: FinanceTeamRead { FinanceTeamRead(session: read.session) }
  var currency: String { invoice["calculation"]["currency"].text }

  func history() async throws -> DisputeHistory {
    let ledger = read.books.ledger
    let data = try await scope.read(financePath(path, ["ledgerId": ledger]), nil)
    let point = data["coverage"]
    guard scope.selected(point), point["ledgerId"].text == ledger, point["protocol"].text == "native-disputes-v1",
      point["state"].text == "complete", point["scope"].text == "recorded_native_only",
      point["origin"].text == "native_ledger_genesis", point["externalDisputes"].text == "not_assessed",
      point["unrecordedDisputes"].text == "not_assessed", point["commitment"].text.count == 64,
      FinanceCommitment.sequence(point["throughSequence"].text),
      point["effectiveThrough"] == point["knownThrough"], workDate(point["knownThrough"].text) != nil,
      data["invoiceIds"].items == [invoice["id"]], data["invoices"].items.count == 1,
      let state = data["invoices"].items.first, state["invoiceId"].text == invoice.id,
      state["invoiceEvidenceHash"] == invoice["evidenceHash"],
      case .array(let history) = data["history"], history.count <= 512,
      case .array(let active) = state["activeDisputeIds"] else { throw DraftStateError("history") }
    let rows = try history.map { try entry($0, point: point) }
    let open = rows.filter { $0.resolution == .null }
    let total = state["disputedGross"]
    guard Set(rows.map(\.id)).count == rows.count, open.count == active.count,
      Set(open.map(\.id)) == Set(active.map(\.text)),
      try scope.amount(total, currency) == open.reduce(Decimal.zero, { $0 + $1.amount })
    else { throw DraftStateError("history") }
    return DisputeHistory(coverage: point, total: total, rows: Array(rows.reversed()))
  }

  private func valid(_ item: ChatValue, _ event: ChatValue, _ kind: String, point: ChatValue) -> Bool {
    UUID(uuidString: item.id) != nil && item["ledgerId"].text == read.books.ledger
      && item["invoiceId"].text == invoice.id && item["invoiceEvidenceHash"] == invoice["evidenceHash"]
      && item["evidence"]["kind"].text == "human_recorded_statement" && !item["evidence"]["reference"].text.isEmpty
      && !item["reason"].text.isEmpty && LedgerAddress.day(item["effectiveDate"].text)
      && item["operationId"] == event["operationId"] && UUID(uuidString: event["operationId"].text) != nil
      && event["kind"].text == "dispute." + kind && financeRecorded(event, point: point)
  }

  private func entry(_ row: ChatValue, point: ChatValue) throws -> DisputeEntry {
    let dispute = row["dispute"]
    let resolution = row["resolution"]["value"]
    guard valid(dispute, row["recorded"]["event"], "record", point: point),
      dispute["currency"].text == currency, case .array(let parts) = dispute["components"],
      (1...1000).contains(parts.count),
      row.documentFields["resolution"] == .null || (resolution["disputeId"].text == dispute.id
        && valid(resolution, row["resolution"]["event"], "resolve", point: point))
    else { throw DraftStateError("history") }
    let amount = try parts.reduce(Decimal.zero) { sum, part in
      let amount = try scope.amount(part["money"], currency)
      guard amount > 0 else { throw DraftStateError("history") }
      return sum + amount
    }
    return DisputeEntry(dispute: dispute, resolution: resolution, amount: amount)
  }

  func parts() -> [DisputePart] {
    var result = [DisputePart]()
    for (position, row) in invoice["calculation"]["lines"].items.enumerated() {
      let line = invoice["content"]["lines"].items.first { $0["lineId"] == row["lineId"] } ?? .null
      let rates = line.atField("tax.value.components").items
      let net = ChatValue.object(["amount": row["netAmount"]])
      for component in [net] + row["taxComponents"].items {
        let id = component["componentId"].text
        let rate = rates.first { $0["componentId"].text == id }?["ratePercent"].text ?? ""
        let money = ChatValue.reference(["currency": currency, "amount": component["amount"].text])
        guard let maximum = try? scope.amount(money, currency), maximum > 0 else { continue }
        let spec = ChatValue.reference(["kind": id.isEmpty ? "net" : "tax", "lineId": row["lineId"].text,
                                        "componentId": id]).settingField("money", money)
        let name = line["description"]["value"].text
        let tax = rate.isEmpty ? "taxPartWithoutRate" : "taxPart"
        let label = disputeCopy(id.isEmpty ? "netPart" : tax, ["line": name.isEmpty ? String(position + 1) : name,
          "rate": rate, "amount": financeAmount(money)])
        result.append(DisputePart(label: label, spec: spec, maximum: maximum))
      }
    }
    return result
  }

  func submit(_ command: ChatValue, current: () -> Bool) async throws {
    let resolving = command["resolutionId"] != .null
    let kind = resolving ? "resolve" : "record"
    guard let fields = command.documentJSON as? [String: Any], current() else { throw DraftStateError("invalid") }
    let receipt = try await scope.read(path + "/" + kind, fields)["receipt"]
    guard current(), receipt["resultId"] == command[resolving ? "resolutionId" : "disputeId"],
      try FinanceCommitment.matches(receipt, action: "dispute." + kind, command: command)
    else { throw DraftStateError("unconfirmed") }
  }

  static func failure(_ error: Error) -> String {
    switch (error as? ChatFailure)?.code {
    case "FINANCE_NATIVE_DISPUTE_STALE_PREFIX", "FINANCE_NATIVE_DISPUTE_ALREADY_RESOLVED": return "changed"
    case "FINANCE_NATIVE_DISPUTE_CAPACITY_EXCEEDED": return "capacity"
    case "FINANCE_NATIVE_DISPUTE_PARTITION_CONFLICT": return "allocationConflict"
    case "FINANCE_NATIVE_DISPUTE_INVALID_DATE": return "invalidDate"
    default: return "unconfirmed"
    }
  }
}

struct DisputeInput: Equatable {
  var date: String
  var reason = ""
  var reference = ""
  var amounts = [Int: String]()

  func request(_ owner: InvoiceDisputes, history: DisputeHistory, target: ChatValue,
               parts: [DisputePart]) -> ChatValue? {
    let reason = reason.trimmingCharacters(in: .whitespacesAndNewlines)
    let source = reference.trimmingCharacters(in: .whitespacesAndNewlines)
    let minDay = target == .null ? owner.firstDay : target["effectiveDate"].text
    guard LedgerAddress.day(date), date >= minDay, date <= history.today,
      (1...500).contains(reason.utf16.count), (1...500).contains(source.utf16.count) else { return nil }
    let id = UUID().uuidString.lowercased()
    let evidence = ChatValue.reference(["kind": "human_recorded_statement", "reference": source])
    let base = ChatValue.reference([
      "key": UUID().uuidString.lowercased(), "ledgerId": owner.read.books.ledger, "invoiceId": owner.invoice.id,
      "invoiceEvidenceHash": owner.invoice["evidenceHash"].text, "effectiveDate": date, "reason": reason,
      "expectedThroughSequence": history.coverage["throughSequence"].text, "disputeId": target == .null ? id : target.id
    ]).settingField("contractVersion", .number(1)).settingField("evidence", evidence)
    if target != .null { return base.settingField("resolutionId", .string(id)) }
    guard let scale = financeScales[owner.currency] else { return nil }
    var selected = [ChatValue]()
    for (index, part) in parts.enumerated() {
      let raw = (amounts[index] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if raw.isEmpty { continue }
      guard let amount = financeDecimal(raw, scale: scale), let value = Decimal(string: amount),
        value > 0, value <= part.maximum else { return nil }
      selected.append(part.spec.settingField("money.amount", .string(amount)))
    }
    guard (1...1000).contains(selected.count) else { return nil }
    return base.settingField("components", .array(selected))
  }
}
