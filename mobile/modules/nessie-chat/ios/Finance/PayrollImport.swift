import NessieUI
import SwiftUI

struct PayrollImport: View {
  let scope: PayrollScope
  private var route: FinanceRoute { scope.session.route }

  var body: some View {
    let target = PayrollTarget(id: route.recordID ?? "", hours: route.params["kind"] == "hours")
    let history = route.params["view"] == "history"
    let receipt = route.params["import"] != nil
    if receipt || history {
      NessieSection {
        if target.people {
          let path = target.route + (receipt ? "?view=history" : "")
          NessieListRow(importCopy(receipt ? "history" : "people"), accessory: .chevron) { scope.open(path) }
        } else {
          scope.link("period", scope.runPath)
        }
      }
      PayrollImportHistory(scope: scope, hours: target.hours)
    } else if scope.book.allows(target.people ? "employee" : "entry") {
      PayrollImportFlow(scope: scope, target: target)
    } else { NessieNotice(payrollCopy("denied")).nessiePageMargin() }
  }
}

private struct PayrollImportFlow: View {
  let scope: PayrollScope
  let target: PayrollTarget
  @EnvironmentObject private var files: FinanceFiles
  @State private var selected = ""
  @State private var paste = ""
  @State private var source = [String: String]()
  @State private var employerID = ""
  @State private var duplicate: ChatValue = .null
  @State private var input: PayrollColumns?
  @State private var preview: ChatValue = .null
  @State private var token = ""
  @State private var key = ""
  @State private var busy = false
  @State private var errorKey = ""

  private var employer: String {
    let rows = scope.book.employers
    return target.people && rows.count == 1 ? rows[0].id : selected
  }

  var body: some View {
    NessieSection(target.title) {
      if busy { NessieSpinner(importCopy("check")) }
      if !errorKey.isEmpty { NessieNotice(importCopy(errorKey)) }
      if input != nil {
        NessieButton(importCopy(preview == .null ? "choose" : "map")) {
          if preview == .null { input = nil } else { preview = .null }
          errorKey = ""
          token = ""
        }.disabled(busy)
      } else if target.people {
        NessieListRow(importCopy("history"), accessory: .chevron) { scope.open(target.route + "?view=history") }
      }
    }
    Group {
      if let input {
        review(input)
      } else { choose }
    }.disabled(busy)
      .financeUnsaved(!paste.isEmpty || files.selection != nil || input != nil)
  }

  @ViewBuilder private var choose: some View {
    if target.people {
      NessieSection { PayrollEmployer(scope: scope, selected: $selected) }
        .onChange(of: selected) { _, _ in duplicate = .null }
    }
    if !target.people || !scope.book.employers.isEmpty {
      NessieSection(importCopy("choose")) {
        NessieNotice(importCopy("limits"))
        if let file = files.selection {
          NessieValueRow(importCopy("file"), value: file.filename)
          NessieButton(payrollCopy("remove")) { files.selection = nil }
        } else {
          NessieButton(importCopy("file")) {
            files.payroll = true
            files.failed = false
            files.picking = true
          }
          let title = importCopy("paste")
          NessieFormField(title) { NessieTextArea(title, text: $paste) }
        }
        if files.failed { NessieNotice(importCopy("readError")) }
        NessieButton(importCopy("map"), variant: .primary) { perform("readError", inspect) }
          .disabled((paste.isEmpty && files.selection == nil) || (target.people && employer.isEmpty))
        if duplicate != .null {
          let day = financeInstant(duplicate["date"].text)
          NessieNotice(importCopy("duplicate", ["date": day]))
          NessieListRow(importCopy("open"), accessory: .chevron) { scope.open(target.receipt(duplicate.id)) }
        }
      }
      .onChange(of: paste) { _, _ in duplicate = .null }
      .onChange(of: files.selection) { _, _ in duplicate = .null }
    }
  }

  @ViewBuilder private func review(_ value: PayrollColumns) -> some View {
    let binding = Binding(get: { input ?? value }, set: { input = $0; token = "" })
    let map = preview == .null
    NessieSection(importCopy(map ? "map" : "check")) {
      NessieValueRow(importCopy("file"), value: source["name"] ?? "")
    }
    if map {
      PayrollMap(target: target, input: binding)
    } else {
      PayrollImportRows(scope: scope, target: target, preview: preview, input: binding)
    }
    NessieSection {
      if token.isEmpty {
        NessieButton(importCopy(map ? "check" : "recheck"), variant: .primary) { perform("mapError", check) }
      } else {
        NessieButton(importCopy("apply"), variant: .primary) { perform("failure", apply) }
      }
      if !errorKey.isEmpty { NessieNotice(importCopy(errorKey)) }
    }
  }

  private func perform(_ failure: String, _ work: @escaping () async throws -> Void) {
    guard scope.current(), !busy else { return }
    busy = true
    errorKey = ""
    Task {
      defer { busy = false }
      do { try await work() } catch { if scope.current() { errorKey = failure } }
    }
  }

  private func inspect() async throws {
    let data = files.selection?.bytes ?? Data(paste.utf8)
    guard (1...262_144).contains(data.count) else { throw URLError(.dataLengthExceedsMaximum) }
    source = ["name": files.selection?.filename ?? "clipboard.tsv", "bytes": data.base64EncodedString()]
    employerID = target.people ? employer : ""
    var body: [String: Any] = ["source": source]
    if target.people { body["employerId"] = employerID }
    let result = try await scope.session.api.get(target.path + "/inspect", "POST", body)
    guard scope.current() else { return }
    duplicate = result["duplicate"]
    if duplicate == .null {
      input = try PayrollColumns(result, target: target)
      key = UUID().uuidString.lowercased()
      preview = .null
      token = ""
    }
  }

  private func check() async throws {
    guard let input else { return }
    let body: [String: Any] = ["source": source, "choices": input.choices(employer: employerID)]
    let result = try await scope.session.api.get(target.path + "/check", "POST", body)
    guard case .array(let rows) = result["rows"], case .array = result["totals"],
      rows.allSatisfy({ (2...202).contains($0["row"].count) }),
      result["token"] == .null || result["token"].text.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
    else { throw URLError(.badServerResponse) }
    guard scope.current() else { return }
    preview = result
    token = result["token"].text
  }

  private func apply() async throws {
    guard let input, !token.isEmpty, token == preview["token"].text else { return }
    let body: [String: Any] = [
      "source": source, "choices": input.choices(employer: employerID), "key": key, "token": token
    ]
    let receipt = try await scope.session.api.get(target.path + "/apply", "POST", body)
    guard receipt["key"].text == key, receipt.id == key else { throw URLError(.badServerResponse) }
    if scope.current() {
      files.selection = nil
      scope.open(target.receipt(key))
    }
  }
}
