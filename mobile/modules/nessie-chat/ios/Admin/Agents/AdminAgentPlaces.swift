import NessieUI
import SwiftUI

/// Where an agent somebody made works: its conversations, projects, mail address and store listing.
struct AdminAgentPlaces: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let open: (AdminAgentSection) -> Void

  var body: some View {
    NessieSectionHeader(adminText("agentPage.about.whereItWorks"))
    if agent.isPrivate {
      let home = agent.home
      NessieSection {
        NessieListRow(
          adminText("agentPage.about.privateConversation"), subtitle: adminText("agents.privateHome.open"),
          leading: .icon(.lock), accessory: home.isEmpty ? .none : .chevron,
          action: home.isEmpty ? nil : { session.open("/channels/" + AdminAgentPath.part(home)) })
      }
    } else {
      rooms
    }
    AdminAgentLoad(session: session, path: AdminAgentPath.mailbox(agent.id), quiet: true) { answer in
      let address = answer["data"]["address"].text
      if !address.isEmpty {
        NessieSection {
          NessieListRow(
            address, subtitle: adminText("agentPage.about.emailAt"), leading: .icon(.mail),
            accessory: .chevron
          ) { session.open("/admin/agents/" + AdminAgentPath.part(agent.id) + "/mailbox") }
        }
      }
    }
    AdminAgentStoreLink(session: session, agent: agent, open: open)
  }

  private var rooms: some View {
    AdminAgentLoad(session: session, path: "/api/v1/messaging/channels") { answer in
      let mine = Set(agent.value["channelIds"].items.map(\.text))
      let rooms = answer["data"].items.filter { mine.contains($0.id) && $0["type"].text != "dm" }
      if rooms.isEmpty {
        AdminAgentLine(adminText("agentPage.about.noChannels"))
      } else {
        VStack(alignment: .leading, spacing: NessieSpace.s16) {
          NessieSection {
            ForEach(rooms, id: \.id) { room in
              NessieListRow("#" + room["label"].text, leading: .icon(.channel), accessory: .chevron) {
                session.open("/channels/" + AdminAgentPath.part(room.id))
              }
            }
          }
          projects(Set(rooms.map { $0["projectId"].text }))
        }
      }
    }
  }

  private func projects(_ ids: Set<String>) -> some View {
    AdminAgentLoad(session: session, path: "/api/v1/tasks/projects", quiet: true) { answer in
      let projects = answer["data"].items.filter { ids.contains($0.id) }
      if !projects.isEmpty {
        NessieSection {
          ForEach(projects, id: \.id) { project in
            NessieListRow(
              project["name"].text, subtitle: adminText("agentPage.about.inProject"), leading: .icon(.folder),
              accessory: .chevron
            ) { session.open("/projects/" + AdminAgentPath.part(project.id)) }
          }
        }
      }
    }
  }
}

