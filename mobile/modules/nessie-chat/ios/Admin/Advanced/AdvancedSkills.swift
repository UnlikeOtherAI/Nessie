import NessieUI
import SwiftUI

/// Where platform skills live, and what every screen about them says the same way.
enum AdvancedSkill {
  static let path = "/api/v1/agents/platform-skills"
  static let page = "/admin/advanced/skills"
  private static let criteria = [
    "secret.material": "secretMaterial", "enc.bidi": "bidi", "enc.zero-width": "zeroWidth",
    "enc.tag-chars": "tagChars", "enc.blob": "encoded", "enc.hidden-markup": "hiddenMarkup",
    "integrity.path": "invalidPath", "integrity.dependencies": "incomplete",
    "integrity.complete_size": "tooLarge", "integrity.answer": "invalidAnswer", "override": "override",
    "exfiltration": "exfiltration", "credentials": "credentials", "concealment": "concealment",
    "remote_instructions": "remoteInstructions", "unauthorized_actions": "unauthorizedActions",
    "private_material": "privateMaterial", "uncertain": "uncertain"
  ]

  static func path(_ id: String) -> String { path + "/" + advancedSegment(id) }
  static func path(_ id: String, page pageID: String) -> String { path(id) + "/pages/" + advancedSegment(pageID) }
  static func home(_ id: String) -> String { page + "/" + advancedSegment(id) }
  static func document(_ id: String, _ pageID: String) -> String { home(id) + "/pages/" + advancedSegment(pageID) }

  static func revision(_ record: ChatValue) -> Int { Int(record["revision"].advancedNumber ?? 0) }

  static func classification(_ skill: ChatValue, clean: Bool) -> String {
    if skill["origin"].text == "nessie" { return adminText("platformSkills.classification.nessie_made") }
    if skill["endorsed"].yes { return adminText("platformSkills.classification.nessie_approved") }
    return clean
      ? adminText("platformSkills.classification.checked")
      : adminText("platformSkills.classification.public_unverified")
  }

  /// What to change, in Nessie's own words. An unknown criterion never becomes copy.
  static func problem(_ criterion: String) -> String {
    guard let key = criteria[criterion] else { return adminText("common.catalogueCheck.unknown") }
    return adminText("common.catalogueCheck.criteria." + key)
  }

  static func refused(_ error: Error) -> String {
    if (error as? ChatFailure)?.status == 409 { return adminText("platformSkills.conflict") }
    return advancedFailure(error, adminText("platformSkills.saveError"))
  }

  /// Every row of a list the server gives fifty at a time.
  static func all(_ session: AdminSession, _ path: String, most: Int) async throws -> [ChatValue] {
    var rows = [ChatValue]()
    var cursor: String?
    for _ in 0..<most {
      let answer = try await session.page(advancedPath(path, [("cursor", cursor), ("limit", "50")]))
      rows += answer["data"].items
      guard answer["meta"]["hasMore"].yes else { return rows }
      guard let next = answer["meta"]["nextCursor"].text.advancedFilled else { break }
      cursor = next
    }
    throw CocoaError(.fileReadCorruptFile)
  }

  static func categories(_ session: AdminSession) async throws -> [ChatValue] {
    try await all(session, path + "/categories", most: 20).sorted {
      let first = $0["position"].advancedNumber ?? 0
      let second = $1["position"].advancedNumber ?? 0
      if first != second { return first < second }
      return $0["name"].text.localizedCompare($1["name"].text) == .orderedAscending
    }
  }
}

/// The guidance agents use for particular jobs, on every team of this installation.
struct AdvancedSkillsScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()

  var body: some View {
    AdminScreen(
      title: adminText("platformSkills.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedRead(
        key: "categories", version: actions.version, failure: adminText("platformSkills.loadError"),
        load: { try await AdvancedSkill.categories(session) },
        content: { AdvancedSkillList(session: session, actions: actions, categories: $0) })
    }
  }
}

private struct AdvancedSkillList: View {
  let session: AdminSession
  @ObservedObject var actions: AdvancedActions
  let categories: [ChatValue]
  @State private var typed: String
  @State private var search: String
  @State private var categoryID: String
  @State private var status: String
  @State private var creating = false
  @State private var importing = false
  @State private var managing = false

