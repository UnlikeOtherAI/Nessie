import NessieUI
import SwiftUI

/// Usage and limits: credit budgets, storage quotas, and Nessie's own record of what was used. Each part shows
/// to whoever it is for.
struct OrgUsage: View {
  let session: AdminSession

  var body: some View {
    OrgScreen(session: session, title: adminText("operations.rootPages.usageTitle")) {
      OrgLoaded(
        session: session, path: OrgBillings.path("/capability"), failure: adminText("billing.cycles.managerOnly")
      ) { answer, _ in
        if answer["data"]["scope"]["userId"].text.isEmpty {
          OrgNote(adminText("billing.cycles.managerOnly"), tone: .warning)
        } else {
          OrgBudgets(session: session, manages: answer["data"]["canManageBilling"].yes)
        }
      }
      if session.viewer.isOwnerOrAdmin { OrgStorageQuotas(session: session) }
      if session.viewer.superAdmin { OrgLocalUsage(session: session) }
    }
  }
}

/// Tokens, money and sizes of the local record, which is not the customer's bill.
private enum OrgMeter {
  static let gigabyte = 1_073_741_824.0

  static func dollars(_ amount: Double) -> String {
    let formatter = NumberFormatter()
    formatter.locale = chatLocale()
    formatter.numberStyle = .currency
    formatter.currencyCode = "USD"
    return formatter.string(from: NSNumber(value: amount)) ?? String(amount)
  }

  /// Fully unpriced usage must not look like it was free.
  static func estimate(_ row: ChatValue) -> String {
    let unpriced = row["unpricedTokens"].orgNumber ?? 0
    return unpriced > 0 && unpriced >= row["totalTokens"].orgNumber ?? 0
      ? adminText("opsBudget.presentation.noPrice") : dollars(row["estimatedCost"].orgNumber ?? 0)
  }

  /// How much of what the models read came from a cache; nil when nothing was read.
  static func cached(_ row: ChatValue) -> String? {
    let kept = row["cacheReadTokens"].orgNumber ?? 0
    let read = kept + (row["inputTokens"].orgNumber ?? 0)
    guard read > 0 else { return nil }
    let formatter = NumberFormatter()
    formatter.locale = chatLocale()
    formatter.numberStyle = .percent
    formatter.maximumFractionDigits = 0
    return formatter.string(from: NSNumber(value: kept / read))
  }

  static func bytes(_ bytes: Double) -> String {
    let units = [
      adminText("opsBudget.presentation.units.B"), adminText("opsBudget.presentation.units.KB"),
      adminText("opsBudget.presentation.units.MB"), adminText("opsBudget.presentation.units.GB"),
      adminText("opsBudget.presentation.units.TB"),
    ]
    var value = max(0, bytes)
    var unit = 0
    while value >= 1024, unit < units.count - 1 {
      value /= 1024
      unit += 1
    }
    return OrgFormat.number(value, digits: unit == 0 ? 0 : value >= 10 ? 1 : 2) + " " + units[unit]
  }
}

/// The credit budgets UnlikeOtherAI holds for this team. Nessie creates none; a billing manager replaces or
/// deletes an older one that stops paid work at its cap.
private struct OrgBudgets: View {
  let session: AdminSession
  let manages: Bool
  @State private var projects: [ChatValue] = []

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.base + "/credit-budgets", failure: adminText("billing.budgets.loadError")
    ) { answer, reload in
      let budgets = answer["data"]["budgets"].items
      if budgets.isEmpty {
        NessieSection(adminText("billing.budgets.title"), footer: adminText("billing.budgets.intro")) {
          NessieListRow(adminText("billing.budgets.empty"), titleLines: 3)
        }
      } else {
        OrgNote(adminText("billing.budgets.intro"))
      }
      ForEach(budgets, id: \.self) { budget in
        OrgBudget(session: session, budget: budget, subject: subject(budget), manages: manages, reload: reload)
          .id(budget["policy_id"].text)
      }
    }
    .task { projects = (try? await session.get("/api/v1/tasks/projects"))?.items ?? [] }
  }

  private func subject(_ budget: ChatValue) -> String {
    let id = budget["scope_id"].text
    switch budget["scope_type"].text {
    case "project": return projects.first { $0.id == id }?["name"].text ?? id
    case "run": return id
    default: return ""
    }
  }
}

