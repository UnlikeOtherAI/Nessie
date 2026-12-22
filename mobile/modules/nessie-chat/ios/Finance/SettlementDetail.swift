import NessieUI
import SwiftUI

struct SettlementDetail: View {
  let source: PaymentSource
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  private var book: SettlementBook { source.book }

  var body: some View {
    if source.credit == .null {
      let receipt = { try await book.receipt(source.id) }
      FinanceRead(session: book.session, failureKey: settlementFailure, load: receipt) { value, valid, _ in
        NessieSection(settlementCopy("receiptTitle")) {
          NessieValueRow(settlementCopy("fields.payer"), value: value["payer"]["description"].text)
          NessieValueRow(settlementCopy("received"), value: financeDate(value["receivedDate"].text))
          NessieValueRow(settlementCopy("recordedCash"), value: financeAmount(value["money"]))
          NessieValueRow(settlementCopy("fields.evidence"), value: value["evidence"]["reference"].text)
          NessieNotice(settlementCopy("debtorMeaning"))
          SettlementDebtor(book: book, value: value, current: { current() && valid() })
        }
      }
    }
    let load = { try await source.capacity() }
    FinanceRead(session: book.session, failureKey: settlementFailure, load: load) { data, valid, reload in
      let allowed = { current() && valid() }
      if source.credit != .null {
        NessieSection(settlementCopy("creditSource")) {
          SettlementDebtor(book: book, value: data["record"]["value"], current: allowed)
        }
      }
      PaymentCapacity(data: data)
      if book.admitted.isEmpty {
        NessieNotice(settlementCopy("states.effectsUnavailable")).nessiePageMargin()
      }
      NessieButton(settlementCopy("refresh")) { if allowed() { reload() } }.nessiePageMargin()
      PaymentDestination(source: source, data: data, journal: journal, current: allowed)
      let refund = PaymentOrder(book: book, action: .refund, source: source, data: data)
      PaymentAction(order: refund, journal: journal, current: allowed)
      PaymentActivity(source: source, data: data, journal: journal, current: allowed)
      PaymentHistory(source: source, current: allowed)
    }
  }
}

private struct PaymentCapacity: View {
  let data: ChatValue
  var historical = false

  var body: some View {
    let capacity = data["capacity"]
    let point = data["coverage"]["point"]
    NessieSection(settlementCopy(historical ? "historicalCapacity" : "currentCapacity")) {
      NessieNotice(settlementCopy(capacity["source"]["kind"].text == "credit" ? "creditMeaning" : "cashMeaning"))
      ForEach(["original", "activeAllocated", "recordedRefunds", "available"], id: \.self) { field in
        NessieValueRow(settlementCopy("capacity." + field), value: financeAmount(capacity[field]))
      }
      NessieValueRow(settlementCopy("knownBy"), value: point["knownThrough"].text)
      NessieValueRow(settlementCopy("effectiveBy"), value: point["effectiveThrough"].text)
      NessieNotice(settlementCopy("coverage"))
    }
  }
}

private struct PaymentActivity: View {
  let source: PaymentSource
  let data: ChatValue
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var allocationPage = 1
  @State private var refundPage = 1

  var body: some View {
    let allocations = data["allocations"].items
    let refunds = data["refunds"].items
    NessieSection(settlementCopy("allocations")) {
      if allocations.isEmpty { NessieEmptyState(settlementCopy("noAllocations")) }
      let rows = page(allocations, allocationPage)
      ForEach(rows.indices, id: \.self) { index in allocation(rows[index]) }
    }
    pager(allocations, $allocationPage)
    NessieSection(settlementCopy("refunds")) {
      NessieNotice(settlementCopy("refundMeaning"))
      if refunds.isEmpty { NessieEmptyState(settlementCopy("noRefunds")) }
      let rows = page(refunds, refundPage)
      ForEach(rows.indices, id: \.self) { index in
        let value = rows[index]["value"]
        NessieValueRow(settlementCopy("refundDate"), value: financeDate(value["refundedDate"].text))
        NessieValueRow(settlementCopy("fields.amount"), value: financeAmount(value["money"]))
        NessieValueRow(settlementCopy("fields.evidence"), value: value["evidence"]["reference"].text)
      }
    }
    pager(refunds, $refundPage)
  }

  private func page(_ rows: [ChatValue], _ index: Int) -> [ChatValue] {
    Array(rows.dropFirst((min(index, max(1, (rows.count + 24) / 25)) - 1) * 25).prefix(25))
  }

  @ViewBuilder private func pager(_ rows: [ChatValue], _ index: Binding<Int>) -> some View {
    if rows.count > 25 {
      let last = (rows.count + 24) / 25
      let page = min(index.wrappedValue, last)
      NessiePager(page: page, hasNext: page < last, onPrevious: { index.wrappedValue = max(1, page - 1) },
                  onNext: { index.wrappedValue = min(last, page + 1) }).nessiePageMargin()
    }
  }

  @ViewBuilder private func allocation(_ row: ChatValue) -> some View {
    let value = row["value"]
    let reversal = row["reversal"]
    let date = financeDate(reversal["value"]["effectiveDate"].text)
    let state = reversal == .null ? settlementCopy("activeAllocation") : settlementCopy("reversedOn", ["date": date])
    NessieValueRow(settlementCopy("fields.amount"), value: financeAmount(value["money"]))
    NessieValueRow(settlementCopy("effectiveDate"), value: financeDate(value["effectiveDate"].text))
    NessieValueRow(settlementCopy("status"), value: state)
    if reversal == .null {
      let order = PaymentOrder(book: source.book, action: .reverse, source: source, data: data, allocation: value)
      PaymentAction(order: order, journal: journal, current: current).id(value.id)
    }
    if source.book.books.allows("invoice") {
      NessieButton(settlementCopy("viewInvoice")) {
        let path = "/finance/live/invoices/" + value["invoiceId"].text
        if current() { source.book.session.open(source.book.books.entities.path(path)) }
      }
    }
  }
}

private struct PaymentHistory: View {
  let source: PaymentSource
  let current: () -> Bool
  @State private var known = Date()
  @State private var effective = Date()
  @State private var request: [String: String]?
  @State private var attempt = 0

  var body: some View {
    NessieSection(settlementCopy("history")) {
      NessieNotice(settlementCopy("historyHint"))
      Group {
        NessieDateField(settlementCopy("knownByUtc"), selection: $known, mode: .dateTime)
        NessieDateField(settlementCopy("effectiveByUtc"), selection: $effective, mode: .dateTime)
      }.environment(\.timeZone, .gmt)
      NessieButton(settlementCopy("readHistory")) {
        if current() {
          request = ["knownThrough": time(known), "effectiveThrough": time(effective)]
          attempt += 1
        }
      }
    }
    if let request {
      let load = { try await source.capacity(request) }
      let failure = { (_: Error) in "financeNativeSettlements.states.historical" }
      FinanceRead(session: source.book.session, failureKey: failure, load: load) { data, _, _ in
        PaymentCapacity(data: data, historical: true)
      }.id(attempt)
    }
  }

  private func time(_ date: Date) -> String {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(secondsFromGMT: 0)
    format.dateFormat = "yyyy-MM-dd'T'HH:mm':00.000Z'"
    return format.string(from: date)
  }
}
