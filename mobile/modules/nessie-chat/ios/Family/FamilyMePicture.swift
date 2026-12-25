import NessieUI
import PhotosUI
import SwiftUI
import UIKit

/// The person's own picture as the family sees it, and the ways to change it: one of the family's
/// portraits or a photo. Both are saved through the one profile-picture path.
struct FamilyMePicture: View {
  let api: ChatAPI
  let account: ChatValue
  /// The colour they chose; empty when they chose none.
  let colour: String
  let changed: () -> Void

  @State private var chosen: String?
  /// The picture just saved, drawn at once: its address may stay the same.
  @State private var saved: UIImage?
  @State private var photo: PhotosPickerItem?
  @State private var picking = false
  @State private var cropping: PhotoToCrop?
  @State private var saving = false
  @State private var failed = false

  private var user: ChatValue { account["user"] }

  private var picture: String {
    ChatAvatarSpec.person(
      id: api.userID, uoaSub: user["uoaSub"].text,
      attachment: user["avatarAttachmentId"].text, remote: user["avatarUrl"].text) ?? ""
  }

  var body: some View {
    NessieSection {
      VStack(spacing: NessieSpace.s8) {
        ChatAvatar(
          name: user["displayName"].text, photo: picture, size: 96, background: .secondary.opacity(0.15),
          image: saved
        )
        .environment(\.chatAPI, api)
        HStack(spacing: NessieSpace.s8) {
          if !colour.isEmpty { FamilyColourDots(colours: [colour]) }
          Text(user["displayName"].text).nessieText(.title, .ink)
        }
        Text(familyHomeText("me.picture.seenByFamily")).nessieText(.footnote, .inkMuted)
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, NessieSpace.s12)
    }
    NessieSection(familyHomeText("me.picture.title")) {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 64), spacing: NessieSpace.s12)], spacing: NessieSpace.s12) {
        ForEach(Array(FamilyArt.avatars.enumerated()), id: \.element) { index, name in
          portrait(name, number: index + 1)
        }
      }
      .padding(NessieSpace.s12)
      NessieButton(
        familyHomeText("me.picture.photo"), icon: .camera, variant: .secondary, fullWidth: true,
        isLoading: saving
      ) { picking = true }
      .disabled(saving)
      .nessiePageMargin()
      if saving { Text(familyHomeText("me.picture.saving")).nessieText(.footnote, .inkMuted).nessiePageMargin() }
      if failed { FamilyRefusalLine(text: familyHomeText("me.picture.saveFailed")) }
    }
    .photosPicker(isPresented: $picking, selection: $photo, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: photo) { _, selected in
      guard let selected else { return }
      photo = nil
      Task { await open(selected) }
    }
    .sheet(item: $cropping) { chosenPhoto in
      PhotoCropSheet(
        photo: chosenPhoto.photo, name: user["displayName"].text, words: .familyPicture, saving: saving,
        problem: failed ? familyHomeText("me.picture.saveFailed") : nil,
        onClose: { cropping = nil },
        use: { png in
          Task {
            guard await save(png) else { return }
            chosen = nil
            cropping = nil
          }
        })
    }
  }

  private func portrait(_ name: String, number: Int) -> some View {
    Button {
      chosen = name
      Task { await save(FamilyArt.image(name)?.pngData()) }
    } label: {
      if let image = FamilyArt.image(name) {
        Image(uiImage: image).resizable().aspectRatio(1, contentMode: .fit)
          .clipShape(RoundedRectangle(cornerRadius: NessieRadius.lg))
          .overlay {
            if chosen == name {
              RoundedRectangle(cornerRadius: NessieRadius.lg).stroke(Color.accentColor, lineWidth: 3)
            }
          }
      }
    }
    .buttonStyle(.plain)
    .disabled(saving)
    .accessibilityLabel(familyHomeText("me.picture.portrait", ["number": String(number)]))
    .accessibilityAddTraits(chosen == name ? .isSelected : [])
  }

  /// The photo to frame before it is saved, as the web's picture card asks.
  @MainActor private func open(_ item: PhotosPickerItem) async {
    failed = false
    guard let bytes = try? await item.loadTransferable(type: Data.self), let image = AdminCrop.photo(bytes) else {
      failed = true
      return
    }
    cropping = PhotoToCrop(photo: image)
  }

  /// Whether the picture was saved.
  @discardableResult
  @MainActor private func save(_ png: Data?) async -> Bool {
    guard !saving else { return false }
    guard let png else {
      failed = true
      return false
    }
    saving = true
    failed = false
    defer { saving = false }
    do {
      if account["auth"]["providerType"].text == "uoa" {
        _ = try await api.upload(
          png, name: "avatar.png", mime: "image/png", path: "/api/auth/me/avatar/uoa", method: "PUT")
      } else {
        let file = try await api.upload(png, name: "avatar.png", mime: "image/png")
        try await api.get("/api/auth/me/avatar", "PATCH", ["avatarAttachmentId": file.id])
      }
      guard api.isActive else { return false }
      saved = UIImage(data: png)
      changed()
      return true
    } catch {
      guard api.isActive else { return false }
      chosen = nil
      failed = true
      return false
    }
  }
}

extension PhotoCropWords {
  fileprivate static var familyPicture: PhotoCropWords {
    PhotoCropWords(
      title: familyHomeText("me.picture.cropTitle"), description: familyHomeText("me.picture.cropDescription"),
      use: familyHomeText("me.picture.usePhoto"), zoom: familyHomeText("me.crop.zoom"),
      horizontal: familyHomeText("me.crop.horizontal"), vertical: familyHomeText("me.crop.vertical"))
  }
}
