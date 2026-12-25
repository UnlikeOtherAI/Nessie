import NessieUI
import SwiftUI

/// `/family/setup` and each step: the first run. The root shows the person's next step.
struct FamilySetupPage: View {
  let screen: FamilyScreen

  @State private var phase: NessieLoadPhase<FamilySetupState> = .loading
  /// The step this screen is, settled on first read so going back to it shows the same one.
  @State private var step = ""
  @State private var busy = false
  @State private var failed = false
  @State private var attempt = 0

  private var api: ChatAPI { screen.api }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieLoadState(phase, skeleton: .detail, retry: { attempt += 1 }, content: { state in
        content(state)
        if failed { FamilyRefusalLine(text: familyHouseText("setup.saveFailed")) }
      })
    }
    .navigationTitle(familyHouseText("setup.title"))
    .task(id: attempt) { await load() }
  }

  @ViewBuilder private func content(_ state: FamilySetupState) -> some View {
    switch step {
    case "email":
      frame(state, title: familyHouseText("setup.email.title"), lede: familyHouseText("setup.email.lede")) {
        FamilySetupEmail(api: api, userID: state.userID)
      }
    case "helpers": frame(state, title: familyHouseText("setup.helpers.title")) { FamilySetupHelpers(api: api) }
    case "people":
      frame(state, title: familyHouseText("setup.people.title"), lede: familyHouseText("setup.people.lede")) {
        FamilySetupPeople(api: api)
      }
    case "done": done(state)
    default: welcome(state)
    }
  }

  /// One step: where the person is, its question, what it needs and the way on.
  private func frame<Content: View>(
    _ state: FamilySetupState, title: String, lede: String? = nil, continueLabel: String? = nil,
    @ViewBuilder content: () -> Content
  ) -> some View {
    let current = step
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if let count = state.count(current) { Text(count).nessieText(.footnote, .inkMuted) }
        Text(title).nessieText(.title)
        if let lede { Text(lede).nessieText(.body, .inkMuted) }
      }
      .nessiePageMargin()
      content()
      VStack(spacing: NessieSpace.s8) {
        NessieButton(
          continueLabel ?? familyHouseText("setup.continue"), variant: .primary, fullWidth: true, isLoading: busy
        ) { pass(state, "done") }
        .accessibilityIdentifier("nessie.family.setup.continue")
        if let back = state.step(before: current) {
          NessieButton(familyHouseText("setup.back"), fullWidth: true) {
            screen.navigate(FamilySetupAPI.path(back))
          }
          .disabled(busy)
        }
        if ["email", "helpers", "people"].contains(current) {
          NessieButton(familyHouseText("setup.later"), variant: .plain, fullWidth: true) { pass(state, "later") }
            .disabled(busy)
        }
      }
      .nessiePageMargin()
    }
  }

  private func welcome(_ state: FamilySetupState) -> some View {
    let kind = state.supervised ? "child" : state.madeTheFamily ? "maker" : "joined"
    let title = state.teamName.isEmpty
      ? familyHouseText("setup.welcome.titleNoName")
      : familyHouseText("setup.welcome.title", ["name": state.teamName])
    return frame(state, title: title, continueLabel: familyHouseText("setup.welcome.start")) {
      NessieSection {
        nessie
        ForEach(1...3, id: \.self) { line in
          NessieListRow(familyHouseText("setup.welcome." + kind + "." + String(line)), titleLines: 5)
        }
      }
    }
  }

  private var nessie: some View {
    let name = familyHouseText("setup.welcome.nessie")
    return NessieListRow(name, leading: .avatar(FamilyArt.nessieAvatar(name, size: .xl)))
  }

  /// The end: what was put off waits in Me, and the one way on opens the family chat.
  private func done(_ state: FamilySetupState) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(familyHouseText("setup.done.title")).nessieText(.title).nessiePageMargin()
      NessieSection {
        nessie
        NessieListRow(familyHouseText("setup.done.lede"), titleLines: 5)
        if state.passed.values.contains("later") {
          NessieListRow(familyHouseText("setup.done.putOff"), titleLines: 5)
        }
      }
      NessieButton(familyHouseText("setup.done.open"), variant: .primary, fullWidth: true, isLoading: busy) {
        finish(state)
      }
      .nessiePageMargin()
    }
  }

  @MainActor private func load() async {
    do {
      let state = try await FamilySetupAPI.load(api)
      guard !Task.isCancelled, api.isActive else { return }
      let asked = screen.route.value(2)
      if step.isEmpty { step = state.steps.contains(asked) ? asked : state.next }
      phase = .loaded(state)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyHouseText("setup.loadFailed"))
    }
  }

  /// Records the step, then runs `after`. Every write carries every step passed so far.
  private func record(_ state: FamilySetupState, _ value: String, then after: @escaping () async -> Void) {
    guard !busy else { return }
    busy = true
    failed = false
    let current = step
    Task { @MainActor in
      defer { busy = false }
      do {
        // Read again first: another screen or device may have passed a step since.
        var passed = try await FamilySetupAPI.load(api).passed
        passed[current] = value
        try await FamilySetupAPI.record(api, passed: passed)
        guard api.isActive else { return }
        var next = state
        next.passed = passed
        phase = .loaded(next)
        await after()
      } catch {
        failed = api.isActive
      }
    }
  }

  private func pass(_ state: FamilySetupState, _ value: String) {
    let next = state.step(after: step)
    record(state, value) {
      if let next { screen.navigate(FamilySetupAPI.path(next)) }
    }
  }

  private func finish(_ state: FamilySetupState) {
    record(state, "done") {
      // Where there is no family chat yet, or it cannot be read, the list of chats opens.
      let channels = try? await api.get("/api/v1/messaging/channels")
      let chat = channels.flatMap { FamilyHousehold.mainChat($0.items) }
      screen.navigate(chat.map { FamilyRoute.conversation($0.id) } ?? FamilyRoute.chats)
    }
  }
}
