import NessieFamilyUI
import NessieUI
import PhotosUI
import SwiftUI

/// A person's own profile picture, for the discs that show one.
enum FamilyPictures {
  /// Nil when they have none, which is drawn as their letter.
  static func image(_ api: ChatAPI, user: String) async -> UIImage? {
    guard !user.isEmpty,
      let bytes = try? await api.bytes("/api/v1/identity/users/" + ClientsLink.segment(user) + "/avatar"),
      api.isActive, !Task.isCancelled
    else { return nil }
    return UIImage(data: bytes)
  }

  static func read(_ api: ChatAPI, user: String) async -> Image? {
    await image(api, user: user).map(Image.init(uiImage:))
  }
}

/// The person's picture: the one everyone in the family sees, and the family's portraits to pick
/// another from, or a photo. A portrait is saved as the person's ordinary profile picture; there
/// is no second kind of avatar (`admin/src/family/me/portraits.ts`). A child finds the choices open;
/// a grown-up opens them when they want another picture.
struct FamilyMePicture: View {
  let api: ChatAPI
  let userID: String
  let name: String
  let colour: FamPersonColour
  /// Told once a new picture is saved, so the rest of the app draws it too.
  let changed: () -> Void

  @State private var picture: UIImage?
  @State private var saving = false
  @State private var failed = false
  @State private var photo: PhotosPickerItem?
  @State private var cropping: PhotoToCrop?
  @State private var choosing = false

  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view

  private var isGrownUp: Bool { view == .grownUp }

  private var columns: [GridItem] {
    [GridItem(.adaptive(minimum: 72, maximum: 96), spacing: FamSpace.inner)]
  }

  private func tile<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: FamRadius.field, style: .continuous)
    return palette.surface
      .aspectRatio(1, contentMode: .fit)
      .overlay { content() }
      .clipShape(shape)
      .overlay { shape.strokeBorder(palette.line, lineWidth: 1) }
      .contentShape(shape)
  }

  var body: some View {
    HStack(spacing: FamSpace.page) {
      FamDisc(
        FamPerson(id: userID, name: name, colour: colour, picture: picture.map(Image.init(uiImage:))), size: .hero)
      VStack(alignment: .leading, spacing: FamSpace.hair) {
        Text(name).famText(.lead, \.ink)
        Text(familyText(saving ? "me.picture.saving" : "me.picture.seenByFamily")).famText(.note, \.inkMuted)
        if isGrownUp {
          FamLink(familyText("me.picture.title")) { choosing.toggle() }.padding(.top, FamSpace.hair)
        }
      }
    }
    .nessiePageMargin()
    .task(id: userID) { await read() }
    if choosing || !isGrownUp { choices }
  }

  private var choices: some View {
    FamSection(isGrownUp ? nil : familyText("me.picture.title")) {
      LazyVGrid(columns: columns, alignment: .leading, spacing: FamSpace.inner) {
        ForEach(Array(FamilyArt.avatars.enumerated()), id: \.element) { index, portrait in
          Button {
            Task { await save(FamilyArt.image(portrait)?.pngData()) }
          } label: {
            tile {
              if let image = FamilyArt.image(portrait) { Image(uiImage: image).resizable().scaledToFill() }
            }
          }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(familyText("me.picture.portrait", ["number": String(index + 1)]))
        }
        PhotosPicker(selection: $photo, matching: .images) {
          tile { NessieIcon(.camera, size: .lg).foregroundStyle(palette.ink) }
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(familyText("me.picture.photo"))
      }
      .disabled(saving)
      if failed { FamilyRefusal(familyText("me.picture.saveFailed")) }
    }
    .nessiePageMargin()
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.me.pictures")
    .onChange(of: photo) { _, picked in
      guard let picked else { return }
      photo = nil
      Task { await open(picked) }
    }
    .sheet(item: $cropping) { chosen in
      PhotoCropSheet(
        photo: chosen.photo, name: name, words: .familyPicture, saving: saving,
        problem: failed ? familyText("me.picture.saveFailed") : nil, onClose: { cropping = nil },
        use: { png in Task { if await save(png) { cropping = nil } } })
    }
  }

  @MainActor private func read() async {
    if let own = await FamilyPictures.image(api, user: userID) { picture = own }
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

  /// Every profile picture is a square PNG. Says whether it was saved.
  @discardableResult
  @MainActor private func save(_ png: Data?) async -> Bool {
    guard !saving else { return false }
    failed = false
    guard let png else {
      failed = true
      return false
    }
    saving = true
    defer { saving = false }
    do {
      _ = try await api.upload(
        png, name: "avatar.png", mime: "image/png", path: "/api/auth/me/avatar/uoa", method: "PUT")
      guard api.isActive else { return false }
      picture = UIImage(data: png)
      choosing = false
      changed()
      return true
    } catch {
      guard api.isActive else { return false }
      failed = true
      return false
    }
  }
}

extension PhotoCropWords {
  fileprivate static var familyPicture: PhotoCropWords {
    PhotoCropWords(
      title: familyText("me.picture.cropTitle"), description: familyText("me.picture.cropDescription"),
      use: familyText("me.picture.usePhoto"), zoom: familyText("me.crop.zoom"),
      horizontal: familyText("me.crop.horizontal"), vertical: familyText("me.crop.vertical"))
  }
}

/// Which chapters of the family's help a person is shown, and where each one opens
/// (`admin/src/family/help/chapters.ts`).
enum FamilyHelp {
  struct Chapter: Identifiable {
    /// The heading on the website's help page.
    let id: String
    /// The chapter's words in the app.
    let key: String
    /// Listed only to a person who has this section in reach.
    var section: FamilyTab?
    /// Written for the grown-ups of a family.
    var grownUps = false
  }

  static let chapters = [
    Chapter(id: "starting", key: "starting", section: .parents),
    Chapter(id: "who-is-in-a-family", key: "who"),
    Chapter(id: "what-parents-can-see", key: "parents"),
    Chapter(id: "about-helpers", key: "helpers", section: .helpers),
    Chapter(id: "home", key: "home"),
    Chapter(id: "chat", key: "chat"),
    Chapter(id: "lists", key: "lists", section: .lists),
    Chapter(id: "calendar", key: "calendar", section: .calendar),
    Chapter(id: "notes", key: "notes", section: .notes),
    Chapter(id: "the-safe", key: "safe", section: .safe),
    Chapter(id: "keeping-children-safe", key: "safety", grownUps: true),
    Chapter(id: "me", key: "me"),
    Chapter(id: "plans", key: "plans", section: .parents)
  ]

  static func shown(to viewer: FamilyViewer, menu: FamilyMenu) -> [Chapter] {
    chapters.filter { chapter in
      (!chapter.grownUps || !viewer.supervised) && (chapter.section.map(menu.holds) ?? true)
    }
  }

  /// The website serves each language at its own address.
  static func page(_ chapter: Chapter, language: String) -> URL? {
    let page = language.lowercased().hasPrefix("cs") ? "/cs/napoveda" : "/help"
    return URL(string: "https://family.nessie.works" + page + "#" + chapter.id)
  }
}
