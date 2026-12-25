import NessieUI
import SwiftUI

/// What travels with a published agent. The instructions always do.
private struct AdminAgentTravel {
  var documents: Set<String>
  var memories: Set<String>
  var checklists: Set<String>
  var schedules: Set<String>
  var picture = false
  var pictureAffirmed = false

  init(_ inventory: ChatValue) {
    documents = Set(
      inventory["documents"].items.filter { $0["selectable"].yes && $0["defaultOn"].yes }.map(\.id))
    memories = Set(inventory["memories"].items.map(\.id))
    checklists = Set(inventory["checklists"].items.map(\.id))
    schedules = Set(inventory["schedules"].items.filter { $0["selectable"].yes }.map(\.id))
  }

  var body: [String: Any] {
    [
      "documentIds": documents.sorted(), "memoryIds": memories.sorted(), "checklistIds": checklists.sorted(),
      "scheduleIds": schedules.sorted(), "picture": picture, "pictureAffirmed": picture && pictureAffirmed,
    ]
  }

  /// The travelling things in words, as the middle of a sentence.
  var words: String {
    AdminAgentWords.joined([
      adminText("agentStore.publish.sharingInstructions"),
      documents.isEmpty
        ? nil : AdminAgentWords.adminCount("agentStore.publish.sharingDocuments", documents.count),
      memories.isEmpty ? nil : AdminAgentWords.adminCount("agentStore.publish.sharingLearned", memories.count),
      checklists.isEmpty
        ? nil : AdminAgentWords.adminCount("agentStore.publish.sharingChecklists", checklists.count),
      schedules.isEmpty
        ? nil : AdminAgentWords.adminCount("agentStore.publish.sharingSchedules", schedules.count),
    ], ", ")
  }
}

/// The first step: the listing, who can add the agent, and what it takes along.
struct AdminAgentPublishChoices: View {
  /// One thing that may travel, or why it may not.
  private struct Item: Identifiable {
    let id: String
    let title: String
    let detail: String
    let refusal: String?
  }

  let session: AdminSession
  let agentID: String
  let inventory: ChatValue
  let audiences: [String]
  let prepared: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var listing: AdminAgentListing
  @State private var audience: String
  @State private var showPublisher: Bool
  @State private var travel: AdminAgentTravel
  @State private var opened: Set<String> = []
  @State private var tried = false

  init(
    session: AdminSession, agentID: String, inventory: ChatValue, audiences: [String],
    prepared: @escaping () -> Void
  ) {
    self.session = session
    self.agentID = agentID
    self.inventory = inventory
    self.audiences = audiences
    self.prepared = prepared
    let wanted = inventory["listing"]["audience"].text
    _listing = State(initialValue: AdminAgentListing(inventory["listing"]))
    _audience = State(initialValue: audiences.contains(wanted) ? wanted : audiences.first ?? "team")
    _showPublisher = State(initialValue: inventory["listing"]["showPublisher"].yes)
    _travel = State(initialValue: AdminAgentTravel(inventory))
  }

