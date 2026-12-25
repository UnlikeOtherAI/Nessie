import NessieUI
import SwiftUI

/// Puts an agent into the Agent Store: first what travels with it, then a read of exactly what will be published.
struct AdminAgentPublish: View {
  let session: AdminSession
  let agentID: String
  @State private var name = ""
  @State private var version = 0

  private var title: String {
    name.isEmpty ? adminText("agentStore.publish.titleFallback") : adminText("agentStore.publish.title", ["name": name])
  }

  var body: some View {
    AdminScreen(title: title, path: session.route.path, onRefresh: { await reload() }) {
      AdminAgentLoad(
        session: session, path: AdminAgentPath.agent(agentID, "/store"), version: version,
        failure: adminText("agentStore.publish.loadError"), explain: explain
      ) { answer in
        let publication = answer["data"]
        let open = publication["openVersion"].id
        if !open.isEmpty {
          AdminAgentPublishReview(
            session: session, agentID: agentID, versionID: open, refresh: version, name: $name,
            settled: { version += 1 }
          )
          .id(open)
        } else if publication["publishable"].yes, !publication["audiences"].items.isEmpty {
          choose(publication["audiences"].items.map(\.text))
        } else {
          NessieEmptyState(
            AdminAgentStoreWords.unpublishable(publication["notPublishableReason"].text)
              ?? adminText("agentStore.publish.notPublishable"),
            icon: .agentStore)
        }
      }
    }
  }

  private func choose(_ audiences: [String]) -> some View {
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agentID, "/store/inventory"), version: version,
      failure: adminText("agentStore.publish.loadError"), explain: explain
    ) { answer in
      let inventory = answer["data"]
      AdminAgentPublishChoices(
        session: session, agentID: agentID, inventory: inventory, audiences: audiences,
        prepared: { version += 1 }
      )
      .onAppear { name = inventory["listing"]["name"].text }
    }
  }

  private func explain(_ error: Error) -> String {
    AdminAgentStoreWords.refusal(error as? ChatFailure, adminText("agentStore.publish.loadError"))
  }

  @MainActor private func reload() async { version += 1 }
}

extension AdminAgentStoreWords {
  static let categories = [
    "sales", "support", "marketing", "engineering", "operations", "finance", "people", "research", "writing",
    "personal", "other",
  ]

  /// Does something in the store, and says why it was refused in the store's own words.
  @MainActor static func explained(_ fallback: String, _ work: () async throws -> Void) async throws {
    do {
      try await work()
    } catch let failure as ChatFailure {
      throw ChatFailure(message: refusal(failure, fallback), status: failure.status, code: failure.code)
    }
  }

  /// Why an agent cannot be put into the store at all.
  static func unpublishable(_ reason: String) -> String? {
    switch reason {
    case "built_in": return adminText("agentStore.doorway.notPublishableBuiltIn")
    case "external_product": return adminText("agentStore.doorway.notPublishableExternal")
    case "helper": return adminText("agentStore.doorway.notPublishableHelper")
    case "local_model": return adminText("agentStore.doorway.notPublishableLocal")
    case "not_yours_to_edit": return adminText("agentStore.doorway.notPublishableNotYours")
    default: return nil
    }
  }

  static func category(_ name: String) -> String {
    switch name {
    case "sales": return adminText("agentStore.category.sales")
    case "support": return adminText("agentStore.category.support")
    case "marketing": return adminText("agentStore.category.marketing")
    case "engineering": return adminText("agentStore.category.engineering")
    case "operations": return adminText("agentStore.category.operations")
    case "finance": return adminText("agentStore.category.finance")
    case "people": return adminText("agentStore.category.people")
    case "research": return adminText("agentStore.category.research")
    case "writing": return adminText("agentStore.category.writing")
    case "personal": return adminText("agentStore.category.personal")
    default: return adminText("agentStore.category.other")
    }
  }

  static func audience(_ name: String) -> String {
    switch name {
    case "global": return adminText("agentStore.publish.audienceGlobal")
    case "organization": return adminText("agentStore.publish.audienceOrganization")
    default: return adminText("agentStore.publish.audienceTeam")
    }
  }

