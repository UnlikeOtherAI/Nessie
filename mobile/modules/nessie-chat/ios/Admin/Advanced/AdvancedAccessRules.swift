import NessieUI
import SwiftUI

/// What an access rule covers, in words, and which actions each kind of thing has.
enum AdvancedPolicy {
  static let path = "/api/v1/workflows/policy/rules"
  static let roles = ["*", "owner", "admin", "member", "viewer"]
  static let resources = [
    "agent", "channel", "project", "tool", "session", "task", "finance_draft", "finance_books", "finance_issuer",
    "finance_invoice", "finance_credit", "finance_settlement", "finance_forecast", "finance_cash",
    "finance_cash_recovery", "finance_payroll_people", "finance_payroll_run", "finance_payroll_setup", "admin"
  ]
  private static let ordinary = ["view", "invoke", "create", "edit", "bind", "admin", "approve"]
  /// Finance rules belong to the selected team; every other rule covers the organisation.
  private static let finance = [
    "finance_draft": ["view", "create", "edit", "revoke", "admin"],
    "finance_books": ["view", "admin"],
    "finance_issuer": ["view", "admin"],
    "finance_invoice": ["view", "create", "assign", "edit"],
    "finance_credit": ["view", "create"],
    "finance_settlement": ["view", "create", "link", "revoke"],
    "finance_forecast": ["view", "create"],
    "finance_cash": ["view", "create", "edit", "link", "revoke", "bind"],
    "finance_cash_recovery": ["view"],
    "finance_payroll_people": ["view", "create", "edit"],
    "finance_payroll_run": ["view", "create", "edit", "approve", "export"],
    "finance_payroll_setup": ["view", "admin", "bind"]
  ]

  static func actions(_ resource: String) -> [String] { finance[resource] ?? ordinary }
  static func ofTeam(_ resource: String) -> Bool { finance[resource] != nil }

  static func resource(_ id: String) -> String {
    resources.contains(id) ? adminText("operations.policy.resource." + id) : id
  }

  static func action(_ id: String) -> String {
    ordinary.contains(id) || finance.values.contains { $0.contains(id) }
      ? adminText("operations.policy.action." + id) : id
  }

  static func role(_ id: String) -> String { adminText("operations.policy.role." + (id == "*" ? "all" : id)) }

  static func who(_ rule: ChatValue) -> String {
    let names = rule["bindings"].items.map { binding -> String in
      let id = binding["actorId"].text
      guard binding["actorType"].text == "role" else { return binding["actorType"].text + " " + id }
      return roles.contains(id) ? adminText("operations.policy.rolePhrase." + (id == "*" ? "all" : id)) : id
    }
    return names.isEmpty ? adminText("operations.policy.nobody") : names.joined(separator: ", ")
  }

  static func detail(_ rule: ChatValue) -> String {
    let scope = rule["scope"].text
    let named = ["scope": scope, "id": String(rule["scopeId"].text.prefix(8))]
    return adminText("operations.policy.ruleApplies", [
      "roles": who(rule),
      "scope": scope == "organization" ? adminText("operations.policy.wholeOrganisation")
        : adminText("operations.policy.scopeNamed", named),
      "priority": AdvancedCopy.number(rule["priority"].advancedNumber ?? 0)
    ])
  }

  static func consequence(_ rule: ChatValue) -> String {
    let words = adminText("operations.policy.ruleDeleteBody", [
      "resource": resource(rule["resourceType"].text), "action": action(rule["action"].text), "roles": who(rule)
    ])
    return rule["defaultRule"].text == "restored"
      ? words + " " + adminText("operations.policy.protectedDeleteBody") : words
  }

  static func hint(_ resource: String) -> String? {
    switch resource {
    case "finance_draft": return adminText("operations.policy.financeDraftScope")
    case "finance_books": return adminText("operations.policy.financeBooksScope")
    case "finance_cash": return adminText("operations.policy.financeCashReceiptScope")
    case "finance_cash_recovery": return adminText("operations.policy.financeCashRecoveryScope")
    default: return ofTeam(resource) ? adminText("operations.policy.financeNativeScope") : nil
    }
  }
}

