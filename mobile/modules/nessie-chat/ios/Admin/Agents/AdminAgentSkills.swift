import NessieUI
import SwiftUI

/// An agent's choices of skills, saved as each switch is pressed.
/// Presses are saved one after another, each built on the policy the last save returned.
@MainActor final class AdminAgentSkillPolicy: ObservableObject {
  enum Failure { case conflict, failed }

  struct Choice {
    var use: Bool
    var always: Bool
  }

  /// A choice of the agent's own per skill. An empty one puts the skill back to what it inherits.
  private typealias Patch = [String: String]
  private static let slug = "slug:"

  @Published private(set) var saved: ChatValue?
  @Published private(set) var problem: String?
  @Published private(set) var failure: Failure?
  @Published private var pending: Patch = [:]
  private var waiting: Patch = [:]
  private var saving = false
  private let session: AdminSession
  private let path: String

  init(session: AdminSession, agentID: String) {
    self.session = session
    path = AdminAgentPath.agent(agentID, "/skills")
  }

  var editable: Bool { saved?["canEdit"].yes ?? false }
  private var opened: Bool { saved?["mode"].text == "all_published" }

  /// Saved choices for skills that no longer exist.
  var missing: [String] {
    (saved?["unavailableSelections"].items ?? []).map { $0["slug"].text }
      .filter { pending[Self.slug + $0] == nil }
  }

  func load() async {
    problem = nil
    do {
      let next = try await session.get(path)
      if !Task.isCancelled { saved = next }
    } catch {
      if !Task.isCancelled {
        problem = session.errorMessage(error, fallback: adminText("platformSkills.loadError"))
      }
    }
  }

  func choice(_ skill: String, shipped: String) -> Choice {
    let own = pending[skill]
      ?? saved?["selections"].items.first { $0["skillId"].text == skill }?["loadMode"].text ?? ""
    return own.isEmpty ? inherited(shipped) : Choice(use: own != "excluded", always: own == "always")
  }

  /// A choice that says what the skill inherits anyway is dropped, so a Nessie default stays a default.
  func choose(_ skill: String, shipped: String, _ choice: Choice) {
    let usual = inherited(shipped)
    let same = choice.use == usual.use && (!choice.use || choice.always == usual.always)
    save(skill, same ? "" : !choice.use ? "excluded" : choice.always ? "always" : "available")
  }

  func remove(_ slug: String) { save(Self.slug + slug, "") }

  private func inherited(_ shipped: String) -> Choice {
    shipped.isEmpty ? Choice(use: opened, always: false) : Choice(use: true, always: shipped == "always")
  }

  private func save(_ key: String, _ value: String) {
    guard editable else { return }
    failure = nil
    pending[key] = value
    waiting[key] = value
    guard !saving else { return }
    saving = true
    Task { await drain() }
  }

  private func drain() async {
    while !waiting.isEmpty, let policy = saved {
      let patch = waiting
      waiting = [:]
      do {
        saved = try await session.put(path, body(policy, patch))
        // A later press of the same switch stays drawn until its own save lands.
        pending = pending.filter { patch[$0.key] != $0.value }
      } catch {
        // A refused save draws every switch back to what the server holds now.
        waiting = [:]
        pending = [:]
        failure = (error as? ChatFailure)?.status == 409 ? .conflict : .failed
        await load()
      }
    }
    saving = false
  }

  private func body(_ policy: ChatValue, _ patch: Patch) -> [String: Any] {
    let kept = policy["selections"].items.filter { patch[$0["skillId"].text] == nil }
      .map { ["skillId": $0["skillId"].text, "loadMode": $0["loadMode"].text] }
    let chosen = patch.filter { !$0.key.hasPrefix(Self.slug) && !$0.value.isEmpty }
      .map { ["skillId": $0.key, "loadMode": $0.value] }
    let unavailable = policy["unavailableSelections"].items
      .filter { patch[Self.slug + $0["slug"].text] == nil }
      .map { ["slug": $0["slug"].text, "loadMode": $0["loadMode"].text] }
    return [
      "mode": policy["mode"].text, "revision": policy["revision"].count, "selections": kept + chosen,
      "unavailableSelections": unavailable,
    ]
  }
}

