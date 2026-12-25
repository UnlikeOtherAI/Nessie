import NessieUI
import SwiftUI

/// One signature's text and design, saved as a whole.
struct CompanySignatureEditor: View {
  let session: AdminSession
  let overview: ChatValue
  /// The named signature being edited; nil for the company default or a new one.
  let template: ChatValue?
  /// `organization` or `team` for a named signature; nil for the company default.
  let scope: String?
  let canManage: Bool
  let onSaved: (String?) -> Void

  @State private var name = ""
  @State private var bodyMarkdown = ""
  @State private var design: SignatureDesignDraft?
  @State private var applyToAll = false
  @State private var changingDesign = false
  @State private var seeded = false
  @State private var problem: String?
  @StateObject private var write = AppsWrite()

  private var isDefault: Bool { scope == nil }
  private var stored: ChatValue {
    if let template { return template }
    return isDefault ? overview["template"] : .null
  }
  private var storedDesign: SignatureDesignDraft? { SignatureDesignDraft(stored["design"]) }

  private var shownDesign: SignatureDesignDraft? {
    if let design { return design }
    if stored["updatedAt"].appsMissing && !trimmedBody.isEmpty { return SignatureDesignDraft() }
    return nil
  }

  private var trimmedBody: String { bodyMarkdown.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var configured: Bool {
    let shown = shownDesign
    let small = shown?.smallPrint.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return !trimmedBody.isEmpty || shown?.hasPicture == true || !small.isEmpty
  }

  private var dirty: Bool {
    bodyMarkdown != stored["bodyMarkdown"].text || shownDesign != storedDesign
      || applyToAll != stored["applyToAll"].yes || trimmedName != (template?["name"].text ?? "")
  }

  private var disabled: Bool { !canManage || write.busy }

  private var canSave: Bool {
    dirty && !disabled && (isDefault || (!trimmedName.isEmpty && configured))
  }

  private var designBinding: Binding<SignatureDesignDraft> {
    Binding(get: { shownDesign ?? SignatureDesignDraft() }, set: { design = $0 })
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      header
      if !isDefault && canManage {
        NessieFormField(adminText("emailSignatures.library.name")) {
          NessieTextField("", text: $name)
            .disabled(disabled)
        }
        .nessiePageMargin()
      }
      if canManage && (!configured || changingDesign) { gallery }
      textEditor
      if canManage {
        AppsProse(text: adminText("emailSignatures.editor.hint"))
        SignatureAppearanceFields(
          session: session, design: designBinding,
          onInlineImage: { append("![](/api/attachments/\($0))") }, disabled: disabled)
      }
      if isDefault { coverage }
      preview
      AppsFailure(message: problem ?? write.failure)
      if canManage { actions }
    }
    .task {
      guard !seeded else { return }
      seed()
    }
  }

  private func seed() {
    name = template?["name"].text ?? ""
    bodyMarkdown = stored["bodyMarkdown"].text
    design = storedDesign
    applyToAll = stored["applyToAll"].yes
    seeded = true
  }

  @ViewBuilder private var header: some View {
    let title: String = {
      switch scope {
      case "team": return adminText("emailSignatures.library.team")
      case "organization": return adminText("emailSignatures.library.organization")
      default: return adminText("emailSignatures.panel.title")
      }
    }()
    NessieSectionHeader(title)
    if canManage && configured {
      AppsAction(title: adminText("emailSignatures.design.change"), disabled: disabled) {
        changingDesign.toggle()
      }
    }
  }

  private var gallery: some View {
    NessieSection(adminText("emailSignatures.design.start")) {
      ForEach(SignatureStart.allCases, id: \.self) { start in
        NessieListRow(start.name, action: disabled ? nil : { choose(start) })
      }
    }
  }

  private func choose(_ start: SignatureStart) {
    var next = shownDesign ?? SignatureDesignDraft()
    start.apply(to: &next)
    if !configured && trimmedBody.isEmpty { bodyMarkdown = start.sample }
    design = next
    changingDesign = false
  }

