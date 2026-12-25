import NessieUI
import SwiftUI

/// The words and the rules of one tool of the registry.
enum AdvancedTool {
  static let base = "/api/v1/integrations/mcp/tools"

  /// Built-in ticket tools are written in English on the server; people read them in their own language.
  static func words(_ tool: ChatValue) -> (label: String, detail: String) {
    if tool["builtin"].yes {
      switch tool["toolId"].text {
      case "clients_support_report":
        return (adminText("workflowTools.tickets.support"), adminText("workflowTools.tickets.supportDescription"))
      case "ticket_search":
        return (adminText("workflowTools.tickets.search"), adminText("workflowTools.tickets.searchDescription"))
      case "ticket_document_link_add":
        return (adminText("workflowTools.tickets.link"), adminText("workflowTools.tickets.linkDescription"))
      default: break
      }
    }
    return (tool["label"].text, tool["description"].text)
  }

  static func kind(_ tool: ChatValue) -> String {
    let source = ["mcp-remote": "mcp", "interactive-session": "session"][tool["source"].text]
      ?? tool["source"].text
    return [
      adminText("workflowTools.badge.source." + source),
      adminText("workflowTools.transport." + tool["transport"].text)
    ].joined(separator: " · ")
  }

  static func status(_ tool: ChatValue) -> (String, NessieTone) {
    switch tool["status"].text {
    case "pending_review": return (adminText("workflowTools.status.pendingReview"), .warning)
    case "active": return (adminText("workflowTools.status.active"), .success)
    default: return (adminText("workflowTools.status.disabled"), .neutral)
    }
  }

  static func reviewable(_ tool: ChatValue) -> Bool {
    !tool["builtin"].yes && !tool["mcpInstanceId"].advancedIsNull && tool["managedProductSlug"].advancedIsNull
  }

  static func tags(_ tool: ChatValue) -> [String] { tool["tags"].items.map(\.text) }
}

