import NessieUI
import SwiftUI

/// One tool: what it is, whether agents may call it, and which agents hold it.
struct AdvancedToolDetail: View {
  let session: AdminSession
  let id: String
  @StateObject private var actions = AdvancedActions()
  @State private var name: String?

  private struct Found {
    let tool: ChatValue
    /// The policy keys of the research tools: holding one of them holds the tool that updates a run.
    let research: [String]
  }

  var body: some View {
    AdminScreen(
      title: name ?? adminText("workflowTools.detail.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      if session.viewer.isOwnerOrAdmin {
        AdvancedRead(
          key: id, version: actions.version, failure: adminText("workflowTools.detail.loadToolsError"),
          load: { try await read() },
          content: { found in
            if found.tool.advancedIsNull {
              NessieEmptyState(adminText("workflowTools.detail.notFound"))
            } else {
              details(found)
            }
          })
      } else {
        NessieEmptyState(adminText("common.adminAccessRequired"))
      }
    }
  }

  private func read() async throws -> Found {
    let tools = try await session.get(AdvancedTool.base).items
    let tool = tools.first { $0.id == id } ?? .null
    name = AdvancedTool.words(tool).label.advancedFilled
    let research = tools.filter {
      $0["managedProductSlug"].text == "deep-water" && !$0["mcpInstanceId"].advancedIsNull
    }
    return Found(tool: tool, research: research.map { $0["policyKey"].text })
  }

  @ViewBuilder private func details(_ found: Found) -> some View {
    let tool = found.tool
    let status = AdvancedTool.status(tool)
    NessieSection {
      NessieListRow(
        AdvancedTool.kind(tool), subtitle: AdvancedTool.words(tool).detail,
        accessory: .pill(status.0, tone: status.1), subtitleLines: 20)
    }
    fields(tool)
    schema(adminText("workflowTools.field.inputSchema"), tool["inputSchema"])
    schema(adminText("workflowTools.field.outputSchema"), tool["outputSchema"])
    schema(adminText("workflowTools.field.transportConfig"), tool["transportConfig"])
    if AdvancedTool.reviewable(tool) { review(tool) }
    NessieSectionHeader(adminText("workflowTools.detail.agentAccess"))
    if tool["requiresExplicitGrant"].yes {
      AdvancedText(adminText("workflowTools.detail.explicitHint"))
      AdvancedToolAccess(session: session, tool: tool, research: found.research, refresh: actions.version)
    } else {
      AdvancedText(adminText("workflowTools.detail.agentChoiceHint"))
      NessieSection {
        NessieListRow(adminText("workflowTools.detail.agentsLink"), accessory: .chevron) {
          session.open("/admin/agents")
        }
      }
    }
  }

  private func fields(_ tool: ChatValue) -> some View {
    NessieSection {
      NessieValueRow(adminText("workflowTools.field.toolId"), value: tool["toolId"].text, isMonospaced: true)
      NessieValueRow(adminText("workflowTools.field.scopeKey"), value: tool["scopeKey"].text, isMonospaced: true)
      NessieValueRow(adminText("workflowTools.field.version"), value: tool["version"].text)
      NessieValueRow(
        adminText("workflowTools.field.enabled"),
        value: tool["enabled"].yes ? adminText("workflowTools.field.yes") : adminText("workflowTools.field.no"))
      NessieValueRow(
        adminText("workflowTools.field.tags"),
        value: AdvancedTool.tags(tool).joined(separator: ", ").advancedFilled ?? "—")
      NessieValueRow(
        adminText("workflowTools.field.bundle"), value: tool["bundleId"].text.advancedFilled ?? "—",
        isMonospaced: true)
      NessieValueRow(
        adminText("workflowTools.field.mcpInstance"), value: tool["mcpInstanceId"].text.advancedFilled ?? "—",
        isMonospaced: true)
    }
  }

  @ViewBuilder private func schema(_ title: String, _ value: ChatValue) -> some View {
    if !value.advancedIsNull {
      AdvancedFold(title) { AdvancedCopyField(label: title, value: value.advancedReadable) }
    }
  }

