import NessieUI
import SwiftUI

/// One skill: a folder of its documents, or one of them. The route says which.
struct AdvancedSkillScreen: View {
  private struct Found {
    let skill: ChatValue
    let categories: [ChatValue]
    let pages: [ChatValue]
    let page: ChatValue?
  }

  let session: AdminSession
  let id: String
  var pageID: String?
  @StateObject private var actions = AdvancedActions()
  @State private var title: String?

  var body: some View {
    AdminScreen(
      title: title ?? adminText("platformSkills.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedRead(
        key: id + "/" + (pageID ?? ""), version: actions.version, failure: adminText("platformSkills.loadError"),
        load: read,
        content: { found in
          AdvancedSkillPlace(
            session: session, skill: found.skill, categories: found.categories, pages: found.pages,
            page: found.page?["kind"].text == "folder" ? nil : found.page, folder: folder(found), actions: actions)
        })
    }
  }

  private func folder(_ found: Found) -> ChatValue? {
    if let page = found.page { return page["kind"].text == "folder" ? page : nil }
    return found.pages.first { $0["kind"].text == "folder" && $0.id == session.query["folder"] }
  }

  @MainActor private func read() async throws -> Found {
    async let skill = session.get(AdvancedSkill.path(id))
    async let categories = AdvancedSkill.categories(session)
    async let pages = AdvancedSkill.all(session, AdvancedSkill.path(id) + "/pages", most: 4)
    var page: ChatValue?
    if let pageID { page = try await session.get(AdvancedSkill.path(id, page: pageID)) }
    let found = Found(
      skill: try await skill, categories: try await categories,
      pages: try await pages.filter { $0["status"].text != "archived" }, page: page)
    let name = found.skill["name"].text
    let shown = page ?? folder(found)
    title = shown?["title"].text == "SKILL.md" ? name : shown?["title"].text ?? name
    return found
  }
}

private struct AdvancedSkillPlace: View {
  let session: AdminSession
  let skill: ChatValue
  let categories: [ChatValue]
  let pages: [ChatValue]
  let page: ChatValue?
  let folder: ChatValue?
  @ObservedObject var actions: AdvancedActions
  @State private var arrived = false
  @State private var details = false
  @State private var naming = false
  @State private var history = false
  @State private var withdrawing = false
  @State private var archiving = false
  @State private var editing: AdvancedSkillEdit?

  private var home: String { AdvancedSkill.home(skill.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedOutcome(actions: actions)
      place
      AdvancedSkillPublication(session: session, skill: skill, pages: pages, actions: actions)
      if let page {
        reader(page)
      } else {
        directory
      }
    }
    .onAppear(perform: arrive)
    .nessieSheet(adminText("platformSkills.details"), isPresented: $details, size: .large) {
      AdvancedSkillDetails(session: session, skill: skill, categories: categories) { _ in actions.refresh() }
    }
    .nessieSheet(adminText("platformSkills.newFolder"), isPresented: $naming) {
      AdvancedSkillFolder(session: session, skill: skill, parent: folder?.id) {
        naming = false
        actions.refresh()
      }
    }
    .nessieSheet(adminText("platformSkills.history"), isPresented: $history, size: .large) {
      if let page {
        AdvancedSkillHistory(session: session, page: page) {
          history = false
          actions.refresh()
          actions.notice = adminText("platformSkills.restored")
        }
      }
    }
    .nessieSheet(editorTitle, isPresented: .advancedPresence($editing), size: .large) { editor }
    .nessieConfirm(
      adminText("platformSkills.unpublish"), isPresented: $withdrawing,
      message: adminText("platformSkills.withdrawWarning"), confirmTitle: adminText("platformSkills.unpublish"),
      cancelTitle: adminText("platformSkills.cancel"), onConfirm: withdraw)
    .nessieConfirm(
      adminText("platformSkills.archive"), isPresented: $archiving,
      message: adminText("platformSkills.archiveWarning"), confirmTitle: adminText("platformSkills.archive"),
      cancelTitle: adminText("platformSkills.cancel"), onConfirm: archive)
  }

  /// A new skill opens where its instructions are written, and a problem opens in its document.
  private func arrive() {
    guard !arrived else { return }
    arrived = true
    if page != nil, session.query["history"] == "1" { history = true }
    guard session.query["edit"] != nil else { return }
    if let target = page ?? (session.query["edit"] == "new" ? nil : folder) {
      editing = AdvancedSkillEdit(page: target)
    } else {
      write(session.query["title"])
    }
  }

  private func write(_ title: String?) {
    editing = AdvancedSkillEdit(folder: folder?.id ?? "", title: title ?? "instructions.md")
  }

