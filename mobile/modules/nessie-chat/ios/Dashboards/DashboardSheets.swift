import NessieUI
import SwiftUI

/// The dashboard's saved versions, newest first; an agent's entry says so.
struct DashboardVersionsList: View {
  let api: ChatAPI
  let path: String

  @State private var versions: [ChatValue] = []
  @State private var cursor: String?
  @State private var paging = NessiePagingState.loading

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      ForEach(versions, id: \.id) { version in
        let agent = version["authorType"].text == "agent" ? " " + dashboardsText("agent") : ""
        NessieListRow(
          version["summary"].text, subtitle: dashboardMoment(version["createdAt"].text) + agent,
          titleLines: 6, subtitleLines: 3)
      }
      if versions.isEmpty && paging == .finished {
        Text(dashboardsText("noVersions")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
      NessieLoadMore(paging) { Task { await read() } }
    }
    .task { await read() }
  }

  private func read() async {
    paging = .loading
    do {
      var address = path + "/versions?limit=30"
      if let cursor { address += "&cursor=" + ClientsLink.segment(cursor) }
      let page = try await api.page(address)
      versions += page["data"].items
      cursor = page["meta"]["nextCursor"].dashboardString
      paging = cursor == nil ? .finished : .more
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The versions were not read: %@", error.localizedDescription)
      paging = .failed(dashboardsText("versionError"))
    }
  }
}
