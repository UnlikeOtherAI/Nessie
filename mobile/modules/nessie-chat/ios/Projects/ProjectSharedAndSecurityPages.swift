import NessieUI
import SwiftUI

/// `/projects/shared-boards/:shareId` — Received shared board view with create/edit support.
struct ProjectSharedBoardPage: View {
  let api: ChatAPI
  let shareID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var sourceTeam: ChatValue = .null
  @State private var showCreate = false
  @State private var newTitle = ""
  @State private var newDetail = ""
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .list, retry: { revision += 1 }, content: { board in
        NessiePageHeader(
          projectsBoardName(board),
          subtitle: projectsShareAccessLabel(board["access"].text)
        ) {
          ProjectSharedTeamAvatars(teams: sourceTeam == .null ? [] : [sourceTeam], direction: .from)
        }
        let tasks = board["tasks"].items
        if tasks.isEmpty {
          NessieEmptyState(projectsText("board.noCardsForAssignee"), icon: .columns)
        } else {
          NessieSection {
            ForEach(tasks, id: \.id) { task in
              NessieListRow(
                projectsTicketTitle(task),
                subtitle: projectsDetails(task["key"].text, task["detail"].text),
                leading: projectsTicketMark(task["type"]),
                accessory: .pill(projectsPriorityLabel(task["priority"].text),
                                 tone: projectsStatusTone(task["priority"].text))
              )
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      if case .loaded(let board) = loader.phase, board["canCreate"].yes {
        NessieFAB(.plus, label: projectsText("boardView.newTask")) {
          newTitle = ""
          newDetail = ""
          showCreate = true
        }
        .padding(NessieSpace.s16)
      }
    }
    .navigationTitle(projectsText("boardSharing.received"))
    .nessieSheet(
      projectsText("boardView.newTask"),
      isPresented: $showCreate,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createSharedTask() } }
    ) {
      NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
        NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $newTitle)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("taskDescription.title")) {
        NessieTextArea(projectsText("taskDescription.placeholder"), text: $newDetail)
      }
      .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    let path = "/api/v1/tasks/shared-boards/" + ClientsLink.segment(shareID)
    async let received = try? api.get("/api/v1/tasks/shared-boards")
    await loader.load(api: api, path: path, errorKey: "boardSharing.unavailable")
    let row = await received?.items.first { $0.id == shareID }
    guard !Task.isCancelled, api.isActive, let row else { return }
    sourceTeam = row["sourceTeam"]
  }

  private func createSharedTask() async {
    let trimmed = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let path = "/api/v1/tasks/shared-boards/" + ClientsLink.segment(shareID) + "/tasks"
      _ = try await api.get(path, "POST", ["title": trimmed, "detail": newDetail])
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}

/// `/projects/security/:projectId` — Live security project (DeepTest) with KYC gate and findings list.
struct ProjectSecurityPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<SecurityState> = .loading
  @State private var starting = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct SecurityState {
    let verified: Bool
    let access: ChatValue
    let detail: ChatValue?
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { state in
        if !state.verified {
          NessieNotice(projectsText("deepTest.access.you.notVerified"), tone: .warning) {
            NessieButton(projectsText("deepTest.title"), variant: .tinted, size: .compact) {
              navigate("/dev/deeptest")
            }
          }
          .nessiePageMargin()
        } else if let detail = state.detail {
          let project = detail["project"]
          let findings = detail["findings"].items
          NessiePageHeader(project["name"].text, subtitle: project["repositoryLabel"].text)
          NessieButton(projectsText("deepTest.review.start"), variant: .primary, fullWidth: true, isLoading: starting) {
            Task { await startReview() }
          }
          .nessiePageMargin()
          NessieSection(projectsText("deepTest.findings.label")) {
            if findings.isEmpty {
              NessieEmptyState(projectsText("deepTest.findings.empty.clean.title"), icon: .shieldCheck)
            } else {
              ForEach(findings, id: \.id) { finding in
                let sev = finding["severity"].text
                NessieListRow(
                  finding["title"].text,
                  subtitle: finding["summary"].text,
                  leading: .icon(.shieldAlert, tone: projectsStatusTone(sev)),
                  accessory: .pill(sev.uppercased(), tone: projectsStatusTone(sev))
                ) { navigate(ProjectsRoute.securityFinding(projectID, finding.id)) }
              }
            }
          }
        }
      })
    }
    .navigationTitle(projectsText("deepTest.title"))
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let accessResp = try await api.get("/api/v1/integrations/deeptest/access")
      let verified = accessResp["access"]["identity"]["state"].text == "verified"
      var detail: ChatValue?
      if verified {
        detail = try await api.get("/api/v1/integrations/deeptest/projects/" + ClientsLink.segment(projectID))
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(SecurityState(verified: verified, access: accessResp["access"], detail: detail))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("common.forms.actionFailed"))
    }
  }

  private func startReview() async {
    guard !starting else { return }
    starting = true
    defer { starting = false }
    do {
      _ = try await api.get(
        "/api/v1/integrations/deeptest/projects/" + ClientsLink.segment(projectID) + "/reviews", "POST", [:])
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}

/// `/projects/security/:projectId/findings/:findingId` — Native security finding detail & remediation ticket action.
struct ProjectSecurityFindingPage: View {
  let api: ChatAPI
  let projectID: String
  let findingID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var creatingTicket = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .detail, retry: { revision += 1 }, content: { data in
        let finding = data["finding"] != .null ? data["finding"] : data
        let sev = finding["severity"].text
        NessiePageHeader(finding["title"].text, eyebrow: sev.uppercased())
        if !finding["summary"].text.isEmpty {
          NessieCard { Text(finding["summary"].text).nessieText(.body, .ink) }.nessiePageMargin()
        }
        if !finding["recommendation"].text.isEmpty {
          NessieCard {
            NessieCardHeader(projectsText("deepTest.finding.fix"))
            Text(finding["recommendation"].text).nessieText(.body, .ink)
          }
          .nessiePageMargin()
        }
        NessieButton(
          projectsText("knowledge.openTicket"),
          variant: .primary, fullWidth: true, isLoading: creatingTicket
        ) { Task { await ensureTicket() } }
          .nessiePageMargin()
      })
    }
    .navigationTitle(projectsText("deepTest.title"))
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    let path = "/api/v1/integrations/deeptest/projects/" + ClientsLink.segment(projectID)
      + "/findings/" + ClientsLink.segment(findingID)
    await loader.load(api: api, path: path, errorKey: "common.forms.actionFailed")
  }

  private func ensureTicket() async {
    guard !creatingTicket else { return }
    creatingTicket = true
    defer { creatingTicket = false }
    do {
      let path = "/api/v1/integrations/deeptest/projects/" + ClientsLink.segment(projectID)
        + "/findings/" + ClientsLink.segment(findingID) + "/ticket"
      let res = try await api.get(path, "POST", [:])
      let taskID = res["taskId"].text.isEmpty ? res["ticket"]["id"].text : res["taskId"].text
      if !taskID.isEmpty {
        navigate("/dev/work/" + ClientsLink.segment(taskID))
      } else {
        toast = NessieToast(projectsText("boardSettings.saved"))
      }
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
