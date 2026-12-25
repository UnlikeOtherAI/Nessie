import NessieUI
import SwiftUI

/// Whether DeepCRM is the team's CRM and its tools have been read, with the one step that fixes it.
struct AppCrmReadiness: View {
  let session: AdminSession
  let onChooseTools: () -> Void

  @State private var crm = ChatValue.null
  @State private var unread = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var team: String {
    session.viewer.teamName.isEmpty ? adminText("deepCrm.team.thisTeam") : session.viewer.teamName
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if unread {
        NessieErrorState(adminText("deepCrm.team.unread"), layout: .inline) { turn += 1 }
      } else {
        state
      }
      AppsFailure(message: write.failure)
    }
    .task(id: turn) {
      do {
        let products = try await session.get("/api/v1/integrations/products").items
        crm = products.first { $0["slug"].text == "deep-crm" }?["crm"] ?? .null
        unread = false
      } catch is CancellationError {
        return
      } catch {
        unread = true
      }
    }
  }

  private var canConfigure: Bool { crm["viewer"]["canConfigure"].yes }

  private func when(_ value: ChatValue) -> String? {
    value.appsText.map { AppsText.dateTime($0) }
  }

  @ViewBuilder private var state: some View {
    switch crm["state"].text {
    case "ready": ready
    case "not_selected":
      notice(
        adminText("deepCrm.readiness.notSelected"),
        adminText("deepCrm.readiness.notSelectedDetail", ["team": team]), tone: .warning)
      if canConfigure {
        AppsAction(title: adminText("deepCrm.readiness.chooseInSettings")) { session.open("/comms/customers") }
      } else {
        AppsProse(text: adminText("deepCrm.readiness.askAdminToChoose"))
      }
    case "not_synced":
      NessieNotice(adminText("deepCrm.readiness.notSynced", ["team": team]), tone: .warning).nessiePageMargin()
      sync(adminText("deepCrm.team.syncAsMe"), adopt: true)
      AppsProse(
        text: canConfigure
          ? adminText("deepCrm.readiness.syncAsMeNote") : adminText("deepCrm.readiness.askAdminToSync"))
    case "needs_reauthorization":
      notice(
        adminText("deepCrm.readiness.needsReauthorization"),
        when(crm["health"]["at"]).map {
          adminText("deepCrm.readiness.needsReauthorizationSince", ["when": $0])
        } ?? adminText("deepCrm.readiness.needsReauthorizationDetail"), tone: .warning)
      sync(adminText("deepCrm.team.syncAsMe"), adopt: true)
    case "unavailable": unavailable
    default: EmptyView()
    }
  }

  @ViewBuilder private var ready: some View {
    let tools = AppsText.adminPlural(
      "deepCrm.readiness.toolCount", crm["toolCount"].count, ["groups": String(crm["groupCount"].count)])
    let synced = when(crm["lastSyncedAt"]).map { adminText("deepCrm.readiness.syncedAt", ["when": $0]) }
    notice(
      adminText("deepCrm.readiness.onFor", ["team": team]), AppsText.join([tools, synced]), tone: .success)
    if canConfigure { sync(adminText("deepCrm.team.refresh"), adopt: false) }
    NessieLink(adminText("deepCrm.readiness.chooseTools"), action: onChooseTools).nessiePageMargin()
  }

  @ViewBuilder private var unavailable: some View {
    let reason = crm["health"]["reason"].text
    if reason == "not_configured" || reason == "deployment_fault" {
      notice(
        adminText("deepCrm.readiness.notConfigured"), adminText("deepCrm.readiness.notConfiguredDetail"),
        tone: .danger)
    } else {
      notice(
        adminText("deepCrm.readiness.unreachable"),
        when(crm["health"]["at"]).map { adminText("deepCrm.readiness.unreachableAt", ["when": $0]) }
          ?? adminText("deepCrm.readiness.unreachableDetail"), tone: .danger)
      if canConfigure { sync(adminText("deepCrm.team.refresh"), adopt: false) }
    }
  }

  private func notice(_ title: String, _ detail: String, tone: NessieTone) -> some View {
    NessieNotice(detail, title: title, tone: tone).nessiePageMargin()
  }

  private func sync(_ title: String, adopt: Bool) -> some View {
    AppsAction(title: title, loading: write.busy) {
      write.run(session, fallback: adminText("deepCrm.sync.failed")) {
        do {
          try await session.post("/api/v1/integrations/products/deep-crm/sync", ["adoptIdentity": adopt])
          turn += 1
        } catch let failure as ChatFailure {
          throw ChatFailure(message: syncMessage(failure))
        }
      }
    }
  }

  private func syncMessage(_ failure: ChatFailure) -> String {
    switch failure.code {
    case "DEEP_CRM_NOT_TEAM_CRM": return adminText("deepCrm.sync.notTeamCrm")
    case "DEEPCRM_SIGN_IN_REQUIRED": return adminText("deepCrm.sync.signInRequired")
    case "DEEP_CRM_SYNC_FORBIDDEN": return adminText("deepCrm.sync.forbidden")
    case "DEEP_CRM_UNAVAILABLE":
      let reason = failure.details["reason"].text
      return reason == "not_configured" || reason == "deployment_fault"
        ? adminText("deepCrm.sync.notConfigured") : adminText("deepCrm.sync.unreachable")
    default: return adminText("deepCrm.sync.failed")
    }
  }
}

/// DeepCRM's tools counted by group, with how many stay off until somebody grants them.
struct AppCrmGroups: View {
  let session: AdminSession

  var body: some View {
    AppsRead(session, key: "crm-groups", fallback: adminText("deepCrm.about.unread")) {
      try await session.get("/api/v1/integrations/products/deep-crm/tool-groups")
    } content: { answer, _ in
      let groups = answer["team"]["groups"].items
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        if groups.isEmpty {
          AppsProse(text: adminText("deepCrm.about.none"))
        } else {
          NessieSection(
            AppsText.adminPlural(
              "deepCrm.readiness.toolCount", answer["team"]["counts"]["tools"].count,
              ["groups": String(groups.count)])
          ) {
            ForEach(groups, id: \.self) { group in
              NessieListRow(group["label"].text, subtitle: counts(group["counts"]))
            }
          }
          if groups.contains(where: { $0["counts"]["explicit"].count > 0 }) {
            AppsProse(text: adminText("deepCrm.about.explicitNote"))
          }
        }
      }
    }
  }

  private func counts(_ counts: ChatValue) -> String {
    let explicit = counts["explicit"].count
    return AppsText.join([
      AppsText.adminPlural("deepCrm.about.groupTools", counts["tools"].count),
      explicit > 0 ? AppsText.adminPlural("deepCrm.about.groupExplicit", explicit) : nil,
    ])
  }
}