  private var next: Int { inventory["nextVersion"].count }
  private var organization: String { inventory["organizationName"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentLine(adminText("agentStore.publish.step1"))
      AdminAgentListingFields(listing: $listing, version: next, problems: tried ? listing.problems(next) : [])
      NessieSection(adminText("agentStore.publish.audienceHeading")) {
        ForEach(["team", "organization", "global"], id: \.self) { audienceRow($0) }
      }
      if audience == "global" {
        NessieSection {
          NessieSwitchRow(
            adminText("agentStore.publish.showPublisher", ["organization": organization]),
            detail: showPublisher ? nil : adminText("agentStore.publish.showPublisherOff"), isOn: $showPublisher)
        }
      }
      NessieSection(adminText("agentStore.publish.travelsHeading")) {
        NessieListRow(
          adminText("agentStore.publish.groupInstructions"), subtitle: adminText("agentStore.publish.alwaysIncluded"),
          leading: .icon(.fileText), accessory: .check)
      }
      group(
        adminText("agentStore.publish.groupDocuments"), documents, $travel.documents,
        help: adminText("agentStore.publish.knowledgeHelp"))
      group(adminText("agentStore.publish.groupLearned"), memories, $travel.memories)
      group(adminText("agentStore.publish.groupChecklists"), checklists, $travel.checklists)
      group(
        adminText("agentStore.publish.groupSchedules"), schedules, $travel.schedules,
        help: adminText("agentStore.publish.schedulesHelp"))
      picture
      AdminAgentLine(adminText("agentStore.publish.sharing", ["list": travel.words]), color: .ink)
      AdminAgentLine(adminText("agentStore.publish.staying", ["list": staying]))
      AdminAgentProblem(actions: actions)
      AdminAgentButton(
        actions.busy == nil
          ? adminText("agentStore.publish.prepare") : adminText("agentStore.publish.preparing"),
        variant: .primary, busy: actions.busy != nil, enabled: audiences.contains(audience), action: prepare)
    }
  }

  private func audienceRow(_ name: String) -> some View {
    let allowed = audiences.contains(name)
    let detail: String
    switch name {
    case "team":
      detail = adminText("agentStore.publish.audienceTeamHelp", ["team": inventory["teamName"].text])
    case "organization":
      detail = adminText("agentStore.publish.audienceOrganizationHelp", ["organization": organization])
    default:
      detail = allowed
        ? adminText("agentStore.publish.audienceGlobalHelp")
        : adminText("agentStore.publish.audienceGlobalRefused", ["organization": organization])
    }
    return NessieChoiceRow(
      AdminAgentStoreWords.audience(name), detail: allowed ? detail : nil, isSelected: audience == name,
      lockedReason: allowed ? nil : detail
    ) { audience = name }
  }

  // MARK: - What may travel

  @ViewBuilder private func group(
    _ title: String, _ items: [Item], _ chosen: Binding<Set<String>>, help: String? = nil
  ) -> some View {
    let allowed = items.filter { $0.refusal == nil }.map(\.id)
    let count = allowed.filter { chosen.wrappedValue.contains($0) }.count
    if items.isEmpty {
      NessieSection {
        NessieListRow(title, subtitle: adminText("agentStore.publish.nothingHere"), leading: .icon(.minus))
      }
    } else {
      NessieDisclosure(
        title,
        detail: adminText("agentStore.publish.selectedOf", [
          "selected": AdminAgentWords.number(count), "total": AdminAgentWords.number(items.count),
        ]),
        isExpanded: Binding(
          get: { opened.contains(title) },
          set: { opened = $0 ? opened.union([title]) : opened.subtracting([title]) })
      ) {
        if let help { AdminAgentLine(help) }
        NessieSection {
          if allowed.count > 1 {
            NessieSwitchRow(
              title,
              isOn: Binding(
                get: { count == allowed.count }, set: { chosen.wrappedValue = $0 ? Set(allowed) : [] }))
          }
          ForEach(items) { item in
            let on = chosen.wrappedValue.contains(item.id)
            NessieChoiceRow(
              item.title, detail: item.detail, kind: .multiple, isSelected: on, lockedReason: item.refusal
            ) { chosen.wrappedValue.formSymmetricDifference([item.id]) }
          }
        }
      }
    }
  }

  private var documents: [Item] {
    inventory["documents"].items.map { entry in
      let folder = entry["folder"].text
      return Item(
        id: entry.id, title: entry["title"].text,
        detail: AdminAgentWords.joined([role(entry["role"].text), folder]),
        refusal: entry["selectable"].yes ? nil : refusal(entry["refusal"].text))
    }
  }

