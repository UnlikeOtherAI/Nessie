import NessieUI
import SwiftUI

/// Who can see something this person does not hand out themselves, and the way to where that is decided.
struct DocsAccessReadout: View {
  let api: ChatAPI
  let access: ChatValue
  let projectName: String
  let names: DocsNames
  let follow: (String) -> Void
  /// Nil for a person who may change nothing there.
  let openSettings: (() -> Void)?
  /// Gives back what somebody else shared.
  var leave: (() async -> Void)?

  @State private var leaving = false
  @State private var permission: ChatValue = .null

  var body: some View {
    let read = DocsReadout(access: access, projectName: projectName, names: names)
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(read.headline).nessieText(.bodyStrong, .ink)
      if !read.body.isEmpty { Text(read.body).nessieText(.label, .inkMuted) }
    }
    .nessiePageMargin()
    .task(id: [api.teamID, access["mode"].text]) {
      permission = .null
      guard ["agent", "project"].contains(access["mode"].text),
        let me = try? await api.get("/api/auth/me"), !Task.isCancelled,
        api.isActive, me["context"]["teamId"].text == api.teamID else { return }
      permission = me["context"]
    }
    doorways
  }

  @ViewBuilder private var doorways: some View {
    switch access["mode"].text {
    case "project" where permission.permitsTeamSection("projects") && !access["projectId"].text.isEmpty:
      NessieButton(docsText("access.openProjectMembers"), fullWidth: true) {
        follow("/projects/" + ClientsLink.segment(access["projectId"].text) + "/settings?section=people")
      }
      .nessiePageMargin()
    case "agent":
      if permission.permitsTeamSection("admin"), !access["agentId"].text.isEmpty {
        NessieButton(docsText("access.openAgent"), fullWidth: true) {
          follow("/admin/agents/" + ClientsLink.segment(access["agentId"].text))
        }
        .nessiePageMargin()
      }
      settings
    case "space":
      settings
    case "shared_to_me":
      if let leave {
        NessieButton(docsText("access.removeFromShared"), destructive: true, fullWidth: true, isLoading: leaving) {
          leaving = true
          Task {
            await leave()
            leaving = false
          }
        }
        .nessiePageMargin()
      }
    default:
      EmptyView()
    }
  }

  @ViewBuilder private var settings: some View {
    if let openSettings {
      NessieButton(docsText("space.settings"), icon: .settings, fullWidth: true, action: openSettings)
        .nessiePageMargin()
    }
  }
}

/// Who can see a space, asked at its top. The people one page is shared with are in `DocsSharingSheet`.
struct DocsSpaceAccess: View {
  let api: ChatAPI
  let spaceID: String
  /// Whether this person may write there or decide who it is for.
  let offersSettings: Bool
  /// Closes the sheet and goes to an address.
  let follow: (String) -> Void

  @State private var info: ChatValue?
  @State private var names = DocsNames()
  @State private var failure: String?
  @State private var settings = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let failure {
        NessieErrorState(failure, layout: .inline) { Task { await load() } }
      } else if settings {
        DocsSpaceSettings(api: api, spaceID: spaceID) { follow("/knowledge-base") }
      } else if let info {
        DocsAccessReadout(
          api: api, access: info["access"], projectName: info["home"]["projectName"].text, names: names, follow: follow,
          openSettings: offersSettings ? { settings = true } : nil)
      } else {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
  }

  @MainActor private func load() async {
    failure = nil
    do {
      let found = try await DocsAPI.info(api, spaceID: spaceID)
      names = await DocsNames.load(api)
      info = found
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("share.loadFailed")
    }
  }
}
