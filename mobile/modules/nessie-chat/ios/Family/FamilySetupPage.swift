import NessieUI
import SwiftUI

/// The family's first run, one screen a step (`admin/src/family/setup/steps.ts`). Which steps a
/// person gets depends only on who they are in the family; where they are is their own setting
/// (`person.firstRun`), so they come back to the next step on any device.
enum FamilySetup {
  static let all = ["welcome", "email", "helpers", "people", "done"]
  /// The steps that may wait: each offers "Do this later".
  static let canWait: Set<String> = ["email", "helpers", "people"]
  /// Without answers from the family's website: the three household helpers.
  static let suggested = ["basil", "tick", "clip"]

  /// The parent who made the family gets all five; a grown-up who joined, their own email and
  /// calendar; a child, a welcome.
  static func steps(_ viewer: FamilyViewer) -> [String] {
    if viewer.supervised { return ["welcome", "done"] }
    if viewer.madeTheFamily && viewer.parent { return all }
    return ["welcome", "email", "done"]
  }

  static func passed(_ progress: ChatValue) -> [String: String] {
    guard case .object(let steps) = progress["steps"] else { return [:] }
    return steps.compactMapValues { ["done", "later"].contains($0.text) ? $0.text : nil }
  }

  /// Whether the person has passed every step of their setup, Done included.
  static func finished(_ progress: ChatValue, viewer: FamilyViewer) -> Bool {
    let passed = passed(progress)
    return steps(viewer).allSatisfy { passed[$0] != nil }
  }

  /// "Step 2 of 4": Done is the end, not a step to count, and one counted step shows no count.
  static func count(_ steps: [String], _ step: String) -> String? {
    let counted = steps.filter { $0 != "done" }
    guard let index = counted.firstIndex(of: step), counted.count > 1 else { return nil }
    return familyText("setup.count", ["number": String(index + 1), "total": String(counted.count)])
  }
}

/// `/family/setup` and `/family/setup/:step` — the first steps. With no step named it opens on
/// the first one the person has neither finished nor put off; when every one is passed it was
/// reopened on purpose, from Me, and starts again at the welcome.
struct FamilySetupPage: View {
  let api: ChatAPI
  let step: String
  let navigate: (String) -> Void
  let replace: (String) -> Void

