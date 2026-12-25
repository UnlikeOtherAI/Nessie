import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// Layout, accent, pictures and small print of a signature.
struct SignatureAppearanceFields: View {
  let session: AdminSession
  @Binding var design: SignatureDesignDraft
  /// Adds an uploaded picture to the signature text itself.
  let onInlineImage: (String) -> Void
  let disabled: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      upload("inline", present: false) { onInlineImage($0) }
      if !disabled { layoutControl }
      NessieSection {
        NessieSwitchRow(
          adminText("emailSignatures.design.accent"),
          isOn: Binding(
            get: { design.accent != nil }, set: { design.accent = $0 ? "#285d9a" : nil })
        )
        .disabled(disabled)
        NessieSwitchRow(adminText("emailSignatures.design.divider"), isOn: $design.divider)
          .disabled(disabled)
      }
      if design.accent != nil {
        field(
          adminText("emailSignatures.design.accent"),
          text: Binding(get: { design.accent ?? "" }, set: { design.accent = $0 }))
      }
      logoControls
      bannerControls
      NessieFormField(adminText("emailSignatures.design.smallPrint")) {
        NessieTextArea("", text: $design.smallPrint, minLines: 2, maxLines: 6)
          .disabled(disabled)
      }
      .nessiePageMargin()
    }
  }

  private var layoutControl: some View {
    NessieSegmentedControl(
      adminText("emailSignatures.design.layout"), selection: $design.layout,
      options: [
        NessieOption("stacked", adminText("emailSignatures.design.stacked")),
        NessieOption("sideBySide", adminText("emailSignatures.design.sideBySide")),
      ]
    )
    .nessiePageMargin()
  }

  private func field(_ label: String, text: Binding<String>) -> some View {
    NessieFormField(label) {
      NessieTextField("", text: text)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .disabled(disabled)
    }
    .nessiePageMargin()
  }

  private func pictureName(_ kind: String) -> String {
    switch kind {
    case "logo": return adminText("emailSignatures.design.logo")
    case "banner": return adminText("emailSignatures.design.banner")
    default: return adminText("common.attachmentImage.image")
    }
  }

  private func upload(_ kind: String, present: Bool, done: @escaping (String) -> Void) -> some View {
    let values = ["picture": pictureName(kind)]
    return SignaturePictureUpload(
      session: session,
      title: present
        ? adminText("emailSignatures.design.replacePicture", values)
        : adminText("emailSignatures.design.uploadPicture", values),
      disabled: disabled, onUploaded: done)
  }

  @ViewBuilder private var logoControls: some View {
    upload("logo", present: design.logo != nil) { id in
      var next = design.logo ?? SignaturePicture(attachmentID: id)
      next.attachmentID = id
      design.logo = next
    }
    if design.logo != nil {
      AppsAction(
        title: adminText(
          "emailSignatures.design.removePicture", ["picture": pictureName("logo")]),
        disabled: disabled
      ) { design.logo = nil }
      field(
        adminText("emailSignatures.design.logoWidth"),
        text: Binding(get: { design.logo?.width ?? "" }, set: { design.logo?.width = $0 }))
      field(
        adminText("emailSignatures.design.logoLink"),
        text: Binding(get: { design.logo?.link ?? "" }, set: { design.logo?.link = $0 }))
    }
  }

  @ViewBuilder private var bannerControls: some View {
    upload("banner", present: design.banner != nil) { id in
      var next = design.banner ?? SignaturePicture(attachmentID: id)
      next.attachmentID = id
      design.banner = next
    }
    if design.banner != nil {
      AppsAction(
        title: adminText(
          "emailSignatures.design.removePicture", ["picture": pictureName("banner")]),
        disabled: disabled
      ) { design.banner = nil }
      field(
        adminText("emailSignatures.design.bannerLink"),
        text: Binding(get: { design.banner?.link ?? "" }, set: { design.banner?.link = $0 }))
      field(
        adminText("emailSignatures.design.bannerDescription"),
        text: Binding(
          get: { design.banner?.description ?? "" }, set: { design.banner?.description = $0 }))
    }
  }
}

/// Picking one picture and uploading it privately, at most 500 KB.
private struct SignaturePictureUpload: View {
  let session: AdminSession
  let title: String
  let disabled: Bool
  let onUploaded: (String) -> Void

  @State private var picking = false
  @State private var uploading = false
  @State private var failed = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      AppsAction(
        title: uploading ? adminText("emailSignatures.design.uploading") : title,
        disabled: disabled || uploading
      ) { picking = true }
      if failed {
        AppsFailure(
          message: adminText("emailSignatures.design.uploadError") + " "
            + adminText("emailSignatures.design.pictureTooLarge", ["max": "500"]))
      }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.png, .jpeg, .webP, .gif]) { result in
      guard let url = try? result.get() else {
        failed = true
        return
      }
      Task { await upload(url) }
    }
  }

  private func upload(_ url: URL) async {
    uploading = true
    failed = false
    defer { uploading = false }
    do {
      let data = try await AdminFilePicker.read(url, limit: 500_000)
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "image/png"
      let answer = try await session.api.upload(data, name: url.lastPathComponent, mime: mime)
      if answer.id.isEmpty {
        failed = true
      } else {
        onUploaded(answer.id)
      }
    } catch {
      failed = true
    }
  }
}
