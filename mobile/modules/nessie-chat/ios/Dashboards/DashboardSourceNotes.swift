import NessieUI
import SwiftUI

/// Where a widget's figures come from, as the dashboard names it; the designer may hide a source.
struct DashboardAttribution {
  let sourceID: String
  let label: String?
  let visible: Bool

  init(_ value: ChatValue) {
    sourceID = value["sourceId"].text
    label = value["label"].dashboardString
    visible = value["visible"] != .flag(false)
  }
}

private struct DashboardSourceNote: Identifiable {
  let id: String
  let line: String

  /// "Sales · static import · reference · address · digest 1a2b3c4d5e6f".
  init?(_ value: ChatValue, attributions: [DashboardAttribution]) {
    guard let id = value["id"].dashboardString else { return nil }
    let attribution = attributions.first { $0.sourceID == id }
    if attribution?.visible == false { return nil }
    self.id = id
    let kind = value["kind"].text == "static" ? dashboardsText("staticImport") : dashboardsText("httpsSource")
    let digest = value["contentDigest"].dashboardString.map { dashboardsText("digest") + " " + $0.prefix(12) }
    let parts = [
      attribution?.label ?? value["name"].text, kind, value["sourceReference"].dashboardString,
      value["canonicalUrl"].dashboardString, digest
    ]
    line = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
  }
}

/// "Source notes", under a dashboard opened from a conversation.
struct DashboardSourceNotes: View {
  let api: ChatAPI
  /// The dashboard's own address.
  let path: String
  let revision: Int
  let attributions: [DashboardAttribution]

  @State private var values: [ChatValue] = []

  var body: some View {
    let notes = values.compactMap { DashboardSourceNote($0, attributions: attributions) }
    Group {
      if !notes.isEmpty {
        NessieSection(dashboardsText("sourceNotes")) {
          ForEach(notes) { note in
            Text(note.line).nessieText(.caption, .inkMuted).nessiePageMargin()
          }
        }
      } else {
        LoadStandIn()
      }
    }
    .task(id: revision) { await read() }
  }

  private func read() async {
    do {
      values = try await api.get(path + "/source-notes").items
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The source notes were not read: %@", error.localizedDescription)
      if readAccessLost(error) { values = [] }
    }
  }
}
