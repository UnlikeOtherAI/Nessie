import NessieUI
import SwiftUI

/// Manage: how a custom app is reached, what still waits for review, and whether members may connect it.
struct AppManageTab: View {
  let session: AdminSession
  let app: ChatValue
  let deepCRM: Bool
  let onChanged: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if app["canEditTransport"].yes { AppTransport(session: session, appID: app.id).id(app.id) }
      if session.viewer.isOwnerOrAdmin {
        if !deepCRM { AppReviewCapabilities(session: session, app: app, onChanged: onChanged) }
        AppLockSection(session: session, app: app, onChanged: onChanged)
      }
    }
  }
}

/// The connection method of a custom app; a change saves at once.
struct AppTransport: View {
  let session: AdminSession
  let appID: String
  @State private var chosen = ""
  @State private var confirmed: String?
  @StateObject private var autosave = AdvancedAutosave()

  private var path: String { "/api/v1/integrations/mcp/catalog/\(adminSegment(appID))" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("apps.manage.transportTitle"))
      AppsProse(text: adminText("apps.manage.transportExplanation"))
      AppsRead(session, key: "transport-\(appID)", fallback: adminText("apps.manage.transportLoadFailed")) {
        try await session.get(path)
      } content: { answer, _ in
        let config = answer["defaultTransportConfig"]
        let current = autosave.state == .saving ? chosen : (confirmed ?? config["transport"].text)
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          NessieSection {
            NessieValueRow(adminText("apps.manage.transportAddress"), value: config["url"].text)
          }
          NessieFormField(adminText("apps.manage.transportLabel")) {
            NessieSegmentedControl(
              adminText("apps.manage.transportLabel"),
              selection: Binding(get: { current }, set: { if $0 != current { change($0) } }),
              options: [
                NessieOption("http", adminText("apps.manage.transportHttp")),
                NessieOption("sse", adminText("apps.manage.transportSse")),
              ])
          }
          .nessiePageMargin()
          NessieSaveStatus(autosave.state) { autosave.retry() }.nessiePageMargin()
        }
      }
    }
  }

  private func change(_ value: String) {
    chosen = value
    let accepted = $confirmed
    autosave.save(now: true) { [session, path] in
      try await session.patch("\(path)/transport", ["transport": value])
      accepted.wrappedValue = value
    }
  }
}

/// The capabilities nobody can use until an administrator approves them.
struct AppReviewCapabilities: View {
  let session: AdminSession
  let app: ChatValue
  let onChanged: () -> Void
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var connections: [ChatValue] { app["connections"].items }

  private func accountName(_ id: String) -> String {
    connections.first { $0.id == id }?["displayName"].text ?? ""
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("apps.manage.reviewCapabilities"))
      AppsRead(session, key: "review-\(app.id)-\(turn)", fallback: adminText("apps.manage.checkFailed")) {
        try await session.get("/api/v1/integrations/mcp/tools?status=pending_review")
      } content: { answer, _ in
        content(answer.items)
      }
    }
  }

  @ViewBuilder private func content(_ tools: [ChatValue]) -> some View {
    let ids = Set(connections.map { $0.id })
    let waiting = tools.filter { ids.contains($0["mcpInstanceId"].text) }
    if waiting.isEmpty {
      AppsProse(text: adminText("apps.manage.nothingWaiting"))
    } else {
      NessieNotice(
        waiting.count == 1
          ? adminText("apps.manage.oneWaiting")
          : adminText("apps.manage.manyWaiting", ["count": String(waiting.count)]),
        tone: .warning
      )
      .nessiePageMargin()
      NessieSection {
        ForEach(waiting, id: \.id) { tool in
          NessieListRow(
            tool.label, subtitle: tool["description"].appsText,
            meta: connections.count > 1 ? accountName(tool["mcpInstanceId"].text) : nil, subtitleLines: 6)
        }
      }
      AppsFailure(message: write.failure)
      AppsAction(title: adminText("apps.manage.approveAll"), variant: .primary, disabled: write.busy) {
        decide("active", waiting)
      }
      AppsAction(title: adminText("apps.manage.keepOff"), disabled: write.busy) { decide("disabled", waiting) }
      NessieSection {
        ForEach(instances(waiting), id: \.self) { id in
          NessieListRow(
            adminText("apps.manage.reviewOneByOne"),
            subtitle: instances(waiting).count > 1 ? accountName(id) : nil, accessory: .chevron
          ) {
            session.open("/admin/advanced/tools?status=pending_review&instance=\(adminSegment(id))")
          }
        }
      }
    }
  }

  private func instances(_ waiting: [ChatValue]) -> [String] {
    var seen: [String] = []
    for tool in waiting {
      let id = tool["mcpInstanceId"].text
      if !seen.contains(id) { seen.append(id) }
    }
    return seen
  }

  private func decide(_ status: String, _ waiting: [ChatValue]) {
    let ids = waiting.map { $0.id }
    write.run(session, fallback: adminText("apps.manage.reviewSaveFailed")) {
      try await session.post(
        "/api/v1/integrations/mcp/tools/status", ["status": status, "toolRegistryEntryIds": ids])
      turn += 1
      onChanged()
    }
  }
}
