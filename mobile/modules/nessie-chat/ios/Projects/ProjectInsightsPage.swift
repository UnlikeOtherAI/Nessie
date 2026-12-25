import NessieUI
import SwiftUI

/// `/projects/:projectId/insights` — Velocity and active sprint burndown using `NessieSeriesChart`.
struct ProjectInsightsPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .insights, navigate: navigate)
      NessieLoadState(loader.phase, skeleton: .cards, retry: { revision += 1 }, content: { data in
        let velocity = data["velocity"].items
        NessieCard {
          NessieCardHeader(projectsText("insights.velocity"), eyebrow: projectsText("insights.velocityDescription"))
          if velocity.isEmpty {
            NessieEmptyState(projectsText("insights.noCompletedSprints"), icon: .barChart)
          } else {
            NessieSeriesChart(
              projectsText("insights.velocity"),
              categories: velocity.map { $0["name"].text },
              series: [
                NessieChartSeries(
                  projectsText("insights.velocity"), tone: .status(.accent),
                  values: velocity.map { Double($0["points"].count) })
              ]
            )
            ForEach(velocity, id: \.self) { point in
              NessieValueRow(point["name"].text, value: String(point["points"].count))
            }
          }
        }
        .nessiePageMargin()

        let burndown = data["burndown"]
        NessieCard {
          NessieCardHeader(
            projectsText("insights.burndownTitle"),
            eyebrow: burndown != .null ? burndown["name"].text : nil
          )
          if burndown != .null, !burndown["days"].items.isEmpty {
            let days = burndown["days"].items
            NessieSeriesChart(
              projectsText("insights.burndownTitle"),
              categories: days.enumerated().map { idx, day in
                day["date"].text.isEmpty ? String(idx + 1) : day["date"].text
              },
              series: [
                NessieChartSeries(
                  projectsText("insights.remaining"), tone: .status(.accent),
                  values: days.map { numberValue($0["remaining"]) }),
                NessieChartSeries(
                  projectsText("insights.ideal"), tone: .status(.neutral),
                  values: days.map { numberValue($0["ideal"]) })
              ]
            )
            if let latest = days.last {
              NessieValueRow(projectsText("insights.remaining"), value: formatNumber(latest["remaining"]))
              NessieValueRow(projectsText("insights.ideal"), value: formatNumber(latest["ideal"]))
            }
          } else {
            NessieEmptyState(projectsText("insights.startSprint"), icon: .barChart)
          }
        }
        .nessiePageMargin()
      })
    }
    .navigationTitle(projectsText("navigation.tileLabels.insights"))
    .task(id: revision) { await reload() }
  }

  private func numberValue(_ value: ChatValue) -> Double {
    if case .number(let num) = value { return num }
    return Double(value.count)
  }

  private func formatNumber(_ value: ChatValue) -> String {
    if case .number(let num) = value { return String(Int(num.rounded())) }
    return String(value.count)
  }

  @MainActor private func reload() async {
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/insights"
    await loader.load(api: api, path: path, errorKey: "insights.loadError")
  }
}
