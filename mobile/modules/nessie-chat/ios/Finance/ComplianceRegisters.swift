import NessieUI
import SwiftUI

struct ComplianceRegisters: View {
  let scope: ComplianceScope
  @State private var editing = ""

  var body: some View {
    let monitors = scope.read.dashboard["monitors"].items
    let changes = scope.read.dashboard["recentChanges"].items
    NessieSection(complianceCopy("registers.monitorsHeading")) {
      NessieNotice(complianceCopy("registers.intro"))
      if !scope.rows.isEmpty {
        NessieButton(complianceCopy("actions.addMonitor")) { editing = "new" }
      }
      if monitors.isEmpty { NessieEmptyState(complianceCopy("registers.empty")) }
    }
    if editing == "new" {
      let load = { try await ComplianceRead.catalogue(scope.session) }
      FinanceRead(session: scope.session, failureKey: complianceFailure, load: load) { rows, valid, _ in
        MonitorForm(scope: scope, countries: rows, valid: valid) { editing = "" }
      }
    }
    ForEach(monitors, id: \.id) { row in
      monitor(row)
      if editing == row.id {
        RegisterObservation(scope: scope, row: row) { editing = "" }.id(row["updatedAt"].text)
      }
    }
    NessieSection(complianceCopy("registers.changesHeading")) {
      if changes.isEmpty { NessieEmptyState(complianceCopy("registers.noChanges")) }
      ForEach(changes, id: \.id) { row in event(row) }
    }
  }

  private func monitor(_ row: ChatValue) -> some View {
    let last = workDate(row["lastCheckedAt"].text)?.formatted(date: .abbreviated, time: .shortened)
    let checked = last ?? complianceCopy("registers.neverChecked")
    let mode = row["monitorMode"].text
    return NessieSection(row["registerName"].text) {
      NessieValueRow(row["entityName"].text, value: row["externalCompanyId"].text)
      let status = complianceCopy("monitorStatuses." + row["lastStatus"].text)
      NessieValueRow(complianceCopy("monitorModes." + mode), value: status)
      NessieNotice(complianceCopy("registers.lastChecked", ["when": checked]))
      if !row["lastError"].text.isEmpty { NessieNotice(row["lastError"].text, tone: .warning) }
      CompliancePortal(address: row["portalUrl"].text, current: scope.current)
      if mode == "auto_api" {
        NessieButton(complianceCopy("actions.checkNow")) {
          scope.send("registers/monitors/" + row.id + "/check", ["applyChanges": true], "check")
        }
      }
      NessieButton(complianceCopy("actions.recordCheck")) { editing = row.id }
    }
  }

  @ViewBuilder private func event(_ row: ChatValue) -> some View {
    let reviewed = row["acknowledgedAt"] != .null
    let state = complianceCopy(reviewed ? "registers.acknowledged" : "registers.needsReview")
    NessieValueRow(row["entityName"].text + " · " + row["registerCode"].text, value: state)
    if let date = workDate(row["detectedAt"].text) {
      NessieValueRow(row["summary"].text, value: date.formatted(date: .abbreviated, time: .shortened))
    } else { NessieNotice(row["summary"].text) }
    if !row["publishedDate"].text.isEmpty { NessieNotice(financeDate(row["publishedDate"].text)) }
    let rows = row["diffs"].items
    ForEach(rows.indices, id: \.self) { index in
      let diff = rows[index]
      let before = diff["before"].text
      let after = diff["after"].text
      let transition = (before.isEmpty ? "—" : before) + " → " + (after.isEmpty ? "—" : after)
      NessieValueRow(diff["field"].text, value: transition)
    }
    if !reviewed {
      NessieButton(complianceCopy("actions.acknowledge")) {
        scope.send("registers/changes/" + row.id + "/acknowledge", [:], "changeAcknowledged")
      }
    }
  }
}

