import NessieUI
import SwiftUI

extension NewsletterStore {
  /// The email as the design system's canvas draws it. `sent` is what it went out with, which it keeps showing.
  func page(_ document: ChatValue, hasLogo: Bool, sent: ChatValue) throws -> NessieEmailPage {
    let isSent = sent != .null
    let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
    let input: [String: Any] = [
      "hasLogo": isSent ? !sent["logoUrl"].text.isEmpty : hasLogo,
      "language": isSent ? sent["language"].text : newsletterText("native.languageCode"),
      "postalAddress": isSent ? sent["postalAddress"].text : records["settings"]?["postalAddress"].text ?? "",
      "teamName": isSent ? sent["teamName"].text : team
    ]
    guard let page = try ClientsOfflineRenderer.call("emailCanvas", [document.newsletterJSON, input]).toObject() else {
      throw ChatFailure(message: newsletterText("native.failed"))
    }
    return try JSONDecoder().decode(NessieEmailPage.self, from: JSONSerialization.data(withJSONObject: page))
  }
}

/// A newsletter's email drawn by the canvas, its pictures coming in as they are read.
struct NewsletterCanvas: View {
  private struct Wanted: Equatable {
    var grant: ClientsGrant
    var sources: [String]
    var listed: Int
  }

  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var store: NewsletterStore
  let document: ChatValue
  let width: NessieEmailWidth
  var sent: ChatValue = .null
  var editor: NessieEmailEditor?
  @State private var page: NessieEmailPage?
  @State private var pictures: [String: UIImage] = [:]
  @State private var hasLogo = true
  @State private var isBroken = false

  var body: some View {
    Group {
      if let page {
        NessieEmailCanvas(page, width: width, pictures: pictures, editor: editor)
      } else if isBroken {
        Text(newsletterText("native.failed")).foregroundStyle(.red).padding()
      } else {
        LoadStandIn()
      }
    }
    .nessieAppearance(palette)
    .onChange(of: document, initial: true) { draw() }
    .onChange(of: sent) { draw() }
    .onChange(of: hasLogo) { draw() }
    .task(id: Wanted(
      grant: ClientsGrant(store.api), sources: page?.sources ?? [], listed: store.records["pictures"]?.items.count ?? 0
    )) {
      let missing = (page?.sources ?? []).filter { pictures[$0] == nil }
      await store.pictures.read(missing, size: .full, sent: sent) { source, image in
        if let image { pictures[source] = image } else if source == "logo" { hasLogo = false }
      }
    }
  }

  private func draw() {
    guard document != .null else { return }
    do {
      page = try store.page(document, hasLogo: hasLogo && !store.pictures.hasNoLogo, sent: sent)
    } catch {
      isBroken = true
    }
  }
}

/// The email as its reader gets it: who it is from, its subject, and itself at a phone's or a desktop's width.
struct NewsletterPreview: View {
  @Environment(\.horizontalSizeClass) private var sizeClass
  @ObservedObject var store: NewsletterStore
  let document: ChatValue
  let subject: String
  let introduction: String
  var sent: ChatValue = .null
  @State private var width: NessieEmailWidth?

  var body: some View {
    let shown = width ?? (sizeClass == .regular ? .wide : .phone)
    ScrollView {
      VStack(alignment: .leading) {
        NewsletterWidthPicker(width: shown) { width = $0 }
        LabeledContent(newsletterText("preview.from"),
          value: store.item["fromName"].text + " " + store.item["sender"]["address"].text)
        Text(subject).font(.headline)
        if !introduction.isEmpty { Text(introduction).font(.subheadline) }
      }
      .padding(.horizontal)
      NewsletterCanvas(store: store, document: document, width: shown, sent: sent)
    }
  }
}

struct NewsletterWidthPicker: View {
  let width: NessieEmailWidth
  let select: (NessieEmailWidth) -> Void

  var body: some View {
    Picker(newsletterText("preview.widthLabel"), selection: Binding(get: { width }, set: select)) {
      Text(newsletterText("preview.width.phone")).tag(NessieEmailWidth.phone)
      Text(newsletterText("preview.width.desktop")).tag(NessieEmailWidth.wide)
    }
    .pickerStyle(.segmented)
  }
}

/// An email drawn small. It is read and drawn when it first comes into view, and once.
struct NewsletterThumbnail: View {
  static let size = CGSize(width: 150, height: 188)

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.displayScale) private var displayScale
  let store: NewsletterStore
  /// Names this email as it is now: another version of it has another name.
  let name: String
  var size = Self.size
  let email: @MainActor () async throws -> (document: ChatValue, sent: ChatValue)
  @State private var page: NessieEmailPage?
  @State private var pictures: [String: UIImage] = [:]
  /// Drawn without a picture that could not be read: kept apart, so it is drawn again the next time.
  @State private var isIncomplete = false

  private var key: String { store.api.teamID + "|" + newsletterText("native.languageCode") + "|" + name }

  var body: some View {
    NessieEmailThumbnail(page, key: isIncomplete ? key + "|incomplete" : key, size: size, pictures: pictures)
      .nessieAppearance(palette)
      .task(id: key) { await draw() }
  }

  private func draw() async {
    page = nil
    isIncomplete = false
    guard !NessieEmailThumbnail.isKept(key, size: size, displayScale: displayScale) else { return }
    do {
      let email = try await self.email()
      let drawing = try store.page(email.document, hasLogo: !store.pictures.hasNoLogo, sent: email.sent)
      var found: [String: UIImage] = [:]
      var missing: [String] = []
      await store.pictures.read(drawing.sources, size: .small, sent: email.sent) { source, image in
        if let image { found[source] = image } else { missing.append(source) }
      }
      let next = missing.contains("logo") ? try store.page(email.document, hasLogo: false, sent: email.sent) : drawing
      guard !Task.isCancelled else { return }
      pictures = found
      isIncomplete = !missing.isEmpty && missing != ["logo"]
      page = next
    } catch {
      // An empty card says no more than the row beside it does; opening the email says what is wrong.
    }
  }
}
