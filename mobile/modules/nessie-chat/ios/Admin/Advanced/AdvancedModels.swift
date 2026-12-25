import NessieUI
import SwiftUI

/// Admin › AI models: where models run and who may choose a level, or this device's own dictation.
struct AdvancedModelsScreen: View {
  let session: AdminSession
  @State private var tab: String
  @State private var version = 0

  init(session: AdminSession) {
    self.session = session
    _tab = State(initialValue: session.query["tab"] == "audio" ? "audio" : "models")
  }

  var body: some View {
    AdminScreen(
      title: adminText("operations.adminPages.models"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      NessieTabStrip(selection: $tab, tabs: [
        NessieTab("models", adminText("aiModels.tabs.models")), NessieTab("audio", adminText("aiModels.tabs.audio"))
      ])
      if tab == "audio" {
        AdvancedDeviceAudio(session: session)
      } else {
        AdvancedModelPolicy(session: session, refresh: version)
        AdvancedLocalModels(session: session, refresh: version)
      }
    }
  }
}

/// What the page knows of the place, the levels and AI on people's own computers.
struct AdvancedModelsState {
  /// Nothing when this person may only read what is in force.
  var residency: AdvancedResidency?
  var offers: ChatValue = .null
  var contacts = [String]()
  var administration = "forbidden"
  var organisationOwn: AdvancedSetting?
  var teamOwn: AdvancedSetting?

  @MainActor static func read(_ session: AdminSession) async throws -> Self {
    var state = Self()
    let team = session.viewer.teamID
    let manages = session.viewer.isOwnerOrAdmin
    if !team.isEmpty || manages {
      let path = advancedPath("/api/v1/inference/residency", [
        ("scope", team.isEmpty ? "organization" : "team"), ("teamId", team)
      ])
      do {
        state.residency = AdvancedResidency(raw: try await session.get(path))
      } catch let refusal as ChatFailure where refusal.status == 403 {
        state.residency = nil
      }
    }
    if state.residency == nil {
      if !team.isEmpty { state.offers = try await session.get("/api/v1/inference/tiers") }
      state.contacts = await session.advancedAdministrators()
    }
    if manages { await state.readOwnComputers(session) }
    return state
  }

  @MainActor private mutating func readOwnComputers(_ session: AdminSession) async {
    do {
      administration = try await session.advancedAdministration()
      guard administration == "allowed" else { return }
      let key = AdvancedModelPolicy.ownComputersKey
      organisationOwn = try await session.advancedSetting(key, scope: "organization")
      let team = session.viewer.teamID
      if !team.isEmpty { teamOwn = try await session.advancedSetting(key, scope: "team", team: team) }
    } catch {
      administration = (error as? ChatFailure)?.status == 403 ? "forbidden" : "unavailable"
    }
  }
}

private struct AdvancedPendingChange {
  let copy: AdvancedConfirmCopy
  let run: @MainActor () -> Void
}

struct AdvancedModelPolicy: View {
  static let ownComputersKey = "inference.localAgents.enabled"

  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var pending: AdvancedPendingChange?

  private typealias Rules = AdvancedModelRules
  private var team: String { session.viewer.teamName }
  private var teamID: String { session.viewer.teamID }

  var body: some View {
    AdvancedRead(
      key: "models:" + teamID, version: refresh + actions.version,
      failure: adminText("aiModels.residency.loadFailed"),
      load: { try await AdvancedModelsState.read(session) },
      content: { state in
        AdvancedNotice(intro(state))
        if state.residency == nil {
          AdvancedNotice(adminText("operations.adminPages.modelsRefusal") + " " + advancedAsk(state.contacts))
        }
        AdvancedOutcome(actions: actions)
        if let settings = state.residency { places(settings) } else { readerPlace(state.offers) }
        AdvancedLevels(session: session, state: state, busy: actions.busy != nil, change: changeAccess)
        if session.viewer.isOwnerOrAdmin { ownComputers(state) }
      }
    )
    .nessieSheet(
      pending?.copy.title ?? "", isPresented: .advancedPresence($pending)
    ) {
      if let pending {
        ForEach(pending.copy.lines, id: \.self) { AdvancedText($0, style: .body, role: .ink) }
        AdvancedButton(pending.copy.action, variant: .primary) {
          self.pending = nil
          pending.run()
        }
        AdvancedButton(adminText("aiModels.residency.confirm.cancel")) { self.pending = nil }
      }
    }
  }

  private func intro(_ state: AdvancedModelsState) -> String {
    if teamID.isEmpty { return adminText("aiModels.intro.organisation") }
    return state.residency == nil
      ? adminText("aiModels.intro.reader", ["team": team]) : adminText("aiModels.intro.manager", ["team": team])
  }

  // MARK: Where models run