private struct OrgBudget: View {
  /// The rules Nessie writes. Neither stops paid work.
  private static let rules = ["off", "unlimited"]

  let session: AdminSession
  let budget: ChatValue
  let subject: String
  let manages: Bool
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var chosen: String?
  @State private var deleting = false

  private var mode: String { chosen ?? budget["mode"].text }

  var body: some View {
    let scope = budget["scope_type"].text
    let period = budget["period"].text
    let name = [
      adminText("billing.budgets.scope.\(scope)"), adminText("billing.budgets.period.\(period)"), subject,
    ].filter { !$0.isEmpty }.joined(separator: " · ")
    NessieSection(
      footer: manages && !Self.rules.contains(mode) ? adminText("billing.budgets.olderHint") : nil
    ) {
      HStack(spacing: 0) {
        NessieListRow(name, subtitle: detail, subtitleLines: 6)
        if manages, !action.busy {
          NessieMoreButton(items: [
            NessieMenuItem(adminText("billing.budgets.delete"), icon: .trash, destructive: true) { deleting = true }
          ])
        }
      }
    }
    .nessieConfirm(
      adminText("billing.budgets.deleteTitle"), isPresented: $deleting,
      message: adminText("billing.budgets.deleteBody"), confirmTitle: adminText("billing.budgets.delete"),
      cancelTitle: adminText("common.cancel"), onConfirm: delete)
    if manages {
      OrgSelect(
        label: adminText("billing.budgets.modeFor", ["budget": name]), value: mode,
        options: ((Self.rules.contains(mode) ? [] : [mode]) + Self.rules).map { NessieOption($0, Self.name($0)) },
        choose: choose)
    }
    OrgSaved(action: action)
  }

  private static func name(_ mode: String) -> String { adminText("billing.budgets.mode.\(mode)") }

  private var detail: String {
    let limit = budget["limit_credits"].text
    let left = budget["remaining_credits"].text
    var lines = [Self.name(mode)]
    if !limit.isEmpty { lines[0] += " · " + adminText("billing.budgets.limit", ["amount": OrgFormat.decimal(limit)]) }
    lines.append(
      adminText(
        "billing.budgets.spentHeld",
        [
          "spent": OrgFormat.decimal(budget["spent_credits"].text),
          "held": OrgFormat.decimal(budget["held_credits"].text),
        ]))
    if !limit.isEmpty {
      lines.append(
        left.isEmpty
          ? adminText("billing.budgets.unknownRemaining")
          : adminText("billing.budgets.remaining", ["amount": OrgFormat.decimal(left)]))
    }
    return lines.joined(separator: "\n")
  }

  private func choose(_ rule: String) {
    let scope = budget["scope_type"].text
    var body: [String: Any] = [
      "scope_type": scope, "period": budget["period"].text, "mode": rule, "limit_credits": NSNull(),
      "warn_threshold_percent": 100, "degrade_model": NSNull(), "degrade_provider": NSNull(),
      "expected_version": budget["version"].count,
    ]
    if scope == "project" || scope == "run" { body["scope_id"] = budget["scope_id"].text }
    chosen = rule
    write { try await session.put(OrgBillings.base + "/credit-budgets", body) }
  }

  private func delete() {
    let path = OrgBillings.base + "/credit-budgets/" + orgQuery(budget["policy_id"].text)
    write { try await session.delete(path, ["expected_version": budget["version"].count]) }
  }

  private func write(_ work: @escaping @MainActor () async throws -> Void) {
    action.run(message: {
      // Refused: the row goes back to what is stored, read again after somebody else's change.
      chosen = nil
      reload()
      return ($0 as? ChatFailure)?.status == 409
        ? adminText("common.autosave.conflict") : adminText("billing.budgets.saveError")
    }) {
      try await work()
      reload()
    }
  }
}

/// How much each place may store, beside what it does.
private struct OrgStorageQuotas: View {
  let session: AdminSession
  @State private var editing: ChatValue?

