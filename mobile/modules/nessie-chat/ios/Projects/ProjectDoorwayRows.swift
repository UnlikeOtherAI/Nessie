import NessieUI
import SwiftUI

/// The overview's way to a project's channels and people, each with how many there are (web
/// `projectNavigationTiles`). A read that failed leaves the row without a number.
struct ProjectDoorwayRows: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void
  @State private var channels: [ChatValue]?
  @State private var members: [ChatValue]?

  var body: some View {
    Group {
      if let channels, let first = channels.first {
        NessieListRow(
          projectsText("navigation.tileLabels.channels"),
          subtitle: projectsCount("navigation.meta.channels", channels.count),
          leading: .icon(.channel), accessory: .chevron
        ) { navigate("/channels/" + ClientsLink.segment(first.id)) }
      } else if channels != nil {
        NessieListRow(
          projectsText("navigation.tileLabels.channels"),
          subtitle: projectsText("navigation.tiles.noChannelsDescription"), leading: .icon(.channel))
      }
      NessieListRow(
        projectsText("navigation.tileLabels.people"),
        subtitle: members.map { projectsCount("navigation.meta.people", $0.count) },
        leading: .icon(.users), accessory: .chevron
      ) { navigate(ProjectsRoute.project(projectID, tab: "settings") + "?tab=people") }
      .task(id: projectID) { await load() }
    }
  }

  @MainActor private func load() async {
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/members"
    members = (try? await api.get(path, forceNetwork: true))?.items
    // Unread rooms first, as the web opens the one a person most likely means.
    channels = (try? await api.get("/api/v1/messaging/channels"))?.items
      .filter {
        $0["projectId"].text == projectID && $0["type"].text == "standard" && $0["archivedAt"].text.isEmpty
          && $0["systemChannelType"].text.isEmpty
      }
      .sorted { $0["unreadCount"].count > $1["unreadCount"].count }
  }
}
