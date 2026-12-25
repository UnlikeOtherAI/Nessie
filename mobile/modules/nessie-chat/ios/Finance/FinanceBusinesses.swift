import NessieUI
import SwiftUI

func businessCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  financeCopy("entities." + key, fields)
}

private func businessFailure(_ error: Error) -> String {
  switch (error as? ChatFailure)?.status {
  case 404: return "entities.errors.notFound"
  case 409: return "entities.errors.conflict"
  case 400, 422: return "entities.errors.invalid"
  case 401, 403: return "entities.errors.denied"
  default: return "entities.errors.unavailable"
  }
}

struct FinanceBusinesses: View {
  let session: FinanceSession
  @State private var adding = false
  @State private var busy = false
  @State private var notice = ""
  @State private var version = 0

  var body: some View {
    FinanceScreen(refresh: { if !busy { version += 1 } }, content: {
      FinanceSettingsTabs(session: session, section: "entities", current: { session.active && !busy })
      if busy { NessieSpinner(financeCopy("cash.loading")) }
      if !notice.isEmpty { NessieNotice(financeCopy(notice)).nessiePageMargin() }
      FinanceRead(session: session, failureKey: businessFailure, load: load) { page, current, refresh in
        let rows = page["entities"].items.filter { $0["archivedAt"] == .null }
        let submit = { (id: String, body: [String: Any], status: String) in
          save(id: id, input: body, status: status, current: current, refresh: refresh)
        }
        NessieSection(businessCopy("title")) {
          NessieNotice(businessCopy("intro"))
          if !adding {
            NessieButton(businessCopy("actions.add"), variant: .primary) { adding = true; notice = "" }
          }
          if rows.isEmpty { NessieEmptyState(businessCopy("empty")) }
        }
        if adding {
          BusinessForm(first: rows.isEmpty, save: { submit("", $0, "created") }, cancel: {
            adding = false
            notice = ""
          })
        }
        ForEach(rows, id: \.id) { row in
          let primary = row["isDefault"].yes || page["defaultEntityId"].text == row.id
          BusinessRow(session: session, row: row, primary: primary, current: current, update: {
            submit(row.id, [$0: true], $1)
          })
        }
      }.id(version).disabled(busy)
    })
  }

  private func load() async throws -> ChatValue {
    let page = try await session.scoped("entities")
    _ = try FinanceEntities(page, requested: nil, session: session)
    return page
  }

  private func save(id: String, input: [String: Any], status: String, current: @escaping () -> Bool,
                    refresh: @escaping () -> Void) {
    guard current(), !busy else { return }
    busy = true
    notice = ""
    Task {
      defer { busy = false }
      do {
        guard current() else { return }
        let path = "/api/v1/finance/entities" + (id.isEmpty ? "" : "/" + id)
        let result = try await session.api.get(path, id.isEmpty ? "POST" : "PATCH", input)
        guard current() else { return }
        guard FinanceTeamRead(session: session).selected(result), UUID(uuidString: result.id) != nil,
          id.isEmpty || result.id == id else { throw URLError(.badServerResponse) }
        if id.isEmpty { adding = false }
        notice = "entities.status." + status
        refresh()
      } catch { if current() { notice = businessFailure(error) } }
    }
  }
}

private struct BusinessRow: View {
  let session: FinanceSession
  let row: ChatValue
  let primary: Bool
  let current: () -> Bool
  let update: (String, String) -> Void
  @Environment(\.financeLeave) private var leave

  private func open(_ address: String) {
    let move = { if current() { session.open(address) } }
    if let leave { leave.go(move) } else { move() }
  }

