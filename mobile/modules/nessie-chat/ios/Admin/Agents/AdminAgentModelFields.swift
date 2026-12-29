import NessieUI
import SwiftUI

/// Why an agent cannot work: the model it was given is gone, or does not answer.
struct AdminAgentModelAttention: View {
  @ObservedObject var form: AdminAgentForm
  let canChoose: Bool
  let choose: () -> Void

  static func isMissing(_ form: AdminAgentForm) -> Bool {
    !form.loadingModels && form.selected == nil && !form.draft.model.isEmpty
      && (form.draft.model.tier == nil ? !form.modelListUnread : form.tiers != nil)
  }

  /// The model is there, but the agent's runs fail because it cannot answer.
  static func isFailing(_ form: AdminAgentForm) -> Bool {
    form.agent?.value["modelFailing"].yes == true
  }

  static func words(_ form: AdminAgentForm) -> String {
    if !isMissing(form) { return adminText("agentPage.about.modelFailing") }
    if form.draft.model.provider == "local/ollama" {
      return adminText("settingsConnections.localInference.binding.modelUnavailable")
    }
    return form.personalPlan
      ? adminText("settingsConnections.localInference.personalPlanUnavailable")
      : adminText("agentPage.about.modelUnavailable")
  }

  var body: some View {
    if Self.isMissing(form) || Self.isFailing(form) {
      AdminAgentNote(Self.words(form), tone: .warning) {
        if canChoose { NessieButton(adminText("agentPage.about.chooseModel"), size: .compact, action: choose) }
      }
    }
  }
}

/// How capable an agent is: a level at a glance, or one exact model.
struct AdminAgentModelFields: View {
  let session: AdminSession
  @ObservedObject var form: AdminAgentForm
  var readOnly = false
  @Binding var choosing: Bool
  @Binding var more: Bool
  @State private var lending = AdminAgentLending()

  private var canChoose: Bool { !readOnly || form.modelOnly }

  var body: some View {
    Group {
      if form.loadingModels {
        NessieSpinner(adminText("agentSetup.capability.loading"))
      } else {
        levels
        notices
        NessieSection {
          NessieListRow(
            adminText("agents.designer.model"),
            subtitle: form.selected?.label ?? adminText("agents.designer.searchModels"),
            accessory: canChoose ? .chevron : .none, subtitleLines: 3,
            action: canChoose ? { choosing = true } : nil)
        }
        if let selected = form.selected {
          if form.needsReselect || form.awaitsLending { reselect(selected) }
          AdminAgentLocalModel(session: session, form: form, option: selected)
        }
        if let offer = form.thinkingOffer, !readOnly { thinking(offer) }
        AdminAgentMore(isExpanded: $more) { advanced }
        doorways
      }
    }
    .nessieSheet(adminText("agents.designer.model"), isPresented: $choosing, size: .large) {
      AdminAgentModelPicker(session: session, form: form) { choosing = false }
    }
  }

  @ViewBuilder private var levels: some View {
    if !readOnly, !form.levels.isEmpty {
      NessieSection(adminText("agentSetup.capability.title")) {
        ForEach(form.levels, id: \.option.key) { level in
          NessieChoiceRow(
            level.option.name, detail: detail(level), isSelected: form.draft.model == level.option.key,
            lockedReason: level.option.isRestricted ? level.option.providerName : nil
          ) { form.choose(level.option) }
        }
      }
    } else if form.noTierOffered {
      let residency = form.tiers?.residency ?? ""
      let named = ["residency": form.tiers?.residencyName ?? ""]
      AdminAgentNote(
        residency.isEmpty
          ? adminText("modelTiers.picker.noneAvailable") : adminText("modelTiers.picker.noneAvailableIn", named),
        tone: .warning)
    }
  }

  private func detail(_ level: AdminAgentForm.Level) -> String {
    AdminAgentWords.joined(
      [level.option.note, form.tiers?.estimate(level.offer), form.tiers?.runsOnLine(level.offer)], "\n")
  }