/// Every tool an agent can be given, the review of the ones a connector brought, and the end of the team.
struct AdvancedToolsScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var source: String
  @State private var status: String
  @State private var search: String
  @State private var tag = ""
  @State private var chosen = Set<String>()
  @State private var reviewing = false
  @State private var danger = false

  private static let sources = ["all", "builtin", "custom", "mcp-remote", "interactive-session"]

  init(session: AdminSession) {
    self.session = session
    let query = session.query
    let asked = query["source"] ?? "all"
    _source = State(initialValue: (Self.sources + ["danger"]).contains(asked) ? asked : "all")
    let state = query["status"] ?? "all"
    _status = State(initialValue: ["active", "pending_review", "disabled"].contains(state) ? state : "all")
    _search = State(initialValue: query["search"] ?? "")
  }

  var body: some View {
    AdminScreen(
      title: adminText("workflowTools.page.advanced"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AdvancedChoice(
          label: adminText("workflowTools.page.filterSource"), selection: $source,
          options: (Self.sources + (danger ? ["danger"] : [])).map { NessieOption($0, named($0)) })
        if source == "danger" {
          AdvancedArchiveTeam(session: session, refresh: actions.version)
        } else if session.viewer.isOwnerOrAdmin {
          if session.query["deepWaterInstance"] != nil {
            AdvancedResearch(session: session, refresh: actions.version)
          }
          registry
        } else {
          NessieEmptyState(adminText("common.adminAccessRequired"))
        }
      }
      .task(id: actions.version) { await readDanger() }
    }
  }

  private func named(_ source: String) -> String {
    switch source {
    case "builtin": return adminText("workflowTools.source.builtin")
    case "custom": return adminText("workflowTools.source.custom")
    case "mcp-remote": return adminText("shell.adminNav.adminNavigation.items.apps")
    case "interactive-session": return adminText("workflowTools.source.session")
    case "danger": return adminText("settings.danger.title")
    default: return adminText("workflowTools.source.all")
    }
  }

  private func readDanger() async {
    guard session.viewer.isUOA, !session.viewer.teamID.isEmpty else { return }
    let path = "/api/v1/identity/teams/" + advancedSegment(session.viewer.teamID) + "/archive/access"
    if let access = try? await session.get(path) { danger = access["visible"].yes }
  }

  @ViewBuilder private var registry: some View {
    NessieSearchField(text: $search, placeholder: adminText("workflowTools.page.searchPlaceholder"))
      .nessiePageMargin()
    AdvancedChoice(
      label: adminText("workflowTools.page.filterStatus"), selection: $status,
      options: [
        NessieOption("all", adminText("workflowTools.status.any")),
        NessieOption("active", adminText("workflowTools.status.active")),
        NessieOption("pending_review", adminText("workflowTools.status.pendingReview")),
        NessieOption("disabled", adminText("workflowTools.status.disabled"))
      ])
    AdvancedRead(
      key: source + "|" + status, version: actions.version,
      failure: adminText("workflowTools.detail.loadToolsError"),
      load: {
        try await session.get(advancedPath(AdvancedTool.base, [
          ("source", source == "all" ? nil : source), ("status", status == "all" ? nil : status)
        ])).items
      },
      content: { tools in list(tools) })
  }

  @ViewBuilder private func list(_ tools: [ChatValue]) -> some View {
    let tags = Set(tools.flatMap(AdvancedTool.tags)).union(tag.isEmpty ? [] : [tag]).sorted()
    let shown = narrowed(tools)
    let selected = shown.filter { AdvancedTool.reviewable($0) && chosen.contains($0.id) }
    if !tags.isEmpty {
      AdvancedChoice(
        label: adminText("workflowTools.page.filterTag"), selection: $tag,
        options: [NessieOption("", adminText("workflowTools.page.allTags"))] + tags.map { NessieOption($0, $0) })
    }
    if shown.isEmpty {
      NessieEmptyState(
        tools.isEmpty
          ? adminText("workflowTools.page.emptyRegistry") : adminText("workflowTools.page.noMatches"))
    } else {
      review(shown.filter(AdvancedTool.reviewable), selected: selected)
      AdvancedPages(shown, id: \.id, title: adminText("workflowTools.page.registryTitle")) { row($0) }
        .id([source, status, search, tag].joined(separator: "|"))
    }
  }

  private func narrowed(_ tools: [ChatValue]) -> [ChatValue] {
    let asked = search.advancedTrimmed
    let instance = session.query["instance"]
    let research = session.query["deepWaterInstance"]
    return tools.filter { tool in
      let words = AdvancedTool.words(tool)
      if let instance, instance.isEmpty || tool["mcpInstanceId"].text != instance { return false }
      if let research, !(tool["builtin"].yes && tool["toolId"].text == "deep_water_run_update") {
        guard !research.isEmpty, tool["managedProductSlug"].text == "deep-water",
              tool["mcpInstanceId"].text == research else { return false }
      }
      if !tag.isEmpty && !AdvancedTool.tags(tool).contains(tag) { return false }
      return asked.isEmpty
        || [words.label, tool["toolId"].text, words.detail].contains { $0.localizedCaseInsensitiveContains(asked) }
    }
    .sorted {
      AdvancedTool.words($0).label.localizedCompare(AdvancedTool.words($1).label) == .orderedAscending
    }
  }

  @ViewBuilder private func row(_ tool: ChatValue) -> some View {
    let words = AdvancedTool.words(tool)
    let status = AdvancedTool.status(tool)
    let tags = AdvancedTool.tags(tool).joined(separator: ", ")
    NessieListRow(
      words.label,
      subtitle: [AdvancedTool.kind(tool), tool["toolId"].text, words.detail, tags].filter { !$0.isEmpty }
        .joined(separator: "\n"),
      accessory: .pill(status.0, tone: status.1), subtitleLines: 7
    ) { session.open("/admin/advanced/tools/" + advancedSegment(tool.id)) }
    if AdvancedTool.reviewable(tool) {
      NessieChoiceRow(
        adminText("workflowTools.table.selectTool", ["tool": words.label]), kind: .multiple,
        isSelected: chosen.contains(tool.id)
      ) { chosen.formSymmetricDifference([tool.id]) }
    }
  }

  @ViewBuilder private func review(_ reviewable: [ChatValue], selected: [ChatValue]) -> some View {
    if !reviewable.isEmpty {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieSection {
          NessieChoiceRow(
            adminText("workflowTools.review.selectAll"), kind: .multiple,
            isSelected: selected.count == reviewable.count
          ) {
            let all = Set(reviewable.map(\.id))
            chosen = selected.count == reviewable.count ? chosen.subtracting(all) : chosen.union(all)
          }
          if !selected.isEmpty {
            NessieListRow(
              adminText("workflowTools.review.selectedTitle"),
              subtitle: adminText("workflowTools.review.selectedCount", [
                "selected": AdvancedCopy.number(Double(selected.count)),
                "total": AdvancedCopy.number(Double(reviewable.count))
              ]), accessory: .chevron
            ) { reviewing = true }
            NessieListRow(adminText("workflowTools.review.clear")) { chosen = [] }
          }
        }
      }
      .nessieSheet(
        AdvancedCopy.adminCount("workflowTools.review.selectedHeading", selected.count), isPresented: $reviewing,
        size: .large
      ) { verdict(selected) }
    }
  }

  @ViewBuilder private func verdict(_ selected: [ChatValue]) -> some View {
    AdvancedText(selected.map { AdvancedTool.words($0).label }.joined(separator: "\n"), role: .ink)
    AdvancedNotice(
      adminText("workflowTools.review.help") + "\n" + adminText("workflowTools.review.disableHelp"),
      tone: .warning)
    AdvancedOutcome(actions: actions)
    AdvancedButton(
      actions.busy == "active"
        ? adminText("workflowTools.review.applying") : adminText("workflowTools.review.approveSelected"),
      variant: .primary, loading: actions.busy == "active", disabled: actions.busy != nil
    ) { apply("active", selected) }
    AdvancedButton(
      adminText("workflowTools.review.disableSelected"), destructive: true, loading: actions.busy == "disabled",
      disabled: actions.busy != nil
    ) { apply("disabled", selected) }
  }

  private func apply(_ next: String, _ selected: [ChatValue]) {
    let body: [String: Any] = ["status": next, "toolRegistryEntryIds": selected.map(\.id)]
    actions.run(next, saying: adminText("workflowTools.review.batchError"), exactly: true) {
      try await session.post(AdvancedTool.base + "/status", body)
      reviewing = false
      chosen = []
      actions.refresh()
    }
  }
}
