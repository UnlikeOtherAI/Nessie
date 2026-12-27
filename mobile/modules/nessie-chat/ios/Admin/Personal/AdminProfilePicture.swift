import NessieUI
import SwiftUI
import UniformTypeIdentifiers

private let adminAvatarLimit = 5_000_000

/// Where the person's own picture is served from, when they have one.
func adminPersonalPortraitPath(_ session: AdminSession) -> String? {
  if session.viewer.isUOA { return "/api/v1/identity/users/" + adminSegment(session.viewer.userID) + "/avatar" }
  let attachment = session.viewer.raw["user"]["avatarAttachmentId"].text
  return attachment.isEmpty ? nil : "/api/attachments/" + adminSegment(attachment)
}

/// The signed-in person's picture, or nil while there is none to draw.
func adminPersonalPortrait(_ session: AdminSession) async -> UIImage? {
  guard let path = adminPersonalPortraitPath(session) else { return nil }
  let file = FileManager.default.temporaryDirectory.appendingPathComponent("portrait-" + UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: file) }
  do {
    try await session.api.download(path, to: file)
    return ChatAvatarImages.downsample(url: file, maxPixelSize: 1_024)
  } catch {
    return nil
  }
}

/// Choose, crop and save the person's photo, or remove it. Where it is stored depends on who owns the
/// profile: UnlikeOtherAuthenticator accounts relay it there, other deployments keep the upload here.
struct AdminProfilePicture: View {
  let session: AdminSession
  let portrait: UIImage?
  let onChanged: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var choosing = false
  @State var photo: UIImage?
  @State var zoom = 100
  @State var horizontal = 50
  @State var vertical = 50
  @State var removing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: hint)
      preview
      if let photo { cropControls(photo) }
      NessieButtonRow {
        NessieButton(
          // UnlikeOtherAI may be showing an image nobody uploaded.
          session.viewer.isUOA || portrait == nil
            ? adminText("settings.avatar.uploadPhoto") : adminText("settings.avatar.replacePhoto"),
          icon: .camera, isLoading: runner.isBusy
        ) { choosing = true }
        if portrait != nil && photo == nil {
          NessieButton(adminText("settings.avatar.remove"), destructive: true) { removing = true }
        }
      }
      .nessiePageMargin()
      AdminPersonalHint(text: adminText("settings.avatar.fileHint"))
      AdminPersonalProblem(message: runner.error)
    }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.png, .jpeg, .webP]) { result in
      if case .success(let url) = result { choose(url) }
    }
    .nessieConfirm(
      adminText("settings.avatar.removeConfirmationTitle"), isPresented: $removing,
      message: adminText("settings.avatar.removeConfirmation", ["title": adminText("settings.avatar.title")]),
      confirmTitle: adminText("settings.avatar.remove"), cancelTitle: adminText("settings.common.cancel")
    ) { remove() }
  }

  private var hint: String {
    session.viewer.isUOA ? adminText("settings.avatar.uoaHint") : adminText("settings.avatar.customHint")
  }

  private var preview: some View {
    HStack {
      NessieAvatar(
        name: session.viewer.displayName, image: shownImage.map { Image(uiImage: $0) }, size: .xxl,
        shape: .tile)
    }
    .frame(maxWidth: .infinity)
  }

  private var crop: AdminCrop {
    AdminCrop(zoom: Double(zoom) / 100, x: Double(horizontal) / 100, y: Double(vertical) / 100)
  }

  private var shownImage: UIImage? {
    if let photo { return crop.applied(to: photo) }
    return portrait
  }

  private func cropControls(_ photo: UIImage) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalHint(text: adminText("settings.avatar.cropperDescription"))
      choice(adminText("common.crop.zoom"), $zoom, stride(from: 100, through: 300, by: 10).map { $0 })
      if zoom > 100 || photo.size.width > photo.size.height {
        choice(adminText("settings.avatar.horizontal"), $horizontal, stride(from: 0, through: 100, by: 5).map { $0 })
      }
      if zoom > 100 || photo.size.height > photo.size.width {
        choice(adminText("settings.avatar.vertical"), $vertical, stride(from: 0, through: 100, by: 5).map { $0 })
      }
      NessieButtonRow {
        NessieButton(adminText("settings.avatar.savePhoto"), variant: .primary, isLoading: runner.isBusy) {
          save()
        }
        NessieButton(adminText("settings.common.cancel")) { self.photo = nil }
      }
      .nessiePageMargin()
    }
  }

  private func choice(_ label: String, _ value: Binding<Int>, _ values: [Int]) -> some View {
    NessieFormField(label) {
      NessieSelect(label, selection: value, options: values.map { NessieOption($0, String($0) + "%") })
    }
    .nessiePageMargin()
  }

  private func choose(_ url: URL) {
    runner.run("open", failure: adminText("settings.avatar.saveFailed"), reload: false) {
      let data = try await AdminFilePicker.read(url, limit: adminAvatarLimit)
      guard let chosen = AdminCrop.photo(data) else { throw URLError(.cannotDecodeContentData) }
      zoom = 100
      horizontal = 50
      vertical = 50
      photo = chosen
    }
  }

  private func save() {
    guard let photo, let data = crop.applied(to: photo).pngData() else { return }
    runner.run("save", failure: adminText("settings.avatar.saveFailed")) {
      if session.viewer.isUOA {
        _ = try await session.api.upload(
          data, name: "avatar.png", mime: "image/png", path: "/api/auth/me/avatar/uoa", method: "PUT")
      } else {
        let stored = try await session.api.upload(data, name: "avatar.png", mime: "image/png")
        try await session.patch("/api/auth/me/avatar", ["avatarAttachmentId": stored.id])
      }
      session.pictureReplaced()
      self.photo = nil
      onChanged()
    }
  }

  private func remove() {
    runner.run("remove", failure: adminText("settings.avatar.removeFailed")) {
      if session.viewer.isUOA {
        try await session.delete("/api/auth/me/avatar/uoa")
      } else {
        try await session.patch("/api/auth/me/avatar", ["avatarAttachmentId": NSNull()])
      }
      session.pictureReplaced()
      onChanged()
    }
  }
}
