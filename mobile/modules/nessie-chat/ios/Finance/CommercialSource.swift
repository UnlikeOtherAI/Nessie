import Foundation

struct CommercialSource {
  let session: FinanceSession
  let books: FinanceBooks
  let record: ChatValue
  let credit: Bool
  var kind: String { credit ? "credit" : "invoice" }
  var action: String { kind + ".prepare" }
  var endpoint: String { kind + "s/prepare" }
  var inventory: String { "/finance/live/" + kind + "s/preparations" }
  var origin: String { inventory + (credit ? "?originalInvoiceId=" : "?draftId=") + record.id }
  var journal: FinanceJournal {
    FinanceJournal(session: session, ledger: books.ledger, target: record.id, action: action)
  }

  func load() async throws -> CommercialFacts {
    let setup = try await InvoiceSetup.read(session, books: books)
    let reference = setup.issuer["configuration"]["reference"]
    let series = setup.series.filter { $0["kind"].text == kind && $0["issuerId"] == reference["issuerId"] }
    guard setup.issuer != .null, !series.isEmpty else { throw DraftStateError("issuerRemedy") }
    let basis = try await currentBasis()
    let facts = CommercialFacts(credit: credit, issuer: setup.issuer, record: record, basis: basis, series: series)
    guard facts.capacity() != nil else { throw DraftStateError("missingCapacity") }
    return facts
  }

  private func currentBasis() async throws -> ChatValue {
    let base = "/api/v1/finance/native/"
    if credit {
      let response = try await session.api.get(base + "credits/review", "POST", [
        "ledgerId": books.ledger, "originalInvoiceId": record.id
      ])
      let original = response["originalInvoice"]
      let sequence = response["expectedCorrectionSequence"].text
      guard session.active, response["ledgerId"].text == books.ledger,
        sequence == "0" || FinanceCommitment.sequence(sequence),
        response["capacityBasis"].text == "cumulative_issued_components",
        response["customerAvailability"].text == "not_asserted", response["issueReadiness"].text == "unavailable",
        record["kind"].text == "invoice", original.id == record.id, original["number"] == record["number"],
        original["content"] == record["content"], original["calculation"] == record["calculation"],
        original["economicDebtor"] == record["economicDebtor"], original["issuer"] == record["authority"]["issuer"]
      else { throw DraftStateError("sourceRemedy") }
      return response
    }
    let path = financePath(base + "drafts/" + record.id + "/revision", ["ledgerId": books.ledger])
    let revision = try await session.api.get(path)
    guard session.active, revision["ledgerId"].text == books.ledger, revision["draftId"].text == record.id,
      revision["revision"] == record["revision"], record["deletedAt"] == .null,
      revision["draftHash"].text.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil
    else { throw DraftStateError("sourceRemedy") }
    return revision
  }

  func review(_ command: ChatValue, facts: CommercialFacts) async throws -> ChatValue {
    if credit {
      let response = try await currentBasis()
      guard facts.basis == response else { throw DraftStateError("capacityRemedy") }
      return response
    }
    guard let fields = command.documentJSON as? [String: Any] else { throw DraftStateError("invalid") }
    let response = try await session.api.get("/api/v1/finance/native/invoices/review", "POST", fields)
    let expected = try FinanceCommitment.hash(action, command: command)
    guard session.active, response["kind"].text == "reviewed_saved_intent", response["command"] == command,
      response["inputHash"].text == expected, response["draft"] == record["content"],
      response["issuer"] == facts.issuer, response["series"].id == command["seriesId"].text,
      response["series"]["ledgerId"].text == books.ledger, response["series"]["kind"].text == kind,
      response["calculation"] != .null, response["calculation"] == record["preview"],
      response["countryEvaluation"].text == "requires_native_operation",
      response["issueReadiness"].text == "unavailable", response["customerAvailability"].text == "not_evidenced"
    else { throw DraftStateError("sourceRemedy") }
    return response
  }
}

struct InvoiceSetup {
  let issuer: ChatValue
  let series: [ChatValue]

  static func read(_ session: FinanceSession, books: FinanceBooks) async throws -> Self {
    guard !books.ledger.isEmpty else { throw DraftStateError("issuerRemedy") }
    let base = "/api/v1/finance/native/"
    let query = ["ledgerId": books.ledger]
    let issuer = try await session.api.get(books.entities.path(financePath(base + "issuer", query)))
    let ref = issuer["configuration"]["reference"]
    let rows = try await session.api.get(books.entities.path(financePath(base + "series", query)))
    guard session.active, case .array(let series) = rows, series.count <= 100,
      issuer == .null || (FinanceTeamRead(session: session).selected(ref)
        && UUID(uuidString: ref["issuerId"].text) != nil),
      Set(series.map(\.id)).count == series.count,
      series.allSatisfy({ $0["ledgerId"].text == books.ledger && UUID(uuidString: $0.id) != nil
        && UUID(uuidString: $0["issuerId"].text) != nil && ["invoice", "credit"].contains($0["kind"].text) })
    else { throw DraftStateError("sourceRemedy") }
    return Self(issuer: issuer, series: series)
  }
}