  @ViewBuilder private func review(_ tool: ChatValue) -> some View {
    let status = tool["status"].text
    NessieSectionHeader(adminText("workflowTools.review.title"))
    AdvancedText(
      status == "pending_review" ? adminText("workflowTools.review.pending")
        : status == "active" ? adminText("workflowTools.review.approved")
        : adminText("workflowTools.review.disabled"))
    AdvancedOutcome(actions: actions)
    AdvancedButton(
      adminText("workflowTools.review.approve"), variant: .primary, loading: actions.busy == "active",
      disabled: actions.busy != nil || status == "active"
    ) { apply("active") }
    AdvancedButton(
      adminText("workflowTools.review.disable"), destructive: true, loading: actions.busy == "disabled",
      disabled: actions.busy != nil || status == "disabled"
    ) { apply("disabled") }
  }

  private func apply(_ next: String) {
    actions.run(next, saying: adminText("workflowTools.review.error"), exactly: true) {
      try await session.post(AdvancedTool.base + "/status", ["status": next, "toolRegistryEntryIds": [id]])
      actions.refresh()
    }
  }
}

/// Which agents hold a tool that is off until somebody grants it.
private struct AdvancedToolAccess: View {
  let session: AdminSession
  let tool: ChatValue
  let research: [String]
  let refresh: Int
  @StateObject private var actions = AdvancedActions()

  var body: some View {
    AdvancedOutcome(actions: actions)
    AdvancedRead(
      key: "targets", version: refresh + actions.version,
      failure: adminText("workflowTools.detail.loadAgentsError"),
      load: { try await session.get(AdvancedTool.base + "/policy-targets").items },
      content: { targets in
        if targets.isEmpty {
          NessieEmptyState(adminText("workflowTools.access.noEditableAgents"))
        } else {
          AdvancedText(adminText("workflowTools.access.explicitCount", [
            "granted": AdvancedCopy.number(Double(targets.filter(holds).count)),
            "total": AdvancedCopy.number(Double(targets.count))
          ]), role: .ink)
          AdvancedText(adminText("workflowTools.access.explicitHelp"))
          AdvancedPages(targets, id: \.id) { row($0) }
        }
      })
  }

  /// The Personal Assistant always has every built-in tool it may have, whatever its policy says.
  private func always(_ target: ChatValue) -> Bool {
    target["agentKind"].text == "personal_assistant" && tool["heldByPersonalAssistant"].yes
  }

  private func holds(_ target: ChatValue) -> Bool {
    always(target) || target["toolPolicy"][tool["policyKey"].text].yes
  }

  private func managed(_ target: ChatValue) -> Bool {
    guard !always(target), holds(target), tool["toolId"].text == "deep_water_run_update" else { return false }
    let policy = target["toolPolicy"]
    return research.contains { policy[$0].yes }
      || policy.advancedFields.contains { $0.key.hasPrefix("__nessie_deep_water_bundle__:") && $0.value.yes }
  }

  private func row(_ target: ChatValue) -> some View {
    let fixed = always(target) || managed(target)
    let detail = [
      target["agentKind"].text == "personal_assistant" ? adminText("workflowTools.access.personalAssistant") : "",
      target["role"].text,
      always(target) ? adminText("workflowTools.access.personalAssistantAlwaysHeld") : "",
      managed(target) ? adminText("workflowTools.access.managedTitle") : ""
    ]
    return NessieSwitchRow(
      target["name"].text, detail: detail.filter { !$0.isEmpty }.joined(separator: " · "),
      isOn: Binding(get: { holds(target) }, set: { grant(target, $0) }), isBusy: actions.busy == target.id)
      .disabled(fixed || actions.busy != nil)
  }

  private func grant(_ target: ChatValue, _ enabled: Bool) {
    actions.run(target.id, saying: adminText("workflowTools.access.grantError"), exactly: true) {
      let path = AdvancedTool.base + "/" + advancedSegment(tool.id) + "/policy-targets/"
      try await session.patch(path + advancedSegment(target.id), ["enabled": enabled])
      actions.refresh()
    }
  }
}
