import NessieUI
import SwiftUI

private let payRoles = ["manager", "approver", "setup", "accountant"]
private let bookRoles = ["reader", "bookkeeper"]

private struct RoleAssignment: Hashable {
  var roles: [String]
  var departments: [String]?

  var json: [String: Any] {
    ["roles": roles, "departmentIds": departments as Any? ?? NSNull()]
  }

  var cashRole: Any { roles.first as Any? ?? NSNull() }

  init(_ row: ChatValue, payroll: Bool) throws {
    let failure = URLError(.badServerResponse)
    if !payroll {
      let role = row["role"]
      guard row.documentFields["role"] != nil, role == .null || bookRoles.contains(role.text) else { throw failure }
      roles = role == .null ? [] : [role.text]
      return
    }
    let assignment = row["assignment"]
    roles = try Self.options(assignment["roles"], choices: payRoles)
    guard let ids = assignment.documentFields["departmentIds"] else { throw failure }
    if ids != .null {
      guard roles.contains("approver"), case .array(let values) = ids, values.count <= 1000,
        values.allSatisfy({ UUID(uuidString: $0.text) != nil }), Set(values).count == values.count
      else { throw failure }
      departments = values.map(\.text)
    }
  }

  static func options(_ list: ChatValue, choices: [String]) throws -> [String] {
    guard case .array(let entries) = list, entries.allSatisfy({ choices.contains($0.text) }),
      Set(entries).count == entries.count else { throw URLError(.badServerResponse) }
    return entries.map(\.text)
  }
}

private struct RoleMember: Hashable {
  let id: String
  let name: String
  let canAssign: [String]
  let own: Bool
  let original: RoleAssignment
}

private struct AccessRoster {
  let members: [RoleMember]
  let departments: [ChatValue]
  let visible: Bool

  init(_ page: ChatValue, session: FinanceSession, payroll: Bool) throws {
    let failure = URLError(.badServerResponse)
    guard page["teamId"].text == session.api.teamID, case .array(let rows) = page["members"],
      Set(rows.map { $0["userId"] }).count == rows.count else { throw failure }
    let available = try RoleAssignment.options(page[payroll ? "available" : "roles"],
                                               choices: payroll ? payRoles : bookRoles)
    visible = payroll || !available.isEmpty
    departments = page["departments"].items
    if payroll {
      guard page["organizationId"].text == session.api.organizationID, case .array = page["departments"],
        departments.allSatisfy({ UUID(uuidString: $0.id) != nil }),
        Set(departments.map(\.id)).count == departments.count
      else { throw failure }
    }
    members = try rows.map { row in
      let id = row["userId"].text
      guard UUID(uuidString: id) != nil else { throw failure }
      let own = payroll ? row.documentFields["selfAssignable"] : nil
      let allowed = try own.map { try RoleAssignment.options($0, choices: payRoles) } ?? available
      let name = own != nil ? financeCopy("payrollRoles.yourself") : row.label
      return RoleMember(id: id, name: name.isEmpty ? id : name, canAssign: allowed, own: own != nil,
                        original: try RoleAssignment(row, payroll: payroll))
    }
  }
}

struct FinanceAccess: View {
  let session: FinanceSession
  @State private var version = 0

  var body: some View {
    FinanceScreen(refresh: { version += 1 }, content: {
      FinanceSettingsTabs(session: session, section: "access", current: { session.active })
      AccessSection(session: session, payroll: false).id("book\(version)")
      AccessSection(session: session, payroll: true).id("pay\(version)")
    })
  }
}

private struct AccessSection: View {
  let session: FinanceSession
  let payroll: Bool
  @State private var selection = ""
  @State private var saving = false
  @State private var notice = ""
  private var path: String { "/api/v1/finance/access" + (payroll ? "/payroll" : "") }

  var body: some View {
    NessieSection(financeCopy(payroll ? "payrollRoles.title" : "access.title")) {
      if !payroll { NessieNotice(financeCopy("access.about")) }
      FinanceRead(session: session, failureKey: failure, load: load) { roster, current, refresh in
        if roster.visible {
          let label = financeCopy("access.person")
          let person = roster.members.first { $0.id == selection }
          NessieFormField(label) {
            NessieSelect(label, selection: Binding(get: { person?.id ?? "" }, set: { selection = $0; notice = "" }),
                         options: [NessieOption("", financeCopy("access.choose"))] +
                           roster.members.map { NessieOption($0.id, $0.name) })
          }
          if let person {
            RoleEditor(member: person, payroll: payroll, departments: roster.departments,
                       changed: { notice = "" }, save: {
              save(person, draft: $0, current: current, refresh: refresh)
            }).id(person)
          }
        }
      }.disabled(saving)
      if saving { NessieSpinner(financeCopy("cash.loading")) }
      if !notice.isEmpty { NessieNotice(financeCopy(notice)) }
    }
  }