  init(session: AdminSession, actions: AdvancedActions, categories: [ChatValue]) {
    self.session = session
    self.actions = actions
    self.categories = categories
    let query = session.query
    let named = categories.first { $0["name"].text == query["category"] }?.id
    _typed = State(initialValue: query["query"] ?? "")
    _search = State(initialValue: query["query"] ?? "")
    _categoryID = State(initialValue: query["categoryId"] ?? named ?? "")
    _status = State(initialValue: query["status"] ?? "")
  }

  private var filtered: Bool { !(search + categoryID + status).isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedButton(adminText("platformSkills.newSkill"), variant: .primary) { creating = true }
      AdvancedButton(adminText("platformSkills.importSkills"), icon: .download) { importing = true }
      AdvancedButton(adminText("platformSkills.manageCategories")) { managing = true }
      filters
      AdvancedServerPages(
        session: session, path: AdvancedSkill.path,
        query: [("query", search), ("categoryId", categoryID), ("status", status)], version: actions.version,
        failure: adminText("platformSkills.loadError"), most: 50, keepsTrail: true, content: { rows($0) }
      )
      .id([search, categoryID, status])
    }
    .nessieSheet(adminText("platformSkills.newSkill"), isPresented: $creating, size: .large) {
      AdvancedSkillDetails(session: session, skill: nil, categories: categories) { made in
        creating = false
        actions.refresh()
        session.open(advancedPath(AdvancedSkill.home(made.id), [("edit", "new"), ("title", "SKILL.md")]))
      }
    }
    .nessieSheet(adminText("platformSkills.importSkills"), isPresented: $importing, size: .large) {
      AdvancedSkillImport(session: session) {
        importing = false
        actions.refresh()
      }
    }
    .nessieSheet(adminText("platformSkills.manageCategories"), isPresented: $managing, size: .large) {
      AdvancedSkillCategories(session: session, categories: categories) { actions.refresh() }
    }
  }

  @ViewBuilder private var filters: some View {
    NessieSearchField(text: $typed, placeholder: adminText("platformSkills.search")) {
      search = String(typed.advancedTrimmed.prefix(200))
    }
    .nessiePageMargin()
    .onChange(of: typed) { if typed.isEmpty { search = "" } }
    AdvancedChoice(
      label: adminText("platformSkills.category"), selection: $categoryID,
      options: [NessieOption("", adminText("platformSkills.allCategories"))]
        + categories.map { NessieOption($0.id, $0["name"].text) })
    AdvancedChoice(
      label: adminText("platformSkills.status"), selection: $status,
      options: [
        NessieOption("", adminText("platformSkills.allStatuses")),
        NessieOption("draft", adminText("platformSkills.draft")),
        NessieOption("published", adminText("platformSkills.published"))
      ])
    if filtered {
      AdvancedButton(adminText("platformSkills.clearSearch"), variant: .plain) {
        typed = ""
        search = ""
        categoryID = ""
        status = ""
      }
    }
  }

  @ViewBuilder private func rows(_ skills: [ChatValue]) -> some View {
    if skills.isEmpty {
      if filtered {
        NessieEmptyState(adminText("platformSkills.noMatches"))
      } else {
        NessieEmptyState(adminText("platformSkills.emptyTitle"), message: adminText("platformSkills.empty"))
      }
    } else {
      NessieSection {
        ForEach(skills, id: \.id) { row($0) }
      }
    }
  }

  private func row(_ skill: ChatValue) -> some View {
    let clean = skill["latestReview"]["state"].text == "clean"
    let draft = skill["publishedReleaseId"].text.isEmpty
    let parts = [
      skill["description"].text, skill["category"].text, AdvancedSkill.classification(skill, clean: clean)
    ]
    return NessieListRow(
      skill["name"].text, subtitle: parts.filter { !$0.isEmpty }.joined(separator: "\n"),
      meta: draft ? adminText("platformSkills.draft") : adminText("platformSkills.published"),
      accessory: .chevron, subtitleLines: 6
    ) { session.open(AdvancedSkill.home(skill.id)) }
  }
}
