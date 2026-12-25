import NessieUI
import SwiftUI

/// Archives the team this session is in, for somebody UnlikeOtherAI lets do it. Any screen may mount it.
struct OrgArchiveTeam: View {
  let session: AdminSession
  /// Says why the control is missing. A page that is only about this asks for it.
  var explains = false
  @State private var allowed: Bool?
  @State private var asking = false
  @State private var receipt: ChatValue?

  private var team: String {
    let entry = session.viewer.raw["uoaTeams"].items.first { $0["active"].yes }
    return entry?["label"].text ?? session.viewer.teamName
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let receipt {
        outcome(receipt)
      } else if allowed == true {
        NessieSection(adminText("settings.danger.title"), footer: adminText("settings.danger.retention")) {
          NessieListRow(
            adminText("settings.danger.deleteTeam"),
            subtitle: adminText("settings.danger.description", ["team": team]),
            leading: .icon(.archive, tone: .danger), destructive: true, subtitleLines: 5
          ) { asking = true }
        }
      } else if allowed == false && explains {
        OrgNote(adminText("settings.danger.unavailable"), tone: .danger)
      }
    }
    .sheet(isPresented: $asking) {
      OrgArchiveSheet(session: session, team: team, close: { asking = false }) { answer in
        asking = false
        receipt = answer
        // Nobody can use the team now, so the app's next read ends the session.
        session.refreshSession()
      }
    }
    .task(id: session.viewer.teamID) {
      let path = "/api/v1/identity/teams/\(adminSegment(session.viewer.teamID))/archive/access"
      let answer = session.viewer.isUOA ? try? await session.get(path) : nil
      if !Task.isCancelled { allowed = answer?["canArchive"].yes ?? false }
    }
  }

  @ViewBuilder private func outcome(_ receipt: ChatValue) -> some View {
    if receipt["status"].text == "ARCHIVED" {
      NessieNotice(
        adminText("settings.danger.billingStopped") + " " + adminText("settings.danger.deletionHeld"),
        title: adminText("settings.danger.doneTitle", ["team": team]), tone: .success
      )
      .nessiePageMargin()
    } else {
      NessieNotice(
        adminText("settings.danger.pendingBody"), title: adminText("settings.danger.pendingTitle", ["team": team]),
        tone: .warning
      )
      .nessiePageMargin()
    }
  }
}

/// Asks twice. The second answer arms only after half a second, so a double tap cannot give both.
private struct OrgArchiveSheet: View {
  let session: AdminSession
  let team: String
  let close: () -> Void
  let done: (ChatValue) -> Void
  @StateObject private var action = OrgAction()
  @State private var last = false
  @State private var armed = false
  /// One per question, so a retry after a lost answer asks about the same archive.
  @State private var requestID = UUID().uuidString.lowercased()

  var body: some View {
    NessieSheetScaffold(
      last ? adminText("settings.danger.finalTitle") : adminText("settings.danger.firstTitle"),
      onClose: { if !action.busy { close() } },
      content: {
        OrgNote(
          last
            ? adminText("settings.danger.finalBody", ["team": team])
            : adminText("settings.danger.firstBody", ["team": team]),
          tone: .warning)
        if last { OrgNote(adminText("settings.danger.sharedScope"), tone: .warning) }
        OrgProblem(action: action)
        OrgButton(
          title: confirm, destructive: true, loading: action.busy, disabled: last && !armed,
          run: { if last { archive() } else { last = true } })
        OrgButton(title: adminText("settings.danger.keepTeam"), disabled: action.busy, run: close)
      }
    )
    .interactiveDismissDisabled(action.busy)
    .task(id: last) {
      guard last else { return }
      try? await Task.sleep(nanoseconds: 500_000_000)
      if !Task.isCancelled { armed = true }
    }
  }

  private var confirm: String {
    if action.busy { return adminText("settings.danger.stopping") }
    if action.error != nil { return adminText("settings.danger.retry") }
    return last ? adminText("settings.danger.finalConfirm") : adminText("settings.danger.firstConfirm")
  }

  private func archive() {
    action.run(message: { _ in adminText("settings.danger.failed", ["team": team]) }) {
      let path = "/api/v1/identity/teams/\(adminSegment(session.viewer.teamID))/archive"
      let ticket = try await session.post(path + "/prepare", ["requestId": requestID])["ticket"].text
      if let earlier = try await receipt(ticket) { return done(earlier) }
      // An answer that got lost is settled by the receipt below.
      _ = try? await session.post(path, ["ticket": ticket])
      guard let answer = try await receipt(ticket) else { throw ChatFailure(message: "") }
      done(answer)
    }
  }

  /// What became of the archive, or nil when none was asked for.
  private func receipt(_ ticket: String) async throws -> ChatValue? {
    do {
      return try await session.post("/api/team-archive/receipt", ["ticket": ticket])
    } catch let failure as ChatFailure where failure.status == 404 {
      return nil
    }
  }
}
