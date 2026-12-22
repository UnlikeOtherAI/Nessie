import NessieUI
import SwiftUI

func setupCopy(_ key: String) -> String { financeCopy("payrollSetup." + key) }

private func setupFailure(_ error: Error) -> String {
  switch (error as? ChatFailure)?.status {
  case 403: return "payrollSetup.denied"
  case 409: return "payrollSetup.conflict"
  default: return "payrollSetup.failed"
  }
}

func effectiveEmployer(_ employer: ChatValue, today: String) -> ChatValue {
  let versions = employer["versions"].items
  return versions.filter { $0["effectiveOn"].text <= today }.max {
    ($0["effectiveOn"].text, $0["revision"].count) < ($1["effectiveOn"].text, $1["revision"].count)
  } ?? versions.first ?? .null
}

struct PayrollSetupScope {
  let data: ChatValue
  let select: (String) -> Void
  let save: ([String: Any]) -> Void
  var editable: Bool { data["canEdit"].yes }
  var today: String { data["today"].text }
  var employers: [ChatValue] { data["employers"].items }
}

struct FinancePayrollSetup: View {
  let session: FinanceSession
  @State private var saving = false
  @State private var version = 0
  @State private var notice = ""
  private var area: String { session.route.params["section"] ?? "payroll" }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { if !saving { version += 1 } } }, content: {
      FinanceSettingsTabs(session: session, section: area, current: { session.active && !saving })
      if !notice.isEmpty { NessieNotice(financeCopy(notice)).nessiePageMargin() }
      if saving { NessieSpinner(financeCopy("cash.loading")) }
      FinanceRead(session: session, failureKey: setupFailure, load: load) { data, current, refresh in
        let scope = PayrollSetupScope(data: data, select: { id in
          if current() { session.open(session.settingsAddress("employers", employer: id)) }
        }, save: { command in
          if data["canEdit"].yes { submit(command, current: current, refresh: refresh) }
        })
        if area == "payroll" {
          PayrollPreferences(scope: scope).id(data["revision"])
        } else if let id = session.route.params["employer"] {
          detail(id, scope: scope)
        } else {
          employers(scope)
        }
      }.id(version).disabled(saving)
    })
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("payroll/setup")
    guard LedgerAddress.day(data["today"].text), case .number = data["revision"],
      case .flag = data["canEdit"], case .array = data["employers"], case .object = data["settings"],
      data["employers"].items.allSatisfy({ employer in
        UUID(uuidString: employer.id) != nil && !employer["versions"].items.isEmpty &&
          employer["departments"].items.allSatisfy { UUID(uuidString: $0.id) != nil }
      }) else { throw URLError(.badServerResponse) }
    return data
  }

  @ViewBuilder private func detail(_ id: String, scope: PayrollSetupScope) -> some View {
    if let row = scope.employers.first(where: { $0.id == id }) {
      EmployerForm(scope: scope, employer: row).id(row["revision"])
      PayrollDepartments(scope: scope, employer: row)
    } else if id == "new", scope.editable {
      EmployerForm(scope: scope, employer: .null)
    } else {
      NessieSection { NessieButton(setupCopy("back")) { scope.select("") } }
    }
  }

  private func employers(_ scope: PayrollSetupScope) -> some View {
    NessieSection(setupCopy("employers")) {
      if scope.editable {
        NessieButton(setupCopy("addEmployer"), variant: .primary) { scope.select("new") }
      }
      ForEach(scope.employers, id: \.id) { row in
        let country = row["country"].text
        let name = effectiveEmployer(row, today: scope.today)["details"]["legalName"].text
        let region = chatLocale().localizedString(forRegionCode: country) ?? country
        let people = setupCopy("people") + " · " + String(row["people"].count)
        NessieListRow(name, subtitle: region + " · " + people, accessory: .chevron) { scope.select(row.id) }
      }
    }
  }

  private func submit(_ command: [String: Any], current: @escaping () -> Bool, refresh: @escaping () -> Void) {
    guard current(), !saving else { return }
    saving = true
    notice = ""
    Task {
      defer { saving = false }
      do {
        _ = try await session.submit("payroll/setup", command: command, current: current) {
          UUID(uuidString: $0.id) != nil
        }
        guard current() else { return }
        notice = "drafts.states.saved"
        if ["employer", "details"].contains(command["action"] as? String ?? "") {
          session.open(session.settingsAddress("employers"))
        }
        refresh()
      } catch { if current() { notice = setupFailure(error) } }
    }
  }
}