  @ViewBuilder private func places(_ settings: AdvancedResidency) -> some View {
    let editableTeam = settings.team != nil && !settings.required && settings.editsTeam
    if settings.editsOrganisation || editableTeam {
      NessieSection(
        adminText("aiModels.residency.title"),
        footer: adminText("aiModels.residency.surchargeNote", ["percent": String(settings.regionPercent)])
      ) {
        ForEach(Rules.places, id: \.self) { place in
          NessieListRow(
            Rules.placeName(place), subtitle: settings.about(place),
            meta: Rules.priceTag(
              place, percent: settings.surcharge(place), available: settings.available(place)),
            subtitleLines: 8)
        }
      }
      if session.viewer.superAdmin, Rules.places.contains(where: { !settings.available($0) }) {
        AdvancedButton(adminText("aiModels.residency.unavailableSetUp")) { session.open("/admin/advanced/models") }
      }
    }
    if settings.editsOrganisation { organisationPlace(settings) }
    if let own = settings.team { teamPlace(settings, own: own, editable: editableTeam) }
  }

  @ViewBuilder private func organisationPlace(_ settings: AdvancedResidency) -> some View {
    let offered = Rules.places.filter { $0 == settings.organisationPlace || settings.available($0) }
    AdvancedChoice(
      label: settings.required
        ? adminText("aiModels.residency.intro.organisationRequired")
        : adminText("aiModels.residency.intro.organisation"),
      selection: Binding(get: { settings.organisationPlace }, set: { place in
        guard place != settings.organisationPlace else { return }
        ask(settings.confirmOrganisation(place)) { savePlace(nil, place, applies: place, settings) }
      }),
      options: offered.map { NessieOption($0, Rules.placeName($0)) }
    )
    .disabled(actions.busy != nil)
    if !settings.organisation["chosen"].yes { AdvancedNotice(adminText("aiModels.residency.notChosen")) }
    NessieSection {
      NessieSwitchRow(
        adminText("aiModels.residency.require"),
        detail: settings.required
          ? adminText(
            "aiModels.residency.requireDetail.on", ["residency": Rules.placeName(settings.organisationPlace)])
          : adminText("aiModels.residency.requireDetail.off"),
        isOn: Binding(get: { settings.required }, set: { next in
          ask(settings.confirmRequired(next)) { saveRequired(next, settings) }
        }), isBusy: actions.busy == "required")
    }
    .disabled(actions.busy != nil)
  }

  @ViewBuilder private func teamPlace(_ settings: AdvancedResidency, own: ChatValue, editable: Bool) -> some View {
    let title = adminText("aiModels.residency.teamTitle", ["team": team])
    if editable {
      let options = Rules.places.filter { $0 == settings.teamChoice || settings.available($0) }
      let follow = adminText(
        "aiModels.residency.follow.name", ["residency": Rules.placeName(settings.organisationPlace)])
      AdvancedChoice(
        label: title,
        selection: Binding(get: { settings.teamChoice }, set: { choice in
          guard choice != settings.teamChoice else { return }
          let place = choice == "follow" ? settings.organisationPlace : choice
          ask(settings.confirmTeam(choice, team: team)) {
            savePlace(teamID, choice == "follow" ? nil : choice, applies: place, settings)
          }
        }),
        options: [NessieOption("follow", follow)] + options.map { NessieOption($0, Rules.placeName($0)) }
      )
      .disabled(actions.busy != nil)
    } else {
      let place = own["effective"].text
      NessieSection {
        NessieListRow(
          title,
          subtitle: Rules.inForce(place, percent: settings.surcharge(place), team: team) + " "
            + Rules.decidedBy(own["source"].text, team: team), subtitleLines: 10)
      }
    }
  }

  @ViewBuilder private func readerPlace(_ offers: ChatValue) -> some View {
    if !offers.advancedIsNull {
      NessieSection {
        NessieListRow(
          adminText("aiModels.residency.title"),
          subtitle: Rules.inForce(
            offers["residency"].text, percent: offers["surchargePercent"].count, team: team) + " "
            + Rules.decidedBy(offers["residencySource"].text, team: team), subtitleLines: 10)
      }
    }
  }

  // MARK: AI on people's own computers

