import NessieUI
import SwiftUI

func timeCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("payrollTime." + key, values)
}

private func periodLabel(_ period: ChatValue) -> String {
  financeDate(period["startOn"].text) + " – " + financeDate(period["endOn"].text)
}

struct FinanceTime: View {
  @Environment(\.financeLeave) private var leave
  let session: FinanceSession
  private var own: Bool { session.route.path == "/finance/live/me" }
  private var endpoint: String { own ? "me/time" : "payroll/time" }
  private var params: [String: String] { session.route.params }

  var body: some View {
    FinanceRead(session: session, load: load) { page, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if page["period"] == .null { NessieEmptyState(timeCopy("noPeriod")) } else {
          sheet(page, current: current, refresh: refresh)
        }
      })
    }
  }

  private func load() async throws -> ChatValue {
    let search = ["person", "period", "department"].compactMap { key in
      params[key].map { key + "=" + $0 }
    }.joined(separator: "&")
    let page = try await session.scoped(endpoint + (search.isEmpty ? "" : "?" + search))
    let period = page["period"]
    guard page["own"] == .flag(own), case .flag = page["manager"], case .array(let people) = page["people"],
      case .array(let periods) = page["periods"], periods.allSatisfy({ UUID(uuidString: $0.id) != nil }),
      params["period"] == nil || params["period"] == period.id,
      people.allSatisfy({ person in
        UUID(uuidString: person.id) != nil && (params["person"] == nil || person.id == params["person"])
          && person["terms"].items.allSatisfy { UUID(uuidString: $0.id) != nil }
      }) else { throw URLError(.badServerResponse) }
    if period != .null {
      guard UUID(uuidString: period.id) != nil, period["version"].count >= 1, case .flag = period["locked"],
        period["startOn"].text <= period["endOn"].text else { throw URLError(.badServerResponse) }
    }
    return page
  }

  private func move(_ period: String, person: String? = nil) {
    var address = URLComponents()
    address.path = session.route.path
    var items = ["tab", "department", "entityId"].compactMap { key in
      params[key].map { URLQueryItem(name: key, value: $0) }
    }
    items.append(URLQueryItem(name: "period", value: period))
    if let person { items.append(URLQueryItem(name: "person", value: person)) }
    address.queryItems = items
    guard let next = address.string else { return }
    let open = { session.open(next) }
    if let leave { leave.go(open) } else { open() }
  }

  @ViewBuilder private func sheet(
    _ page: ChatValue, current: @escaping () -> Bool, refresh: @escaping () -> Void
  ) -> some View {
    let period = page["period"]
    let people = page["people"].items
    let manager = !own && page["manager"].yes
    let run = "/finance/live/payroll/runs/" + period.id
    NessieFormField(timeCopy("period")) {
      NessieSelect(financeCopy("cash.choose"), selection: Binding(
        get: { period.id }, set: { if current() { move($0) } }
      ), options: page["periods"].items.map { NessieOption($0.id, periodLabel($0)) })
    }.nessiePageMargin()
    if period["locked"].yes {
      NessieNotice(timeCopy("locked", ["period": periodLabel(period)])).nessiePageMargin()
      if !own {
        NessieButton(timeCopy("openRun"), fullWidth: true) { if current() { session.open(run) } }.nessiePageMargin()
      }
    } else if manager {
      NessieButton(timeCopy("import"), fullWidth: true) {
        if current() { session.open(run + "/import?kind=hours") }
      }.nessiePageMargin()
    }
    let selected = people.first { $0.id == params["person"] } ?? (own && people.count == 1 ? people.first : nil)
    if let selected {
      TimeEmployee(session: session, period: period, person: selected, own: own, manager: manager,
                   current: current, refresh: refresh)
        .id(selected.id + ":" + period.id + ":" + String(period["version"].count))
      if !own {
        NessieButton(timeCopy("terms"), fullWidth: true) {
          if current() { session.open("/finance/live/payroll/people/" + selected.id + "?tab=contract") }
        }.nessiePageMargin()
      }
    } else if people.isEmpty { NessieEmptyState(timeCopy("noPeople")) } else {
      ForEach(people, id: \.id) { row in
        TimeSummary(person: row) { if current() { move(period.id, person: row.id) } }
      }
    }
  }
}

private struct TimeSummary: View {
  let person: ChatValue
  let choose: () -> Void
  private var days: [ChatValue] { person["days"].items }
  private var state: String {
    if days.isEmpty { return "empty" }
    if days.contains(where: { $0["state"].text == "entered" }) { return "entered" }
    return days.contains(where: { $0["state"].text == "confirmed" }) ? "confirmed" : "approved"
  }