private struct MonitorForm: View {
  let scope: ComplianceScope
  let countries: [ChatValue]
  let valid: () -> Bool
  let cancel: () -> Void
  @State private var entity = ""
  @State private var fields = [String: String]()
  @State private var mode = ""
  @State private var invalid = false

  private var automatic: Bool {
    let code = scope.rows.first { $0.id == entity }?["countryCode"].text
    let country = countries.first { $0["countryCode"].text == code }
    return country?["registers"].items.contains { $0["supportsAutoApi"].yes } == true
  }

  private var effective: String { !automatic && (mode.isEmpty || mode == "auto_api") ? "manual_portal" : mode }

  var body: some View {
    let modes = (automatic ? ["", "auto_api"] : []) + ["manual_portal", "agent_check"]
    let label = complianceCopy("fields.monitorMode")
    return NessieSection(complianceCopy("registers.addTitle")) {
      ComplianceEntityPicker(scope: scope, entity: $entity)
      ComplianceField(name: "externalCompanyId", values: $fields, required: true)
      NessieFormField(label) {
        NessieSelect(label, selection: Binding(get: { effective }, set: { mode = $0 }), options: modes.map {
          NessieOption($0, complianceCopy($0.isEmpty ? "registers.autoDetectMode" : "monitorModes." + $0))
        })
      }
      if !automatic { NessieNotice(complianceCopy("registers.manualOnlyHint")) }
      if invalid { NessieNotice(complianceCopy("validation.requiredRegisterFields"), tone: .warning) }
      NessieButton(complianceCopy("actions.saveMonitor"), variant: .primary) {
        let company = (fields["externalCompanyId"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard valid(), scope.rows.contains(where: { $0.id == entity }), (1...80).contains(company.utf16.count)
        else { invalid = true; return }
        var body: [String: Any] = ["entityId": entity, "externalCompanyId": company,
                                   "enabled": true, "pollIntervalHours": 6]
        if !effective.isEmpty { body["monitorMode"] = effective }
        scope.send("registers/monitors", body, "monitorSaved")
      }
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(!(fields["externalCompanyId"] ?? "").isEmpty || !mode.isEmpty)
    .onAppear { if entity.isEmpty { entity = scope.initial } }
  }
}

private struct RegisterObservation: View {
  let scope: ComplianceScope
  let row: ChatValue
  let cancel: () -> Void
  @State private var fields = [String: String]()
  @State private var problem = ""
  @State private var start: [String: String]?
  private let names = ["legalName", "companyStatus", "vatStatus"]
  private let dates = ["accountsNextDue", "confirmationNextDue", "publishedDate"]

  var body: some View {
    NessieSection(complianceCopy("actions.recordCheck")) {
      ForEach(names, id: \.self) { name in ComplianceField(name: name, values: $fields) }
      ForEach(dates, id: \.self) { name in
        let value = Binding(get: { fields[name] ?? "" }, set: { fields[name] = $0 })
        FinanceDayInput(label: complianceCopy("fields." + name), value: value, required: false)
      }
      if !problem.isEmpty { NessieNotice(complianceCopy(problem), tone: .warning) }
      NessieButton(complianceCopy("actions.saveCheck"), variant: .primary, action: save)
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(start.map { $0 != fields } ?? false)
    .onAppear {
      guard fields.isEmpty else { return }
      var saved = [String: String]()
      for key in names + dates { saved[key] = row["lastSnapshot"][key].text }
      saved["publishedDate"] = scope.read.dashboard["asOfDate"].text
      fields = saved
      start = saved
    }
  }

  private func save() {
    var snapshot = [String: Any]()
    for key in names + dates {
      let text = (fields[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if dates.contains(key) && !text.isEmpty && !LedgerAddress.day(text) { problem = "validation.invalidDate"; return }
      snapshot[key] = text.isEmpty ? NSNull() : text as Any
    }
    scope.send("registers/monitors/" + row.id + "/check",
               ["manualSnapshot": snapshot, "recordedBy": "manual", "applyChanges": true], "check")
  }
}