/// The rules on who may do what. The ones every organisation needs cannot be deleted.
struct AdvancedAccessRulesScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var creating = false
  @State private var doomed: ChatValue?

  var body: some View {
    AdminScreen(
      title: adminText("operations.rootPages.accessRulesTitle"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedText(adminText("operations.policy.defaultRulesDescription"))
      AdvancedButton(adminText("operations.policy.createTitle"), variant: .primary) { creating = true }
      AdvancedOutcome(actions: actions)
      AdvancedServerPages(
        session: session, path: AdvancedPolicy.path, version: actions.version,
        failure: adminText("operations.rootPages.accessRulesLoadFailed")
      ) { rules in
        if rules.isEmpty {
          NessieEmptyState(adminText("operations.rootPages.noAccessRules"))
        } else {
          NessieSection(adminText("operations.policy.rules")) {
            ForEach(rules, id: \.id) { rule in row(rule) }
          }
        }
      }
    }
    .nessieSheet(adminText("operations.policy.createTitle"), isPresented: $creating, size: .large) {
      AdvancedAccessRuleForm(session: session) {
        creating = false
        actions.refresh()
      }
    }
    .nessieConfirm(
      adminText("operations.rootPages.deleteAccessRuleTitle"), isPresented: .advancedPresence($doomed),
      message: doomed.map(AdvancedPolicy.consequence) ?? "", confirmTitle: adminText("operations.policy.deleteRule"),
      cancelTitle: adminText("common.cancel")
    ) {
      guard let doomed else { return }
      actions.run("delete", saying: adminText("operations.policy.deleteFailed")) {
        try await session.delete(AdvancedPolicy.path + "/" + advancedSegment(doomed.id))
        actions.refresh()
      }
    }
  }

  private func row(_ rule: ChatValue) -> some View {
    let kept = rule["defaultRule"].text
    let allowed = rule["effect"].text == "allow"
    let removable = kept != "protected"
    let title = AdvancedPolicy.resource(rule["resourceType"].text) + " · "
      + AdvancedPolicy.action(rule["action"].text)
    return NessieListRow(
      title,
      subtitle: [AdvancedPolicy.detail(rule), removable ? "" : adminText("operations.policy.cannotDelete")]
        .filter { !$0.isEmpty }.joined(separator: "\n"),
      meta: kept.isEmpty ? nil : adminText("operations.policy.default"),
      accessory: .pill(
        allowed ? adminText("operations.policy.allow") : adminText("operations.policy.deny"),
        tone: allowed ? .success : .danger),
      subtitleLines: 5, action: removable ? { doomed = rule } : nil)
  }
}

private struct AdvancedAccessRuleForm: View {
  let session: AdminSession
  let saved: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var resource = "agent"
  @State private var action = "view"
  @State private var effect = "allow"
  @State private var role = "*"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedChoice(
        label: adminText("operations.policy.resourceType"), selection: $resource,
        options: AdvancedPolicy.resources.map { NessieOption($0, AdvancedPolicy.resource($0)) })
      if let hint = AdvancedPolicy.hint(resource) { AdvancedNotice(hint) }
      AdvancedChoice(
        label: adminText("operations.policy.actionLabel"), selection: $action,
        options: AdvancedPolicy.actions(resource).map { NessieOption($0, AdvancedPolicy.action($0)) })
      AdvancedChoice(
        label: adminText("operations.policy.effect"), selection: $effect,
        options: [
          NessieOption("allow", adminText("operations.policy.allow")),
          NessieOption("deny", adminText("operations.policy.deny"))
        ])
      AdvancedChoice(
        label: adminText("operations.policy.roleLabel"), selection: $role,
        options: AdvancedPolicy.roles.map { NessieOption($0, AdvancedPolicy.role($0)) })
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("operations.policy.create"), variant: .primary, loading: actions.busy != nil, action: create)
    }
    .onChange(of: resource) { _, next in
      if !AdvancedPolicy.actions(next).contains(action) { action = "view" }
    }
  }

  private func create() {
    let team = AdvancedPolicy.ofTeam(resource)
    let scope = team ? session.viewer.teamID : session.viewer.organizationID
    let body: [String: Any] = [
      "resourceType": resource, "action": action, "effect": effect,
      "bindings": [["actorType": "role", "actorId": role]],
      "scope": team ? "team" : "organization", "scopeId": scope, "priority": 100
    ]
    actions.run("create", saying: adminText("operations.policy.createFailed")) {
      guard !scope.isEmpty else { throw ChatFailure(message: "", status: 403) }
      try await session.post(AdvancedPolicy.path, body)
      saved()
    }
  }
}
