import NessieUI
import SwiftUI

private func rateCopy(_ key: String, _ args: [String: String] = [:]) -> String {
  financeCopy("reporting." + key, args)
}

private let preferences = "cash/preferences"

struct CashReporting: View {
  let session: FinanceSession
  @State private var preview: RateSelection?
  @State private var editing: ChatValue?
  @State private var saved = ""
  private var page: Int { Int(session.route.params["ratePage"] ?? "") ?? 1 }
  private var selection: RateSelection { RateSelection(session.route.params) }

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        FinanceSettingsTabs(session: session, section: "reporting", current: current)
        if !saved.isEmpty { NessieNotice(rateCopy(saved), tone: .success).nessiePageMargin() }
        if let editing, data["canEdit"].yes {
          let pair = editing == .null ? selection : RateSelection(editing)
          RateEditor(session: session, pair: pair, record: editing, current: current,
                     cancel: { self.editing = nil }, refresh: {
            self.editing = nil
            saved = "rateSaved"
            refresh()
          })
        } else {
          ReportingYear(session: session, data: data, current: current) {
            saved = "settingsSaved"
            refresh()
          }.id(data["settingsRevision"])
          NessieNotice(rateCopy("exactHelp")).nessiePageMargin()
          RatePreview(session: session, pair: preview ?? selection).id(preview?.fields)
          if data["canEdit"].yes {
            NessieButton(rateCopy("add"), fullWidth: true) {
              if current() { edit(.null) }
            }.nessiePageMargin()
          }
          rates(data, current: current)
        }
      })
    }
  }

  private func edit(_ record: ChatValue) {
    saved = ""
    editing = record
  }

  private func load() async throws -> ChatValue {
    var fields = selection.fields
    fields["page"] = String(page)
    let data = try await session.scoped(financePath(preferences, fields))
    let year = data["settings"]
    let month = year["yearStartMonth"].count
    guard data["page"].count == page, case .flag = data["canEdit"], case .number = data["settingsRevision"],
      RateSelection.timezones.contains(year["timezone"].text), (1...12).contains(month),
      (1...RateSelection.days[month - 1]).contains(year["yearStartDay"].count),
      case .array(let rows) = data["rates"], rows.count <= 25,
      rows.allSatisfy({ UUID(uuidString: $0["record"].id) != nil && RateSelection($0["record"]).ready })
    else { throw URLError(.badServerResponse) }
    return data
  }

  @ViewBuilder private func rates(_ data: ChatValue, current: @escaping () -> Bool) -> some View {
    if selection.fields.values.contains(where: { !$0.isEmpty }) {
      NessieButton(rateCopy("showAll")) {
        if current() { session.open("/admin/finance?section=reporting") }
      }.nessiePageMargin()
    }
    let rows = data["rates"].items
    if rows.isEmpty { NessieNotice(rateCopy("empty")).nessiePageMargin() }
    ForEach(rows, id: \.self) { row in
      let record = row["record"]
      let pair = RateSelection(record)
      let labels = pair.fields.merging(["version": String(record["revision"].count)]) { $1 }
      NessieSection(rateCopy("selected", labels)) {
        NessieValueRow(rateCopy("rate"), value: record["rate"].text)
        NessieValueRow(rateCopy("source"), value: record["source"].text)
        NessieValueRow(rateCopy("status"), value: rateCopy(row["current"].yes ? "current" : "superseded"))
        NessieListRow(rateCopy("useForPreview"), accessory: .chevron) {
          if current() { preview = pair }
        }
        if data["canEdit"].yes && row["current"].yes {
          NessieListRow(rateCopy("correct"), accessory: .chevron) { if current() { edit(record) } }
        }
      }
    }
    let jump: (Int) -> Void = { next in
      var params = session.route.params
      params["ratePage"] = String(next)
      if current() { session.open(financePath(session.route.path, params)) }
    }
    NessiePager(page: page, hasNext: page * 25 < data["total"].count,
                onPrevious: { jump(page - 1) }, onNext: { jump(page + 1) }).nessiePageMargin()
  }
}

private struct ReportingYear: View {
  let session: FinanceSession
  let data: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var zone = ""
  @State private var currency = ""
  @State private var month = 1
  @State private var day = 1
  @State private var expanded = false

