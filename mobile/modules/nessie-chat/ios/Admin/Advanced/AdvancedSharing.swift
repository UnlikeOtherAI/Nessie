import NessieUI
import SwiftUI

/// Whether documents may be shared by link, for everyone and for this team, and every link that is open now.
struct AdvancedSharing: View {
  let session: AdminSession
  let refresh: Int

  private struct Place {
    let organisation: String
    let team: String
  }

  var body: some View {
    AdvancedRead(
      key: "sharing", version: refresh, failure: adminText("knowledgeContent.publicLinks.policyLoadFailed"),
      load: { () async throws -> Place in
        async let current = try? session.get("/api/v1/identity/organizations/current")
        let teams = try await session.get("/api/v1/identity/teams").items
        let team = teams.first { $0.id == session.viewer.teamID }
        return Place(
          organisation: await current?["name"].text.advancedFilled
            ?? adminText("knowledgeContent.publicLinks.organization"),
          team: team?["name"].text ?? "")
      },
      content: { place in
        AdvancedLinkPolicies(session: session, refresh: refresh, organisation: place.organisation, team: place.team)
        if !place.team.isEmpty { AdvancedSharedLinks(session: session, refresh: refresh, team: place.team) }
      })
  }
}

private struct AdvancedLinkPolicies: View {
  let session: AdminSession
  let refresh: Int
  let organisation: String
  let team: String
  @StateObject private var actions = AdvancedActions()

  private static let key = "documents.publicLinks"

  var body: some View {
    policy("organization", nil)
    if !team.isEmpty { policy("team", session.viewer.teamID) }
    AdvancedOutcome(actions: actions)
  }

  private func policy(_ scope: String, _ teamID: String?) -> some View {
    AdvancedRead(
      key: scope, version: refresh + actions.version,
      failure: adminText("knowledgeContent.publicLinks.policyLoadFailed"),
      load: { () async throws -> AdvancedSetting in
        let setting = try await session.advancedSetting(Self.key, scope: scope, team: teamID)
        guard let setting, ["allowed", "off"].contains(setting.value.text) else {
          throw ChatFailure(message: "")
        }
        return setting
      },
      content: { setting in controls(setting, scope: scope, teamID: teamID) })
  }

  @ViewBuilder private func controls(_ setting: AdvancedSetting, scope: String, teamID: String?) -> some View {
    let whole = scope == "organization"
    let allowed = setting.value.text == "allowed"
    NessieSectionHeader(whole ? organisation : team)
    if let reason = reason(setting, whole: whole) { AdvancedNotice(reason) }
    NessieSection {
      NessieSwitchRow(
        whole ? adminText("knowledgeContent.publicLinks.allow")
          : adminText("knowledgeContent.publicLinks.allowTeam", ["team": team]),
        detail: whole ? adminText("knowledgeContent.publicLinks.allowDescription") : nil,
        isOn: Binding(get: { allowed }, set: {
          change(scope, teamID, $0 ? "allowed" : "off", locked: whole && setting.lockedHere)
        }), isBusy: actions.busy == scope)
      if whole {
        NessieSwitchRow(
          adminText("knowledgeContent.publicLinks.lockOrganization"),
          detail: adminText("knowledgeContent.publicLinks.lockDescription"),
          isOn: Binding(get: { setting.lockedHere }, set: {
            change(scope, teamID, setting.value.text, locked: $0)
          }), isBusy: actions.busy == scope)
      }
    }
    .disabled(!setting.canEdit || actions.busy != nil)
  }

  private func reason(_ setting: AdvancedSetting, whole: Bool) -> String? {
    if setting.canEdit { return nil }
    if !whole && setting.lockedAtScope == "organization" {
      return adminText("knowledgeContent.publicLinks.teamLockedCanEdit", ["organization": organisation])
    }
    if setting.lockedAtScope.isEmpty { return adminText("settings.settingsGate.locked") }
    return adminText("settings.settingsGate.lockedAtScope", [
      "scope": adminText("settings.settingsGate.scopes." + setting.lockedAtScope)
    ])
  }

  private func change(_ scope: String, _ teamID: String?, _ value: String, locked: Bool) {
    actions.run(scope, saying: adminText("knowledgeContent.publicLinks.policySaveFailed"), exactly: true) {
      try await session.writeAdvancedSetting(Self.key, scope: scope, team: teamID, value: value, locked: locked)
      actions.refresh()
    }
  }
}

private struct AdvancedSharedLinks: View {
  let session: AdminSession
  let refresh: Int
  let team: String
  @StateObject private var actions = AdvancedActions()
  @State private var stopping: ChatValue?

  private struct Links {
    let rows: [ChatValue]
    let actors: AdvancedActors
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedOutcome(actions: actions)
      AdvancedRead(
        key: "links", version: refresh + actions.version,
        failure: adminText("knowledgeContent.publicLinks.listFailed"),
        load: { () async throws -> Links in
          let rows = try await session.get("/api/v1/knowledge/public-links").items
          return Links(rows: rows, actors: await AdvancedActors.read(session))
        },
        content: { links in
          if links.rows.isEmpty {
            NessieEmptyState(adminText("knowledgeContent.publicLinks.noLinks", ["team": team]))
          } else {
            AdvancedPages(
              links.rows, id: { $0["pageId"].text },
              title: adminText("knowledgeContent.publicLinks.sharedDocuments", ["team": team])
            ) { row in
              document(row, by: links.actors.people[row["createdByUserId"].text])
              NessieListRow(
                adminText("knowledgeContent.publicLinks.stop"), destructive: true
              ) { stopping = row }
                .disabled(actions.busy != nil)
            }
          }
        })
    }
    .nessieConfirm(
      adminText("knowledgeContent.publicLinks.stopQuestion", ["title": stopping?["title"].text ?? ""]),
      isPresented: .advancedPresence($stopping),
      message: adminText("knowledgeContent.publicLinks.stopConsequence"),
      confirmTitle: adminText("knowledgeContent.publicLinks.stop"), cancelTitle: adminText("common.cancel"),
      destructive: true
    ) { stop() }
  }

  private func document(_ row: ChatValue, by person: String?) -> some View {
    let status: String
    if row["opens"].yes {
      status = adminText("knowledgeContent.publicLinks.opens")
    } else if let reason = row["notOpening"].text.advancedFilled {
      status = adminText("knowledgeContent.publicLinks.notOpening", [
        "reason": adminText("knowledgeContent.publicLinks.reasons." + reason)
      ])
    } else {
      status = adminText("knowledgeContent.publicLinks.notOpeningUnspecified")
    }
    let shared = adminText("knowledgeContent.publicLinks.sharedMetadata", [
      "name": person ?? adminText("knowledgeContent.publicLinks.unknownSharer"),
      "date": AdvancedCopy.dateTime(row["createdAt"].text)
    ])
    return NessieListRow(
      row["title"].text, subtitle: shared + "\n" + status, accessory: .chevron, subtitleLines: 4
    ) {
      session.open(advancedPath(
        "/knowledge-base/spaces/" + advancedSegment(row["spaceId"].text), [("pageId", row["pageId"].text)]))
    }
  }

  private func stop() {
    guard let row = stopping else { return }
    actions.run("stop", saying: adminText("knowledgeContent.publicLinks.saveFailed"), exactly: true) {
      try await session.delete("/api/v1/knowledge/pages/" + advancedSegment(row["pageId"].text) + "/public-link")
      actions.refresh()
    }
  }
}
