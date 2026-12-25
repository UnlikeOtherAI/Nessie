import NessieUI
import SwiftUI

func importCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("payrollImport." + key, values)
}

struct PayrollTarget {
  let id: String
  let hours: Bool
  var people: Bool { id.isEmpty }
  var path: String { "/api/v1/finance/payroll/imports/" + (people ? "people" : hours ? "hours-" + id : id) }
  var route: String { (people ? peopleRoot : runsRoot + "/" + id) + "/import" }
  var title: String { importCopy(people ? "people" : hours ? "hours" : "amounts") }
  func receipt(_ key: String) -> String { route + "?import=" + key + (hours ? "&kind=hours" : "") }
  var fields: [String] {
    if people {
      return ["number", "payslipName", "effective", "job", "country", "currency", "frequency", "base", "ignore"]
    }
    if hours { return ["number", "date", "normalHours", "extraHours", "ignore"] }
    return ["number", "currency", "gross", "tax", "insurance", "employer", "net", "earned", "deducted", "ignore"]
  }
}

struct PayrollImportHistory: View {
  let scope: PayrollScope
  let hours: Bool
  @State private var key = UUID().uuidString.lowercased()
  @State private var busy = false
  @State private var failed = false
  @State private var shared: CompanionFile?
  @State private var temporary: CompanionFile?
  private var selected: String? { scope.session.route.params["import"]?.lowercased() }
  private var target: PayrollTarget { PayrollTarget(id: scope.run.id, hours: hours) }

  var body: some View {
    FinanceRead(session: scope.session, failureKey: failure, load: load) { rows, current, refresh in
      NessieSection(target.title + " · " + importCopy("history")) {
        if let selected {
          if let row = rows.first(where: { $0.id == selected }) {
            NessieNotice(importCopy("saved", ["name": row["name"].text, "count": String(row["count"].count)]))
            if let reason = reason(row) { NessieNotice(reason) }
            NessieButton(importCopy("source")) { act(row, undo: false, valid: current, refresh: refresh) }
            if row["canUndo"].yes && !row["undone"].yes {
              NessieButton(importCopy("undo")) { act(row, undo: true, valid: current, refresh: refresh) }
            }
          } else {
            NessieNotice(importCopy("failure"))
            NessieButton(importCopy("reload")) { refresh() }
          }
        } else {
          if rows.isEmpty { NessieEmptyState(importCopy("noHistory")) }
          ForEach(rows, id: \.id) { row in
            let parts = [financeInstant(row["date"].text), reason(row)].compactMap { $0 }
            NessieListRow(row["name"].text, subtitle: parts.joined(separator: " · "), accessory: .chevron) {
              if current() { scope.open(target.receipt(row.id)) }
            }
          }
        }
        if failed { NessieNotice(importCopy("failure")) }
      }.disabled(busy)
    }
    .sheet(item: $shared, onDismiss: cleanup) { file in CompanionShareSheet(url: file.url) }
    .onDisappear(perform: cleanup)
  }

  private func cleanup() {
    temporary?.remove()
    temporary = nil
  }

  private func failure(_ error: Error) -> String { "payrollImport.failure" }

  private func reason(_ row: ChatValue) -> String? {
    if row["undone"].yes { return importCopy("undone") }
    return row["undoBlocked"] == .null ? nil : importCopy(row["undoBlocked"].text)
  }

  private func load() async throws -> [ChatValue] {
    let data = try await scope.session.api.get(target.path + "/history")
    guard case .array(let rows) = data, Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil && !$0["name"].text.isEmpty })
    else { throw URLError(.badServerResponse) }
    return rows
  }

  private func act(_ row: ChatValue, undo: Bool, valid: @escaping () -> Bool, refresh: @escaping () -> Void) {
    guard valid(), scope.current(), !busy else { return }
    busy = true
    failed = false
    Task {
      defer { busy = false }
      do {
        if undo {
          guard row["canUndo"].yes && !row["undone"].yes else { return }
          let path = target.path + "/undo"
          let receipt = try await scope.session.api.get(path, "POST", ["id": row.id, "key": key])
          guard receipt["key"].text == key, receipt.id == row.id else { throw URLError(.badServerResponse) }
          if scope.current() && valid() { refresh() }
        } else {
          let result = try await scope.session.api.get(target.path + "/history?id=" + row.id)
          let source = result["source"]
          guard source["name"] == row["name"], let bytes = Data(base64Encoded: source["bytes"].text),
            (1...262_144).contains(bytes.count) else { throw URLError(.badServerResponse) }
          guard scope.current() && valid() else { return }
          let file = try CompanionFile.make(bytes, name: source["name"].text)
          temporary = file
          shared = file
        }
      } catch {
        failed = true
        if scope.current() && valid() { refresh() }
      }
    }
  }
}