  @ViewBuilder private var notices: some View {
    if form.retryingLevels {
      NessieSpinner(adminText("agentSetup.capability.loading"))
    } else if form.tiers == nil {
      NessieErrorState(adminText("agentPage.errors.levelsLoadFailed"), layout: .inline) {
        Task { await form.retryLevels() }
      }
    }
    if form.privateModelsFailed {
      NessieErrorState(adminText("agentPage.errors.privateModelsLoadFailed"), layout: .inline) {
        form.privateModelRetry += 1
      }
    } else if let problem = form.catalogueFailure, !form.retryingCatalogue {
      NessieErrorState(problem, layout: .inline) {
        Task { await form.retryCatalogue() }
      }
    } else if form.modelListUnread {
      NessieSpinner(adminText("agentSetup.capability.loading"))
    }
    if let refusal = form.fundingRefusal, !form.personalPlan { AdminAgentNote(refusal, tone: .danger) }
    if !form.modelOnly {
      if let kept = form.tiers?.keptNotice(selected: form.selected?.tier, stored: form.storedTier) {
        AdminAgentNote(kept)
      }
      if form.tiers?.onlyForAdmins == true { AdminAgentNote(adminText("modelTiers.levelAccess.allAdmins")) }
    }
    if form.agent == nil, AdminAgentModelAttention.isMissing(form) {
      AdminAgentNote(AdminAgentModelAttention.words(form), tone: .warning)
    }
  }

  private func reselect(_ option: AdminAgentOption) -> some View {
    AdminAgentNote(adminText("agents.designer.localReselect"), tone: .warning) {
      NessieButton(adminText("agents.designer.localReselectAction"), size: .compact) {
        if form.lends(option) { lending.ask(option) } else { form.choose(option) }
      }
      .disabled(!canChoose || option.disabled)
    }
    .adminAgentLending($lending) { form.choose($0, lent: true) }
  }

  private func thinking(_ offer: ChatValue) -> some View {
    let offered = AdminAgentThinking.offered(by: offer)
    let stored = form.draft.thinking
    return AdminAgentField(
      adminText("agents.thinking.label"), help: AdminAgentThinking.hint(stored, offer: offer)
    ) {
      NessieSegmentedControl(
        adminText("agents.thinking.label"),
        selection: Binding(
          get: { offered.contains(stored) ? stored : .standard },
          set: { next in form.edit(.thinking) { $0.thinking = next } }),
        options: offered.map { NessieOption($0, $0.name) })
    }
  }

  private var strategies: [NessieOption<String>] {
    [
      NessieOption("standard", adminText("agentPage.config.contextStandard")),
      NessieOption("agent_managed", adminText("agentPage.config.contextManaged")),
    ]
  }

  /// The top effort belongs to personal plans, and to an agent that has it already.
  private var efforts: [AdminAgentEffort] {
    AdminAgentEffort.allCases.filter { effort in
      switch effort {
      case .max: return form.personalPlan || form.draft.effort == AdminAgentEffort.max.rawValue
      case .none: return !form.personalPlan
      default: return true
      }
    }
  }

  @ViewBuilder private var advanced: some View {
    let ownModel = form.selected.map { $0.tier == nil } ?? false
    let voices = adminText("agents.designer.speech.deploymentDefault")
    if readOnly {
      NessieSection {
        if ownModel, let effort = AdminAgentEffort(rawValue: form.draft.effort) {
          NessieValueRow(adminText("agentPage.config.effort"), value: effort.name)
        }
        NessieValueRow(
          adminText("agentPage.config.contextStrategy"),
          value: strategies.first { $0.value == form.draft.context }?.title ?? form.draft.context)
        NessieValueRow(
          adminText("agents.designer.speech.voice"), value: form.draft.voice.isEmpty ? voices : form.draft.voice)
      }
    } else {
      if ownModel {
        let unfit = form.personalPlan && form.draft.effort == AdminAgentEffort.none.rawValue
        AdminAgentField(
          adminText("agentPage.config.effort"),
          error: unfit ? adminText("agentPage.config.personalEffortRequired") : nil
        ) {
          NessieSelect(
            adminText("agentPage.config.effort"), selection: form.choice(.effort, \.effort),
            options: efforts.map { NessieOption($0.rawValue, $0.name, detail: $0.hint) }, hasError: unfit)
        }
      }
      AdminAgentField(
        adminText("agentPage.config.contextStrategy"), help: adminText("agentPage.config.contextHelp")
      ) {
        NessieSelect(
          adminText("agentPage.config.contextStrategy"), selection: form.choice(.context, \.context),
          options: strategies)
      }
      AdminAgentField(adminText("agents.designer.speech.voice")) {
        NessieSelect(voices, selection: form.choice(.voice, \.voice), options: voiceOptions(voices))
      }
    }
  }

