import NessieUI
import SwiftUI

/// The merge fields a signature can carry. Name and address fill themselves; every other field is a
/// question each person answers once, and removing one deletes everyone's answer, so it asks first.
struct SignatureFieldsBlock: View {
  let session: AdminSession
  let fields: [ChatValue]
  let onChanged: () -> Void

  @State private var drafts: [String: String] = [:]
  @State private var label = ""
  @State private var removing: ChatValue?
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      builtins
      ForEach(fields, id: \.id) { field in
        row(field)
      }
      addition
      AppsFailure(message: write.failure)
    }
    .nessieConfirm(
      adminText("emailSignatures.fields.removeTitle", ["label": removing?["label"].text ?? ""]),
      isPresented: asking,
      message: adminText("emailSignatures.fields.removeBody", ["key": Self.token(removing?["key"].text ?? "")]),
      confirmTitle: adminText("emailSignatures.fields.removeConfirm"),
      cancelTitle: adminText("emailSignatures.fields.removeCancel")
    ) { remove() }
  }

  private var asking: Binding<Bool> {
    Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })
  }

  private var builtins: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("emailSignatures.fields.title"))
      AppsProse(text: adminText("emailSignatures.fields.description"))
      NessieSection {
        NessieListRow(
          adminText("emailSignatures.fields.builtin.fullName"),
          subtitle: adminText("emailSignatures.fields.builtin.description"), meta: "{FULL_NAME}")
        NessieListRow(
          adminText("emailSignatures.fields.builtin.email"),
          subtitle: adminText("emailSignatures.fields.builtin.emailDescription"), meta: "{EMAIL}")
      }
    }
  }

  @ViewBuilder private func row(_ field: ChatValue) -> some View {
    let current = field["label"].text
    let draft = drafts[field.id] ?? current
    let name = adminText("emailSignatures.fields.renameLabel", ["label": current])
    NessieFormField(name, help: Self.token(field["key"].text)) {
      NessieTextField("", text: Binding(get: { draft }, set: { drafts[field.id] = String($0.prefix(120)) }))
        .disabled(write.busy)
    }
    .nessiePageMargin()
    if draft != current {
      AppsAction(
        title: adminText("common.save"),
        disabled: write.busy || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ) { rename(field) }
    }
    AppsAction(
      title: adminText("emailSignatures.fields.remove", ["label": current]), destructive: true,
      disabled: write.busy
    ) { removing = field }
  }

  @ViewBuilder private var addition: some View {
    let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let key = Self.key(from: label)
    let taken = fields.map { $0["key"].text } + ["FULL_NAME", "EMAIL"]
    let clash = !trimmed.isEmpty && taken.contains(key)
    let values = ["key": Self.token(key)]
    let preview = clash
      ? adminText("emailSignatures.fields.keyTaken", values)
      : adminText("emailSignatures.fields.addPreview", values)
    NessieFormField(
      adminText("emailSignatures.fields.addLabel"),
      help: trimmed.isEmpty ? adminText("emailSignatures.fields.addHint") : preview
    ) {
      NessieTextField(
        adminText("emailSignatures.fields.addPlaceholder"),
        text: Binding(get: { label }, set: { label = String($0.prefix(120)) })
      )
      .disabled(write.busy)
    }
    .nessiePageMargin()
    AppsAction(
      title: adminText("emailSignatures.fields.add"), disabled: clash || trimmed.isEmpty || write.busy
    ) { add(trimmed) }
  }

  private static func token(_ key: String) -> String { "{" + key + "}" }

  /// The `{KEY}` the server will derive from a label, shown while it is typed.
  private static func key(from label: String) -> String {
    let folded = String(String.UnicodeScalarView(
      label.decomposedStringWithCompatibilityMapping.unicodeScalars.filter {
        !(0x300...0x36F).contains($0.value)
      }
    )).uppercased()
    let words = folded.unicodeScalars
      .split { !(("A"..."Z").contains($0) || ("0"..."9").contains($0)) }
      .map { String(String.UnicodeScalarView($0)) }
    let joined = words.joined(separator: "_")
    guard let first = joined.unicodeScalars.first else { return "" }
    let keyed = ("A"..."Z").contains(first) ? joined : "F_" + joined
    return String(keyed.prefix(64))
  }

  private func add(_ name: String) {
    guard !name.isEmpty else { return }
    write.run(session, fallback: adminText("emailSignatures.fields.actionError")) {
      _ = try await session.post("/api/v1/comms/email-signature/fields", ["label": name])
      label = ""
      onChanged()
    }
  }

  private func rename(_ field: ChatValue) {
    let name = (drafts[field.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if name.isEmpty || name == field["label"].text {
      drafts[field.id] = nil
      return
    }
    write.run(session, fallback: adminText("emailSignatures.fields.actionError")) {
      _ = try await session.patch("/api/v1/comms/email-signature/fields/\(adminSegment(field.id))", ["label": name])
      drafts[field.id] = nil
      onChanged()
    }
  }

  private func remove() {
    guard let id = removing?.id else { return }
    removing = nil
    write.run(session, fallback: adminText("emailSignatures.fields.actionError")) {
      try await session.delete("/api/v1/comms/email-signature/fields/\(adminSegment(id))")
      onChanged()
    }
  }
}
