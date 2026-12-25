import NessieUI
import SwiftUI

/// Super users › Models and levels: the model behind every level of every place, and every model there is.
struct AdvancedTierPlanScreen: View {
  let session: AdminSession
  @State private var tab: String
  @State private var version = 0

  init(session: AdminSession) {
    self.session = session
    let asked = session.query["tab"] ?? ""
    _tab = State(initialValue: (AdvancedModelRules.places + ["models"]).contains(asked) ? asked : "global")
  }

  var body: some View {
    AdminScreen(title: adminText("aiModels.plan.title"), path: session.route.path, onRefresh: { version += 1 }) {
      NessieTabStrip(
        selection: $tab,
        tabs: ["global", "us", "eu"].map { NessieTab($0, AdvancedModelRules.placeName($0)) }
          + [NessieTab("models", adminText("aiModels.catalogue.title"))])
      AdvancedRead(
        key: "tier-plan", version: version, failure: adminText("aiModels.plan.loadFailed"),
        load: { try await session.get("/api/v1/inference/tier-plan") },
        content: { AdvancedTierPlan(session: session, loaded: $0, tab: tab) })
    }
  }
}

private struct AdvancedTierPlan: View {
  let session: AdminSession
  let loaded: ChatValue
  let tab: String
  @StateObject private var autosave = AdvancedAutosave()
  @State private var settings: ChatValue
  @State private var edited: AdvancedPlanDraft?
  @State private var level: String?

  private typealias Rules = AdvancedModelRules

  init(session: AdminSession, loaded: ChatValue, tab: String) {
    self.session = session
    self.loaded = loaded
    self.tab = tab
    _settings = State(initialValue: loaded)
  }

  private var draft: AdvancedPlanDraft { edited ?? AdvancedPlanDraft(plan: settings["value"]) }
  private var choices: [ChatValue]? { settings["choices"].advancedIsNull ? nil : settings["choices"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if tab == "models" {
        AdvancedTierCatalogue(session: session, settings: settings, draft: draft)
      } else {
        place
      }
    }
    .onChange(of: loaded) { _, next in
      settings = next
      if edited == AdvancedPlanDraft(plan: next["value"]) { edited = nil }
    }
    .onDisappear { autosave.flush() }
    .nessieSheet(level.map(Rules.tierName) ?? "", isPresented: .advancedPresence($level), size: .large) {
      if let level {
        AdvancedTierLevel(
          place: tab, tier: level, draft: draft, choices: offered, about: about(level),
          change: { change(draft.with($0, place: tab, tier: level), now: true) })
        if let problem = draft.problem { AdvancedNotice(words(problem), tone: .warning) }
        AdvancedSaveLine(autosave: autosave)
      }
    }
  }

  private var offered: [ChatValue]? {
    choices.map { all in all.filter { AdvancedHosting.allowed($0["provider"].text, in: tab) } }
  }

  @ViewBuilder private var place: some View {
    AdvancedText(placeWords, role: .ink)
    AdvancedText(adminText("aiModels.plan.intro"))
    AdvancedSaveLine(autosave: autosave)
    if !settings["saved"].yes { AdvancedNotice(adminText("aiModels.plan.builtIn")) }
    if choices == nil {
      AdvancedNotice(
        adminText("aiModels.plan.catalogueUnavailable") + " " + adminText("aiModels.plan.catalogueStillWorks"),
        tone: .warning)
    }
    if !draft.assigned(tab) { emptyNotice }
    NessieSection(footer: adminText("aiModels.plan.thinkingNote")) {
      ForEach(Rules.tiers, id: \.self) { tier in
        NessieListRow(
          Rules.tierName(tier), subtitle: about(tier), meta: assigned(tier), accessory: .chevron, subtitleLines: 12
        ) { level = tier }
      }
    }
    numbers
  }

  private var placeWords: String {
    switch tab {
    case "us": return adminText("aiModels.plan.place.us", ["percent": "10"])
    case "eu": return adminText("aiModels.plan.place.eu", ["percent": "10"])
    default: return adminText("aiModels.plan.place.global")
    }
  }

  @ViewBuilder private var emptyNotice: some View {
    let fallback = settings["deploymentDefault"]
    if !fallback.advancedIsNull, AdvancedHosting.allowed(fallback["provider"].text, in: tab) {
      AdvancedNotice(adminText("aiModels.plan.emptyRunsOnDefault", ["model": fallback["model"].text]))
    } else {
      AdvancedNotice(
        adminText("aiModels.plan.emptyUnavailable", ["residency": Rules.placeName(tab)]), tone: .warning)
    }
  }

  @ViewBuilder private var numbers: some View {
    let problem = draft.problem
    NessieSectionHeader(adminText("aiModels.plan.estimates.title"))
    AdvancedText(adminText("aiModels.plan.estimates.intro"))
    AdvancedInput(
      label: adminText("aiModels.plan.estimates.reference"),
      text: typed(\.referenceCredits), help: adminText("aiModels.plan.estimates.referenceHelp"),
      error: problem == .reference ? words(.reference) : nil, code: true
    )
    .keyboardType(.numberPad)
    AdvancedInput(
      label: adminText("aiModels.plan.estimates.rate"), text: typed(\.creditsPerUsd),
      placeholder: adminText("aiModels.plan.estimates.ratePlaceholder"),
      help: adminText("aiModels.plan.estimates.rateHelp"), error: problem == .rate ? words(.rate) : nil, code: true
    )
    .keyboardType(.numberPad)
  }

  private func words(_ problem: AdvancedPlanDraft.Problem) -> String {
    problem == .rate
      ? adminText("aiModels.plan.estimates.rateInvalid") : adminText("aiModels.plan.estimates.referenceInvalid")
  }

