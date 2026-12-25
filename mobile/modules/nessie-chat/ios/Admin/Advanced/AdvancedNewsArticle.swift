import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// One article of News. An existing one saves as it changes; a new one is made when the person asks.
struct AdvancedNewsArticle: View {
  private static let path = AdvancedAnnouncementsScreen.path + "/news"
  private static let types: [UTType] = [.png, .jpeg, .webP, .gif]

  let session: AdminSession
  let article: ChatValue?
  let changed: () -> Void
  /// Whether what closed was published. A deleted article is not.
  let finish: (Bool) -> Void
  @StateObject private var actions = AdvancedActions()
  @StateObject private var autosave = AdvancedAutosave()
  @State private var title: String
  @State private var text: String
  @State private var image: String
  @State private var video: String
  @State private var published: Bool
  @State private var tried = false
  @State private var file: URL?
  @State private var fileError: String?
  /// The draft a refused picture belongs to, so trying again never makes a second article.
  @State private var made: String?
  @State private var deleting = false

  init(
    session: AdminSession, article: ChatValue? = nil, changed: @escaping () -> Void,
    finish: @escaping (Bool) -> Void
  ) {
    self.session = session
    self.article = article
    self.changed = changed
    self.finish = finish
    _title = State(initialValue: article?["title"].text ?? "")
    _text = State(initialValue: article?["body"].text ?? "")
    _image = State(initialValue: article?["imageUrl"].text ?? "")
    _video = State(initialValue: article?["youtubeUrl"].text ?? "")
    _published = State(initialValue: article?["publishedAt"].text.isEmpty == false)
  }

  private var busy: Bool { actions.busy != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      fields.disabled(busy)
      AdvancedOutcome(actions: actions)
      if article == nil {
        AdvancedButton(
          busy ? adminText("announcements.creating") : adminText("announcements.createArticle"),
          variant: .primary, loading: busy, disabled: fileError != nil, action: create)
      } else {
        AdvancedSaveLine(autosave: autosave)
        if actions.error != nil, let file {
          AdvancedButton(adminText("common.retry"), loading: busy) { attach(file) }
        }
        AdvancedButton(
          adminText("announcements.delete"), destructive: true, loading: actions.busy == "delete", disabled: busy
        ) { deleting = true }
      }
    }
    .onDisappear { autosave.flush() }
    .nessieConfirm(
      adminText("announcements.deleteTitle"), isPresented: $deleting,
      message: adminText("announcements.deleteBody"), confirmTitle: adminText("announcements.deleteConfirm"),
      cancelTitle: adminText("common.cancel"), onConfirm: remove)
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("announcements.header"), text: typed($title, most: 180), required: true,
        error: tried && title.advancedTrimmed.isEmpty ? adminText("common.required") : nil)
      AdvancedLongInput(
        label: adminText("announcements.text"), text: typed($text), help: adminText("announcements.textHelp"),
        lines: 6, most: 20)
      AdvancedInput(
        label: adminText("announcements.imageUrl"), text: typed($image),
        help: adminText("announcements.imageUrlHelp"), code: true)
      AdvancedFilePick(
        label: adminText("announcements.imageFile"), types: Self.types, file: file,
        help: adminText("announcements.imageHelp"), error: fileError, picked: pick)
      AdvancedInput(
        label: adminText("announcements.youtube"), text: typed($video),
        help: adminText("announcements.youtubeHelp"), code: true)
      NessieSection {
        NessieSwitchRow(
          adminText("announcements.published"),
          isOn: Binding(get: { published }, set: {
            published = $0
            save(now: true)
          }))
      }
    }
  }

  private func typed(_ value: Binding<String>, most: Int = 100_000) -> Binding<String> {
    Binding(get: { value.wrappedValue }, set: { next in
      let kept = String(next.prefix(most))
      guard kept != value.wrappedValue else { return }
      value.wrappedValue = kept
      tried = true
      save(now: false)
    })
  }

  private func input(published: Bool) -> [String: Any] {
    [
      "title": title, "body": text, "imageUrl": advancedOrNull(image.advancedFilled),
      "youtubeUrl": advancedOrNull(video.advancedFilled), "published": published
    ]
  }

  private func save(now: Bool) {
    guard let article else { return }
    guard !title.advancedTrimmed.isEmpty else { return autosave.forget() }
    let body = input(published: published)
    autosave.save(
      now: now, refused: { _ in autosave.refusal = adminText("announcements.articleSaveFailed") },
      work: {
        try await session.put(Self.path + "/" + advancedSegment(article.id), body)
        changed()
      })
  }

  private func pick(_ url: URL?) {
    guard let url else {
      fileError = adminText("announcements.imageTooLarge")
      return
    }
    file = url
    fileError = nil
    if article != nil { attach(url) }
  }

  /// Puts the picture on an article that exists and answers with its address.
  private func upload(_ url: URL, to id: String) async throws -> String {
    guard let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType,
          ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(mime),
          let data = try? await AdminFilePicker.read(url, limit: 5 * 1_024 * 1_024) else {
      fileError = adminText("announcements.imageTooLarge")
      file = nil
      throw CocoaError(.fileReadTooLarge)
    }
    let answer = try await session.api.upload(
      data, name: url.lastPathComponent, mime: mime, path: Self.path + "/" + advancedSegment(id) + "/image")
    guard let address = answer["imageUrl"].text.advancedFilled else { throw CocoaError(.fileReadCorruptFile) }
    return address
  }

  private func attach(_ url: URL) {
    guard let article else { return }
    // What was typed last goes first, so the picture is never written over by an older address.
    autosave.flush()
    actions.run("image", recover: refusal) {
      while autosave.state == .saving { try await Task.sleep(for: .milliseconds(100)) }
      image = try await upload(url, to: article.id)
      file = nil
      changed()
    }
  }

  private func create() {
    tried = true
    guard !title.advancedTrimmed.isEmpty else { return }
    actions.run("create", recover: refusal) {
      let first = input(published: file == nil && published)
      let saved: ChatValue
      if let made {
        saved = try await session.put(Self.path + "/" + advancedSegment(made), first)
      } else {
        saved = try await session.post(Self.path, first)
      }
      if let file {
        made = saved.id
        changed()
        image = try await upload(file, to: saved.id)
        self.file = nil
        if published {
          try await session.put(Self.path + "/" + advancedSegment(saved.id), input(published: true))
        }
      }
      finish(published)
    }
  }

  /// A picture that is too large is said beside the picture, not twice.
  private func refusal(_ error: Error) -> String? {
    fileError == nil ? adminText("announcements.articleSaveFailed") : ""
  }

  private func remove() {
    guard let article else { return }
    autosave.forget()
    actions.run("delete", saying: adminText("announcements.articleDeleteFailed"), exactly: true) {
      try await session.delete(Self.path + "/" + advancedSegment(article.id))
      finish(false)
    }
  }
}
