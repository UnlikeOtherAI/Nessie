import Foundation

/// The source and destination come from the same complete ledger snapshot. They are never editable fields.
struct PaymentOrder {
  let book: SettlementBook
  let action: PaymentOperation
  var source: PaymentSource?
  var data: ChatValue = .null
  var invoice: ChatValue = .null
  var balance: ChatValue = .null
  var allocation: ChatValue = .null

  var key: String {
    ["form", book.ledger, action.rawValue, source?.kind ?? "", source?.id ?? "", invoice.id, allocation.id]
      .joined(separator: "/")
  }
  var sequence: String { data["coverage"]["point"]["throughSequence"].text }
  var currency: String { data["capacity"]["available"]["currency"].text }
  var slot: FinanceSlot {
    FinanceDeviceStore.slot(api: book.session.api, sessionID: book.session.sessionID, key: key)
  }

  private func text(_ raw: String) throws -> ChatValue {
    let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...500).contains(value.utf16.count) else { throw DraftStateError("invalid") }
    return .string(value)
  }

  private func money(_ raw: String, _ code: String, allowZero: Bool = false) throws -> ChatValue {
    guard let scale = financeScales[code], let value = financeDecimal(raw, scale: scale),
      let amount = Decimal(string: value), allowZero || amount > 0 else { throw DraftStateError("invalid") }
    return .reference(["currency": code, "amount": value])
  }

  private func evidence(_ input: ChatValue) throws -> ChatValue {
    let statement = try text(input["statement"].text)
    return try FinanceCommitment.observation(team: book.session.api.teamID, reference: statement.text)
  }

  private func receipt(_ input: ChatValue) async throws -> ChatValue {
    let debtor = input["debtor"]["reference"]
    let payer = input["payer"]["reference"]
    guard book.client(debtor) != nil, payer == .null || book.client(payer) != nil else {
      throw DraftStateError("invalid")
    }
    let record = ChatValue.object([
      "issuer": book.issuer, "debtor": debtor, "receivedDate": input["date"],
      "payer": .object(["description": try text(input["payerDescription"].text), "reference": payer]),
      "money": try money(input["amount"].text, input["currency"].text), "evidence": try evidence(input)
    ])
    let command = base(record)
    guard let body = command.documentJSON as? [String: Any] else { throw DraftStateError("invalid") }
    let review = try await book.scope.read("/api/v1/finance/native/settlements/review", body)
    guard review["debtor"]["reference"] == debtor, review["payer"]["reference"] == payer,
      (payer == .null) == (review["payer"] == .null), review.documentFields["attachment"] == .null
    else { throw DraftStateError("reviewUnavailable") }
    return command.settingField("reviewed", review)
  }

  private func base(_ value: ChatValue) -> ChatValue {
    value.settingField("contractVersion", .number(1)).settingField("ledgerId", .string(book.ledger))
      .settingField("key", .string(UUID().uuidString.lowercased()))
      .settingField(action.result, .string(UUID().uuidString.lowercased()))
  }

  private func application(_ input: ChatValue, source: PaymentSource) throws -> ChatValue {
    let date = input["date"]
    let start = base(.object(["expectedThroughSequence": .string(sequence)]))
    if action == .reverse {
      guard allocation["source"] == .reference(source.reference), !allocation.id.isEmpty else {
        throw DraftStateError("source")
      }
      return start.settingField("allocationId", .string(allocation.id)).settingField("effectiveDate", date)
        .settingField("reason", try text(input["reason"].text))
    }
    let amount = try money(input["amount"].text, currency)
    let value = try book.scope.amount(amount, currency)
    guard try value <= book.scope.amount(data["capacity"]["available"], currency)
    else { throw DraftStateError("invalid") }
    let command = start.settingField("source", .reference(source.reference)).settingField("money", amount)
    if action == .refund {
      return command.settingField("refundedDate", date).settingField("evidence", try evidence(input))
    }
    let raw = input["disputedAmount"].text
    let disputed = raw.isEmpty ? ChatValue.null : try money(raw, currency, allowZero: true)
    guard invoice.id == balance["invoiceId"].text, balance["throughSequence"].text == sequence,
      try value <= book.scope.amount(balance["outstanding"], currency),
      try disputed == .null || book.scope.amount(disputed, currency) <= value
    else { throw DraftStateError("invalid") }
    return command.settingField("invoiceId", .string(invoice.id)).settingField("effectiveDate", date)
      .settingField("disputedAmount", disputed)
  }

  /// An approver reads which invoice a reversal reopens by its number.
  private func reversedInvoice() async throws -> String {
    let id = allocation["invoiceId"].text
    guard UUID(uuidString: id) != nil else { throw DraftStateError("source") }
    let path = financePath("/api/v1/finance/native/invoices/" + id + "/balance",
                           book.scope.snapshot(data["coverage"]["point"]))
    let document = try await book.scope.read(path, nil)["document"]["value"]
    guard document.id == id, !document["number"].text.isEmpty else { throw DraftStateError("source") }
    return document["number"].text
  }

  func review(_ input: ChatValue) async throws -> PaymentIntent {
    guard book.allows(action.rawValue), LedgerAddress.day(input["date"].text)
    else { throw DraftStateError("invalid") }
    let command: ChatValue
    var words = input
    if action == .record {
      command = try await receipt(input)
    } else if let source {
      command = try application(input, source: source)
      let record = data["record"]["value"]
      let label = source.credit == .null ? record["evidence"]["reference"] : record["number"]
      words = words.settingField("source", label).settingField("debtor.reference", record["economicDebtor"])
        .settingField("invoice", invoice["number"]).settingField("invoiceId", allocation["invoiceId"])
        .settingField("allocated", allocation["money"])
      if action == .reverse {
        words = words.settingField("invoice", .string(try await reversedInvoice()))
          .settingField("allocationDate", allocation["effectiveDate"])
      }
    } else { throw DraftStateError("source") }
    return PaymentIntent(action: action, command: command, review: words)
  }
}