  /// What was found in a text, said to the person who publishes it.
  static func finding(_ finding: ChatValue) -> String {
    let key = String(finding["detector"].text.map { ".-".contains($0) ? "_" : $0 })
    return adminText("agentStore.finding." + key, ["match": finding["match"].text])
  }
}

/// What people read about an agent in the store.
struct AdminAgentListing: Equatable {
  enum Problem { case name, summary, description, changeNote }

  var name: String
  var role: String
  var summary: String
  var description: String
  var category: String
  var changeNote: String

  init(_ value: ChatValue) {
    name = value["name"].text
    role = value["role"].text
    summary = value["summary"].text
    description = value["description"].text
    category = value["category"].text
    changeNote = value["changeNote"].text
  }

  /// The number of the version decides whether people are told what changed.
  func problems(_ version: Int) -> [Problem] {
    var problems: [Problem] = []
    if Self.tidy(name).isEmpty { problems.append(.name) }
    if Self.tidy(summary).isEmpty { problems.append(.summary) }
    if Self.tidy(description).isEmpty { problems.append(.description) }
    if version >= 2, Self.tidy(changeNote).isEmpty { problems.append(.changeNote) }
    return problems
  }

  func body(_ version: Int) -> [String: Any] {
    let note = version >= 2 ? Self.tidy(changeNote) : ""
    return [
      "name": Self.tidy(name), "role": Self.tidy(role), "summary": Self.tidy(summary),
      "description": Self.tidy(description), "category": category, "changeNote": note.isEmpty ? NSNull() as Any : note,
    ]
  }

  private static func tidy(_ words: String) -> String { words.trimmingCharacters(in: .whitespacesAndNewlines) }
}

struct AdminAgentListingFields: View {
  @Binding var listing: AdminAgentListing
  let version: Int
  let problems: [AdminAgentListing.Problem]

  var body: some View {
    AdminAgentField(
      adminText("agentStore.publish.fieldName"), required: true, error: missing(.name)
    ) {
      NessieTextField("", text: limited($listing.name, 60), hasError: problems.contains(.name))
    }
    AdminAgentField(adminText("agentStore.publish.fieldRole")) {
      NessieTextField("", text: limited($listing.role, 80))
    }
    AdminAgentField(
      adminText("agentStore.publish.fieldSummary"), required: true,
      help: adminText("agentStore.publish.fieldSummaryHelp"), error: missing(.summary)
    ) {
      NessieTextField("", text: limited($listing.summary, 120), hasError: problems.contains(.summary))
    }
    AdminAgentField(
      adminText("agentStore.publish.fieldDescription"), required: true,
      help: adminText("agentStore.publish.fieldDescriptionHelp"), error: missing(.description)
    ) {
      NessieTextArea(
        "", text: limited($listing.description, 2000), minLines: 4, maxLines: 14,
        hasError: problems.contains(.description))
    }
    AdminAgentField(adminText("agentStore.publish.fieldCategory")) {
      NessieSelect(
        adminText("agentStore.publish.fieldCategory"), selection: $listing.category.adminAgentChoice(),
        options: AdminAgentStoreWords.categories.map { NessieOption($0, AdminAgentStoreWords.category($0)) })
    }
    if version >= 2 {
      AdminAgentField(
        adminText("agentStore.publish.fieldChangeNote"), required: true,
        help: adminText("agentStore.publish.fieldChangeNoteHelp"), error: missing(.changeNote)
      ) {
        NessieTextArea(
          "", text: limited($listing.changeNote, 500), minLines: 3, maxLines: 8,
          hasError: problems.contains(.changeNote))
      }
    }
  }

  private func missing(_ problem: AdminAgentListing.Problem) -> String? {
    problems.contains(problem) ? adminText("agentStore.publish.required") : nil
  }

  private func limited(_ text: Binding<String>, _ limit: Int) -> Binding<String> {
    Binding(get: { text.wrappedValue }, set: { text.wrappedValue = String($0.prefix(limit)) })
  }
}
