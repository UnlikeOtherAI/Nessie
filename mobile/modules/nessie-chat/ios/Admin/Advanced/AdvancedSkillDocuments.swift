import NessieUI
import SwiftUI

/// Words written for a skill and not yet saved. They stay on the person's own shelf of this device.
struct AdvancedSkillDraft: ResearchDraftContent, Equatable {
  var title: String
  var body: String
  var comment = ""
  /// The folder it belongs in; empty for the skill itself.
  var parent: String
  var baseRevision: Int?
  var recoveredText: String?

  var words: [String] { [title, body, comment, recoveredText ?? ""] }
  var isEmpty: Bool { words.allSatisfy { $0.isEmpty } }
}

/// What the editor is open on: an existing page, or a new document in a folder.
struct AdvancedSkillEdit {
  var page: ChatValue?
  var folder = ""
  var title = "instructions.md"
}

/// Writes one document, or renames and moves a folder. A restored edit keeps its original page revision.
struct AdvancedSkillEditor: View {
  let session: AdminSession
  let skill: ChatValue
  let pages: [ChatValue]
  let edit: AdvancedSkillEdit
  let done: (ChatValue) -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var draft: AdvancedSkillDraft
  @State private var tried = false
  @State private var restored = false
  @State private var saved = false
  @State private var conflict = false
  @State private var refreshed: AdvancedSkillDraft?
  private var original: AdvancedSkillDraft {
    refreshed ?? Self.snapshot(edit.page, fallback: edit)
  }

  private static func snapshot(_ page: ChatValue?, fallback: AdvancedSkillEdit) -> AdvancedSkillDraft {
    AdvancedSkillDraft(
      title: page?["title"].text ?? fallback.title, body: page?["latestVersion"]["body"].text ?? "",
      parent: page?["parentPageId"].text ?? fallback.folder, baseRevision: page.map(AdvancedSkill.revision))
  }

  init(
    session: AdminSession, skill: ChatValue, pages: [ChatValue], edit: AdvancedSkillEdit,
    done: @escaping (ChatValue) -> Void
  ) {
    self.session = session
    self.skill = skill
    self.pages = pages
    self.edit = edit
    self.done = done
    _draft = State(initialValue: Self.snapshot(edit.page, fallback: edit))
  }

  private var isFolder: Bool { edit.page?["kind"].text == "folder" }
  private var busy: Bool { actions.busy != nil }
  private var store: ResearchDraftStore<AdvancedSkillDraft> {
    let place = edit.page?.id ?? edit.folder.advancedFilled ?? "new"
    return ResearchDraftStore(api: session.api, name: "platform-skill/" + skill.id + "/" + place)
  }

  /// A folder never moves into itself or into what it holds.
  private var folders: [ChatValue] {
    pages.filter { row in
      guard row["kind"].text == "folder", row.id != edit.page?.id else { return false }
      guard isFolder, let own = edit.page?["path"].text else { return true }
      return !row["path"].text.hasPrefix(own + "/")
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let recovered = draft.recoveredText {
        AdvancedLongInput(label: adminText("platformSkills.recoveredText"), text: .constant(recovered))
      }
      fields.disabled(busy || !restored)
      AdvancedOutcome(actions: actions)
      if conflict || draft.baseRevision != original.baseRevision {
        AdvancedNotice(adminText("platformSkills.conflict"), tone: .warning)
        AdvancedButton(adminText("platformSkills.reloadLatest"), disabled: busy) {
          guard let page = edit.page else { return }
          actions.run("reload", recover: { AdvancedSkill.refused($0) }) {
            let latest = try await session.get(AdvancedSkill.path(skill.id, page: page.id))
            let edits = draft.words.filter { !$0.isEmpty }.joined(separator: "\n\n")
            let next = Self.snapshot(latest, fallback: edit)
            refreshed = next
            draft = next
            draft.recoveredText = edits
            conflict = false
          }
        }
      } else {
        AdvancedButton(
          edit.page == nil ? adminText("knowledgeContent.save") : adminText("knowledgeContent.saveVersion"),
          variant: .primary, loading: busy, disabled: !restored, action: save)
      }
    }
    .task(id: draft) {
      guard restored else {
        restored = true
        if let kept = store.read() { draft = kept }
        return
      }
      try? await Task.sleep(for: .milliseconds(500))
      if !Task.isCancelled { keep() }
    }
    .onDisappear { keep() }
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("knowledgeContent.documentTitle"), text: limited($draft.title, 160), required: true,
        error: tried && draft.title.advancedTrimmed.isEmpty ? adminText("knowledgeContent.titleRequired") : nil,
        code: !isFolder)
      AdvancedChoice(
        label: adminText("platformSkills.location"), selection: $draft.parent,
        options: [NessieOption("", skill["name"].text)] + folders.map { NessieOption($0.id, $0["path"].text) })
      if !isFolder {
        AdvancedLongInput(
          label: adminText("knowledgeContent.documentBody"), text: limited($draft.body, 200_000), lines: 12,
          most: 40)
        AdvancedInput(
          label: adminText("knowledgeContent.changeComment"), text: limited($draft.comment, 500))
      }
    }
  }

  private func limited(_ value: Binding<String>, _ most: Int) -> Binding<String> {
    Binding(get: { value.wrappedValue }, set: { value.wrappedValue = String($0.prefix(most)) })
  }

  private func keep() {
    guard restored, !saved else { return }
    if draft == original { store.clear() } else { store.save(draft) }
  }

  private func save() {
    tried = true
    let title = draft.title.advancedTrimmed
    guard !title.isEmpty else { return }
    var input: [String: Any] = ["parentPageId": advancedOrNull(draft.parent.advancedFilled)]
    if isFolder {
      input["title"] = title
    } else {
      input["title"] = title.hasSuffix(".md") ? title : title + ".md"
      input["body"] = draft.body
      if let comment = draft.comment.advancedTrimmed.advancedFilled { input["changeComment"] = comment }
    }
    if edit.page != nil {
      guard let revision = draft.baseRevision, revision == original.baseRevision else { return }
      input["revision"] = revision
    } else { input["kind"] = "document" }
    let body = input
    actions.run("save", recover: { error in
      if edit.page != nil, (error as? ChatFailure)?.status == 409 {
        conflict = true
        return ""
      }
      return AdvancedSkill.refused(error)
    }) {
      let written: ChatValue
      if let page = edit.page {
        written = try await session.patch(AdvancedSkill.path(skill.id, page: page.id), body)
      } else {
        written = try await session.post(AdvancedSkill.path(skill.id) + "/pages", body)
      }
      saved = true
      store.clear()
      done(written)
    }
  }
}