  private func voiceOptions(_ usual: String) -> [NessieOption<String>] {
    let fish = adminText("agents.designer.speech.providerFish")
    return [NessieOption("", usual)]
      + AdminAgentVoices.fish.map { NessieOption($0, $0, detail: fish) }
      + AdminAgentVoices.described.map { NessieOption($0.name, $0.name, detail: $0.about) }
  }

  @ViewBuilder private var doorways: some View {
    let setsDefaults = session.viewer.superAdmin && form.noTierOffered
    if !form.personalPlan || form.organizationModels || setsDefaults {
      NessieSection {
        if !form.personalPlan {
          NessieListRow(
            adminText("agentPage.settings.connectedAccounts"), leading: .icon(.connections), accessory: .chevron
          ) { session.open("/admin/personal/accounts?tab=ai") }
        }
        if form.organizationModels {
          NessieListRow(
            adminText("agentPage.settings.aiModels"), leading: .icon(.aiModels), accessory: .chevron
          ) { session.open("/admin/models") }
        }
        if setsDefaults {
          NessieListRow(
            adminText("agentSetup.capability.setDefaults"), leading: .icon(.settings), accessory: .chevron
          ) { session.open("/admin/advanced/models") }
        }
      }
    }
  }
}

/// The owner's own plan, waiting for their yes. It outlives the dialog, which may close before its button acts.
struct AdminAgentLending {
  fileprivate var asks = false
  fileprivate var option: AdminAgentOption?

  mutating func ask(_ option: AdminAgentOption) {
    self.option = option
    asks = true
  }
}

extension View {
  /// Everyone's work with a team agent will use the owner's own plan, so they say yes to that first.
  fileprivate func adminAgentLending(
    _ lending: Binding<AdminAgentLending>, lend: @escaping (AdminAgentOption) -> Void
  ) -> some View {
    let option = lending.wrappedValue.option
    return nessieConfirm(
      adminText("settingsConnections.localInference.teamShare.ownTitle"), isPresented: lending.asks,
      message: adminText(
        "settingsConnections.localInference.teamShare.ownBody", ["computer": option?.computer ?? ""]),
      confirmTitle: adminText("settingsConnections.localInference.teamShare.ownConfirm"),
      cancelTitle: adminText("settingsConnections.localInference.teamShare.cancel")
    ) {
      if let option { lend(option) }
    }
  }
}

/// Every model that may be chosen, found by any part of its name.
struct AdminAgentModelPicker: View {
  let session: AdminSession
  @ObservedObject var form: AdminAgentForm
  let close: () -> Void
  @State private var search = ""
  @State private var lending = AdminAgentLending()

  private var rows: [AdminAgentOption] { form.rows.filter { $0.matches(search) } }

  var body: some View {
    NessieSearchField(text: $search, placeholder: adminText("agents.designer.searchModels")).nessiePageMargin()
    if rows.isEmpty {
      NessieEmptyState(adminText("agents.designer.noModelMatches"), icon: .search)
    } else {
      NessieSection {
        ForEach(rows, id: \.key) { option in
          NessieChoiceRow(
            option.title, detail: detail(option), isSelected: form.selected?.key == option.key,
            lockedReason: option.disabled ? "" : nil
          ) {
            if form.lends(option) { lending.ask(option) } else { pick(option) }
          }
        }
      }
      .adminAgentLending($lending) { pick($0, lent: true) }
    }
    NessieSection {
      NessieListRow(
        adminText("agentPage.settings.connectedAccounts"), leading: .icon(.connections), accessory: .chevron
      ) {
        close()
        session.open("/admin/personal/accounts?tab=ai")
      }
    }
  }

  private func pick(_ option: AdminAgentOption, lent: Bool = false) {
    form.choose(option, lent: lent)
    close()
  }

  private func detail(_ option: AdminAgentOption) -> String {
    let unverified = option.availability == "unverified"
      ? adminText("settingsConnections.subscription.modelUnverified") : nil
    return AdminAgentWords.joined([option.detail, unverified])
  }
}
