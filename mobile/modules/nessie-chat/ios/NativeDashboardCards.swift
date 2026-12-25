import NessieUI
import SwiftUI

/// The dashboard widgets an agent embedded in a message, drawn from the viewer's own projection of each.
struct DashboardWidgetsCard: View {
  let card: ChatCardContext

  private var embeds: [String] {
    card.metadata["dashboardEmbeds"].items.map { $0["embedId"].text }.filter { UUID(uuidString: $0) != nil }
  }

  var body: some View {
    ForEach(embeds, id: \.self) { id in EmbeddedDashboardWidget(card: card, id: id) }
  }
}

/// One embedded widget, drawn by the dashboard page's own card and followed as the web follows it.
private struct EmbeddedDashboardWidget: View {
  let card: ChatCardContext
  let id: String

  var body: some View {
    ChatCardResource(
      api: card.api, path: "/api/v1/integrations/dashboard-embeds/" + id, refresh: { _ in 60 }
    ) { embed in
      if embed["visible"].yes, let projection = try? DashboardProjection(embed["projection"]) {
        widget(projection, embed: embed)
      } else {
        ChatCardShell { Text(dashboardsText("unavailableWidget")).nessieText(.caption, .inkMuted) }
      }
    }
  }

  private func widget(_ projection: DashboardProjection, embed: ChatValue) -> some View {
    let wire = embed["projection"]
    let dashboard = wire["dashboardId"].text
    let project = wire["projectId"].text
    return DashboardWidgetCard(
      widget: nil, projection: projection, failed: false, onRetry: nil, embedded: true
    ) {
      if embed["mode"].text == "live", ["fresh", "stale"].contains(projection.state),
        !card.message["requiresConfirmation"].yes {
        ChartPeriodQuestion(card: card, embedID: id, projection: wire)
      }
      if UUID(uuidString: project) != nil, UUID(uuidString: dashboard) != nil {
        NessieLink(dashboardsText("openDashboard")) {
          card.navigate("/projects/" + project + "/dashboards/" + dashboard)
        }
      }
    }
  }
}