/// The earlier versions of a document. Restoring one makes it the newest version.
struct AdvancedSkillHistory: View {
  let session: AdminSession
  let page: ChatValue
  let restored: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var selected = ""

  private var address: String { AdvancedSkill.path(page["skillId"].text, page: page.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedOutcome(actions: actions)
      AdvancedServerPages(
        session: session, path: address + "/versions", failure: adminText("platformSkills.loadError"), most: 50,
        keepsTrail: true, content: { versions($0) })
    }
  }

  @ViewBuilder private func versions(_ rows: [ChatValue]) -> some View {
    if let version = rows.first(where: { $0.id == selected }) ?? rows.first {
      AdvancedChoice(
        label: adminText("knowledgeContent.versions"),
        selection: Binding(get: { version.id }, set: { selected = $0 }),
        options: rows.map { NessieOption($0.id, number($0)) })
      NessieSection {
        NessieListRow(
          adminText("knowledgeContent.versionCreatedBy", [
            "date": AdvancedCopy.dateTime(version["createdAt"].text), "author": author(version)
          ]),
          subtitle: version["changeComment"].text.advancedFilled, titleLines: 3, subtitleLines: 6)
      }
      ChatMarkdown(text: version["body"].text).environment(\.chatAPI, session.api).nessiePageMargin()
      AdvancedButton(
        adminText("knowledgeContent.restoreAsNewVersion"), variant: .primary, loading: actions.busy != nil,
        disabled: version.id == page["latestVersion"].id
      ) { restore(version) }
    } else {
      NessieEmptyState(adminText("knowledgeContent.noVersionsYetShort"))
    }
  }

  private func number(_ version: ChatValue) -> String {
    let value = AdvancedCopy.number(version["versionNumber"].advancedNumber ?? 0)
    return adminText("knowledgeContent.versionNumber", ["number": value])
  }

  private func author(_ version: ChatValue) -> String {
    adminText("platformSkills.author." + version["authorType"].text)
  }

  private func restore(_ version: ChatValue) {
    actions.run("restore", recover: { AdvancedSkill.refused($0) }) {
      try await session.post(
        address + "/restore", ["versionId": version.id, "revision": AdvancedSkill.revision(page)])
      restored()
    }
  }
}

/// The documents a document points at, as the agent would follow them.
enum AdvancedSkillReferences {
  static func found(in page: ChatValue, among pages: [ChatValue]) -> [ChatValue] {
    let body = page["latestVersion"]["body"].text
    guard let pattern = try? NSRegularExpression(pattern: "\\]\\(([^)\\s]+)\\)") else { return [] }
    var seen = Set<String>()
    return pattern.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap { match in
      guard let range = Range(match.range(at: 1), in: body),
            let target = resolve(String(body[range]), from: page, among: pages), seen.insert(target.id).inserted
      else { return nil }
      return target
    }
  }

  /// Only a plain relative path inside the skill counts, and only when that document exists.
  private static func resolve(_ href: String, from page: ChatValue, among pages: [ChatValue]) -> ChatValue? {
    let scheme = href.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression)
    guard scheme == nil, !href.hasPrefix("//"), !href.hasPrefix("#") else { return nil }
    let named = href.prefix { $0 != "#" }
    guard let path = String(named).removingPercentEncoding, !path.hasPrefix("/"),
          path.rangeOfCharacter(from: forbidden) == nil else { return nil }
    var parts = page["path"].text.split(separator: "/", omittingEmptySubsequences: false).dropLast().map(String.init)
    for part in path.split(separator: "/", omittingEmptySubsequences: false) {
      guard !part.isEmpty, part != ".", part != ".." else { return nil }
      parts.append(String(part))
    }
    let whole = parts.joined(separator: "/")
    return pages.first { $0["path"].text == whole && $0["kind"].text == "document" }
  }

  private static let forbidden = CharacterSet(charactersIn: "\\:%?#").union(.controlCharacters)
}
