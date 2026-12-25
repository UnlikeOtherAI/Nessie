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
  @State private var host = "git"
  @State private var address = ""
  @State private var token = ""
  @State private var branch = "main"
  @State private var allowed = false
  @State private var name = ""
  @State private var colleagues: [ChatValue] = []
  @State private var chosen: Set<String> = []
  @State private var busy = false
  @State private var failed = false
  @State private var createdID = ""

  private var repository: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// Only another Git server can be named here: a connected GitHub or GitLab account is set up under Admin.
  private var repositoryReady: Bool {
    host == "git" && repository.range(of: #"^(https?://|ssh://|git@)\S+"#, options: .regularExpression) != nil
      && !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && !branch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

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
    NessieSection(deepText("new.repository.host")) {
      ForEach(["github", "gitlab", "git"], id: \.self) { each in
        NessieChoiceRow(
          deepText("host." + each), detail: deepText("new.repository." + each + "Text"), isSelected: host == each
        ) {
          host = each
          allowed = false
        }
      }
    }
    if host == "git" {
      field("address", help: deepText("new.repository.addressHelp"), text: $address)
      field("token", help: deepText("new.repository.tokenHelp"), text: $token, secure: true)
      field("branch", help: nil, text: $branch)
    } else {
      NessieNotice(
        deepText("new.repository.notConnected", ["host": deepText("host." + host), "other": deepText("host.git")]),
        tone: .info
      ) {
        NessieButton(
          projectsText("setupDoorway.action", [
            "place": projectsText("shell.navigation.admin") + " › "
              + projectsText("adminNav.adminNavigation.groups.connections")
          ]),
          size: .compact
        ) {
          close()
          open("/admin/apps")
        }
      }
      .nessiePageMargin()
    }
    NessieButton(deepText("continue"), variant: .primary, fullWidth: true) {
      if name.isEmpty { name = Self.name(from: repository) }
      step = .permission
    }
    .disabled(!repositoryReady)
    .nessiePageMargin()
  }

  private func field(_ key: String, help: String?, text: Binding<String>, secure: Bool = false) -> some View {
    let label = deepText("new.repository." + key)
    return NessieFormField(label, isRequired: true, help: help) {
      NessieTextField(label, text: text, isSecure: secure)
        .secretOnScreen(secure && !text.wrappedValue.isEmpty)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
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
      NessieListRow(repository, subtitle: deepText("host." + host) + " · " + branch, leading: .icon(.code))
      NessieChoiceRow(
        deepText("new.permission.declare", ["organisation": organisation, "repository": repository]),
        kind: .multiple, isSelected: allowed
      ) { allowed.toggle() }
    }
    Text(deepText("new.permission.records")).nessieText(.caption, .inkSubtle).nessiePageMargin()
    NessieButton(deepText("continue"), variant: .primary, fullWidth: true) { step = .people }
      .disabled(!allowed)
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
    heading(deepText("new.ready.title", ["name": name]), deepText("new.ready.text"))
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
    do {
      let made = try await api.get(deepTestRoot + "/projects", "POST", [
        "name": name.trimmingCharacters(in: .whitespacesAndNewlines), "host": host, "repository": repository,
        "branch": branch.trimmingCharacters(in: .whitespacesAndNewlines),
        "token": token.trimmingCharacters(in: .whitespacesAndNewlines), "userIds": Array(chosen)
      ])
      // The token is not kept a moment longer than the request needed it.
      token = ""
      createdID = made["projectId"].text
      step = .ready
      created()
    } catch {
      ProjectWriter.log.notice("A security project was not made: \(error.localizedDescription, privacy: .public)")
      failed = true
    }
  }
}
