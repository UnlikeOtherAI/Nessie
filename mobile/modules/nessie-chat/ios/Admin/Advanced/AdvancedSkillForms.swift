import NessieUI
import SwiftUI

/// The revision the next write is based on. It outlives a form that closes while it saves.
private final class AdvancedSkillRevision {
  var value: Int
  init(_ value: Int) { self.value = value }
}

/// What a skill is for and where it belongs. An existing one saves as it changes; a new one is made when asked.
struct AdvancedSkillDetails: View {
  let session: AdminSession
  let skill: ChatValue?
  let categories: [ChatValue]
  let done: (ChatValue) -> Void
  @StateObject private var actions = AdvancedActions()
  @StateObject private var autosave = AdvancedAutosave()
  @State private var name: String
  @State private var about: String
  @State private var categoryID: String
  @State private var endorsed: Bool
  @State private var tried = false
  @State private var revision: AdvancedSkillRevision

  /// `done` hears of a new skill once, and of an existing one after every save.
  init(session: AdminSession, skill: ChatValue?, categories: [ChatValue], done: @escaping (ChatValue) -> Void) {
    self.session = session
    self.skill = skill
    self.categories = categories
    self.done = done
    _name = State(initialValue: skill?["name"].text ?? "")
    _about = State(initialValue: skill?["description"].text ?? "")
    _categoryID = State(initialValue: skill?["categoryId"].text ?? categories.first?.id ?? "")
    _endorsed = State(initialValue: skill?["endorsed"].yes ?? false)
    _revision = State(initialValue: AdvancedSkillRevision(skill.map(AdvancedSkill.revision) ?? 0))
  }

  private var busy: Bool { actions.busy != nil }
  private var valid: Bool {
    !name.advancedTrimmed.isEmpty && !about.advancedTrimmed.isEmpty && !categoryID.isEmpty
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      fields.disabled(busy)
      if categoryID.isEmpty { AdvancedNotice(adminText("platformSkills.chooseCategory")) }
      AdvancedOutcome(actions: actions)
      if skill == nil {
        AdvancedButton(
          busy ? adminText("platformSkills.creating") : adminText("platformSkills.writeInstructions"),
          variant: .primary, loading: busy, action: create)
      } else {
        NessieSection {
          NessieSwitchRow(
            adminText("platformSkills.endorseSkill"), detail: adminText("platformSkills.endorsementHelp"),
            isOn: Binding(get: { endorsed }, set: { next in
              tried = true
              guard valid else { return }
              endorsed = next
              save(now: true)
            }))
        }
        AdvancedSaveLine(autosave: autosave)
      }
    }
    .onDisappear { autosave.flush() }
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("platformSkills.name"), text: typed($name, most: 120), required: true,
        error: tried && name.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedLongInput(
        label: adminText("platformSkills.description"), text: typed($about, most: 600), required: true,
        error: tried && about.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedChoice(
        label: adminText("platformSkills.category"),
        selection: Binding(get: { categoryID }, set: {
          categoryID = $0
          edited(now: true)
        }),
        options: categories.map { NessieOption($0.id, $0["name"].text) }, required: true)
    }
  }

  private func typed(_ value: Binding<String>, most: Int) -> Binding<String> {
    Binding(get: { value.wrappedValue }, set: { next in
      let kept = String(next.prefix(most))
      guard kept != value.wrappedValue else { return }
      value.wrappedValue = kept
      edited(now: false)
    })
  }

  /// Approval is of what was read, so any other change takes it away.
  private func edited(now: Bool) {
    guard skill != nil else { return }
    endorsed = false
    tried = true
    save(now: now)
  }

  private var input: [String: Any] {
    ["name": name.advancedTrimmed, "description": about.advancedTrimmed, "categoryId": categoryID]
  }

  private func save(now: Bool) {
    guard let skill else { return }
    guard valid else { return autosave.forget() }
    var body = input
    body["endorsed"] = endorsed
    let base = revision
    autosave.save(
      now: now, refused: { autosave.refusal = AdvancedSkill.refused($0) },
      work: {
        var sent = body
        sent["revision"] = base.value
        let saved = try await session.patch(AdvancedSkill.path(skill.id), sent)
        base.value = AdvancedSkill.revision(saved)
        done(saved)
      })
  }

  private func create() {
    tried = true
    guard valid else { return }
    var body = input
    body["slug"] = "skill-" + UUID().uuidString.lowercased()
    actions.run("create", recover: { AdvancedSkill.refused($0) }) {
      done(try await session.post(AdvancedSkill.path, body))
    }
  }
}