  private func typed(_ field: WritableKeyPath<AdvancedPlanDraft, String>) -> Binding<String> {
    Binding(get: { draft[keyPath: field] }, set: { value in
      guard value != draft[keyPath: field] else { return }
      var next = draft
      next[keyPath: field] = value
      change(next, now: false)
    })
  }

  // MARK: What a level says

  private func choice(_ level: AdvancedTierDraft) -> ChatValue? {
    choices?.first { $0["provider"].text == level.provider && $0["model"].text == level.model }
  }

  private func assigned(_ tier: String) -> String {
    let level = draft.level(tab, tier)
    guard level.offered else { return adminText("aiModels.plan.notOffered") }
    return choice(level)?["displayName"].text ?? level.model
  }

  private func about(_ tier: String) -> String {
    let level = draft.level(tab, tier)
    var lines = [Rules.tierAbout(tier)]
    if let choice = choice(level) {
      lines.append(
        [choice["model"].text, choice["providerDisplayName"].text, AdvancedHosting.region(choice)]
          .joined(separator: " · "))
    }
    if let preview = preview(tier, level) { lines.append(preview) }
    if level.offered, level.deep == "max" {
      lines.append(adminText("aiModels.plan.deepLongNote", ["name": Rules.tierName(tier)]))
    }
    return lines.joined(separator: "\n")
  }

  /// What people read about the level today, or that they read it once this is saved.
  private func preview(_ tier: String, _ level: AdvancedTierDraft) -> String? {
    guard level.offered else { return nil }
    let saved = AdvancedPlanDraft(plan: settings["value"]).level(tab, tier)
    guard saved.pair == level.pair, saved.effort == level.effort else {
      return adminText("aiModels.plan.previewAfterSave")
    }
    guard let offer = settings["preview"][tab].items.first(where: { $0["tier"].text == tier }),
          !settings["value"]["creditsPerUsd"].advancedIsNull else { return nil }
    let credits = settings["value"]["referenceCredits"].advancedNumber
    return Rules.estimate(offer, credits: credits).map {
      adminText("aiModels.plan.previewNow", ["estimate": $0])
    } ?? adminText("aiModels.plan.previewNoPrice")
  }

  private func change(_ next: AdvancedPlanDraft, now: Bool) {
    edited = next
    guard next.problem == nil else { return autosave.forget() }
    autosave.save(now: now, refused: { refusal in
      edited = nil
      autosave.refusal = advancedFailure(refusal, adminText("aiModels.plan.saveFailed"))
    }, work: {
      settings = try await session.put("/api/v1/inference/tier-plan", ["value": next.body])
      if edited == next { edited = nil }
    })
  }
}

/// The model of one level and how much it thinks.
private struct AdvancedTierLevel: View {
  let place: String
  let tier: String
  let draft: AdvancedPlanDraft
  let choices: [ChatValue]?
  let about: String
  let change: (AdvancedTierDraft) -> Void
  @State private var filter = ""

  private var level: AdvancedTierDraft { draft.level(place, tier) }
  private var name: String { AdvancedModelRules.tierName(tier) }

  var body: some View {
    AdvancedText(about)
    if let choices {
      if level.offered, !choices.contains(where: { pair($0) == level.pair }) {
        AdvancedNotice(
          adminText("aiModels.plan.modelUnavailable", ["model": level.model, "name": name]), tone: .warning)
      }
      models(choices)
    }
    if level.offered { thinking }
  }

  private func pair(_ choice: ChatValue) -> String { choice["provider"].text + "\n" + choice["model"].text }

  @ViewBuilder private func models(_ choices: [ChatValue]) -> some View {
    let query = filter.advancedTrimmed.lowercased()
    let found = choices.filter { choice in
      query.isEmpty || ["model", "displayName", "providerDisplayName"].contains {
        choice[$0].text.lowercased().contains(query)
      }
    }
    NessieSearchField(text: $filter, placeholder: adminText("aiModels.models.find")).nessiePageMargin()
    if found.isEmpty {
      NessieEmptyState(adminText("aiModels.plan.noModelMatches"))
    } else {
      NessieSection(adminText("aiModels.plan.chooseModel")) {
        ForEach(found.map { AdvancedKeyed(id: pair($0), item: $0) }) { row in
          NessieChoiceRow(
            row.item["displayName"].text,
            detail: row.item["providerDisplayName"].text + " · " + AdvancedHosting.region(row.item),
            kind: .single, isSelected: row.id == level.pair
          ) {
            guard row.id != level.pair else { return }
            var next = level
            next.provider = row.item["provider"].text
            next.model = row.item["model"].text
            change(next)
          }
        }
      }
    }
  }

  @ViewBuilder private var thinking: some View {
    AdvancedChoice(
      label: adminText("aiModels.plan.standardFor", ["name": name]),
      selection: Binding(get: { level.effort }, set: { next in
        if next != level.effort { change(level.with(standard: next)) }
      }),
      options: AdvancedTierDraft.efforts.map { NessieOption($0, effortName($0)) })
    AdvancedChoice(
      label: adminText("aiModels.plan.deepFor", ["name": name]),
      selection: Binding(get: { level.deep ?? "" }, set: { choice in
        guard choice != level.deep ?? "" else { return }
        var next = level
        next.deep = choice.advancedFilled
        change(next)
      }),
      options: [NessieOption("", adminText("aiModels.plan.deepNotOffered"))]
        + AdvancedTierDraft.deepChoices(above: level.effort).map { NessieOption($0, effortName($0)) })
    AdvancedButton(adminText("aiModels.plan.removeTier", ["name": name]), destructive: true) {
      var next = level
      next.provider = ""
      next.model = ""
      change(next)
    }
  }

  private func effortName(_ effort: String) -> String { effort == "none" ? "off" : effort }
}