  @ViewBuilder private func ownComputers(_ state: AdvancedModelsState) -> some View {
    let title = adminText("aiModels.rows.ownComputers.title")
    if state.administration == "allowed", let organisation = state.organisationOwn {
      let enabled = organisation.value.yes
      let words = enabled
        ? adminText("aiModels.rows.ownComputers.onEveryone") : adminText("aiModels.rows.ownComputers.off")
      NessieSection {
        NessieSwitchRow(
          title, detail: adminText("aiModels.rows.ownComputers.what") + " " + words,
          isOn: Binding(get: { enabled }, set: { saveOwn(nil, $0, locked: organisation.lockedHere) }))
        .disabled(!organisation.canEdit)
        NessieSwitchRow(
          adminText("aiModels.rows.ownComputers.lock"),
          isOn: Binding(get: { organisation.lockedHere }, set: { saveOwn(nil, enabled, locked: $0) }))
        .disabled(!organisation.canEdit)
        if !organisation.lockedHere, let own = state.teamOwn { teamComputers(own) }
      }
      .disabled(actions.busy != nil)
    } else if state.administration == "forbidden" {
      NessieSection {
        NessieListRow(title, subtitle: adminText("aiModels.rows.ownComputers.forbidden"), subtitleLines: 6)
      }
    } else {
      NessieSection {
        NessieListRow(title, subtitle: adminText("aiModels.rows.ownComputers.unavailable"), subtitleLines: 6)
      }
      AdvancedButton(adminText("common.retry")) { actions.refresh() }
    }
  }

  private func teamComputers(_ own: AdvancedSetting) -> some View {
    let enabled = own.value.yes
    let detail = own.setAtScope != "team"
      ? adminText("aiModels.rows.ownComputers.sameAsOrganisation")
      : enabled
        ? adminText("aiModels.rows.ownComputers.onTeam", ["team": team])
        : adminText("aiModels.rows.ownComputers.offTeam", ["team": team])
    return NessieSwitchRow(
      adminText("aiModels.rows.ownComputers.teamTitle", ["team": team]), detail: detail,
      isOn: Binding(get: { enabled }, set: { saveOwn(teamID, $0, locked: false) })
    )
    .disabled(!own.canEdit)
  }

  // MARK: Changes

  private func ask(_ copy: AdvancedConfirmCopy?, _ run: @escaping @MainActor () -> Void) {
    actions.error = nil
    guard actions.busy == nil else { return }
    if let copy { pending = AdvancedPendingChange(copy: copy, run: run) } else { run() }
  }

  private func refusal(_ error: Error, _ settings: AdvancedResidency, attempted: String? = nil) -> String? {
    let organisation = Rules.placeName(settings.organisationPlace)
    switch (error as? ChatFailure)?.code {
    case "MODEL_LEVEL_ACCESS_LAST_LEVEL": return adminText("aiModels.levels.access.lastLevel")
    case "MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION":
      return adminText("aiModels.levels.access.looser", ["team": team])
    case "MODEL_RESIDENCY_UNAVAILABLE":
      return adminText(
        "aiModels.residency.refusedUnavailable",
        ["residency": attempted.map { Rules.placeName($0) } ?? organisation])
    case "SETTING_LOCKED_ABOVE":
      return adminText("aiModels.residency.refusedRequired", ["residency": organisation, "team": team])
    default: return nil
    }
  }

  private func savePlace(_ team: String?, _ value: String?, applies: String, _ settings: AdvancedResidency) {
    var body: [String: Any] = ["scope": team == nil ? "organization" : "team", "value": advancedOrNull(value)]
    if let team { body["teamId"] = team }
    actions.run(
      "place", saying: adminText("aiModels.residency.saveFailed"),
      recover: { refusal($0, settings, attempted: applies) },
      work: {
        try await session.put("/api/v1/inference/residency", body)
        actions.refresh()
        actions.notice = adminText("aiModels.residency.saved", ["residency": Rules.placeName(applies)])
      })
  }

  private func saveRequired(_ next: Bool, _ settings: AdvancedResidency) {
    actions.run(
      "required", saying: adminText("aiModels.residency.saveFailed"), recover: { refusal($0, settings) },
      work: {
        try await session.put("/api/v1/inference/residency/required", ["required": next])
        actions.refresh()
        actions.notice = next
          ? adminText("aiModels.residency.requireSaved") : adminText("aiModels.residency.releaseSaved")
      })
  }

  private func changeAccess(_ change: AdvancedAccessChange, _ settings: AdvancedResidency) {
    guard actions.busy == nil else { return }
    if change.access == "no_one", settings.leavesNoLevel(change) {
      actions.error = adminText("aiModels.levels.access.lastLevel")
      return
    }
    ask(settings.confirm(change, team: team)) { saveAccess(change, settings) }
  }

  private func saveAccess(_ change: AdvancedAccessChange, _ settings: AdvancedResidency) {
    let forTeam = change.level == "team"
    var body: [String: Any] = [
      "access": advancedOrNull(change.access), "scope": forTeam ? "team" : "organization", "tier": change.tier
    ]
    if forTeam { body["teamId"] = teamID }
    let values = [
      "access": Rules.accessName(change.access ?? "follow"), "level": Rules.tierName(change.tier), "team": team
    ]
    actions.run(
      "access", saying: adminText("aiModels.levels.access.saveFailed"), recover: { refusal($0, settings) },
      work: {
        try await session.put("/api/v1/inference/level-access", body)
        actions.refresh()
        actions.notice = forTeam
          ? adminText("aiModels.levels.access.savedTeam", values) : adminText("aiModels.levels.access.saved", values)
      })
  }

