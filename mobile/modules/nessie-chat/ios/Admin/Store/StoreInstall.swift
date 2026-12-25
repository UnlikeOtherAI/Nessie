import NessieUI
import SwiftUI

private let storeTiers = ["low", "medium", "high", "xhigh", "max", "ultra"]

/// One model the new agent can run on: a level of the team's, or the installer's own plan.
private struct StoreModelOption {
  let id: String
  let title: String
  let detail: String
  var tier = ""
  var model = ""
  var provider = ""
  var subscription = ""

  var label: String { StoreText.joined([title, detail]) }
}

/// The person's own plans first, then the team's levels. A level this person may not choose is left out.
private func storeModelOptions(models: ChatValue, tiers: ChatValue) -> [StoreModelOption] {
  let own = models.items.filter { option in
    let source = option["source"].text
    return (source == "subscription" || source == "personal_plan") && !option["selectionDisabled"].yes
  }
  let ordered = own.filter { $0["source"].text == "subscription" }
    + own.filter { $0["source"].text == "personal_plan" }
  var options = ordered.map { option -> StoreModelOption in
    let source = option["source"].text
    let owner = option["fundingOwnerName"].text
    let funding = !option["fundingTeamName"].text.isEmpty && !owner.isEmpty
      ? option["fundingTeamName"].text + " (" + owner + ")" : owner
    let name = source == "subscription" && !owner.isEmpty
      ? option["providerDisplayName"].text : option["displayName"].text
    var detail = option["providerDisplayName"].text
    if source != "personal_plan" {
      let lines = [option["model"].text, option["description"].text, option["accountLabel"].text]
      detail = StoreText.joined(lines, " — ")
    }
    return StoreModelOption(
      id: option["provider"].text + "|" + option["model"].text + "|" + option["modelSubscriptionId"].text,
      title: StoreText.joined([name, funding], " — "), detail: detail, model: option["model"].text,
      provider: option["provider"].text, subscription: option["modelSubscriptionId"].text)
  }
  for tier in storeTiers {
    guard let offer = tiers["tiers"].items.first(where: { $0["tier"].text == tier }),
          offer["selectable"] != .flag(false)
    else { continue }
    options.append(StoreModelOption(
      id: "tier|" + tier, title: adminText("modelTiers.tiers." + tier + ".name"),
      detail: StoreText.joined([offer["displayName"].text, offer["providerDisplayName"].text]), tier: tier))
  }
  return options
}

/// The listing's recommended level, or the nearest one this team is offered.
private func storeRecommended(_ plan: ChatValue, _ options: [StoreModelOption]) -> String? {
  let wanted = plan["modelTier"].text.isEmpty ? plan["modelHint"]["tier"].text : plan["modelTier"].text
  guard let rank = storeTiers.firstIndex(of: wanted) else { return nil }
  let offered = options.filter { !$0.tier.isEmpty }
  let below = offered.last { (storeTiers.firstIndex(of: $0.tier) ?? 0) <= rank }
  return (below ?? offered.first)?.id
}

/// The add-to-team sheet: what the new agent starts with is the installer's choice.
struct StoreInstallForm: View {
  let session: AdminSession
  let slug: String
  let close: () -> Void

  var body: some View {
    StoreLoad(
      key: slug,
      load: {
        let plan = try await session.get(StoreText.listings + "/" + adminSegment(slug) + "/install-plan")
        let models = try await session.get("/api/v1/agents/models")
        let tiers = try await session.get("/api/v1/inference/tiers")
        return .object(["plan": plan, "models": models, "tiers": tiers])
      },
      failure: { error in StoreText.refusal(error, adminText("agentStore.install.planError")) }
    ) { data in
      StoreInstallFields(session: session, slug: slug, data: data, close: close)
    }
  }
}

private struct StoreInstallFields: View {
  let session: AdminSession
  let slug: String
  let plan: ChatValue
  let close: () -> Void
  private let options: [StoreModelOption]
  @State private var name: String
  @State private var visibility = "team"
  @State private var model: String?
  @State private var include = ["documents": true, "learned": true, "checklists": true, "schedules": true]
  @State private var tools: Set<String>
  @State private var apps: Set<String>
  @State private var missingName = false
  @State private var installing = false
  @State private var error: String?

  init(session: AdminSession, slug: String, data: ChatValue, close: @escaping () -> Void) {
    self.session = session
    self.slug = slug
    self.close = close
    let plan = data["plan"]
    self.plan = plan
    let options = storeModelOptions(models: data["models"], tiers: data["tiers"])
    self.options = options
    _name = State(initialValue: plan["name"].text)
    _model = State(initialValue: storeRecommended(plan, options))
    _tools = State(initialValue: Set(plan["tools"].items.map(\.id)))
    let connected = plan["apps"].items.filter { $0["state"].text == "connected" }
    _apps = State(initialValue: Set(connected.map { $0["catalogueKey"].text }))
  }

  private func count(_ group: String) -> Int {
    let counts = plan["counts"]
    if group == "learned" {
      return counts["procedures"].count + counts["examples"].count + counts["lessons"].count
    }
    return counts[group].count
  }