/// The categories skills are sorted into. A name saves as it is typed.
struct AdvancedSkillCategories: View {
  let session: AdminSession
  let categories: [ChatValue]
  let changed: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var name = ""
  @State private var missing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      ForEach(categories, id: \.id) { category in
        AdvancedSkillCategory(
          session: session, category: category, others: categories.filter { $0.id != category.id }, changed: changed)
      }
      NessieSectionHeader(adminText("platformSkills.newCategory"))
      AdvancedInput(
        label: adminText("platformSkills.name"), text: $name, required: true,
        error: missing && name.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("platformSkills.addCategory"), variant: .primary, loading: actions.busy != nil, action: add)
    }
  }

  private func add() {
    let given = String(name.advancedTrimmed.prefix(120))
    missing = given.isEmpty
    guard !missing else { return }
    actions.run("add", saying: adminText("platformSkills.categorySaveError"), exactly: true) {
      try await session.post(AdvancedSkill.path + "/categories", ["name": given])
      name = ""
      changed()
    }
  }
}

private struct AdvancedSkillCategory: View {
  let session: AdminSession
  let category: ChatValue
  let others: [ChatValue]
  let changed: () -> Void
  @StateObject private var actions = AdvancedActions()
  @StateObject private var autosave = AdvancedAutosave()
  @State private var name: String
  @State private var destination = ""
  @State private var revision: AdvancedSkillRevision

  init(session: AdminSession, category: ChatValue, others: [ChatValue], changed: @escaping () -> Void) {
    self.session = session
    self.category = category
    self.others = others
    self.changed = changed
    _name = State(initialValue: category["name"].text)
    _revision = State(initialValue: AdvancedSkillRevision(AdvancedSkill.revision(category)))
  }

  private var address: String { AdvancedSkill.path + "/categories/" + advancedSegment(category.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(category["name"].text)
      AdvancedInput(
        label: adminText("platformSkills.name"), text: Binding(get: { name }, set: { rename($0) }), required: true,
        error: name.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedSaveLine(autosave: autosave)
      AdvancedChoice(
        label: adminText("platformSkills.moveBeforeArchive"), selection: $destination,
        options: [NessieOption("", adminText("platformSkills.emptyCategoryOnly"))]
          + others.map { NessieOption($0.id, $0["name"].text) })
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("platformSkills.archive"), destructive: true, loading: actions.busy != nil,
        disabled: autosave.state == .saving, action: archive)
    }
    .onDisappear { autosave.flush() }
    // Another person's change to this category: the next write starts from it.
    .onChange(of: AdvancedSkill.revision(category)) { _, latest in revision.value = max(revision.value, latest) }
  }

  private func rename(_ next: String) {
    let kept = String(next.prefix(120))
    guard kept != name else { return }
    name = kept
    let given = kept.advancedTrimmed
    guard !given.isEmpty else { return autosave.forget() }
    let base = revision
    autosave.save(
      now: false, refused: { _ in autosave.refusal = adminText("platformSkills.categorySaveError") },
      work: {
        let saved = try await session.patch(address, ["archive": false, "name": given, "revision": base.value])
        base.value = AdvancedSkill.revision(saved)
        changed()
      })
  }

  private func archive() {
    autosave.forget()
    let given = name.advancedTrimmed.advancedFilled ?? category["name"].text
    var body: [String: Any] = ["archive": true, "name": given, "revision": revision.value]
    if !destination.isEmpty { body["moveToCategoryId"] = destination }
    actions.run("archive", saying: adminText("platformSkills.categorySaveError"), exactly: true) {
      try await session.patch(address, body)
      changed()
    }
  }
}

