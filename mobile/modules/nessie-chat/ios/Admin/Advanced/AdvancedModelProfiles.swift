import NessieUI
import SwiftUI

/// A model named for one kind of work, as it is being edited.
struct AdvancedProfileDraft: Equatable {
  var name = ""
  var guidance = ""
  var intendedUses = ""
  var limitations = ""
  var latency = ""
  var dataHandling = ""
  var provider = ""
  var model = ""
  var enabled = true

  init(name: String = "", guidance: String = "") {
    self.name = name
    self.guidance = guidance
  }

  init(profile: ChatValue) {
    let stage = profile["routeGraph"]["stages"].items.first ?? .null
    name = profile["label"].text
    guidance = profile["guidance"].text
    intendedUses = profile["intendedUses"].text
    limitations = profile["limitations"].text
    latency = profile["latencyExpectation"].text
    dataHandling = profile["dataHandling"].text
    provider = stage["provider"].text
    model = stage["model"].text
    enabled = profile["enabled"].yes
  }

  var complete: Bool { !name.advancedTrimmed.isEmpty && !model.isEmpty }
}

@MainActor private func profileModels(_ session: AdminSession) async -> [ChatValue]? {
  guard let plan = try? await session.get("/api/v1/inference/tier-plan"),
    !plan["choices"].advancedIsNull else { return nil }
  return plan["choices"].items
}

struct AdvancedModelProfilesScreen: View {
  let session: AdminSession
  @State private var version = 0

  var body: some View {
    AdminScreen(
      title: adminText("aiModels.profiles.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      AdvancedRead(
        key: "profiles", version: version, failure: adminText("aiModels.profiles.loadFailed"),
        load: {
          let profiles = try await session.get("/api/v1/inference/routing-profiles").items
          let models = await profileModels(session)
          return (profiles, models)
        },
        content: { loaded in
          AdvancedProfileList(session: session, profiles: loaded.0, models: loaded.1) { version += 1 }
        })
    }
  }
}

private struct AdvancedProfileTarget: Identifiable {
  let id: String
  let profile: ChatValue?
  let draft: AdvancedProfileDraft
}

private struct AdvancedProfileList: View {
  let session: AdminSession
  let profiles: [ChatValue]
  let models: [ChatValue]?
  let changed: () -> Void
  @State private var editing: AdvancedProfileTarget?

  var body: some View {
    AdvancedText(adminText("aiModels.profiles.intro"))
    AdvancedButton(adminText("aiModels.profiles.new"), variant: .primary) { create() }
    if profiles.count < 5 { starters }
    if profiles.isEmpty {
      NessieEmptyState(adminText("aiModels.profiles.empty"))
    } else {
      NessieSection {
        ForEach(profiles, id: \.id) { profile in
          NessieListRow(
            profile["label"].text, subtitle: about(profile),
            accessory: .pill(status(profile), tone: offered(profile) ? .success : .neutral), subtitleLines: 3
          ) {
            editing = AdvancedProfileTarget(
              id: profile.id, profile: profile, draft: AdvancedProfileDraft(profile: profile))
          }
        }
      }
    }
    Color.clear.frame(height: 0).nessieSheet(
      editing?.profile == nil
        ? adminText("aiModels.profiles.editor.newTitle") : adminText("aiModels.profiles.editor.editTitle"),
      isPresented: Binding(get: { editing != nil }, set: { if !$0 { close() } }), size: .large
    ) {
      if let editing {
        AdvancedProfileEditor(
          session: session, target: editing, models: models, close: close
        )
        .id(editing.id)
      }
    }
  }

  private func close() {
    editing = nil
    changed()
  }

  private func create(name: String = "", guidance: String = "") {
    editing = AdvancedProfileTarget(
      id: UUID().uuidString, profile: nil, draft: AdvancedProfileDraft(name: name, guidance: guidance))
  }

