import NessieUI
import SwiftUI

/// Slack's sign-in, offered only where this deployment has it set up.
struct IntegrationSlackSignIn: View {
  let session: AdminSession
  @StateObject private var write = AppsWrite()

  var body: some View {
    AppsRead(
      session, key: "slack-provider", fallback: adminText("settingsConnections.page.accountListError")
    ) {
      try await session.get("/api/v1/comms/providers")
    } content: { data, _ in
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        if data["providers"].items.contains(where: { $0["provider"].text == "slack" && $0["available"].yes }) {
          AppsAction(
            title: adminText("settingsConnections.integrations.connectSlack"), variant: .primary,
            disabled: write.busy, loading: write.busy, action: connect)
          AppsFailure(message: write.failure)
        } else {
          NessieNotice(
            adminText("settingsConnections.integrations.notConfigured", ["service": "Slack"])
          )
          .nessiePageMargin()
        }
      }
    }
  }

  private func connect() {
    write.run(
      session, fallback: adminText("settingsConnections.integrations.connectFailed", ["service": "Slack"])
    ) {
      let answer = try await session.post("/api/v1/comms/connections/slack/start")
      session.openExternal(answer["authorizeUrl"].text)
    }
  }
}

/// A ticket or code service's sign-in; one that takes only a key is entered in project settings.
struct IntegrationTicketSignIn: View {
  let session: AdminSession
  let provider: String
  let service: String
  @StateObject private var write = AppsWrite()

  var body: some View {
    AppsRead(
      session, key: "ticket-providers-\(provider)",
      fallback: adminText("settingsConnections.page.accountListError")
    ) {
      try await session.get("/api/v1/tasks/board-sources/providers")
    } content: { data, _ in
      let entry = data.items.first { $0["provider"].text == provider }
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        if let entry, entry["methods"].appsStrings.contains("oauth") {
          AppsAction(
            title: adminText("settingsConnections.integrations.connectService", ["service": service]),
            variant: .primary, disabled: write.busy, loading: write.busy, action: connect)
          AppsFailure(message: write.failure)
        } else {
          NessieNotice(
            entry == nil
              ? adminText("settingsConnections.integrations.notConfigured", ["service": service])
              : adminText("settingsConnections.integrations.keyConnection", ["service": service])
          )
          .nessiePageMargin()
        }
      }
    }
  }

  private func connect() {
    write.run(
      session, fallback: adminText("settingsConnections.integrations.connectFailed", ["service": service])
    ) {
      let answer = try await session.post(
        "/api/v1/tasks/board-sources/connections/\(adminSegment(provider))/start",
        ["externalBrowser": true, "returnPath": "/admin/apps/integrations/\(provider)"])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }
}

/// The memory service this Nessie keeps agents' memories in, with a live check of both directions.
struct IntegrationMemory: View {
  let session: AdminSession
  @State private var result: ChatValue?
  @StateObject private var write = AppsWrite()

  private func text(_ key: String, _ values: [String: String] = [:]) -> String {
    adminText("settingsConnections.integrations.memory.\(key)", values)
  }

  var body: some View {
    AppsRead(session, key: "memory-connection", fallback: text("checkFailed")) {
      try await session.get("/api/v1/agents/memory/connection")
    } content: { status, _ in
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieSection {
          NessieListRow(
            text("title"),
            subtitle: status["configured"].yes
              ? text("service", ["service": status["service"].text]) : text("notConfigured"),
            subtitleLines: 6)
        }
        if status["configured"].yes && !status["identityReady"].yes {
          NessieNotice(text("identityRequired"), tone: .warning).nessiePageMargin()
        }
        AppsAction(
          title: write.busy ? text("checking") : text("check"), variant: .primary,
          disabled: !status["configured"].yes || write.busy, loading: write.busy, action: check)
        AppsFailure(message: write.failure)
        if let result { legs(result) }
      }
    }
  }

  private func failure(_ code: String) -> String {
    switch code {
    case "not_configured": return text("failures.not_configured")
    case "identity_required": return text("failures.identity_required")
    case "not_paired": return text("failures.not_paired")
    case "refused": return text("failures.refused")
    default: return text("failures.unavailable")
    }
  }

  @ViewBuilder private func legs(_ result: ChatValue) -> some View {
    NessieSection {
      NessieListRow(
        text("read"),
        subtitle: result["read"]["ok"].yes ? text("works") : failure(result["read"]["failure"].text),
        subtitleLines: 4)
      NessieListRow(
        text("write"),
        subtitle: result["write"]["ok"].yes ? text("works") : failure(result["write"]["failure"].text),
        subtitleLines: 4)
    }
    AppsProse(text: text("checkedAt", ["time": AppsText.dateTime(result["checkedAt"].text)]))
  }

  private func check() {
    write.run(session, fallback: text("checkFailed")) {
      result = try await session.post("/api/v1/agents/memory/connection/check")
    }
  }
}