/// Which published skills an agent may use, and which it reads before every task.
struct AdminAgentSkills: View {
  private struct Reading {
    let id: String
    let name: String
  }

  let session: AdminSession
  let agent: AdminAgentRecord
  @StateObject private var policy: AdminAgentSkillPolicy
  @State private var categories: [ChatValue] = []
  @State private var categoriesFailed = false
  @State private var categoryAttempt = 0
  @State private var words = ""
  @State private var search = ""
  @State private var category = ""
  @State private var reading: Reading?

  @MainActor init(session: AdminSession, agent: AdminAgentRecord) {
    self.session = session
    self.agent = agent
    _policy = StateObject(wrappedValue: AdminAgentSkillPolicy(session: session, agentID: agent.id))
  }

  private var base: String { AdminAgentPath.agent(agent.id, "/skills") }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let saved = policy.saved {
        if saved["supported"] == .flag(false) {
          AdminAgentNote(adminText("platformSkills.unsupportedSkills"))
        } else {
          chosen(saved)
          catalogue
        }
      } else if let problem = policy.problem {
        NessieErrorState(problem, layout: .inline) { Task { await policy.load() } }
      } else {
        NessieSkeleton(.list, count: 5)
      }
    }
    .task { await policy.load() }
    .task(id: words) {
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { search = words.trimmingCharacters(in: .whitespacesAndNewlines) }
    }
    .nessieSheet(reading?.name ?? "", isPresented: $reading.adminAgentShown(), size: .large) {
      if let reading { AdminAgentSkillReader(session: session, base: base, skill: reading.id) }
    }
  }

  /// Choices for skills nobody publishes any more, which stop a task until they are dropped.
  @ViewBuilder private func chosen(_ saved: ChatValue) -> some View {
    AdminAgentLine(adminText("platformSkills.agentIntro", ["name": agent.name]))
    ForEach(saved["effective"].items.filter { !$0["available"].yes }, id: \.agentSkillID) { row in
      NessieSection {
        NessieListRow(
          row["name"].text,
          subtitle: AdminAgentWords.joined([
            adminText("platformSkills.unavailableSkill"),
            AdminAgentSkillWords.classification(row["classification"].text),
          ]),
          leading: .icon(.warning, tone: .warning))
        switches(row.agentSkillID, row, withdrawn: true)
      }
    }
    if !policy.missing.isEmpty {
      NessieSection {
        ForEach(policy.missing, id: \.self) { slug in
          HStack(spacing: NessieSpace.s0) {
            NessieListRow(
              slug, subtitle: adminText("platformSkills.unavailableSkill"),
              leading: .icon(.warning, tone: .warning))
            if policy.editable {
              NessieMoreButton(items: [
                NessieMenuItem(adminText("platformSkills.removeSelection"), icon: .trash, destructive: true) {
                  policy.remove(slug)
                }
              ])
            }
          }
        }
      }
    }
  }

  private var categoryOptions: [NessieOption<String>] {
    var options = [NessieOption("", adminText("platformSkills.allCategories"))]
    if !category.isEmpty && !categories.contains(where: { $0.id == category }) {
      options.append(NessieOption(category, adminText("platformSkills.categoryUnavailable")))
    }
    return options + categories.map { NessieOption($0.id, $0["name"].text) }
  }

  @ViewBuilder private var catalogue: some View {
    NessieSearchField(text: $words, placeholder: adminText("platformSkills.search")).nessiePageMargin()
      .task(id: categoryAttempt) { await readCategories() }
    if !categories.isEmpty || !category.isEmpty {
      AdminAgentField(adminText("platformSkills.category")) {
        NessieSelect(
          adminText("platformSkills.allCategories"), selection: $category.adminAgentChoice(),
          options: categoryOptions)
      }
    }
    if let failure = policy.failure {
      AdminAgentNote(
        failure == .conflict ? adminText("platformSkills.agentConflict") : adminText("platformSkills.saveError"),
        tone: .danger)
    }
    AdminAgentFeed(
      session: session,
      path: AdminAgentPath.query(
        base + "/catalogue", [("limit", "20"), ("query", search), ("categoryId", category)]),
      failure: adminText("platformSkills.loadError")
    ) { rows in
      if categoriesFailed {
        NessieErrorState(adminText("platformSkills.categoriesLoadFailed"), layout: .inline) { categoryAttempt += 1 }
      }
      if rows.isEmpty {
        let filtered = !search.isEmpty || !category.isEmpty
        let title = filtered ? adminText("platformSkills.noMatches") : adminText("platformSkills.noneAvailable")
        NessieEmptyState(title, icon: .book) {
          if filtered {
            NessieButton(adminText("platformSkills.clearSearch")) {
              words = ""
              category = ""
            }
          }
        }
      } else {
        ForEach(rows, id: \.id) { row in
          NessieSection {
            NessieListRow(
              row["name"].text, subtitle: row["description"].text,
              meta: AdminAgentWords.joined([
                row["category"].text, AdminAgentSkillWords.classification(row["classification"].text),
              ]),
              leading: .icon(.book), accessory: .chevron, subtitleLines: 4
            ) { reading = Reading(id: row.id, name: row["name"].text) }
            switches(row.id, row, withdrawn: false)
          }
        }
      }
    }
  }

  @ViewBuilder private func switches(_ skill: String, _ row: ChatValue, withdrawn: Bool) -> some View {
    let shipped = row["defaultLoadMode"].text
    let choice = policy.choice(skill, shipped: shipped)
    let locked = policy.editable ? nil : adminText("agentPage.access.readDescription")
    NessieSwitchRow(
      adminText("platformSkills.canUse", ["name": agent.name]),
      detail: shipped.isEmpty ? nil : adminText("platformSkills.addedByNessie"),
      isOn: Binding(
        get: { choice.use },
        set: { use in
          policy.choose(
            skill, shipped: shipped,
            AdminAgentSkillPolicy.Choice(use: use, always: use && shipped == "always"))
        }),
      lockedReason: locked)
    if !withdrawn, choice.use {
      NessieSwitchRow(
        adminText("platformSkills.readAtStart"),
        isOn: Binding(
          get: { choice.always },
          set: { always in
            policy.choose(
              skill, shipped: shipped, AdminAgentSkillPolicy.Choice(use: true, always: always))
          }),
        lockedReason: locked)
    }
  }

  /// Keep the choices already read if a later page fails.
  private func readCategories() async {
    categoriesFailed = false
    var rows: [ChatValue] = []
    var cursor = ""
    repeat {
      let path = AdminAgentPath.query(base + "/categories", [("limit", "50"), ("cursor", cursor)])
      do {
        let page = try await session.page(path)
        let slice = AdminAgentSlice(page)
        rows += slice.rows
        cursor = slice.next
      } catch {
        if Task.isCancelled { return }
        categoriesFailed = true
        break
      }
    } while !cursor.isEmpty && !Task.isCancelled
    if Task.isCancelled { return }
    categories = rows.sorted { left, right in
      let places = (left["position"].count, right["position"].count)
      if places.0 != places.1 { return places.0 < places.1 }
      return left["name"].text.localizedStandardCompare(right["name"].text) == .orderedAscending
    }
  }
}

