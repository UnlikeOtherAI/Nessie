import Foundation

struct ClientsFinanceScheduleGroup {
  let currency: String
  let facts: [(label: String, amount: Decimal)]
  let buckets: [(start: Date, end: Date, amount: Decimal)]
}

extension FinanceSummarySource {
  func fetchSchedule(_ client: (any FinanceClientIdentity)?, point: ChatValue) async throws -> ChatValue {
    let filter: Any
    if let client {
      filter = ["basis": "reviewed_association", "client": client.reference] as [String: Any]
    } else { filter = NSNull() }
    return try await self.read("/api/v1/finance/native/schedule/query", ["snapshot": snapshot(point), "filter": filter])
  }

  /// A partial forecast never becomes a dated total. Match every contribution to the same invoice
  /// and recorded dispute prefix before accepting reconciled, per-currency amounts.
  func schedule(
    _ client: (any FinanceClientIdentity)?, invoices: ClientsFinanceInventory,
    totals: [String: ClientsFinanceBalance], prefetched: ChatValue? = nil
  ) async throws -> [ClientsFinanceScheduleGroup] {
    let point = invoices.point
    let read: ChatValue
    if let prefetched { read = prefetched } else { read = try await fetchSchedule(client, point: point) }
    let output = read["output"]
    let population = output["population"]
    let reference = client.map { ChatValue.object($0.reference.mapValues(ChatValue.string)) } ?? .null
    let ids = Set(invoices.records.keys)
    func matches(_ list: ChatValue, _ expected: Set<String>) -> Bool {
      guard case .array(let rows) = list else { return false }
      return rows.count == expected.count && Set(rows.map(\.text)) == expected
    }
    guard completeCoverage(read["coverage"], point), selected(output),
      output["target"].text == "contractual_receivables", output["scenario"] == .null,
      output["scheduleAsOfInstant"] == point["knownThrough"],
      ["complete", "complete_zero"].contains(output["state"].text), output["freshness"].text == "complete",
      output["reconciliation"]["state"].text == "exact", population["coverage"].text == "complete",
      case .object(let fields) = population, fields["clientFilter"] == reference, matches(population["documentIds"], ids),
      case .array(let sources) = output["sources"], case .array(let contributions) = output["contributions"],
      contributions.count == ids.count, sources.count == Set(sources.map { $0["sourceId"].text }).count,
      matches(population["sourceIds"], Set(sources.map { $0["sourceId"].text })),
      Set(contributions.map { $0["document"]["documentId"].text }) == ids
    else { throw ClientsFinanceProblem.unavailable }

    let prefix = read["disputePrefix"]
    if !sources.isEmpty {
      let coverage = prefix["coverage"]
      guard read["coverage"]["disputes"].text == "complete", matches(prefix["invoiceIds"], ids),
        case .object(let snapshotFields) = point,
        snapshotFields.allSatisfy({ coverage[$0.key] == $0.value }),
        coverage["state"].text == "complete", coverage["scope"].text == "recorded_native_only",
        coverage["protocol"].text == "native-disputes-v1", coverage["origin"].text == "native_ledger_genesis",
        coverage["commitment"].text.count == 64, case .array(let disputes) = prefix["invoices"],
        disputes.count == ids.count, Set(disputes.map { $0["invoiceId"].text }) == ids
      else { throw ClientsFinanceProblem.unavailable }
      for dispute in disputes {
        guard let invoice = invoices.records[dispute["invoiceId"].text],
          dispute["invoiceEvidenceHash"] == invoice["evidenceHash"],
          dispute["disputedGross"]["currency"] == invoice["calculation"]["currency"]
        else { throw ClientsFinanceProblem.changed }
      }
    } else if !ids.isEmpty { throw ClientsFinanceProblem.unavailable }

    for source in sources {
      let members = contributions.filter { $0["document"]["sourceId"] == source["sourceId"] }
      let components = source["components"]
      guard validLedger(source["authority"]["ledger"], point["ledgerId"].text),
        source["originCommittedSequence"] == point["throughSequence"],
        ["principal", "payment", "credit", "dispute", "association"].allSatisfy({ name in
          let component = components[name]
          return component["state"].text == "complete" && component["knownThrough"] == point["knownThrough"]
            && component["effectiveThrough"] == point["effectiveThrough"]
            && component["committedSequence"] == point["throughSequence"]
        }),
        matches(components["dispute"]["eventIds"], Set(members.map {
          "native-dispute-prefix:" + prefix["coverage"]["commitment"].text + ":" + $0["document"]["documentId"].text
        }))
      else { throw ClientsFinanceProblem.unavailable }
    }
    for item in contributions {
      let document = item["document"]
      let id = document["documentId"].text
      guard let invoice = invoices.records[id],
        sources.contains(where: { $0["sourceId"] == document["sourceId"] && $0["generation"] == document["generation"] }),
        validLedger(document["authority"]["ledger"], point["ledgerId"].text),
        document["sourceDocumentId"].text == id, document["canonicalDocumentId"].text == id,
        item["currency"] == invoice["calculation"]["currency"], item["sourceDocumentVersion"] == invoice["evidenceHash"]
      else { throw ClientsFinanceProblem.changed }
    }
    guard case .array(let rows) = output["reconciliation"]["currencies"],
      rows.count == totals.count, Set(rows.map { $0["currency"].text }) == Set(totals.keys),
      case .array(let buckets) = output["buckets"] else { throw ClientsFinanceProblem.unavailable }
    let day = DateFormatter()
    day.locale = Locale(identifier: "en_US_POSIX")
    day.timeZone = TimeZone(secondsFromGMT: 0)
    day.dateFormat = "yyyy-MM-dd"
    return try rows.map { row in
      let currency = row["currency"].text
      guard let balance = totals[currency], try amount(row["outstanding"], currency) == balance.outstanding,
        case .array(let values) = row["buckets"], values.count == buckets.count, row["reconciles"].yes,
        try amount(row["unresolved"], currency) == 0 else { throw ClientsFinanceProblem.unavailable }
      let facts = try ["overdue", "disputed", "unplaced", "datedOutside"].map { ($0, try amount(row[$0], currency)) }
      let dated = try zip(buckets, values).map { bucket, value -> (Date, Date, Decimal) in
        guard bucket.id == value["bucketId"].text, let start = day.date(from: bucket["start"].text),
          let end = day.date(from: bucket["end"].text), end > start else { throw ClientsFinanceProblem.unavailable }
        return (start, end.addingTimeInterval(-86_400), try amount(value["amount"], currency))
      }
      guard facts.reduce(Decimal.zero, { $0 + $1.1 }) + dated.reduce(Decimal.zero, { $0 + $1.2 }) == balance.outstanding
      else { throw ClientsFinanceProblem.unavailable }
      return ClientsFinanceScheduleGroup(currency: currency, facts: facts, buckets: dated)
    }
  }
}
