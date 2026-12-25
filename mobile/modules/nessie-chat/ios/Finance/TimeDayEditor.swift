import NessieUI
import SwiftUI

struct TimeDayEditor: View {
  let currency: String
  let term: ChatValue
  let date: String
  let existing: ChatValue
  let own: Bool
  let send: ([String: Any]) -> Void
  @State private var normal: String?
  @State private var extra: [String: String] = [:]
  @State private var changes: [String: String] = [:]

  private var rates: ChatValue { term["rates"] }
  private var hours: ChatValue { existing["hours"] }
  private var absence: ChatValue { existing["leave"] }
  private var effect: String { changes["effect"] ?? absence["effect"].text }
  private var absent: Bool { !own && !effect.isEmpty }
  private var rate: String { timeCopy("rate", ["currency": currency]) }
  private var typed: Bool {
    normal.map { $0 != hours["normalHours"].text } ?? false
      || extra.contains { kind, value in
        value != (hours["extraHours"].items.first { $0["kind"].text == kind }?["hours"].text ?? "")
      }
      || changes.contains { key, value in value != absence[key].text }
  }

  private func value(_ key: String, fallback: String = "") -> Binding<String> {
    Binding(get: {
      let previous = absence[key].text
      return changes[key] ?? (previous.isEmpty ? fallback : previous)
    }, set: { changes[key] = $0 })
  }

  private var quantities: [String: String] {
    var items = [String: String]()
    for item in hours["extraHours"].items { items[item["kind"].text] = item["hours"].text }
    return items.merging(extra) { _, new in new }
  }

  var body: some View {
    Group { fields }.financeUnsaved(typed)
  }

  @ViewBuilder private var fields: some View {
    if rates != .null {
      NessieSection {
        NessieValueRow(rate, value: rates["normal"].text)
        ForEach(rates["extra"].items, id: \.self) { item in
          NessieValueRow(item["kind"].text, value: item["rate"].text + " " + currency)
        }
      }
      TimeField(label: timeCopy("normal"), text: Binding(get: { normal ?? hours["normalHours"].text },
                                                         set: { normal = $0 }))
      ForEach(rates["extra"].items, id: \.self) { item in
        let kind = item["kind"].text
        TimeField(label: kind, text: Binding(get: { quantities[kind] ?? "" }, set: { extra[kind] = $0 }))
      }
    } else if !own {
      TimeRateEditor(termID: term.id, label: rate, send: send)
    }
    if !own { leaveEditor }
    if rates == .null && !absent {
      NessieNotice(timeCopy(own ? "missingRates" : "missingManagerRates"))
    } else {
      let body = command
      if body == nil { NessieNotice(financeCopy("cash.invalid"), tone: .warning) }
      NessieButton(timeCopy("saveDay"), fullWidth: true) { if let body { send(body) } }
        .disabled(body == nil)
    }
  }

  @ViewBuilder private var leaveEditor: some View {
    NessieFormField(timeCopy("leave")) {
      NessieSelect(timeCopy("noLeave"), selection: value("effect"), options: [
        NessieOption("", timeCopy("noLeave")), NessieOption("paid", timeCopy("paid")),
        NessieOption("unpaid", timeCopy("unpaid"))
      ])
    }
    if absent {
      TimeField(label: timeCopy("days"), text: value("days", fallback: "1"))
      if effect == "paid" {
        TimeField(label: timeCopy("amount", ["currency": currency]), text: value("amount"))
      }
      TimeField(label: timeCopy("source"), text: value("source"), numeric: false)
      TimeField(label: timeCopy("entitlement"), text: value("entitlementDays"))
      TimeField(label: timeCopy("reason"), text: value("reason"), numeric: false)
    }
  }

  private var command: [String: Any]? {
    guard let entry = timeHours(normal ?? hours["normalHours"].text, extras: quantities) else { return nil }
    var body: [String: Any] = ["action": own ? "hours" : "day", "date": date, "hours": entry]
    if own { return body }
    if !absent { body["leave"] = NSNull(); return body }
    let days = value("days", fallback: "1").wrappedValue
    let paid = effect == "paid" ? value("amount").wrappedValue : "0"
    let source = value("source").wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
    let reason = value("reason").wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let count = financeDecimal(days, scale: 2), let number = Decimal(string: count), number > 0, number <= 1,
      let amount = financeDecimal(paid, scale: 3), (1...64).contains(source.utf16.count), reason.utf16.count <= 64
    else { return nil }
    var leave: [String: Any] = [
      "effect": effect, "days": count, "amount": amount, "source": source,
      "reason": NSNull(), "entitlementDays": NSNull()
    ]
    if !reason.isEmpty { leave["reason"] = reason }
    let raw = value("entitlementDays").wrappedValue
    if !raw.isEmpty {
      guard let balance = financeDecimal(raw, scale: 2), let left = Decimal(string: balance), left < 10000
      else { return nil }
      leave["entitlementDays"] = balance
    }
    body["leave"] = leave
    return body
  }
}

private struct TimeField: View {
  let label: String
  @Binding var text: String
  var numeric = true

  var body: some View {
    NessieFormField(label) {
      NessieTextField(label, text: $text).keyboardType(numeric ? .decimalPad : .default)
    }
  }
}

private struct ExtraRate: Identifiable {
  let id = UUID()
  var kind = ""
  var rate = ""
}

private struct TimeRateEditor: View {
  let termID: String
  let label: String
  let send: ([String: Any]) -> Void
  @State private var expanded = false
  @State private var normal = ""
  @State private var extras: [ExtraRate] = []

  var body: some View {
    NessieButton(timeCopy("setRates"), fullWidth: true) { expanded.toggle() }
      .financeUnsaved(!normal.isEmpty || !extras.isEmpty)
    if expanded {
      TimeField(label: label, text: $normal)
      ForEach($extras) { $item in
        TimeField(label: timeCopy("extraKind"), text: $item.kind, numeric: false)
        TimeField(label: label, text: $item.rate)
        NessieButton(timeCopy("remove")) { extras.removeAll { $0.id == item.id } }
      }
      NessieButton(timeCopy("addExtra")) { extras.append(ExtraRate()) }.disabled(extras.count >= 12)
      let body = rates
      NessieButton(timeCopy("saveRates"), fullWidth: true) {
        if let body { send(["action": "rates", "termId": termID, "rates": body]) }
      }.disabled(body == nil)
    }
  }

  private var rates: [String: Any]? {
    guard let base = financeDecimal(normal, scale: 8) else { return nil }
    var items: [[String: String]] = []
    var names = Set<String>()
    for item in extras {
      let kind = item.kind.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !kind.isEmpty, kind.utf16.count <= 64, names.insert(kind).inserted,
        let rate = financeDecimal(item.rate, scale: 8) else { return nil }
      items.append(["kind": kind, "rate": rate])
    }
    return ["normal": base, "extra": items]
  }
}