  @ViewBuilder private var starters: some View {
    let all = ["discovery", "planning", "production", "visual", "review"].map { key in
      (name: adminText("aiModels.profiles.starters.\(key)"),
       guidance: adminText("aiModels.profiles.starters.\(key)Guidance"))
    }
    let left = all.filter { starter in !profiles.contains { $0["label"].text == starter.name } }
    if !left.isEmpty {
      NessieSection(
        profiles.isEmpty ? adminText("aiModels.profiles.startFirst") : adminText("aiModels.profiles.startMore")
      ) {
        ForEach(left, id: \.name) { starter in
          NessieListRow(
            starter.name, subtitle: starter.guidance, accessory: .chevron, subtitleLines: 3
          ) { create(name: starter.name, guidance: starter.guidance) }
        }
      }
    }
  }

  private func about(_ profile: ChatValue) -> String {
    let draft = AdvancedProfileDraft(profile: profile)
    let choice = models?.first { $0["provider"].text == draft.provider && $0["model"].text == draft.model }
    return choice.map(AdvancedHosting.name)
      ?? [draft.model, draft.provider].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func offered(_ profile: ChatValue) -> Bool {
    profile["lifecycleStatus"].text == "approved" && profile["enabled"].yes
  }

  private func status(_ profile: ChatValue) -> String {
    if profile["lifecycleStatus"].text == "deprecated" { return adminText("aiModels.profiles.status.retired") }
    return offered(profile)
      ? adminText("aiModels.profiles.status.offered") : adminText("aiModels.profiles.status.hidden")
  }
}

private struct AdvancedProfileEditor: View {
  let session: AdminSession
  let target: AdvancedProfileTarget
  let models: [ChatValue]?
  let close: () -> Void
  @StateObject private var autosave = AdvancedAutosave()
  @StateObject private var actions = AdvancedActions()
  @State private var draft: AdvancedProfileDraft
  @State private var stored: AdvancedProfileDraft
  @State private var revision = 0
  @State private var picking = false
  @State private var recoveredModels: [ChatValue]?
  @State private var retryingModels = false

  init(
    session: AdminSession, target: AdvancedProfileTarget, models: [ChatValue]?,
    close: @escaping () -> Void
  ) {
    self.session = session
    self.target = target
    self.models = models
    self.close = close
    _draft = State(initialValue: target.draft)
    _stored = State(initialValue: target.draft)
  }

  private var multiStage: Bool {
    guard let profile = target.profile else { return false }
    return profile["mode"].text != "single" || profile["routeGraph"]["stages"].items.dropFirst().first != nil
  }

  var body: some View {
    let nameless = target.profile != nil && draft.name.advancedTrimmed.isEmpty
    AdvancedInput(
      label: adminText("aiModels.profiles.editor.name"), text: field(\.name), required: true,
      error: nameless ? adminText("aiModels.profiles.editor.nameRequired") : nil
    )
    .onDisappear { autosave.flush() }
    model
    AdvancedLongInput(
      label: adminText("aiModels.profiles.editor.when"), text: field(\.guidance),
      help: adminText("aiModels.profiles.editor.whenHelp"))
    AdvancedInput(label: adminText("aiModels.profiles.editor.goodFor"), text: field(\.intendedUses))
    AdvancedInput(label: adminText("aiModels.profiles.editor.notFor"), text: field(\.limitations))
    AdvancedInput(
      label: adminText("aiModels.profiles.editor.speed"), text: field(\.latency),
      placeholder: adminText("aiModels.profiles.editor.speedPlaceholder"))
    AdvancedInput(
      label: adminText("aiModels.profiles.editor.data"), text: field(\.dataHandling),
      placeholder: adminText("aiModels.profiles.editor.dataPlaceholder"))
    NessieSection {
      NessieSwitchRow(
        adminText("aiModels.profiles.editor.offer"), detail: adminText("aiModels.profiles.editor.offerDetail"),
        isOn: Binding(get: { draft.enabled }, set: { on in change(now: true) { $0.enabled = on } }))
    }
    AdvancedOutcome(actions: actions)
    if target.profile == nil {
      AdvancedButton(
        actions.busy == nil
          ? adminText("aiModels.profiles.editor.create") : adminText("aiModels.profiles.editor.creating"),
        variant: .primary, loading: actions.busy != nil, disabled: !draft.complete, action: create)
    } else {
      AdvancedSaveLine(autosave: autosave)
    }
  }

