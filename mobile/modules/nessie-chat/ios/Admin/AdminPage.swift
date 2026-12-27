import NessieUI
import SwiftUI

/// Top-level native Admin & Settings host on iOS. Enforces super-admin gating and dispatches to the matching native
/// domain router. It opens on what `/api/auth/me` last said and asks again behind the page: a screen waits for that
/// answer, or fails with it, only when there is none yet.
struct AdminPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let route: AdminRoute
  let action: ChatAction
  @State private var viewer: AdminViewer?
  @State private var loadError: String?
  @State private var attempt = 0

  var body: some View {
    Group {
      if let viewer = viewer ?? ChatSeeds.shared.adminViewer(api.generation) {
        let session = AdminSession(api: api, route: route, action: action, viewer: viewer)
        if route.isSuperAdminOnly && !viewer.superAdmin {
          let copy = route.restrictedCopy
          AdminScreen(title: adminText(copy.titleKey), path: route.path) {
            NessieEmptyState(
              adminText(copy.messageKey),
              message: copy.detailKey.map { adminText($0) }
            )
          }
        } else {
          routed(session)
        }
      } else {
        AdminScreen(title: place, path: route.path) {
          if let loadError {
            NessieErrorState(loadError) { attempt += 1 }
          } else {
            NessieSpinner()
          }
        }
      }
    }
    .task(id: "\(api.owner):\(api.credentialRevision):\(attempt)") {
      loadError = nil
      do {
        let data = try await api.get("/api/auth/me", "GET", nil, forceNetwork: true)
        guard !Task.isCancelled else { return }
        let next = AdminViewer(raw: data)
        ChatSeeds.shared.remember(next, generation: api.generation)
        viewer = next
      } catch is CancellationError {
        return
      } catch {
        if !Task.isCancelled {
          loadError = (error as? ChatFailure)?.message ?? adminText("common.forms.actionFailed")
        }
      }
    }
    .accessibilityIdentifier("nessie.native.admin")
  }

  /// The page's own title comes with its screen, which needs the answer first.
  private var place: String {
    route.pathname.hasPrefix("/settings") ? L("Your settings") : adminText("shell.navigation.admin")
  }

  @ViewBuilder private func routed(_ session: AdminSession) -> some View {
    switch route.domain {
    case .personal: AdminPersonalRouter(session: session)
    case .agents: AdminAgentsRouter(session: session)
    case .store: AdminStoreRouter(session: session)
    case .apps: AdminAppsRouter(session: session)
    case .computers: AdminComputersRouter(session: session)
    case .automations: AdminAutomationsRouter(session: session)
    case .organisation: AdminOrgRouter(session: session)
    case .advanced: AdminAdvancedRouter(session: session)
    }
  }
}