  private var tokens: [NessieOption<String>] {
    var options = [NessieOption("", adminText("emailSignatures.editor.insertField"))]
    options.append(NessieOption("FULL_NAME", adminText("emailSignatures.fields.builtin.fullName")))
    options.append(NessieOption("EMAIL", adminText("emailSignatures.fields.builtin.email")))
    options += overview["fields"].items.map { NessieOption($0["key"].text, $0["label"].text) }
    return options
  }

  @ViewBuilder private var textEditor: some View {
    NessieFormField(adminText("emailSignatures.editor.ariaLabel")) {
      NessieTextArea(
        adminText("emailSignatures.editor.placeholder"), text: $bodyMarkdown, minLines: 4, maxLines: 16
      )
      .disabled(disabled)
    }
    .nessiePageMargin()
    if canManage && !write.busy {
      let label = adminText("emailSignatures.editor.insertField")
      NessieFormField(label) {
        NessieSelect(
          label,
          selection: Binding(
            get: { "" },
            set: { key in
              if !key.isEmpty { append("{\(key)}") }
            }),
          options: tokens)
      }
      .nessiePageMargin()
    }
  }

  private func append(_ text: String) {
    let line = bodyMarkdown.isEmpty || bodyMarkdown.hasSuffix("\n") ? "" : "\n"
    let next = bodyMarkdown + line + text
    if next.count <= 20_000 { bodyMarkdown = next }
  }

  @ViewBuilder private var coverage: some View {
    NessieSection {
      NessieSwitchRow(adminText("emailSignatures.design.useOnEveryAddress"), isOn: $applyToAll)
        .disabled(disabled)
      let counts = overview["coverage"]
      if !counts.appsMissing {
        NessieListRow(
          adminText(
            "emailSignatures.design.coverage",
            [
              "signing": String(counts["signing"].count),
              "addresses": String(counts["addresses"].count),
            ]),
          accessory: .chevron
        ) {
          session.open("/admin/email-addresses")
        }
      }
    }
    if overview["coverage"].appsMissing && canManage {
      NessieNotice(adminText("emailSignatures.design.coverageUnavailable")).nessiePageMargin()
    }
  }

  @ViewBuilder private var preview: some View {
    NessieSectionHeader(adminText("emailSignatures.panel.previewTitle"))
    AppsProse(text: adminText("emailSignatures.panel.previewDescription"))
    if configured {
      SignaturePreviewBlock(
        text: SignatureContent.filled(
          bodyMarkdown,
          values: ["FULL_NAME": session.viewer.displayName, "EMAIL": session.viewer.email],
          fields: overview["fields"].items),
        smallPrint: shownDesign?.smallPrint ?? "")
    } else {
      AppsProse(text: adminText("emailSignatures.preview.empty"))
    }
  }

  @ViewBuilder private var actions: some View {
    AppsAction(
      title: write.busy
        ? adminText("emailSignatures.panel.saving") : adminText("emailSignatures.panel.save"),
      variant: .primary, disabled: !canSave, action: save)
    if dirty {
      AppsAction(title: adminText("emailSignatures.panel.discard"), disabled: disabled) {
        problem = nil
        seed()
      }
    }
  }

  private func save() {
    guard canSave else { return }
    problem = nil
    if let shown = shownDesign, !shown.valid {
      problem = adminText("emailSignatures.design.invalid")
      return
    }
    var content: [String: Any] = ["bodyMarkdown": bodyMarkdown, "design": NSNull()]
    if let shown = shownDesign { content["design"] = shown.json }
    write.run(session, fallback: adminText("emailSignatures.panel.saveError")) {
      let root = "/api/v1/comms/email-signature"
      if let scope {
        content["name"] = trimmedName
        let saved: ChatValue
        if let template {
          saved = try await session.put("\(root)/templates/\(adminSegment(template.id))", content)
        } else {
          saved = try await session.post("\(root)/templates", ["scope": scope, "template": content])
        }
        onSaved(saved.id.isEmpty ? nil : saved.id)
      } else {
        content["applyToAll"] = applyToAll
        try await session.put("\(root)/template", content)
        onSaved(nil)
      }
    }
  }
}
