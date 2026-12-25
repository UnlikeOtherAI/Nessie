import NessieUI
import SwiftUI

/// The organisation's teams. Somebody who does not manage them sees the one they are in, for its phone numbers.
struct OrgTeams: View {
  let session: AdminSession
  @State private var counts: [String: Int] = [:]
  @State private var creating = false

  private var manages: Bool { session.viewer.isOwnerOrAdmin }

  var body: some View {
    OrgScreen(session: session, title: adminText("operations.adminPages.teams")) {
      OrgLoaded(
        session: session, path: "/api/v1/identity/teams",
        failure: adminText("operations.adminPages.teamsLoadFailed")
      ) { answer, _ in
        let teams = answer["data"].items.filter { manages || $0.id == session.viewer.teamID }
        if teams.isEmpty {
          NessieEmptyState(adminText("operations.adminPages.noTeams"), icon: .team)
        } else {
          OrgPaged(rows: teams) { rows in
            NessieSection {
              ForEach(rows, id: \.id) { team in
                OrgFaceRow(
                  session: session, title: team["name"].text, subtitle: detail(team),
                  paths: ["/api/v1/identity/teams/\(adminSegment(team.id))/avatar"], shape: .tile
                ) {
                  session.open("/admin/teams/" + adminSegment(team.id) + (manages ? "" : "?tab=phoneNumbers"))
                }
              }
            }
          }
        }
      }
      if manages && session.viewer.isUOA {
        OrgButton(title: adminText("shell.teams.createTeamTitle")) { creating = true }
      }
    }
    .sheet(isPresented: $creating) {
      OrgNewTeam(session: session) { creating = false }
        .interactiveDismissDisabled()
    }
    .task {
      guard let answer = try? await session.get("/api/v1/identity/teams?memberCounts=true") else { return }
      counts = answer.items.reduce(into: [:]) { found, team in
        if let count = team["memberCount"].orgNumber { found[team.id] = Int(count) }
      }
    }
  }

  private func detail(_ team: ChatValue) -> String? {
    if team["organizationWide"].yes && !team["externallyManaged"].yes {
      return adminText("operations.adminPages.everyoneInOrganization")
    }
    return counts[team.id].map { OrgWords.adminPlural("operations.adminPages.memberCount", $0) }
  }
}

/// A new team of this organisation. It joins the team switcher once UnlikeOtherAI has made it.
private struct OrgNewTeam: View {
  let session: AdminSession
  let close: () -> Void
  @StateObject private var action = OrgAction()
  @State private var name = ""
  @State private var invalid = false
  /// One per attempt, so a retry after a lost answer finds the team the first try made.
  @State private var key = UUID().uuidString

  var body: some View {
    NessieSheetScaffold(
      adminText("shell.teams.createTeamTitle"), subtitle: session.viewer.organizationName,
      confirm: NessieSheetAction(adminText("shell.teams.createTeam"), isLoading: action.busy, action: create),
      onClose: { if !action.busy { close() } },
      content: {
        OrgField(
          label: adminText("shell.teams.name"), text: $name, required: true,
          error: invalid ? adminText("shell.teams.nameRequired") : nil,
          placeholder: adminText("shell.teams.teamExample"))
        OrgProblem(action: action)
      }
    )
  }

  private func create() {
    let name = self.name.trimmingCharacters(in: .whitespacesAndNewlines)
    invalid = name.isEmpty
    guard !invalid else { return }
    action.run(message: { session.errorMessage($0, fallback: adminText("shell.teams.createFailed")) }) {
      try await session.post("/api/v1/identity/teams/teams", ["name": name, "idempotencyKey": key])
      session.refreshSession()
      close()
    }
  }
}