private extension ChatValue {
  var agentSkillID: String { self["skillId"].text }
}

enum AdminAgentSkillWords {
  static func classification(_ value: String) -> String? {
    switch value {
    case "nessie_made": return adminText("platformSkills.classification.nessie_made")
    case "nessie_approved": return adminText("platformSkills.classification.nessie_approved")
    case "checked": return adminText("platformSkills.classification.checked")
    case "public_unverified": return adminText("platformSkills.classification.public_unverified")
    default: return nil
    }
  }
}

/// The words of one skill, and the files it refers to.
private struct AdminAgentSkillReader: View {
  private static let start = "SKILL.md"

  let session: AdminSession
  let base: String
  let skill: String
  @State private var file = AdminAgentSkillReader.start
  @State private var document: ChatValue?
  @State private var words = ""
  @State private var problem: String?
  @State private var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if file != Self.start {
        NessieSection {
          NessieListRow(adminText("platformSkills.back"), subtitle: file, leading: .icon(.back)) {
            file = Self.start
          }
        }
      }
      if let document, document["path"].text == file {
        if let known = AdminAgentSkillWords.classification(document["classification"].text) {
          NessiePill(known).nessiePageMargin()
        }
        AdminAgentMarkdown(words: words)
        references(document)
        origin(document["source"])
        if session.viewer.superAdmin {
          AdminAgentButton(adminText("platformSkills.editInSkills"), icon: .pencil) {
            session.open("/admin/advanced/skills/" + AdminAgentPath.part(skill))
          }
        }
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.detail, count: 4)
      }
    }
    .task(id: "\(file)|\(attempt)") { await read() }
  }

  @ViewBuilder private func references(_ document: ChatValue) -> some View {
    let paths = document["references"].items.map(\.text)
    if !paths.isEmpty {
      NessieSection(adminText("platformSkills.references")) {
        ForEach(paths, id: \.self) { path in
          NessieListRow(path, leading: .icon(.file), accessory: .chevron) { file = path }
        }
      }
    }
  }

  @ViewBuilder private func origin(_ source: ChatValue) -> some View {
    if source != .null {
      let repository = source["repository"].text
      let commit = source["commit"].text
      let authors = AdminAgentWords.joined([
        source["authors"].items.map(\.text).joined(separator: ", "), source["license"].text,
      ])
      let distribution = source["distribution"]
      let notices = source["notices"].items.map(\.text)
      NessieSection(adminText("platformSkills.sourceTitle")) {
        NessieListRow(
          repository,
          subtitle: AdminAgentWords.joined(
            [authors, adminText("platformSkills.sourceCommit", ["commit": commit]), source["changes"].text], "\n"),
          leading: .icon(.externalLink), subtitleLines: 8
        ) { session.openExternal(repository) }
        if distribution != .null {
          let place = distribution["repository"].text
          let version = distribution["commit"].text
          NessieListRow(
            adminText("platformSkills.distribution"), subtitle: AdminAgentWords.joined([place, version]),
            leading: .icon(.externalLink)
          ) { session.openExternal(place + "/tree/" + version) }
        }
      }
      if !notices.isEmpty {
        NessieSectionHeader(adminText("platformSkills.licenseNotices"))
        AdminAgentLine(notices.joined(separator: "\n"))
      }
      ForEach(Array(source["licenseNotices"].items.enumerated()), id: \.offset) { _, notice in
        NessieSectionHeader(notice["path"].text)
        NessieCodeBlock(notice["body"].text, wraps: true).nessiePageMargin()
      }
    }
  }

  /// A long document comes in parts, all of them of the version the first part named.
  private func read() async {
    problem = nil
    let path = base + "/catalogue/" + AdminAgentPath.part(skill)
    let wanted = file
    do {
      let first = try await session.get(AdminAgentPath.query(path, [("path", wanted), ("limit", "20000")]))
      var text = first["body"].text
      var next = first["nextOffset"]
      while next != .null {
        let part = try await session.get(
          AdminAgentPath.query(
            path,
            [
              ("path", wanted), ("limit", "20000"), ("offset", String(next.count)),
              ("releaseId", first["releaseId"].text), ("versionId", first["versionId"].text),
            ]))
        text += part["body"].text
        next = part["nextOffset"]
      }
      if Task.isCancelled { return }
      words = text
      document = first
    } catch {
      if !Task.isCancelled { problem = adminText("platformSkills.loadError") }
    }
  }
}