  struct Loaded {
    let viewer: FamilyViewer
    let steps: [String]
    var passed: [String: String]
    var visibility: String
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { loaded in
        let current = current(loaded)
        if let count = FamilySetup.count(loaded.steps, current) {
          Text(count).nessieText(.captionStrong, .inkSubtle).nessiePageMargin()
        }
        content(current, loaded)
        if failed { FamilyRefusalLine(text: familyText("setup.saveFailed")) }
        buttons(current, loaded)
      })
    }
    .navigationTitle(familyText("setup.title"))
    .task(id: revision) { await load() }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.setup")
  }

  private func current(_ loaded: Loaded) -> String {
    if loaded.steps.contains(step) { return step }
    return loaded.steps.first { loaded.passed[$0] == nil } ?? loaded.steps.first ?? "welcome"
  }

  @ViewBuilder private func content(_ current: String, _ loaded: Loaded) -> some View {
    switch current {
    case "email":
      FamilySetupEmail(
        api: api, visibility: loaded.visibility, save: { await share($0) })
    case "helpers": FamilySetupHelpers(api: api)
    case "people": FamilySetupPeople(api: api)
    case "done": done(loaded)
    default: welcome(loaded)
    }
  }

  /// What each line of the welcome is about. Nothing on it is done yet, so no line has a tick.
  private static let welcomeIcons: [String: [NessieIconName]] = [
    "maker": [.calendar, .sparkles, .users],
    "joined": [.calendar, .message, .person],
    "child": [.message, .sparkles, .shieldCheck]
  ]

  private func welcome(_ loaded: Loaded) -> some View {
    let viewer = loaded.viewer
    let kind = viewer.supervised ? "child" : viewer.madeTheFamily && viewer.parent ? "maker" : "joined"
    let name = loaded.viewer.teamName
    return Group {
      hero(name.isEmpty ? familyText("setup.welcome.titleNoName") : familyText("setup.welcome.title", ["name": name]))
      NessieSection {
        ForEach(Array((Self.welcomeIcons[kind] ?? []).enumerated()), id: \.offset) { index, icon in
          NessieListRow(
            familyText("setup.welcome." + kind + ".\(index + 1)"), leading: .icon(icon, tone: .accent),
            titleLines: 4)
        }
      }
    }
  }

  private func done(_ loaded: Loaded) -> some View {
    Group {
      hero(familyText("setup.done.title"))
      Text(familyText("setup.done.lede")).nessieText(.body, .ink).nessiePageMargin()
      if loaded.passed.values.contains("later") {
        Text(familyText("setup.done.putOff")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
    }
  }

  private func hero(_ title: String) -> some View {
    NessieRowLayout {
      FamilyHelpers.nessie(.xl)
    } content: {
      Text(title).nessieText(.title, .ink).frame(maxWidth: .infinity, alignment: .leading)
    } trailing: {
      EmptyView()
    }
  }

  @ViewBuilder private func buttons(_ current: String, _ loaded: Loaded) -> some View {
    let index = loaded.steps.firstIndex(of: current) ?? 0
    Group {
      if current == "done" {
        NessieButton(
          familyText("setup.done.open"), icon: .conversations, variant: .primary, fullWidth: true, isLoading: busy
        ) { Task { await finish(loaded) } }
      } else {
        NessieButton(
          familyText(current == "welcome" ? "setup.welcome.start" : "setup.continue"), variant: .primary,
          fullWidth: true, isLoading: busy
        ) { Task { await pass(current, "done", loaded) } }
        if FamilySetup.canWait.contains(current) {
          NessieButton(familyText("setup.later"), variant: .plain, fullWidth: true) {
            Task { await pass(current, "later", loaded) }
          }
        }
      }
      if index > 0 {
        NessieButton(familyText("setup.back"), variant: .plain, fullWidth: true) {
          replace(FamilyRoute.setupStep(loaded.steps[index - 1]))
        }
      }
    }
    .disabled(busy)
    .nessiePageMargin()
  }

  /// Records a step and moves on; every write carries all the steps recorded so far.
  @MainActor private func record(_ step: String, _ state: String, _ loaded: Loaded) async -> Bool {
    busy = true
    failed = false
    defer { busy = false }
    var passed = loaded.passed
    passed[step] = state
    let saved = (try? await FamilySettings.write(api, "person.firstRun", ["steps": passed])) != nil
    guard api.isActive else { return false }
    failed = !saved
    if saved, case .loaded(var now) = phase {
      now.passed = passed
      phase = .loaded(now)
    }
    return saved
  }

  @MainActor private func pass(_ step: String, _ state: String, _ loaded: Loaded) async {
    guard await record(step, state, loaded), let index = loaded.steps.firstIndex(of: step),
      loaded.steps.indices.contains(index + 1)
    else { return }
    replace(FamilyRoute.setupStep(loaded.steps[index + 1]))
  }

  /// Done is the end: the setup is remembered as passed and the family chat opens.
  @MainActor private func finish(_ loaded: Loaded) async {
    guard await record("done", "done", loaded) else { return }
    let rooms = (try? await api.get("/api/v1/messaging/channels").items) ?? []
    guard api.isActive else { return }
    replace(FamilyHousehold.mainChat(rooms).map { FamilyRoute.conversation($0.id) } ?? FamilyRoute.chats)
  }

  @MainActor private func share(_ choice: String) async {
    guard case .loaded(var now) = phase else { return }
    let before = now.visibility
    now.visibility = choice
    phase = .loaded(now)
    failed = false
    let saved = (try? await FamilySettings.write(api, "calendar.teamVisibility", choice)) != nil
    guard api.isActive, !saved, case .loaded(var after) = phase else { return }
    after.visibility = before
    phase = .loaded(after)
    failed = true
  }

  @MainActor private func load() async {
    do {
      async let kept = FamilySettings.read(api, ["person.firstRun", "calendar.teamVisibility"])
      let viewer = try await FamilyViewer.load(api)
      let settings = try await kept
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(
        viewer: viewer, steps: FamilySetup.steps(viewer),
        passed: FamilySetup.passed(settings["person.firstRun"] ?? .null),
        visibility: settings["calendar.teamVisibility"]?.text ?? ""))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("setup.loadFailed"))
    }
  }
}