  var body: some View {
    let country = row["countryCode"].text
    let kind = businessCopy("kinds." + row["entityKind"].text)
    let name = row.label + (primary ? " · " + businessCopy("defaultBadge") : "")
    NessieSection(name) {
      NessieValueRow(kind, value: country + " · " + row["currency"].text)
      if !row["legalForm"].text.isEmpty {
        NessieValueRow(businessCopy("fields.legalForm"), value: row["legalForm"].text)
      }
      if !row["vatNumber"].text.isEmpty {
        NessieNotice(businessCopy("vatLabel", ["number": row["vatNumber"].text]))
      }
      NessieListRow(businessCopy("actions.invoiceSettings"), accessory: .chevron) {
        open("/admin/finance?section=issuer&entityId=" + row.id)
      }
      NessieListRow(complianceCopy("actions.entityCalendar"), accessory: .chevron) {
        open("/finance/live/compliance?entityId=" + row.id)
      }
      if !primary {
        NessieButton(businessCopy("actions.setDefault")) { update("isDefault", "defaultUpdated") }
      }
      NessieButton(businessCopy("actions.archive")) { update("archived", "archived") }
    }
  }
}

func businessCountries() -> [NessieOption<String>] {
  let locale = chatLocale()
  let options = invoiceCountries.map { spec in
    (spec.code, (locale.localizedString(forRegionCode: spec.code) ?? spec.code) + " (" + spec.code + ")")
  }
  return options.sorted { $0.1.localizedCompare($1.1) == .orderedAscending }.map { NessieOption($0.0, $0.1) }
}

private struct BusinessForm: View {
  let first: Bool
  let save: ([String: Any]) -> Void
  let cancel: () -> Void
  @State private var values = [String: String]()
  @State private var kind = "company"
  @State private var country = "GB"
  @State private var registered = false
  @State private var primary: Bool?
  @State private var problem = ""
  private let optional = ["legalForm", "companyRegistrationNumber", "vatNumber", "taxId"]
  private let kinds = ["company", "sole_trader", "partnership", "personal"]
  private var currency: String {
    values["currency"] ?? invoiceCountries.first { $0.code == country }?.currency ?? "GBP"
  }

  var body: some View {
    NessieSection(businessCopy("addTitle")) {
      field("name", required: true)
      let region = businessCopy("fields.country")
      NessieFormField(region, isRequired: true) {
        NessieSelect(region, selection: $country, options: businessCountries())
      }
      let type = businessCopy("fields.kind")
      NessieFormField(type, isRequired: true) {
        NessieSelect(type, selection: $kind, options: kinds.map { NessieOption($0, businessCopy("kinds." + $0)) })
      }
      field("currency", required: true)
      field("legalForm")
      field("companyRegistrationNumber")
      NessieSwitchRow(businessCopy("fields.vatRegistered"), isOn: $registered)
      field("vatNumber")
      field("taxId")
      NessieSwitchRow(businessCopy("fields.isDefault"), isOn: Binding(
        get: { primary ?? first }, set: { primary = $0 }
      ))
      if !problem.isEmpty { NessieNotice(businessCopy(problem), tone: .warning) }
      NessieButton(businessCopy("actions.save"), variant: .primary, action: submit)
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(!values.isEmpty || kind != "company" || country != "GB" || registered || primary != nil)
  }

  private func field(_ key: String, required: Bool = false) -> some View {
    let label = businessCopy("fields." + key)
    return NessieFormField(label, isRequired: required) {
      NessieTextField(label, text: Binding(get: { key == "currency" ? currency : values[key] ?? "" }, set: { text in
        values[key] = text
        if key == "vatNumber" && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { registered = true }
      }))
    }
  }

  private func submit() {
    let fields = values.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
    let code = currency.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    guard let name = fields["name"], !name.isEmpty else { problem = "validation.nameRequired"; return }
    guard code.utf8.count == 3, code.utf8.allSatisfy({ (65...90).contains($0) })
    else { problem = "validation.currencyInvalid"; return }
    guard name.utf16.count <= 160, optional.allSatisfy({ (fields[$0] ?? "").utf16.count <= 80 })
    else { problem = "errors.invalid"; return }
    var input: [String: Any] = [
      "name": name, "entityKind": kind, "countryCode": country, "currency": code, "vatRegistered": registered,
      "isDefault": primary ?? first, "fiscalYearStartMonth": 1, "fiscalYearStartDay": 1, "reportingTimezone": "UTC"
    ]
    for key in optional { if let text = fields[key], !text.isEmpty { input[key] = text } }
    problem = ""
    save(input)
  }
}