  var body: some View {
    OrgLoaded(
      session: session, path: "/api/v1/billing-platform/storage/quotas",
      failure: adminText("billing.storage.loadError")
    ) { answer, reload in
      NessieSection(adminText("billing.storage.title"), footer: adminText("billing.storage.intro")) {
        ForEach(answer["data"]["quotas"].items, id: \.self) { quota in
          let limit = quota["limitBytes"].text
          NessieListRow(
            quota["name"].text,
            subtitle: adminText(
              "billing.storage.used",
              [
                "used": OrgMeter.bytes(Double(quota["usedBytes"].text) ?? 0),
                "limit": Double(limit).map(OrgMeter.bytes) ?? adminText("billing.storage.unlimited"),
              ]), accessory: .chevron
          ) { editing = quota }
        }
      }
      .nessieSheet(editing?["name"].text ?? "", isPresented: .orgPresent($editing)) {
        if let editing {
          OrgStorageLimit(session: session, quota: editing) {
            self.editing = nil
            reload()
          }
        }
      }
    }
  }
}

private struct OrgStorageLimit: View {
  let session: AdminSession
  let quota: ChatValue
  let saved: () -> Void
  @StateObject private var action = OrgAction()
  @State private var typed: String
  @State private var invalid = false

  init(session: AdminSession, quota: ChatValue, saved: @escaping () -> Void) {
    self.session = session
    self.quota = quota
    self.saved = saved
    let held = Double(quota["limitBytes"].text).map { $0 / OrgMeter.gigabyte }
    _typed = State(initialValue: held.map { $0 == $0.rounded() ? String(Int64($0)) : String($0) } ?? "")
  }

  var body: some View {
    OrgField(
      label: adminText("billing.storage.limitFor", ["scope": quota["name"].text]), text: $typed,
      help: adminText("billing.storage.limitLabel"),
      error: invalid ? adminText("billing.storage.limitInvalid") : nil, placeholder: "GB"
    )
    .keyboardType(.decimalPad)
    .onChange(of: typed) { _, _ in invalid = false }
    OrgProblem(action: action)
    OrgButton(title: adminText("common.save"), primary: true, loading: action.busy, run: save)
  }

  private func save() {
    let text = typed.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
    let bytes = Double(text).map { ($0 * OrgMeter.gigabyte).rounded() }
    // Whole bytes a JSON reader can hold exactly.
    if !text.isEmpty {
      guard let bytes, bytes.isFinite, bytes >= 0, bytes <= 9_007_199_254_740_991 else {
        invalid = true
        return
      }
    }
    var limit: Any = NSNull()
    if let bytes { limit = String(Int64(bytes)) }
    var body: [String: Any] = ["scopeType": quota["scopeType"].text, "limitBytes": limit]
    if quota["scopeType"].text == "project" { body["scopeId"] = quota["scopeId"].text }
    action.run(message: { _ in adminText("billing.storage.saveError") }) {
      try await session.put("/api/v1/billing-platform/storage/quotas", body)
      saved()
    }
  }
}

/// What each team, agent or person used, from Nessie's own records, for whoever runs this install.
private struct OrgLocalUsage: View {
  let session: AdminSession
  @State private var by: String
  @State private var period: String

  init(session: AdminSession) {
    self.session = session
    let subject = session.query["by"] ?? ""
    let span = session.query["period"] ?? ""
    _by = State(initialValue: ["team", "agent", "person"].contains(subject) ? subject : "team")
    _period = State(initialValue: ["week", "month", "year"].contains(span) ? span : "month")
  }