  var body: some View {
    NessieDisclosure(rateCopy("settings"), isExpanded: $expanded) {
      let empty = reportCopy("originalCurrencies")
      let months = DateFormatter().localizedMonths
      if data["canEdit"].yes {
        rateChoice("currency", $currency, [""] + financeCurrencies, empty: empty)
        rateChoice("timezone", $zone, RateSelection.timezones)
        NessieFormField(rateCopy("yearStartMonth")) {
          NessieSelect(rateCopy("choose"), selection: $month,
                       options: (1...12).map { NessieOption($0, months[$0 - 1]) })
            .onChange(of: month) { _, value in day = min(day, RateSelection.days[value - 1]) }
        }
        NessieFormField(rateCopy("yearStartDay")) {
          NessieSelect(rateCopy("choose"), selection: $day, options: (1...RateSelection.days[month - 1]).map {
            NessieOption($0, String($0))
          })
        }
        NessieNotice(rateCopy("yearHelp"))
        CashSave(session: session, title: rateCopy("settingsSubmit"), path: preferences, command: command,
                 current: current) { _ in refresh() }
      } else {
        NessieValueRow(rateCopy("currency"), value: currency.isEmpty ? empty : currency)
        NessieValueRow(rateCopy("timezone"), value: zone)
        NessieValueRow(rateCopy("yearStartMonth"), value: months[month - 1])
        NessieValueRow(rateCopy("yearStartDay"), value: String(day))
      }
    }.nessiePageMargin()
    .financeUnsaved(!zone.isEmpty && (zone != data["settings"]["timezone"].text
      || currency != data["settings"]["currency"].text || month != data["settings"]["yearStartMonth"].count
      || day != data["settings"]["yearStartDay"].count))
    .onAppear {
      currency = data["settings"]["currency"].text
      zone = data["settings"]["timezone"].text
      month = data["settings"]["yearStartMonth"].count
      day = data["settings"]["yearStartDay"].count
    }
  }

  private var command: [String: Any]? {
    guard RateSelection.timezones.contains(zone), day <= RateSelection.days[month - 1] else { return nil }
    var values: [String: Any] = ["timezone": zone, "yearStartMonth": month, "yearStartDay": day]
    if currency.isEmpty { values["currency"] = NSNull() } else { values["currency"] = currency }
    return ["action": "settings", "expectedRevision": data["settingsRevision"].count, "settings": values]
  }
}

private extension DateFormatter {
  var localizedMonths: [String] {
    locale = chatLocale()
    calendar = Calendar(identifier: .gregorian)
    return standaloneMonthSymbols
  }
}

private func rateChoice(_ key: String, _ value: Binding<String>, _ choices: [String] = financeCurrencies,
                        empty: String = "") -> some View {
  NessieFormField(rateCopy(key)) {
    NessieSelect(rateCopy("choose"), selection: value,
                 options: choices.map { NessieOption($0, $0.isEmpty ? empty : $0) })
  }
}

private struct RatePair: View {
  @Binding var value: RateSelection
  var body: some View {
    rateChoice("from", $value.from)
    rateChoice("to", $value.target)
    FinanceDayInput(label: rateCopy("date"), value: $value.date, required: true)
  }
}

private struct RateEditor: View {
  let session: FinanceSession
  @State var pair: RateSelection
  let record: ChatValue
  let current: () -> Bool
  let cancel: () -> Void
  let refresh: () -> Void
  @State private var rate = ""
  @State private var source = ""
  @State private var start: RateSelection?

  var body: some View {
    NessieSection(rateCopy(record == .null ? "add" : "correct")) {
      if record == .null {
        RatePair(value: $pair)
      } else {
        NessieValueRow(rateCopy("pair"), value: pair.from + " → " + pair.target)
        NessieValueRow(rateCopy("date"), value: pair.date)
      }
      if pair.ready { NessieNotice(rateCopy("direction", pair.fields)) }
      NessieFormField(rateCopy("rate"), isRequired: true) {
        NessieTextField(rateCopy("rate"), text: $rate).keyboardType(.decimalPad)
      }
      NessieNotice(rateCopy("rateHelp"))
      NessieFormField(rateCopy("source"), isRequired: true) { NessieTextField(rateCopy("source"), text: $source) }
      CashSave(session: session, title: rateCopy("rateSubmit"), path: preferences,
               command: pair.command(rate, source: source, previous: record), current: current) { _ in refresh() }
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(start.map { pair != $0 || rate != record["rate"].text || source != record["source"].text }
      ?? false)
    .onAppear {
      rate = record["rate"].text
      source = record["source"].text
      start = pair
    }
  }
}

private struct RatePreview: View {
  let session: FinanceSession
  @State var pair: RateSelection
  @State private var amount = ""
  @State private var showing = false

  var body: some View {
    NessieSection(rateCopy("conversion")) {
      RatePair(value: $pair)
      NessieFormField(rateCopy("amount"), isRequired: true) { NessieTextField(rateCopy("amount"), text: $amount) }
      let command = pair.conversion(amount)
      NessieButton(rateCopy("conversionSubmit"), fullWidth: true) { showing = true }.disabled(command == nil)
      if showing, let command {
        FinanceRead(session: session, load: {
          try await session.scoped(preferences + "/conversion", body: command)["conversion"]
        }, content: { result, _, _ in
          NessieNotice(rateCopy(result["status"].text, [
            "amount": financeAmount(result["money"]), "rate": result["rate"]["rate"].text,
            "version": String(result["rate"]["revision"].count), "source": result["rate"]["source"].text
          ]))
        })
      }
    }
    .onChange(of: pair) { _, _ in showing = false }
    .onChange(of: amount) { _, _ in showing = false }
  }
}
