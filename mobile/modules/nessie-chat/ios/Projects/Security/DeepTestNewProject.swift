import NessieUI
import OSLog
import SwiftUI

/// Starting a security project as the four things a person decides: where the code is, that the organisation
/// may test it, what the project is called, and who may open it.
struct DeepTestNewProject: View {
  let api: ChatAPI
  let organisation: String
  let open: (String) -> Void
  let created: () -> Void
  let close: () -> Void

  private enum Step: String, CaseIterable { case repository, permission, people, ready }

  @State private var step = Step.repository
  @State private var draft = RepositoryDraft(security: true)
  @State private var inference = "external"
  @State private var name = ""
  @State private var colleagues: [ChatValue] = []
  @State private var chosen: Set<String> = []
  @State private var busy = false
  @State private var failed = false
  @State private var createdID = ""
  /// False when the project exists but its first review could not be started.
  @State private var reviewStarted = true
  /// The review is on the project page even though it did not start, so it is run again from there.
  @State private var reviewRecorded = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieStepList(Step.allCases.map { each in
        NessieStep(id: each.rawValue, deepText("new.steps." + each.rawValue), state: state(each))
      })
      .nessiePageMargin()
      switch step {
      case .repository: repositoryStep
      case .permission: permissionStep
      case .people: peopleStep
      case .ready: readyStep
      }
    }
    .task {
      do {
        colleagues = try await deepColleagues(api)
      } catch {
        ProjectWriter.log.notice("People were not read: \(error.localizedDescription, privacy: .public)")
      }
    }
  }

  private func state(_ each: Step) -> NessieStepState {
    let order = Step.allCases
    guard let mine = order.firstIndex(of: each), let now = order.firstIndex(of: step) else { return .pending }
    return mine < now ? .done : mine == now ? .current : .pending
  }

  private func heading(_ title: String, _ text: String) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(title).nessieText(.heading, .ink)
      Text(text).nessieText(.footnote, .inkMuted)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var repositoryStep: some View {
    heading(deepText("new.repository.title"), deepText("new.repository.text"))
    RepositoryFields(draft: $draft)
    NessieButton(deepText("continue"), variant: .primary, fullWidth: true) {
      if name.isEmpty { name = Self.name(from: draft.repository) }
      step = .permission
    }
    .disabled(!draft.filled)
    .nessiePageMargin()
  }

  /// `https://git.example.com/team/payments.git` → `Payments`.
  private static func name(from repository: String) -> String {
    let trimmed = repository.hasSuffix(".git") ? String(repository.dropLast(4)) : repository
    let last = trimmed.split { "/:".contains($0) }.last.map(String.init) ?? ""
    let spaced = last.replacingOccurrences(of: "-", with: " ").replacingOccurrences(of: "_", with: " ")
    return spaced.prefix(1).uppercased() + spaced.dropFirst()
  }

  @ViewBuilder private var permissionStep: some View {
    let named = ["organisation": organisation]
    heading(deepText("new.permission.title", named), deepText("new.permission.text", named))
    NessieSection {
      NessieListRow(
        draft.repository, subtitle: deepText("host." + draft.host) + " · " + draft.branch, leading: .icon(.code))
      NessieChoiceRow(
        deepText("new.permission.declare", ["organisation": organisation, "repository": draft.repository]),
        kind: .multiple, isSelected: draft.allowed
      ) { draft.allowed.toggle() }
    }
    Text(deepText("new.permission.records")).nessieText(.caption, .inkSubtle).nessiePageMargin()
    NessieButton(deepText("continue"), variant: .primary, fullWidth: true) { step = .people }
      .disabled(!draft.allowed)
      .nessiePageMargin()
    NessieButton(deepText("back"), variant: .plain, fullWidth: true) { step = .repository }
      .nessiePageMargin()
  }

  @ViewBuilder private var peopleStep: some View {
    heading(deepText("new.people.title"), deepText("new.people.text"))
    NessieFormField(deepText("new.people.name"), isRequired: true) {
      NessieTextField(deepText("new.people.name"), text: $name)
    }
    .nessiePageMargin()
    if !colleagues.isEmpty {
      NessieSection(deepText("new.people.people")) {
        ForEach(colleagues, id: \.id) { person in
          NessieChoiceRow(person["displayName"].text, kind: .multiple, isSelected: chosen.contains(person.id)) {
            if chosen.remove(person.id) == nil { chosen.insert(person.id) }
          }
        }
      }
    }
    NessieNotice(deepText("new.people.note"), tone: .info).nessiePageMargin()
    ReviewInferenceChoice(api: api, chosen: $inference)
    Text(deepText("new.people.starts")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    if failed { NessieNotice(deepText("new.people.failed"), tone: .danger).nessiePageMargin() }
    NessieButton(deepText("new.people.create"), variant: .primary, fullWidth: true, isLoading: busy) {
      Task { await create() }
    }
    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    .nessiePageMargin()
    NessieButton(deepText("back"), variant: .plain, fullWidth: true) { step = .permission }
      .nessiePageMargin()
  }

  @ViewBuilder private var readyStep: some View {
    heading(deepText("new.ready.title", ["name": name]),
      deepText(reviewStarted ? "new.ready.text"
        : reviewRecorded ? "new.ready.notStartedAgain" : "new.ready.notStarted"))
    Text(chosen.isEmpty
      ? deepText("new.ready.onlyYou") : projectsCount("deepTest.new.ready.people", chosen.count))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    NessieButton(deepText("new.ready.open"), variant: .primary, fullWidth: true) {
      close()
      open(ProjectsRoute.security(createdID))
    }
    .nessiePageMargin()
    NessieButton(deepText("new.ready.close"), variant: .plain, fullWidth: true, action: close)
      .nessiePageMargin()
  }

  @MainActor private func create() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    failed = false
    var body = draft.input
    body["name"] = name.trimmingCharacters(in: .whitespacesAndNewlines)
    body["userIds"] = Array(chosen)
    body["inference"] = inference
    do {
      let made = try await api.get(deepTestRoot + "/projects", "POST", body)
      // The token is not kept a moment longer than the request needed it.
      draft.token = ""
      createdID = made["projectId"].text
      reviewStarted = made["reviewStarted"].yes
      reviewRecorded = made["investigationId"] != .null
      step = .ready
      created()
    } catch {
      ProjectWriter.log.notice("A security project was not made: \(error.localizedDescription, privacy: .public)")
      failed = true
    }
  }
}