  @ViewBuilder private var model: some View {
    let choices = models ?? recoveredModels
    let chosen = choices?.first { $0["provider"].text == draft.provider && $0["model"].text == draft.model }
    let name = chosen.map(AdvancedHosting.name) ?? draft.model
    if multiStage {
      AdvancedNotice(adminText("aiModels.profiles.editor.multiStage"), title: name)
    } else if let choices {
      NessieSection(
        adminText("aiModels.profiles.editor.model"), footer: adminText("aiModels.profiles.editor.modelHelp")
      ) {
        NessieListRow(
          name.isEmpty ? adminText("aiModels.profiles.editor.chooseModel") : name, accessory: .chevron
        ) { picking = true }
      }
      .nessieSelectSheet(
        adminText("aiModels.profiles.editor.chooseModel"), isPresented: $picking,
        options: choices.map {
          NessieOption($0["provider"].text + "\n" + $0["model"].text, AdvancedHosting.name($0))
        },
        selection: Binding(
          get: { (draft.provider + "\n" + draft.model).advancedFilled }, set: { choose($0 ?? "") }),
        emptyTitle: adminText("aiModels.profiles.editor.noModelMatches"))
    } else if retryingModels {
      NessieSpinner().task {
        recoveredModels = await profileModels(session)
        retryingModels = false
      }
    } else {
      NessieErrorState(adminText("aiModels.plan.catalogueUnavailable"), layout: .inline) {
        retryingModels = true
      }
      .transformEnvironment(\.nessieStrings) { $0.retry = adminText("aiModels.profiles.editor.reloadModels") }
    }
  }

  private func choose(_ pair: String) {
    let parts = pair.split(separator: "\n", maxSplits: 1).map(String.init)
    guard parts.count == 2 else { return }
    change(now: true) {
      $0.provider = parts[0]
      $0.model = parts[1]
    }
  }

  private func field(_ path: WritableKeyPath<AdvancedProfileDraft, String>) -> Binding<String> {
    Binding(get: { draft[keyPath: path] }, set: { value in
      if value != draft[keyPath: path] { change(now: false) { $0[keyPath: path] = value } }
    })
  }

  private func change(now: Bool, _ edit: (inout AdvancedProfileDraft) -> Void) {
    guard actions.busy == nil else { return }
    var next = draft
    edit(&next)
    draft = next
    guard let profile = target.profile else { return }
    revision += 1
    let editRevision = revision
    guard next.complete else { return autosave.forget() }
    autosave.save(now: now, refused: { refusal in
      // No write is waiting when refused runs. A newer incomplete
      // draft must not offer Retry for the old values.
      guard revision == editRevision else { return autosave.forget() }
      draft = stored
      autosave.refusal = advancedFailure(refusal, adminText("aiModels.profiles.saveFailed"))
    }, work: {
      // Retry starts from the reverted form. Reapply only this edit.
      if revision == editRevision { draft = next }
      try await session.patch(
        "/api/v1/inference/routing-profiles/" + advancedSegment(profile.id), body(next, profile: profile))
      stored = next
    })
  }

  private func create() {
    let made = draft
    actions.run("create", saying: adminText("aiModels.profiles.saveFailed")) {
      try await session.post("/api/v1/inference/routing-profiles", body(made, profile: nil))
      close()
    }
  }

  private func body(_ draft: AdvancedProfileDraft, profile: ChatValue?) -> [String: Any] {
    var body: [String: Any] = [
      "dataHandling": draft.dataHandling.advancedTrimmed, "enabled": draft.enabled,
      "guidance": draft.guidance.advancedTrimmed, "intendedUses": draft.intendedUses.advancedTrimmed,
      "label": draft.name.advancedTrimmed, "latencyExpectation": draft.latency.advancedTrimmed,
      "limitations": draft.limitations.advancedTrimmed
    ]
    if profile == nil {
      body["exposure"] = "standard"
      body["mode"] = "single"
      body["streamPolicy"] = "primary-only"
    }
    if !multiStage {
      var stage: [String: Any] = ["id": "answer", "role": "executor"]
      if let saved = profile?["routeGraph"]["stages"].items.first?.advancedFields {
        stage.merge(saved.mapValues(\.advancedJSON)) { _, own in own }
      }
      stage["model"] = draft.model
      stage["provider"] = draft.provider
      stage["userVisible"] = true
      body["routeGraph"] = ["stages": [stage]]
    }
    return body
  }
}