  private var memories: [Item] {
    inventory["memories"].items.map { entry in
      let kind = entry["kind"].text
      let name = kind == "experience" ? adminText("agentStore.listing.learnedLessons") : role(kind)
      return Item(
        id: entry.id, title: entry["text"].text,
        detail: AdminAgentWords.joined([name, AdminAgentWords.day(entry["learnedAt"].text)]), refusal: nil)
    }
  }

  private var checklists: [Item] {
    inventory["checklists"].items.map { entry in
      Item(
        id: entry.id, title: entry["name"].text,
        detail: AdminAgentWords.adminCount("agentStore.publish.steps", entry["steps"].count), refusal: nil)
    }
  }

  private var schedules: [Item] {
    inventory["schedules"].items.map { entry in
      let every = entry["intervalMinutes"].count
      let cron = entry["cron"].text
      let detail = every > 0
        ? AdminAgentWords.adminCount("agentStore.publish.everyMinutes", every)
        : cron.isEmpty ? "" : ConversationTriggerFacts.schedule(cron, zone: nil, locale: chatLocale())
      return Item(
        id: entry.id, title: entry["name"].text, detail: detail,
        refusal: entry["selectable"].yes ? nil : adminText("agentStore.publish.refusalBoundHere"))
    }
  }

  private func role(_ name: String) -> String {
    switch name {
    case "example": return adminText("agentStore.listing.roleExample")
    case "experience": return adminText("agentStore.listing.roleExperience")
    case "procedure": return adminText("agentStore.listing.roleProcedure")
    case "template": return adminText("agentStore.listing.roleTemplate")
    default: return adminText("agentStore.listing.roleKnowledge")
    }
  }

  private func refusal(_ reason: String) -> String {
    switch reason {
    case "private_source": return adminText("agentStore.publish.refusalPrivateSource")
    case "too_large": return adminText("agentStore.publish.refusalTooLarge")
    default: return adminText("agentStore.publish.refusalNotText")
    }
  }

  @ViewBuilder private var picture: some View {
    NessieSection(adminText("agentStore.publish.groupPicture")) {
      if inventory["hasPicture"].yes {
        NessieSwitchRow(
          adminText("agentStore.publish.usePicture"),
          isOn: Binding(
            get: { travel.picture },
            set: {
              travel.picture = $0
              travel.pictureAffirmed = false
            }))
        if travel.picture {
          NessieChoiceRow(
            adminText("agentStore.publish.pictureAffirm"),
            detail: tried && !travel.pictureAffirmed ? adminText("agentStore.publish.required") : nil,
            kind: .multiple, isSelected: travel.pictureAffirmed
          ) { travel.pictureAffirmed.toggle() }
        }
      } else {
        NessieListRow(adminText("agentStore.publish.noPicture"), leading: .icon(.image))
      }
    }
  }

  private var staying: String {
    let kept = inventory["staying"]
    let memories = kept["memories"].count
    let documents = kept["privateDocuments"].count
    let files = kept["files"].count
    return AdminAgentWords.joined([
      memories > 0 ? AdminAgentWords.adminCount("agentStore.publish.stayingMemories", memories) : nil,
      documents > 0 ? AdminAgentWords.adminCount("agentStore.publish.stayingPrivate", documents) : nil,
      files > 0 ? AdminAgentWords.adminCount("agentStore.publish.stayingFiles", files) : nil,
      adminText("agentStore.publish.stayingAlways"),
    ], ", ")
  }

  private func prepare() {
    tried = true
    guard listing.problems(next).isEmpty, !travel.picture || travel.pictureAffirmed else { return }
    let body: [String: Any] = [
      "audience": audience, "listing": listing.body(next), "selection": travel.body,
      "showPublisher": audience == "global" && showPublisher,
    ]
    actions.run("prepare", session) {
      try await AdminAgentStoreWords.explained(adminText("agentStore.publish.prepareError")) {
        try await session.post(AdminAgentPath.agent(agentID, "/store/versions"), body)
      }
      prepared()
    }
  }
}
