import NessieUI
import SwiftUI

/// Connect: who the connection is for, and where each kind of connection is made.
struct AppSetupTab: View {
  let session: AdminSession
  let app: ChatValue
  /// Opens the connect flow for one person (`user`) or for a place (`project`).
  let onConnect: (String) -> Void

  @State private var choosingBoard = false

  private var disabled: Bool { AppsCard.action(app)?.kind != .connect }
  private var shopify: Bool { app.id == AppConnectCopy.shopifyID }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if app["availableForNewConnections"].appsBool == false {
        NessieNotice(adminText("apps.catalog.unavailableForNewConnections")).nessiePageMargin()
      } else if app["slug"].text == "deep-water" {
        NessieNotice(adminText("apps.connect.deepWaterProduct")).nessiePageMargin()
        AppResearchBlock(session: session)
      } else {
        setup
      }
    }
    .nessieSheet(adminText("apps.connect.projectBoard"), isPresented: $choosingBoard, size: .large) {
      if choosingBoard {
        AppBoardPicker(session: session, provider: app["setupSurface"]["provider"].text) {
          choosingBoard = false
        }
      }
    }
  }

  @ViewBuilder private var setup: some View {
    AppGuideRow(session: session, slug: app["slug"].text)
    if disabled, let reason = AppsCard.unavailableReason(app) {
      NessieNotice(reason, tone: .warning).nessiePageMargin()
    }
    NessieSection {
      NessieListRow(
        adminText("apps.connect.forYou"), subtitle: adminText("apps.connect.forYouDescription"), subtitleLines: 6)
    }
    AppsAction(title: adminText("apps.connect.connectForYou"), variant: .primary, disabled: disabled) {
      onConnect("user")
    }
    if !shopify {
      NessieSection {
        NessieListRow(
          adminText("apps.connect.projectOrChannel"),
          subtitle: adminText("apps.connect.projectChannelDescription"), subtitleLines: 6)
      }
      AppsAction(title: adminText("apps.connect.connectProjectOrChannel"), disabled: disabled) {
        onConnect("project")
      }
    }
    if !app["setupSurface"].appsMissing {
      NessieSection {
        NessieListRow(
          adminText("apps.connect.projectBoard"),
          subtitle: adminText("apps.connect.projectBoardDescription"), meta: app["setupSurface"]["label"].text,
          accessory: .chevron, subtitleLines: 6
        ) {
          choosingBoard = true
        }
      }
    }
    if !shopify { company }
  }

  private var company: some View {
    let administers = session.viewer.isOwnerOrAdmin
    let next = administers
      ? adminText("apps.connect.companyConnectionsPrefix") : adminText("apps.connect.askCompanyAdmin")
    return NessieSection {
      NessieListRow(
        adminText("apps.connect.company"),
        subtitle: "\(adminText("apps.connect.companyDescription")) \(next)",
        meta: administers ? adminText("apps.connect.companyConnections") : nil,
        accessory: administers ? .chevron : .none, subtitleLines: 8,
        action: administers ? { session.open("/admin/connections") } : nil)
    }
  }
}

/// Picks the project and then the board whose settings connect this service.
struct AppBoardPicker: View {
  let session: AdminSession
  let provider: String
  let onClose: () -> Void
  @State private var project: ChatValue?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let project {
        boards(project)
      } else {
        projects
      }
    }
  }

  private var projects: some View {
    AppsRead(session, key: "setup-projects") {
      try await session.get("/api/v1/tasks/projects")
    } content: { answer, _ in
      let open = answer.items.filter {
        $0["archivedAt"].text.isEmpty && $0["viewerCanWrite"].appsBool != false
      }
      if open.isEmpty {
        NessieEmptyState(adminText("apps.detail.noProjectsYet"), icon: .folder)
      } else {
        NessieSection {
          ForEach(open, id: \.id) { row in
            NessieListRow(row["name"].text, accessory: .chevron) { project = row }
          }
        }
      }
    }
  }

  private func boards(_ project: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsAction(title: adminText("common.back")) { self.project = nil }
      AppsRead(session, key: "setup-boards-\(project.id)") {
        try await session.get("/api/v1/tasks/projects/\(adminSegment(project.id))/boards")
      } content: { answer, _ in
        NessieSection(project["name"].text) {
          ForEach(answer.items, id: \.id) { board in
            NessieListRow(
              board["systemNameKey"].text == "main"
                ? adminText("projects.boardNames.board.main") : board["name"].text,
              accessory: .chevron
            ) {
              onClose()
              session.open(
                "/projects/\(adminSegment(project.id))/boards/\(adminSegment(board.id))"
                  + "/settings?tab=sources&connect=\(provider)")
            }
          }
        }
      }
    }
  }
}