  private func total(_ rows: [ChatValue], _ field: String) -> String {
    let sum = rows.reduce(Decimal.zero) { $0 + (Decimal(string: $1[field].text) ?? 0) }
    return NSDecimalNumber(decimal: sum).stringValue
  }

  var body: some View {
    let hours = days.map { $0["hours"] }
    let extras = hours.flatMap { $0["extraHours"].items }
    let kinds = person["terms"].items.flatMap { $0["rates"]["extra"].items }.map { $0["kind"].text }
    NessieSection {
      NessieListRow(timeCopy("person") + " " + person["number"].text,
                    subtitle: timeCopy(state), accessory: .chevron) { choose() }
      NessieValueRow(timeCopy("normal"), value: total(hours, "normalHours"))
      ForEach(Set(kinds).sorted(), id: \.self) { kind in
        NessieValueRow(kind, value: total(extras.filter { $0["kind"].text == kind }, "hours"))
      }
      ForEach(["paid", "unpaid"], id: \.self) { effect in
        let leave = days.map { $0["leave"] }.filter { $0["effect"].text == effect }
        NessieValueRow(timeCopy(effect), value: total(leave, "days"))
      }
    }
  }
}

private struct TimeEmployee: View {
  let session: FinanceSession
  let period: ChatValue
  let person: ChatValue
  let own: Bool
  let manager: Bool
  let current: () -> Bool
  let refresh: () -> Void
  @State private var selected: String?
  @State private var busy = false
  @State private var errorKey: String?

  private var days: [ChatValue] { person["days"].items }
  private var date: String { selected ?? days.last?["date"].text ?? period["startOn"].text }
  private var editable: Bool { !period["locked"].yes && (own || manager) }
  private var pending: Bool {
    days.contains { own ? $0["state"].text == "entered" : $0["state"].text != "approved" }
  }

  var body: some View {
    NessieSectionHeader(timeCopy("person") + " " + person["number"].text)
    if days.isEmpty { NessieNotice(timeCopy("empty")).nessiePageMargin() }
    ForEach(days, id: \.self) { day in
      NessieSection(financeDate(day["date"].text)) {
        NessieValueRow(timeCopy("normal"), value: day["hours"]["normalHours"].text)
        ForEach(day["hours"]["extraHours"].items, id: \.self) { item in
          NessieValueRow(item["kind"].text, value: item["hours"].text)
        }
        if day["leave"] != .null {
          let leave = day["leave"]
          let values = [leave["days"].text, leave["reason"].text].filter { !$0.isEmpty }
          NessieValueRow(timeCopy(leave["effect"].text), value: values.joined(separator: " · "))
        }
        let label = timeCopy(day["state"].text) + " · " + financeInstant(day["changedAt"].text)
        NessieValueRow(timeCopy("state"), value: label)
      }
    }
    if let errorKey { NessieErrorState(timeCopy(errorKey), layout: .inline, retry: refresh) }
    if editable { editor.disabled(busy || errorKey != nil).nessiePageMargin() }
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      let format = DateFormatter.financeDay
      if let first = format.date(from: period["startOn"].text), let last = format.date(from: period["endOn"].text),
        first <= last {
        NessieDateField(timeCopy("date"), selection: Binding(
          get: { format.date(from: date) ?? first }, set: { selected = format.string(from: $0) }
        ), in: first...last)
        if let term = person["terms"].items.first(where: {
          $0["effectiveOn"].text <= date && ($0["until"] == .null || $0["until"].text > date)
        }) {
          TimeDayEditor(currency: period["currency"].text, term: term, date: date,
                        existing: days.first { $0["date"].text == date } ?? .null, own: own, send: send)
            .id(date + term.id)
        } else { NessieNotice(timeCopy("noTerms")) }
      }
      if pending {
        NessieButton(timeCopy(own ? "confirm" : "approve"), variant: .primary, fullWidth: true) {
          send(["action": own ? "confirm" : "prepare"])
        }
      }
    }
  }

  private func send(_ values: [String: Any]) {
    guard current(), editable, !busy, errorKey == nil else { return }
    busy = true
    var command = values
    command["periodId"] = period.id
    command["employeeId"] = person.id
    command["version"] = period["version"].count
    Task {
      defer { busy = false }
      do {
        let path = own ? "me/time" : "payroll/time"
        _ = try await session.submit(path, command: command, current: current,
                                     accept: { UUID(uuidString: $0.id) != nil })
        refresh()
      } catch {
        let code = (error as? ChatFailure)?.code
        errorKey = code == "FINANCE_PAYROLL_TIME_DEPARTMENT_CHANGE" ? "departmentChange" : "error"
      }
    }
  }
}