  var body: some View {
    // The web links two words of this sentence; here the links are rows of their own.
    let about = adminText("operations.telemetry.localUsage.description")
      .replacingOccurrences(of: "</?(?:billing|modelPricing)>", with: "", options: .regularExpression)
    NessieSection(adminText("operations.telemetry.localUsage.title"), footer: about) {
      NessieListRow(adminText("opsBudget.pricing.title"), leading: .icon(.pricing), accessory: .chevron) {
        session.open("/admin/advanced/pricing")
      }
      NessieListRow(adminText("billing.title"), leading: .icon(.credits), accessory: .chevron) {
        session.open("/admin/billing")
      }
    }
    NessieTabStrip(
      selection: $by,
      tabs: ["team", "agent", "person"].map { NessieTab($0, adminText("operations.telemetry.localUsage.by.\($0)")) })
    NessieSegmentedControl(
      adminText("operations.telemetry.localUsage.periodLabel"), selection: $period,
      options: ["week", "month", "year"].map {
        NessieOption($0, adminText("operations.telemetry.localUsage.period.\($0)"))
      }
    )
    .nessiePageMargin()
    OrgLoaded(
      session: session, path: "/api/v1/billing-platform/ledger/usage?by=\(by)&period=\(period)",
      failure: adminText("operations.telemetry.localUsage.loadFailed")
    ) { answer, _ in
      usage(answer["data"])
    }
  }

  @ViewBuilder private func usage(_ data: ChatValue) -> some View {
    let span = data["period"].text
    let phrase = adminText("operations.telemetry.localUsage.periodPhrase.\(span)")
    let rows = data["rows"].items
    NessieSection {
      NessieListRow(
        adminText(
          "operations.telemetry.localUsage.totalDescription",
          [
            "tokens": tokens(data, "totalTokens"), "period": phrase,
            "amount": OrgMeter.dollars(data["estimatedCost"].orgNumber ?? 0),
          ]),
        subtitle: OrgMeter.cached(data).map {
          adminText(
            "operations.telemetry.localUsage.cacheDescription",
            ["share": $0, "tokens": tokens(data, "cacheReadTokens")])
        }, titleLines: 4, subtitleLines: 4)
    }
    if (data["unpricedTokens"].orgNumber ?? 0) > 0 {
      NessieNotice(
        adminText("operations.telemetry.localUsage.unpricedNotice", ["count": tokens(data, "unpricedTokens")]),
        tone: .warning
      ) {
        NessieButton(adminText("operations.telemetry.localUsage.setPrice"), size: .compact) {
          session.open("/admin/advanced/pricing")
        }
      }
      .nessiePageMargin()
    }
    if rows.isEmpty {
      NessieEmptyState(adminText("operations.telemetry.localUsage.empty", ["period": phrase]), icon: .barChart)
    } else {
      OrgPaged(rows: rows) { shown in
        NessieSection { ForEach(shown, id: \.self) { row($0) } }
      }
    }
  }

  private func row(_ row: ChatValue) -> some View {
    let id = row["kind"].text == "named" && !row["name"].text.isEmpty ? row["id"].text : ""
    let place = by == "agent" ? "/admin/agents/" : by == "team" ? "/admin/teams/" : ""
    let opens = !id.isEmpty && !place.isEmpty
    return NessieDataRow(
      name(row),
      subtitle: row["kind"].text == "private_agents"
        ? adminText("operations.telemetry.localUsage.privateNames") : nil,
      amount: OrgMeter.estimate(row),
      cells: [
        NessieDataCell(
          adminText("operations.telemetry.localUsage.title"),
          adminText("operations.telemetry.localUsage.tokensCount", ["count": tokens(row, "totalTokens")])),
        NessieDataCell(adminText("operations.telemetry.localUsage.fromCache"), OrgMeter.cached(row) ?? "—"),
      ],
      action: opens ? { session.open(place + orgQuery(id)) } : nil)
  }

  private func name(_ row: ChatValue) -> String {
    let kind = row["kind"].text
    if kind == "named" {
      let name = row["name"].text
      return name.isEmpty ? adminText("operations.telemetry.localUsage.unnamed") : name
    }
    let title = adminText("operations.telemetry.localUsage.rows.\(by).\(kind)")
    guard kind == "private_agents", (row["count"].orgNumber ?? 0) > 0 else { return title }
    return title + " "
      + adminText("operations.telemetry.localUsage.privateAgentsCount", ["count": tokens(row, "count")])
  }

  private func tokens(_ row: ChatValue, _ field: String) -> String {
    OrgFormat.number(row[field].orgNumber ?? 0)
  }
}