  private var editorTitle: String {
    guard let target = editing?.page else { return adminText("knowledgeContent.newDocument") }
    return target["kind"].text == "folder"
      ? adminText("platformSkills.editFolder") : adminText("knowledgeContent.editDocument")
  }

  @ViewBuilder private var editor: some View {
    if let editing {
      AdvancedSkillEditor(session: session, skill: skill, pages: pages, edit: editing) { written in
        let made = editing.page == nil
        self.editing = nil
        actions.refresh()
        actions.notice = adminText("platformSkills.versionSaved")
        if made { session.open(AdvancedSkill.document(skill.id, written.id)) }
      }
    }
  }

  /// The skill and the folders above, each a way back up.
  private var place: some View {
    var above = [ChatValue]()
    var next = (page ?? folder)?["parentPageId"].text ?? ""
    while let parent = pages.first(where: { $0.id == next }), !above.contains(where: { $0.id == parent.id }) {
      above.insert(parent, at: 0)
      next = parent["parentPageId"].text
    }
    let inside = page != nil || folder != nil
    return NessieSection {
      NessieListRow(adminText("platformSkills.title"), accessory: .chevron) { session.open(AdvancedSkill.page) }
      if inside {
        NessieListRow(
          skill["name"].text, subtitle: skill["description"].text, accessory: .chevron, subtitleLines: 6
        ) { session.open(home) }
      } else {
        NessieListRow(skill["name"].text, subtitle: skill["description"].text, subtitleLines: 6)
      }
      ForEach(above, id: \.id) { parent in
        NessieListRow(parent["title"].text, leading: .icon(.folder), accessory: .chevron) { open(parent) }
      }
    }
  }

  private func open(_ row: ChatValue) {
    if row["kind"].text == "folder" {
      session.open(advancedPath(home, [("folder", row.id)]))
    } else {
      session.open(AdvancedSkill.document(skill.id, row.id))
    }
  }

  @ViewBuilder private var directory: some View {
    let children = pages.filter { $0["parentPageId"].text == folder?.id ?? "" }
    AdvancedButton(adminText("platformSkills.newDocument"), variant: .primary) { write(nil) }
    AdvancedButton(adminText("platformSkills.newFolder"), icon: .folderPlus) { naming = true }
    AdvancedButton(adminText("platformSkills.details")) { details = true }
    if children.isEmpty {
      NessieEmptyState(adminText("platformSkills.emptyFolder"))
    } else {
      AdvancedPages(children, id: \.id) { row in
        NessieListRow(
          row["title"].text, leading: .icon(row["kind"].text == "folder" ? .folder : .fileText),
          accessory: .chevron
        ) { open(row) }
      }
    }
    if let folder {
      AdvancedButton(adminText("platformSkills.editFolder")) { editing = AdvancedSkillEdit(page: folder) }
      archiveButton
    }
    if !skill["publishedReleaseId"].text.isEmpty {
      AdvancedButton(
        adminText("platformSkills.unpublish"), destructive: true, loading: actions.busy == "unpublish",
        disabled: actions.busy != nil
      ) { withdrawing = true }
    }
  }

  @ViewBuilder private func reader(_ page: ChatValue) -> some View {
    let references = AdvancedSkillReferences.found(in: page, among: pages)
    AdvancedButton(adminText("platformSkills.edit"), icon: .pencil, variant: .primary) {
      editing = AdvancedSkillEdit(page: page)
    }
    AdvancedButton(adminText("platformSkills.history"), icon: .history) { history = true }
    ChatMarkdown(text: page["latestVersion"]["body"].text).environment(\.chatAPI, session.api).nessiePageMargin()
    if !references.isEmpty {
      NessieSection(adminText("platformSkills.references")) {
        ForEach(references, id: \.id) { row in
          NessieListRow(row["title"].text, leading: .icon(.fileText), accessory: .chevron) { open(row) }
        }
      }
    }
    archiveButton
    AdvancedSkillSource(session: session, source: skill["source"])
  }

  private var archiveButton: some View {
    AdvancedButton(
      adminText("platformSkills.archive"), icon: .archive, destructive: true, loading: actions.busy == "archive",
      disabled: actions.busy != nil
    ) { archiving = true }
  }

  private func withdraw() {
    actions.run("unpublish", recover: { AdvancedSkill.refused($0) }) {
      try await session.post(
        AdvancedSkill.path(skill.id) + "/unpublish", ["revision": AdvancedSkill.revision(skill)])
      actions.refresh()
      actions.notice = adminText("platformSkills.withdrawn")
    }
  }