  private func saveOwn(_ team: String?, _ value: Bool, locked: Bool) {
    actions.run("own", saying: adminText("aiModels.rows.ownComputers.saveFailed")) {
      try await session.writeAdvancedSetting(
        Self.ownComputersKey, scope: team == nil ? "organization" : "team", team: team, value: value, locked: locked)
      actions.refresh()
      actions.notice = adminText("aiModels.rows.ownComputers.saved")
    }
  }
}

/// What each level runs on here, and who may choose it.
struct AdvancedLevels: View {
  let session: AdminSession
  let state: AdvancedModelsState
  let busy: Bool
  let change: (AdvancedAccessChange, AdvancedResidency) -> Void

  private typealias Rules = AdvancedModelRules
  private var team: String { session.viewer.teamName }

  var body: some View {
    let place = state.residency?.placeInForce ?? state.offers["residency"].text
    if !place.isEmpty {
      let ladder = state.residency?.ladder(place) ?? state.offers["tiers"].items
      let name = Rules.placeName(place)
      if ladder.isEmpty {
        AdvancedNotice(adminText("aiModels.levels.none", ["residency": name]), tone: .warning)
      } else {
        AdvancedText(
          session.viewer.teamID.isEmpty
            ? adminText("aiModels.levels.introNoTeam", ["residency": name])
            : adminText("aiModels.levels.intro", ["residency": name, "team": team]))
        NessieSection(adminText("aiModels.levels.title")) {
          ForEach(Rules.tiers, id: \.self) { tier in level(tier, ladder) }
        }
        if let settings = state.residency { rights(settings, ladder) }
      }
    }
  }

  private func level(_ tier: String, _ ladder: [ChatValue]) -> some View {
    let offer = ladder.first { $0["tier"].text == tier }
    let credits = (state.residency?.raw ?? state.offers)["referenceCredits"].advancedNumber
    var lines = [adminText("aiModels.levels.access.row.none")]
    if let offer {
      let runsOn = offer["displayName"].text + " · " + offer["providerDisplayName"].text
      lines = [Rules.tierAbout(tier)]
      if let estimate = Rules.estimate(offer, credits: credits) { lines.append(estimate) }
      lines.append(adminText("modelTiers.runsOnModel", ["model": runsOn]))
      if state.residency == nil, offer["access"].text == "admins" {
        lines.append(adminText("aiModels.levels.access.row.admins"))
      }
    }
    return NessieListRow(Rules.tierName(tier), subtitle: lines.joined(separator: "\n"), subtitleLines: 8)
  }

  @ViewBuilder private func rights(_ settings: AdvancedResidency, _ ladder: [ChatValue]) -> some View {
    let offered = Rules.tiers.filter { tier in ladder.contains { $0["tier"].text == tier } }
    let teamEdits = settings.team != nil && !settings.required && settings.editsTeam
    ForEach(offered, id: \.self) { tier in
      let name = Rules.tierName(tier)
      let current = settings.organisationAccess(tier)
      let label = adminText("aiModels.levels.access.forOrganisation", ["level": name])
      if settings.editsOrganisation {
        AdvancedChoice(
          label: label,
          selection: Binding(get: { current }, set: { access in
            if access != current {
              change(AdvancedAccessChange(level: "organisation", access: access, tier: tier), settings)
            }
          }),
          options: Rules.access.map { NessieOption($0, Rules.accessName($0)) }
        )
        .disabled(busy)
      } else {
        NessieSection { NessieValueRow(label, value: Rules.accessName(current)) }
      }
      if teamEdits {
        let chosen = settings.teamAccessChoice(tier)
        AdvancedChoice(
          label: adminText("aiModels.levels.access.forTeam", ["level": name, "team": team]),
          selection: Binding(get: { chosen }, set: { access in
            guard access != chosen else { return }
            change(
              AdvancedAccessChange(level: "team", access: access == "follow" ? nil : access, tier: tier), settings)
          }),
          options: settings.teamAccessChoices(tier).map { NessieOption($0, Rules.accessName($0)) }
        )
        .disabled(busy)
      }
    }
    AdvancedNotice(rule(settings))
  }

  private func rule(_ settings: AdvancedResidency) -> String {
    let controls = adminText("aiModels.levels.access.whatItControls")
    guard settings.team != nil else { return controls }
    let first = settings.required
      ? adminText("aiModels.levels.access.required")
      : adminText("aiModels.levels.access.teamRule", ["team": team])
    return [first, adminText("aiModels.levels.access.adminsMeans", ["team": team]), controls].joined(separator: " ")
  }
}