  private func failure(_ error: Error) -> String {
    guard (error as? ChatFailure)?.status == 403 else { return "financeNativeSummary.state.unavailable" }
    return payroll ? "payrollRoles.help" : "cash.denied"
  }

  private func load() async throws -> AccessRoster {
    let page = try await session.api.get(path)
    return try AccessRoster(page, session: session, payroll: payroll)
  }

  private func save(_ member: RoleMember, draft: RoleAssignment,
                    current: @escaping () -> Bool, refresh: @escaping () -> Void) {
    guard current(), !saving, member.id == selection else { return }
    var body: [String: Any] = ["teamId": session.api.teamID, "userId": selection]
    if payroll {
      body["organizationId"] = session.api.organizationID
      body["previous"] = member.original.json
      body["assignment"] = draft.json
    } else {
      body["previous"] = member.original.cashRole
      body["role"] = draft.cashRole
    }
    saving = true
    notice = ""
    Task {
      defer { saving = false; if session.active { refresh() } }
      do {
        guard current() else { return }
        _ = try await session.api.get(path, "PUT", body)
        if current() { notice = "access.saved" }
      } catch { if current() { notice = "access.failed" } }
    }
  }
}

private struct RoleEditor: View {
  let member: RoleMember
  let payroll: Bool
  let departments: [ChatValue]
  let changed: () -> Void
  let save: (RoleAssignment) -> Void
  @State private var draft: RoleAssignment?
  private var choice: RoleAssignment { draft ?? member.original }

  var body: some View {
    if payroll { payrollEditor } else { cashEditor }
    NessieButton(financeCopy("access.save"), variant: .primary) { save(choice) }
      .disabled(choice == member.original || (choice.departments?.count ?? 0) > 1000)
      .financeUnsaved(choice != member.original)
  }

  private func edit(_ update: (inout RoleAssignment) -> Void) {
    var value = choice
    update(&value)
    draft = value
    changed()
  }

  private var cashEditor: some View {
    let label = financeCopy("access.role")
    let roles = bookRoles.filter { member.canAssign.contains($0) || member.original.roles.contains($0) }
    return Group {
      NessieFormField(label) {
        NessieSelect(label, selection: Binding(get: { choice.roles.first ?? "" }, set: { role in
          edit { $0.roles = role.isEmpty ? [] : [role] }
        }), options: [NessieOption("", financeCopy("access.none"))] +
          roles.map { NessieOption($0, financeCopy("access." + $0)) })
      }.disabled(!member.original.roles.allSatisfy(member.canAssign.contains))
      NessieNotice(financeCopy("access.scope"))
    }
  }

  @ViewBuilder private var payrollEditor: some View {
    NessieNotice(financeCopy("payrollSetup.sensitive"))
    ForEach(payRoles, id: \.self) { role in
      NessieSwitchRow(financeCopy("payrollRoles." + role), isOn: Binding(
        get: { choice.roles.contains(role) }, set: { checked in
          edit { value in
            value.roles.removeAll { $0 == role }
            if checked { value.roles.append(role) }
            if role == "approver" {
              value.departments = checked ? (member.own ? member.original.departments : []) : nil
            }
          }
        }
      )).disabled(!member.canAssign.contains(role))
    }
    if choice.roles.contains("approver"), !member.own {
      departmentPicker.disabled(!member.canAssign.contains("approver"))
    }
  }

  @ViewBuilder private var departmentPicker: some View {
    NessieNotice(financeCopy("payrollSetup.departments"))
    NessieSwitchRow(financeCopy("payrollRoles.all"), isOn: Binding(
      get: { choice.departments == nil }, set: { all in edit { $0.departments = all ? nil : [] } }
    ))
    if let selected = choice.departments {
      ForEach(departments, id: \.id) { row in
        NessieSwitchRow(row.label, isOn: Binding(get: { selected.contains(row.id) }, set: { checked in
          edit { value in
            value.departments?.removeAll { $0 == row.id }
            if checked { value.departments?.append(row.id) }
          }
        }))
      }
    }
  }
}
