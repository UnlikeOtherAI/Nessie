import NessieUI
import SwiftUI

/// The kinds of custom field, in the web's order.
private let fieldTypes = ["text", "number", "date", "url", "select", "multi_select", "user"]

/// Project settings › Fields: the fields this project's tickets carry, and each one's choices.
struct ProjectSettingsFields: View {
  @ObservedObject var writer: ProjectWriter
  let fields: [ChatValue]
  let canModify: Bool

  @State private var editing: IdentifiableID?
  @State private var creating = false
  @State private var name = ""
  @State private var type = "text"

  private var path: String { writer.path + "/fields" }

  var body: some View {
    NessieSection(projectsText("fieldSettings.title"), footer: projectsText("fieldSettings.description")) {
      ForEach(fields, id: \.id) { field in
        NessieListRow(
          field["name"].text,
          subtitle: projectsDetails(
            projectsText("fieldSettings.type." + field["type"].text),
            field["showOnCard"].yes ? projectsText("fieldSettings.showOnCard") : nil),
          accessory: canModify ? .chevron : .none,
          action: canModify ? { editing = IdentifiableID(id: field.id) } : nil)
      }
      if fields.isEmpty {
        NessieEmptyState(
          projectsText("fieldSettings.emptyTitle"), message: projectsText("fieldSettings.emptyBody"), icon: .list)
      }
    }
    .nessieSheet(
      fields.first { $0.id == editing?.id }?["name"].text ?? "",
      isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), size: .large
    ) {
      if let field = fields.first(where: { $0.id == editing?.id }) {
        ProjectFieldEditor(writer: writer, field: field) { editing = nil }
      }
    }
    if canModify {
      NessieSection {
        NessieListRow(projectsText("fieldSettings.addField"), leading: .icon(.plus, tone: .accent)) {
          name = ""
          type = "text"
          creating = true
        }
      }
      .nessieSheet(
        projectsText("fieldSettings.addField"), isPresented: $creating,
        confirm: NessieSheetAction(
          projectsText("common.add"), disabled: name.trimmingCharacters(in: .whitespaces).isEmpty,
          isLoading: writer.busy
        ) { Task { await create() } }
      ) {
        NessieFormField(projectsText("fieldSettings.newFieldName"), isRequired: true) {
          NessieTextField(projectsText("fieldSettings.newFieldNamePlaceholder"), text: $name)
        }
        .nessiePageMargin()
        NessieFormField(projectsText("fieldSettings.newFieldType")) {
          NessieSelect(
            projectsText("fieldSettings.newFieldType"), selection: $type,
            options: fieldTypes.map { NessieOption($0, projectsText("fieldSettings.type." + $0)) })
        }
        .nessiePageMargin()
      }
    }
  }

  private func create() async {
    let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let added = await writer.change(projectsText("fieldSettings.addFieldError")) {
      _ = try await writer.api.get(path, "POST", ["name": typed, "type": type])
    }
    if added { creating = false }
  }
}

/// One field: its name, whether cards show it, its choices when it offers any, and removing it.
private struct ProjectFieldEditor: View {
  @ObservedObject var writer: ProjectWriter
  let field: ChatValue
  let close: () -> Void

  @State private var name = ""
  @State private var choice = ""
  @State private var choiceError: String?
  @State private var confirming = false

  private var path: String { writer.path + "/fields/" + ClientsLink.segment(field.id) }
  private var typed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var typedChoice: String { choice.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var options: [ChatValue] { field["options"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(projectsText("fieldSettings.fieldName"), isRequired: true) {
        NessieTextField(projectsText("fieldSettings.fieldName"), text: $name)
      }
      .nessiePageMargin()
      NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
        Task { await patch(["name": typed], failure: "fieldSettings.renameError") }
      }
      .disabled(typed.isEmpty || typed == field["name"].text)
      .nessiePageMargin()
      NessieSection {
        NessieSwitchRow(
          projectsText("fieldSettings.showOnCard"),
          isOn: Binding(
            get: { field["showOnCard"].yes },
            set: { on in Task { await patch(["showOnCard": on], failure: "fieldSettings.showOnCardError") } }),
          isBusy: writer.busy)
      }
      if ["select", "multi_select"].contains(field["type"].text) { choices }
      NessieSection {
        NessieListRow(
          projectsText("fieldSettings.deleteField"), leading: .icon(.trash, tone: .danger), destructive: true
        ) { confirming = true }
      }
    }
    .nessieConfirm(
      projectsText("fieldSettings.deleteTitle", ["name": field["name"].text]), isPresented: $confirming,
      message: projectsText("fieldSettings.deleteBody"), confirmTitle: projectsText("fieldSettings.deleteField"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await remove() } }
    .task(id: field["name"].text) { name = field["name"].text }
  }

  @ViewBuilder private var choices: some View {
    let live = options.filter { $0["retiredAt"].text.isEmpty }
    NessieSection {
      ForEach(live, id: \.id) { option in
        NessieListRow(
          option["label"].text, meta: projectsText("fieldSettings.retireOption", ["label": option["label"].text]),
          action: writer.busy ? nil : { Task { await retire(option.id) } })
      }
    }
    NessieFormField(projectsText("fieldSettings.newOptionFor", ["name": field["name"].text]), error: choiceError) {
      NessieTextField(projectsText("fieldSettings.addOption"), text: $choice, hasError: choiceError != nil)
    }
    .nessiePageMargin()
    NessieButton(projectsText("common.add"), variant: .secondary, fullWidth: true) {
      Task { await addChoice() }
    }
    .disabled(typedChoice.isEmpty || writer.busy)
    .nessiePageMargin()
  }

  @discardableResult
  private func patch(_ body: [String: Any], failure: String) async -> Bool {
    await writer.change(projectsText(failure)) {
      _ = try await writer.api.get(path, "PATCH", body)
    }
  }

  private func remove() async {
    let removed = await writer.change(projectsText("fieldSettings.deleteError")) {
      _ = try await writer.api.get(path, "DELETE")
    }
    if removed { close() }
  }

  /// The server takes the whole list, so every choice goes back, retired ones included.
  private func written(_ option: ChatValue, retiredAt: String? = nil) -> [String: Any] {
    var value: [String: Any] = ["id": option.id, "label": option["label"].text]
    let tone = option["tone"].text
    if !tone.isEmpty { value["tone"] = tone }
    let retired = retiredAt ?? option["retiredAt"].text
    value["retiredAt"] = retired.isEmpty ? NSNull() : retired
    return value
  }

  private func retire(_ id: String) async {
    let now = ISO8601DateFormatter().string(from: Date())
    let next = options.map { written($0, retiredAt: $0.id == id ? now : nil) }
    await patch(["options": next], failure: "fieldSettings.retireOptionError")
  }

  private func addChoice() async {
    let label = typedChoice
    let taken = options.contains {
      $0["retiredAt"].text.isEmpty && $0["label"].text.localizedCaseInsensitiveCompare(label) == .orderedSame
    }
    if taken {
      choiceError = projectsText("fieldSettings.duplicateOption", ["label": label, "name": field["name"].text])
      return
    }
    choiceError = nil
    // An id is what tickets hold, so it stays when the label changes and never repeats.
    let slug = label.lowercased().map { $0.isASCII && ($0.isLetter || $0.isNumber) ? String($0) : "-" }.joined()
    let id = String(slug.prefix(40)) + "-" + String(UUID().uuidString.lowercased().prefix(4))
    let next = options.map { written($0) } + [["id": id, "label": label, "retiredAt": NSNull()]]
    if await patch(["options": next], failure: "fieldSettings.addOptionError") { choice = "" }
  }
}
