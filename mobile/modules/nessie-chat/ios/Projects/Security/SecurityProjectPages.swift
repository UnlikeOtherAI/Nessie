import NessieUI
import OSLog
import SwiftUI

/// `/projects/security/:projectId` — a live security project. A member whose identity is not verified sees
/// that it exists and why it is closed to them, and nothing it holds.
struct ProjectSecurityPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @StateObject private var writer: ProjectWriter
  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var tab: String
  @State private var managing = false

  private struct Loaded {
    let access: ChatValue
    let detail: ChatValue?
  }

  init(api: ChatAPI, projectID: String, initialTab: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.projectID = projectID
    self.navigate = navigate
    _writer = StateObject(wrappedValue: ProjectWriter(api: api, projectID: projectID))
    _tab = State(initialValue: initialTab)
  }

  private var path: String { deepTestRoot + "/projects/" + ClientsLink.segment(projectID) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .detail, retry: { Task { await reload() } }, content: { state in
        if let detail = state.detail {
          SecurityReview(detail: detail, tab: $tab) { navigate(ProjectsRoute.securityFinding(projectID, $0)) }
          actions(detail)
        } else {
          gate(state.access)
        }
      })
    }
    .navigationTitle(deepText("title"))
    .nessieSheet(deepText("access.people.title"), isPresented: $managing, size: .large) {
      if case .loaded(let state) = phase, let detail = state.detail {
        SecurityMembers(writer: writer, path: path, members: detail["members"].items)
      }
    }
    .nessieToast($writer.toast)
    .task(id: writer.revision) { await watch() }
  }

  @ViewBuilder private func actions(_ detail: ChatValue) -> some View {
    let review = detail["project"]["review"]
    if !["running", "preparing"].contains(review["state"].text) {
      NessieButton(
        deepText(review == .null ? "review.start" : "review.again"),
        variant: review == .null ? .primary : .secondary, fullWidth: true, isLoading: writer.busy
      ) {
        Task {
          await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
            _ = try await api.get(path + "/reviews", "POST", [:])
          }
        }
      }
      .nessiePageMargin()
    }
    NessieSection {
      NessieListRow(
        projectsText("boardView.members", ["count": String(detail["memberCount"].count)]),
        leading: .icon(.users), accessory: .chevron
      ) { managing = true }
    }
  }

  @ViewBuilder private func gate(_ access: ChatValue) -> some View {
    let waiting = access["waiting"].items.first { $0.id == projectID }
    let name = waiting?["name"].text ?? deepText("title")
    let identity = access["identity"]
    if identity["state"].text == "checking" {
      NessieEmptyState(
        deepText("gate.checking.title"), message: deepText("gate.checking.text", ["project": name]),
        icon: .shieldAlert)
    } else {
      let added = waiting.map {
        deepText("gate.added", ["name": $0["addedBy"].text, "date": deepDate($0["addedAt"].text)])
      }
      NessieEmptyState(
        deepText("gate.title", ["project": name]),
        message: identity["state"].text == "refused"
          ? deepText("gate.refused", ["reason": deepText("steps.identity.refused." + identity["reason"].text)])
          : [deepText("gate.text"), added ?? "", deepText("gate.how")].filter { !$0.isEmpty }.joined(separator: " "),
        icon: .shieldAlert)
      NessieButton(deepText("title"), variant: .primary, fullWidth: true) { navigate("/dev/deeptest") }
        .nessiePageMargin()
    }
  }

  /// A review under way is read again until it ends.
  @MainActor private func watch() async {
    await reload()
    while !Task.isCancelled, case .loaded(let state) = phase,
      ["running", "preparing"].contains(state.detail?["project"]["review"]["state"].text ?? "") {
      do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
      await reload()
    }
  }

  @MainActor private func reload() async {
    do {
      let access = try await api.get(deepTestRoot + "/access")["access"]
      var detail: ChatValue?
      if access["identity"]["state"].text == "verified" { detail = try await api.get(path) }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(access: access, detail: detail))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("A security project was not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("common.forms.actionFailed"))
    }
  }
}

/// Who may open the project: added by name, and removed while somebody else remains.
private struct SecurityMembers: View {
  @ObservedObject var writer: ProjectWriter
  let path: String
  let members: [ChatValue]

  @State private var people: [ChatValue] = []
  @State private var chosen = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(deepText("new.people.note"), tone: .info).nessiePageMargin()
      NessieSection {
        ForEach(members, id: \.id) { member in
          let state = member["state"].text
          NessieRowLayout {
            NessieAvatar(name: member["name"].text, size: .sm)
          } content: {
            VStack(alignment: .leading, spacing: NessieSpace.s2) {
              Text(member["name"].text).nessieText(.body, .ink)
              NessiePill(deepText("access.people.state." + state), tone: deepPersonTone(state))
            }
          } trailing: {
            if members.count > 1 {
              NessieButton(projectsText("membersDialog.remove"), size: .compact) {
                Task { await remove(member.id) }
              }
              .disabled(writer.busy)
            }
          }
        }
      }
      let available = people.filter { person in !members.contains { $0.id == person.id } }
      if !available.isEmpty {
        NessieFormField(deepText("new.people.people")) {
          NessieSelect(
            deepText("new.people.search"), selection: $chosen,
            options: [NessieOption("", deepText("new.people.search"))]
              + available.map { NessieOption($0.id, $0["displayName"].text) })
        }
        .nessiePageMargin()
        NessieButton(projectsText("membersDialog.add"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
          Task { await add() }
        }
        .disabled(chosen.isEmpty)
        .nessiePageMargin()
      }
    }
    .task {
      do {
        people = try await writer.api.get("/api/v1/identity/users").items
      } catch {
        ProjectWriter.log.notice("People were not read: \(error.localizedDescription, privacy: .public)")
        writer.toast = NessieToast(projectsText("common.forms.actionFailed"))
      }
    }
  }

  private func add() async {
    await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
      _ = try await writer.api.get(path + "/members", "POST", ["userId": chosen])
      chosen = ""
    }
  }

  private func remove(_ id: String) async {
    await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
      _ = try await writer.api.get(path + "/members/" + ClientsLink.segment(id), "DELETE")
    }
  }
}

/// `/projects/security/:projectId/findings/:findingId` — one finding, and its ticket on the project's board.
struct ProjectSecurityFindingPage: View {
  let api: ChatAPI
  let projectID: String
  let findingID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var opening = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  private var path: String {
    deepTestRoot + "/projects/" + ClientsLink.segment(projectID) + "/findings/" + ClientsLink.segment(findingID)
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .detail, retry: { revision += 1 }, content: { data in
        let ticket = data["finding"]["ticket"]["key"].text
        SecurityFinding(finding: data["finding"], commit: data["commit"].text)
        NessieButton(
          ticket.isEmpty ? deepText("finding.facts.ticket") : deepText("finding.openTicket", ["key": ticket]),
          variant: .primary, fullWidth: true, isLoading: opening
        ) { Task { await openTicket() } }
          .nessiePageMargin()
      })
    }
    .navigationTitle(deepText("title"))
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    await loader.load(api: api, path: path, errorKey: "common.forms.actionFailed")
  }

  @MainActor private func openTicket() async {
    guard !opening else { return }
    opening = true
    defer { opening = false }
    do {
      let made = try await api.get(path + "/ticket", "POST", [:])
      navigate(ClientsLink.api(made["boardPath"].text, ["task": made["taskId"].text]))
    } catch {
      ProjectWriter.log.notice("A finding's ticket was not opened: \(error.localizedDescription, privacy: .public)")
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