  var body: some View {
    StoreNote(adminText("agentStore.install.intro"))
    StoreBlock {
      NessieFormField(
        adminText("agentStore.install.name"), isRequired: true,
        error: missingName ? adminText("common.required") : nil
      ) {
        NessieTextField(adminText("agentStore.install.name"), text: $name, hasError: missingName)
      }
      NessieFormField(
        adminText("agentStore.install.visibility"), help: adminText("agentStore.install.visibilityHelp")
      ) {
        NessieSegmentedControl(
          adminText("agentStore.install.visibility"), selection: $visibility,
          options: [
            NessieOption("private", adminText("agentStore.install.visibilityPrivate")),
            NessieOption("team", adminText("agentStore.install.visibilityShared"))
          ])
      }
      NessieNotice(
        visibility == "private"
          ? adminText("agents.visibility.privateHelp")
          : adminText("agents.visibility.sharedHelp"),
        tone: .neutral
      ) {}
      NessieFormField(
        adminText("agentStore.install.model"),
        help: plan["modelHint"] == .null ? nil
          : adminText("agentStore.install.publishedOn", ["model": plan["modelHint"]["displayName"].text])
      ) {
        NessieSelect(
          adminText("agentStore.install.modelRequired"), selection: $model,
          options: options.map { NessieOption($0.id, $0.title, detail: $0.detail) })
      }
    }
    startsWith
    canUse
    if !plan["grants"].items.isEmpty {
      StoreBlock {
        let list = plan["grants"].items.map { adminText("agentStore.grant." + $0.text) }.joined(separator: ", ")
        NessieNotice(adminText("agentStore.install.stillNeeds", ["list": list]), tone: .warning) {}
      }
    }
    StoreBlock {
      if let error { NessieNotice(error, tone: .danger) {} }
      NessieButton(
        installing
          ? adminText("agentStore.install.submitting")
          : adminText("agentStore.install.submit"), variant: .primary, fullWidth: true,
        isLoading: installing
      ) {
        Task { await install() }
      }
      .disabled(installing || model == nil)
      NessieButton(adminText("agentStore.install.cancel"), variant: .plain, fullWidth: true, action: close)
        .disabled(installing)
    }
  }

  @ViewBuilder private var startsWith: some View {
    NessieSection(adminText("agentStore.install.startsWith")) {
      NessieValueRow(
        adminText("agentStore.install.instructions"), value: adminText("agentStore.install.alwaysIncluded"))
      ForEach(["documents", "learned", "checklists", "schedules"].filter { count($0) > 0 }, id: \.self) { group in
        NessieSwitchRow(
          adminText("agentStore.install." + group, ["count": String(count(group))]),
          detail: group == "schedules" ? adminText("agentStore.install.schedulesHelp") : nil,
          isOn: Binding(get: { include[group] == true }, set: { include[group] = $0 }))
      }
    }
  }

  @ViewBuilder private var canUse: some View {
    let planTools = plan["tools"].items
    let planApps = plan["apps"].items
    if !planTools.isEmpty || !planApps.isEmpty {
      NessieSection(adminText("agentStore.install.canUse")) {
        ForEach(planTools, id: \.id) { tool in
          NessieSwitchRow(
            tool["name"].text,
            isOn: Binding(
              get: { tools.contains(tool.id) },
              set: { if $0 { tools.insert(tool.id) } else { tools.remove(tool.id) } }))
        }
        ForEach(planApps, id: \.self) { app in appRow(app) }
      }
    }
  }

  @ViewBuilder private func appRow(_ app: ChatValue) -> some View {
    let key = app["catalogueKey"].text
    if app["state"].text == "connected" {
      NessieSwitchRow(
        app["name"].text,
        isOn: Binding(
          get: { apps.contains(key) }, set: { if $0 { apps.insert(key) } else { apps.remove(key) } }))
    } else {
      NessieListRow(
        app["name"].text,
        subtitle: app["state"].text == "connectable"
          ? adminText("agentStore.install.appNotConnected")
          : adminText("agentStore.install.appUnavailable"),
        subtitleLines: 4)
    }
  }

  @MainActor private func install() async {
    let chosenName = StoreText.trimmed(name)
    missingName = chosenName.isEmpty
    guard !chosenName.isEmpty, !installing, let chosen = options.first(where: { $0.id == model }) else { return }
    installing = true
    error = nil
    defer { installing = false }
    var included: [String: Bool] = [:]
    for group in ["checklists", "documents", "learned", "schedules"] {
      included[group] = count(group) > 0 && include[group] == true
    }
    var body: [String: Any] = [
      "apps": plan["apps"].items
        .filter { $0["state"].text == "connected" && apps.contains($0["catalogueKey"].text) }
        .map { $0["catalogueKey"].text },
      "include": included,
      "name": chosenName,
      "tools": plan["tools"].items.map(\.id).filter { tools.contains($0) },
      "visibility": visibility
    ]
    if chosen.tier.isEmpty {
      body["model"] = chosen.model
      body["provider"] = chosen.provider
      var subscription: Any = NSNull()
      if !chosen.subscription.isEmpty { subscription = chosen.subscription }
      body["modelSubscriptionId"] = subscription
    } else {
      body["modelTier"] = chosen.tier
    }
    do {
      let result = try await session.post(StoreText.listings + "/" + adminSegment(slug) + "/install", body)
      close()
      session.open("/admin/agents/" + adminSegment(result["agentId"].text))
    } catch {
      self.error = StoreText.refusal(error, adminText("agentStore.install.error"))
    }
  }
}
