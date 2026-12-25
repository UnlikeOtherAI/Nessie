import NessieUI
import SwiftUI

/// Archives the team in use, asked twice. UnlikeOtherAI stops its billing and access; a receipt says how far it is.
struct AdvancedArchiveTeam: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var step = 0
  @State private var armed = false
  /// One request however often it is retried, so a lost answer never archives twice.
  @State private var requestID = UUID().uuidString.lowercased()
  @State private var ticket: String?
  @State private var archived = false

  private var path: String {
    "/api/v1/identity/teams/" + advancedSegment(session.viewer.teamID) + "/archive"
  }
  private var team: String { AdvancedTeam.currentName(session.viewer) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if ticket != nil {
        outcome
      } else if session.viewer.isUOA && !session.viewer.teamID.isEmpty {
        AdvancedRead(
          key: "archive", version: refresh, failure: adminText("settings.danger.unavailable"),
          load: { try await session.get(path + "/access")["canArchive"].yes },
          content: { allowed in
            if allowed {
              AdvancedText(team, style: .heading, role: .ink)
              AdvancedText(adminText("settings.danger.description", ["team": team]))
              AdvancedNotice(adminText("settings.danger.sharedScope"), tone: .warning)
              AdvancedNotice(adminText("settings.danger.retention"))
              AdvancedButton(adminText("settings.danger.deleteTeam"), destructive: true) { step = 1 }
            } else {
              unavailable
            }
          })
      } else {
        unavailable
      }
    }
    .nessieSheet(
      step == 2 ? adminText("settings.danger.finalTitle") : adminText("settings.danger.firstTitle"),
      isPresented: Binding(get: { step > 0 }, set: { if !$0 && actions.busy == nil { step = 0 } })
    ) { confirmation }
    .task(id: ticket) { await settle() }
  }

  private var unavailable: some View {
    AdvancedNotice(adminText("settings.danger.unavailable"), tone: .danger)
  }

  @ViewBuilder private var confirmation: some View {
    AdvancedNotice(
      step == 2
        ? adminText("settings.danger.finalBody", ["team": team])
        : adminText("settings.danger.firstBody", ["team": team]),
      tone: .warning)
    if step == 2 { AdvancedNotice(adminText("settings.danger.sharedScope"), tone: .warning) }
    AdvancedOutcome(actions: actions)
    AdvancedButton(adminText("settings.danger.keepTeam"), disabled: actions.busy != nil) { step = 0 }
    if step == 2 {
      AdvancedButton(
        actions.busy != nil ? adminText("settings.danger.stopping")
          : actions.error == nil ? adminText("settings.danger.finalConfirm") : adminText("settings.danger.retry"),
        destructive: true, loading: actions.busy != nil, disabled: !armed
      ) { archive() }
        // Long enough to outlast a double tap; short enough not to be noticed.
        .task {
          armed = false
          try? await Task.sleep(for: .milliseconds(500))
          armed = !Task.isCancelled
        }
    } else {
      AdvancedButton(adminText("settings.danger.firstConfirm"), destructive: true) { step = 2 }
    }
  }

  private func archive() {
    actions.run(
      "archive", saying: adminText("settings.danger.failed", ["team": team]), exactly: true
    ) {
      let prepared = try await session.post(path + "/prepare", ["requestId": requestID])["ticket"].text
      guard !prepared.isEmpty else { throw ChatFailure(message: "") }
      var status = try? await receipt(prepared)
      if status == nil {
        // A lost answer is settled by the receipt, never by asking for the archive again.
        _ = try? await session.post(path, ["ticket": prepared])
        status = try await receipt(prepared)
      }
      archived = status == "ARCHIVED"
      step = 0
      ticket = prepared
    }
  }

  private func receipt(_ ticket: String) async throws -> String {
    try await session.post("/api/team-archive/receipt", ["ticket": ticket])["status"].text
  }

  /// Billing across the connected products stops within a few minutes.
  private func settle() async {
    guard let ticket else { return }
    for _ in 0..<200 where !archived {
      try? await Task.sleep(for: .seconds(3))
      guard !Task.isCancelled else { return }
      if (try? await receipt(ticket)) == "ARCHIVED" { archived = true }
    }
  }

  @ViewBuilder private var outcome: some View {
    if archived {
      AdvancedNotice(
        adminText("settings.danger.billingStopped") + " " + adminText("settings.danger.deletionHeld"),
        title: adminText("settings.danger.doneTitle", ["team": team]), tone: .success)
    } else {
      AdvancedNotice(
        adminText("settings.danger.pendingBody"),
        title: adminText("settings.danger.pendingTitle", ["team": team]))
      NessieSpinner().frame(maxWidth: .infinity)
    }
    AdvancedText(adminText("settings.danger.accessStopped"))
    AdvancedButton(adminText("settings.danger.continue"), variant: .primary) { session.signOut() }
  }
}