/// What the Agent Store has to do with an agent: where it came from, and where it is offered.
private struct AdminAgentStoreLink: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let open: (AdminAgentSection) -> Void
  @StateObject private var actions = AdminAgentActions()

  private static func address(_ slug: String) -> String { "/admin/agent-store/" + AdminAgentPath.part(slug) }

  var body: some View {
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agent.id, "/store"), version: actions.version, quiet: true
    ) { answer in
      let data = answer["data"]
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if data["origin"] != .null { origin(data["origin"]) }
        let listed = data["listing"]["status"].text == "listed"
        let draft = data["openVersion"] != .null && data["publishable"].yes
        if listed || draft {
          NessieSection {
            if listed { listing(data["listing"]) }
            if draft {
              NessieListRow(
                adminText("agentStore.doorway.draftLine"), leading: .icon(.agentStore), accessory: .chevron
              ) { session.open("/admin/agents/" + AdminAgentPath.part(agent.id) + "/publish") }
            }
          }
        }
      }
    }
  }

  private func version(_ value: ChatValue) -> String? {
    value == .null ? nil : adminText("agentStore.origin.version", ["number": AdminAgentWords.number(value)])
  }

  private func listing(_ listing: ChatValue) -> some View {
    NessieListRow(
      adminText("agentStore.doorway.listedLine"), subtitle: version(listing["version"]),
      leading: .icon(.agentStore), accessory: .chevron
    ) { session.open(Self.address(listing["slug"].text) + "?tab=manage") }
  }

  @ViewBuilder private func origin(_ origin: ChatValue) -> some View {
    let slug = origin["listing"]["slug"].text
    let pending = origin["pending"]
    let paused = pending["pausedSchedules"].count
    NessieSection(adminText("agentStore.origin.title")) {
      NessieListRow(
        slug.isEmpty ? adminText("agentStore.origin.listingGone") : origin["listing"]["name"].text,
        subtitle: version(origin["version"]), leading: .icon(.agentStore),
        accessory: slug.isEmpty ? .none : .chevron,
        action: slug.isEmpty ? nil : { session.open(Self.address(slug)) })
      if !slug.isEmpty, origin["newerVersion"] != .null {
        NessieListRow(
          adminText("agentStore.origin.seeChanges"),
          subtitle: adminText(
            "agentStore.origin.newer", ["number": AdminAgentWords.number(origin["newerVersion"])]),
          leading: .icon(.sparkles), accessory: .chevron
        ) { session.open(Self.address(slug) + "?tab=versions") }
      }
      ForEach(pending["apps"].items, id: \.agentStoreApp) { app in
        let page = app["appSlug"].text
        NessieListRow(
          adminText("agentStore.origin.connectApp", ["name": app["name"].text]), leading: .icon(.apps),
          accessory: page.isEmpty ? .none : .chevron,
          action: page.isEmpty ? nil : { session.open("/admin/apps/" + AdminAgentPath.part(page)) })
      }
      ForEach(pending["grants"].items.map(\.text), id: \.self) { grant in
        NessieListRow(
          adminText("agentStore.origin.needsGrant", ["name": adminText("agentStore.grant." + grant)]),
          leading: .icon(.key), accessory: .chevron
        ) { open(.access) }
      }
      if paused > 0 {
        NessieListRow(
          AdminAgentWords.adminCount("agentStore.origin.pausedSchedules", paused), leading: .icon(.calendarClock),
          accessory: .chevron
        ) { open(.schedule) }
      }
    }
    learned(origin)
  }

  /// What the agent had learned in the store, when some of it was not loaded with it.
  @ViewBuilder private func learned(_ origin: ChatValue) -> some View {
    let filed = origin["learned"]["filed"].count
    let total = origin["learned"]["total"].count
    if filed < total {
      let counts = ["filed": AdminAgentWords.number(filed), "total": AdminAgentWords.number(total)]
      AdminAgentNote(adminText("agentStore.origin.learnedPartial", counts)) {
        if origin["canLoadLearned"].yes {
          let loading = actions.busy != nil
          NessieButton(
            loading ? adminText("agentStore.origin.loadingRest") : adminText("agentStore.origin.loadRest"),
            size: .compact, isLoading: loading
          ) {
            actions.run("learned", session) {
              try await session.post(AdminAgentPath.agent(agent.id, "/store/load-learned"))
              actions.refresh()
            }
          }
        }
      }
      if actions.problem != nil {
        AdminAgentNote(
          AdminAgentStoreWords.refusal(actions.refusal, adminText("agentStore.origin.loadRestError")),
          tone: .danger, onDismiss: { actions.clear() })
      }
    }
  }
}

enum AdminAgentStoreWords {
  private static let codes: Set<String> = [
    "AGENT_STORE_LISTING_NOT_FOUND", "AGENT_STORE_VERSION_NOT_FOUND", "AGENT_STORE_ITEM_NOT_FOUND",
    "AGENT_STORE_NOT_PUBLISHABLE", "AGENT_STORE_AUDIENCE_NOT_ALLOWED", "AGENT_STORE_VERSION_OPEN",
    "AGENT_STORE_VERSION_NOT_EDITABLE", "AGENT_STORE_ITEM_REQUIRED", "AGENT_STORE_ITEM_SHAPE",
    "AGENT_STORE_GATE_NOT_PASSED", "AGENT_STORE_OVER_LIMIT", "AGENT_STORE_SELECTION_INVALID",
    "AGENT_STORE_CHANGE_NOTE_REQUIRED", "AGENT_STORE_PICTURE_NOT_AFFIRMED", "AGENT_STORE_ALREADY_DECIDED",
    "AGENT_STORE_INSTALL_REFUSED", "AGENT_STORE_INSTALL_CHOICE_INVALID", "AGENT_STORE_REVIEWER_REQUIRED",
  ]

  /// Why the store said no: each of its own reasons has a sentence, anything else gets the fallback.
  static func refusal(_ failure: ChatFailure?, _ fallback: String) -> String {
    guard let code = failure?.code, codes.contains(code) else { return fallback }
    return adminText("agentStore.errors." + code)
  }
}

extension ChatValue {
  fileprivate var agentStoreApp: String { self["catalogueKey"].text }
}
