import NessieUI
import OSLog
import SwiftUI

/// One finding of a project's review, in either home, and what can be decided about it.
struct ProjectReviewFindingPage: View {
  let api: ChatAPI
  let projectID: String
  let findingID: String
  /// Which of the two the address is for; a finding of the other kind of project opens at its own.
  let security: Bool
  let navigate: (String) -> Void
  let redirect: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @StateObject private var store: ReviewStore
  @State private var opening = false

  init(
    api: ChatAPI, projectID: String, findingID: String, security: Bool,
    navigate: @escaping (String) -> Void, redirect: @escaping (String) -> Void
  ) {
    self.api = api
    self.projectID = projectID
    self.findingID = findingID
    self.security = security
    self.navigate = navigate
    self.redirect = redirect
    _store = StateObject(wrappedValue: ReviewStore(api: api, projectID: projectID, security: security))
  }

  private var path: String { store.path + "/findings/" + ClientsLink.segment(findingID) }

  private var misplaced: Bool {
    guard case .loaded(let data) = loader.phase else { return false }
    return data["security"].yes != security
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .detail, retry: { store.changed() }, content: { data in
        if data["security"].yes == security {
          SecurityFinding(finding: data["finding"], commit: data["commit"].text, security: security)
          decisions(data)
        }
      })
    }
    .navigationTitle(security ? deepText("title") : projectsText("navigation.tileLabels.architecture"))
    .nessieToast($store.toast)
    .task(id: store.revision) { await reload() }
    .onChange(of: misplaced) { _, misplaced in
      if misplaced { redirect(ProjectsRoute.reviewFinding(projectID, findingID, security: !security)) }
    }
  }

  @ViewBuilder private func decisions(_ data: ChatValue) -> some View {
    let finding = ReviewFinding(data["finding"])
    let canEdit = data["canEdit"].yes
    let ticket = finding.ticketKey
    let ignored = finding.decision == "ignored"
    if (canEdit || !ticket.isEmpty) && !ignored {
      NessieButton(
        ticket.isEmpty ? deepText("finding.createTicket") : deepText("finding.openTicket", ["key": ticket]),
        variant: .primary, fullWidth: true, isLoading: opening
      ) { Task { await openTicket() } }
        .disabled(store.busy)
        .nessiePageMargin()
    }
    if canEdit && ticket.isEmpty {
      NessieButton(
        deepText(ignored ? "triage.restore" : "triage.ignore"), fullWidth: true, isLoading: store.busy
      ) { Task { await store.setIgnored([findingID], !ignored) } }
        .disabled(opening)
        .nessiePageMargin()
    }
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
      store.toast = NessieToast((error as? ChatFailure)?.message ?? projectsText("common.forms.actionFailed"))
    }
  }
}
