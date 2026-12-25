import NessieUI
import SwiftUI

/// `/settings/apps/:appId`: one app a person was asked to connect, for themselves only.
struct ConnectAppPage: View {
  let session: AdminSession
  let slug: String
  @State private var app: ChatValue?
  @State private var failed = false
  @State private var turn = 0

  var body: some View {
    AdminScreen(title: app?["displayName"].appsText ?? adminText("apps.detail.app"), path: session.route.path) {
      if let app {
        content(app)
      } else if failed {
        NessieErrorState(adminText("apps.mandatory.loadError"), layout: .inline) { turn += 1 }
      } else {
        NessieSpinner()
      }
    }
    .task(id: "\(slug):\(turn)") {
      failed = false
      do {
        app = try await session.get("/api/v1/integrations/apps/\(adminSegment(slug))")
      } catch is CancellationError {
        return
      } catch {
        failed = true
      }
    }
  }

  @ViewBuilder private func content(_ app: ChatValue) -> some View {
    let action = AppsCard.action(app)
    let builtin = app["distribution"].text == "builtin"
    let unavailable = app["availableForNewConnections"].appsBool == false
    if case .open(let target)? = action?.kind, app["integrationPath"].appsText != nil || builtin {
      AppsAction(title: action?.label ?? adminText("apps.app.open"), variant: .primary) { session.open(target) }
    } else if case .disabled(let reason)? = action?.kind {
      NessieNotice(reason).nessiePageMargin()
    } else if AppsCard.unavailableReason(app) != nil || unavailable || builtin {
      NessieNotice(
        AppsCard.unavailableReason(app) ?? adminText("apps.catalog.unavailableForNewConnections")
      )
      .nessiePageMargin()
    } else {
      AppConnectFlow(session: session, app: app, personalOnly: true) { session.back() }
    }
  }
}