  private func archive() {
    guard let target = page ?? folder else { return }
    actions.run("archive", recover: { AdvancedSkill.refused($0) }) {
      try await session.patch(
        AdvancedSkill.path(skill.id, page: target.id),
        ["status": "archived", "revision": AdvancedSkill.revision(target)])
      session.back()
    }
  }
}

/// Whether agents can read the skill, what the content check found, and the way to publish it.
private struct AdvancedSkillPublication: View {
  let session: AdminSession
  let skill: ChatValue
  let pages: [ChatValue]
  @ObservedObject var actions: AdvancedActions
  @State private var review = ChatValue.null

  private var state: String { review["state"].text.advancedFilled ?? "notChecked" }
  private var running: Bool { ["pending", "checking"].contains(state) }
  private var help: String? {
    guard ["blocked", "uncertain", "unavailable", "oversized"].contains(state) else { return nil }
    return adminText("platformSkills.checkHelp." + state)
  }

  var body: some View {
    let problems = state == "clean" ? [] : review["units"].items.filter { $0["state"].text != "clean" }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        standing
        NessieListRow(
          adminText("platformSkills.checkStatus", ["status": adminText("platformSkills.check." + state)]),
          subtitle: help, subtitleLines: 4)
        ForEach(problems.indices, id: \.self) { problem(problems[$0]) }
      }
      AdvancedButton(
        adminText("platformSkills.checkContent"), icon: .checklist, loading: actions.busy == "check",
        disabled: actions.busy != nil || running
      ) { send("check", notice: nil) }
      AdvancedButton(
        adminText("platformSkills.publish"), variant: .primary, loading: actions.busy == "publish",
        disabled: actions.busy != nil || state != "clean"
      ) { send("publish", notice: adminText("platformSkills.publishedNotice")) }
    }
    .task(id: "\(skill.id)|\(AdvancedSkill.revision(skill))|\(actions.version)") { await follow() }
  }

  private var standing: some View {
    let draft = skill["publishedReleaseId"].text.isEmpty
    let changes = !draft && skill["hasUnpublishedChanges"].yes
    let status = draft ? "platformSkills.draft" : "platformSkills.published"
    return NessieListRow(
      changes ? adminText("agentStore.templates.state.changes") : adminText(status),
      subtitle: draft ? adminText("platformSkills.draftHelp") : adminText("platformSkills.publishedHelp"),
      meta: AdvancedSkill.classification(skill, clean: state == "clean"), subtitleLines: 4)
  }

  @ViewBuilder private func problem(_ unit: ChatValue) -> some View {
    let path = unit["path"].text
    let name = path == "bundle" ? adminText("common.catalogueCheck.bundle") : path
    let words = AdvancedSkill.problem(unit["criterion"].text)
    if let target = pages.first(where: { $0["kind"].text == "document" && $0["path"].text == path }) {
      NessieListRow(name, subtitle: words, accessory: .chevron, subtitleLines: 4) {
        session.open(AdvancedSkill.document(skill.id, target.id) + "?edit=1")
      }
    } else {
      NessieListRow(name, subtitle: words, subtitleLines: 4)
    }
  }

  private func send(_ step: String, notice: String?) {
    actions.run(step, recover: { AdvancedSkill.refused($0) }) {
      try await session.post(
        AdvancedSkill.path(skill.id) + "/" + step, ["revision": AdvancedSkill.revision(skill)])
      actions.refresh()
      actions.notice = notice
    }
  }

  /// A check takes a while, so its state is read again until it is done.
  @MainActor private func follow() async {
    while !Task.isCancelled {
      if let found = try? await session.get(AdvancedSkill.path(skill.id) + "/check"), !Task.isCancelled {
        review = found["review"]
      }
      guard running else { return }
      try? await Task.sleep(for: .seconds(2))
    }
  }
}

private struct AdvancedSkillFolder: View {
  let session: AdminSession
  let skill: ChatValue
  let parent: String?
  let done: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var name = ""
  @State private var tried = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("platformSkills.name"), text: $name, required: true,
        error: tried && name.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("platformSkills.newFolder"), variant: .primary, loading: actions.busy != nil, action: create)
    }
  }

  private func create() {
    tried = true
    let title = String(name.advancedTrimmed.prefix(160))
    guard !title.isEmpty else { return }
    actions.run("folder", recover: { AdvancedSkill.refused($0) }) {
      try await session.post(
        AdvancedSkill.path(skill.id) + "/pages",
        ["kind": "folder", "title": title, "parentPageId": advancedOrNull(parent)])
      done()
    }
  }
}