/// Skills from one exact version of the public repository. They arrive unpublished.
struct AdvancedSkillImport: View {
  let session: AdminSession
  let done: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var commit = ""
  @State private var preview: ChatValue?
  @State private var selected = Set<String>()
  @State private var opened: String?

  private var exact: Bool { commit.range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("platformSkills.importCommit"),
        text: Binding(get: { commit }, set: { next in
          let kept = String(next.advancedTrimmed.prefix(40))
          guard kept != commit else { return }
          commit = kept
          preview = nil
          opened = nil
        }),
        required: true, help: adminText("platformSkills.importHelp"), code: true
      )
      .disabled(actions.busy != nil)
      if let preview {
        ForEach(preview["skills"].items, id: \.self) { candidate($0) }
      }
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        preview == nil ? adminText("platformSkills.previewImport") : adminText("platformSkills.importDrafts"),
        variant: .primary, loading: actions.busy != nil, disabled: preview == nil ? !exact : selected.isEmpty
      ) {
        if preview == nil { look() } else { bring() }
      }
    }
  }

  private func candidate(_ skill: ChatValue) -> some View {
    let slug = skill["slug"].text
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          skill["name"].text, subtitle: skill["description"].text, meta: skill["category"].text, subtitleLines: 4
        ) { opened = opened == slug ? nil : slug }
        NessieSwitchRow(
          adminText("platformSkills.includeSkill"),
          isOn: Binding(get: { selected.contains(slug) }, set: { included in
            guard actions.busy == nil else { return }
            if included { selected.insert(slug) } else { selected.remove(slug) }
          }))
      }
      if opened == slug { AdvancedSkillSource(session: session, source: skill["source"]) }
    }
  }

  private func look() {
    let asked = commit
    actions.run("preview", saying: adminText("platformSkills.importError"), exactly: true) {
      let found = try await session.post(AdvancedSkill.path + "/import/preview", ["commit": asked])
      guard asked == commit else { return }
      preview = found
      selected = Set(found["skills"].items.map { $0["slug"].text })
    }
  }

  private func bring() {
    guard let preview else { return }
    let slugs = preview["skills"].items.map { $0["slug"].text }.filter(selected.contains)
    actions.run("import", saying: adminText("platformSkills.importError"), exactly: true) {
      try await session.post(
        AdvancedSkill.path + "/import", ["commit": preview["commit"].text, "slugs": slugs])
      done()
    }
  }
}

/// Where imported guidance comes from, who wrote it and the terms it carries.
struct AdvancedSkillSource: View {
  let session: AdminSession
  let source: ChatValue

  private var detail: String {
    let authors = source["authors"].items.map(\.text).joined(separator: ", ")
    return [
      source["repository"].text, authors + " · " + source["license"].text,
      adminText("platformSkills.sourceCommit", ["commit": source["commit"].text]), source["changes"].text
    ].filter { !$0.isEmpty }.joined(separator: "\n")
  }

  var body: some View {
    if !source["repository"].text.isEmpty {
      let from = source["distribution"]
      let notices = source["notices"].items.map(\.text)
      NessieSection {
        NessieListRow(
          adminText("platformSkills.sourceTitle"), subtitle: detail, accessory: .chevron, subtitleLines: 12
        ) { session.openExternal(source["repository"].text) }
        if !from["repository"].text.isEmpty {
          NessieListRow(
            adminText("platformSkills.distribution"),
            subtitle: from["repository"].text + " · " + from["commit"].text, accessory: .chevron, subtitleLines: 4
          ) { session.openExternal(from["repository"].text + "/tree/" + from["commit"].text) }
        }
        if !notices.isEmpty {
          NessieListRow(
            adminText("platformSkills.licenseNotices"), subtitle: notices.joined(separator: "\n"),
            subtitleLines: 40)
        }
      }
      ForEach(source["licenseNotices"].items, id: \.self) { file in
        AdvancedFold(file["path"].text) { NessieCodeBlock(file["body"].text, wraps: true) }
      }
    }
  }
}
