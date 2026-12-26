import NessieUI
import SwiftUI

/// The designs are drawn in palettes that only have made-up names, so a scheme is told by its colours as words.
/// The hue decides the word; nothing about the design is read from its name.
func newsletterColourKey(_ hex: String) -> String? {
  let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
  guard digits.count == 6, let value = Int(digits, radix: 16) else { return nil }
  let red = Double(value >> 16) / 255, green = Double((value >> 8) & 255) / 255, blue = Double(value & 255) / 255
  let high = max(red, green, blue), low = min(red, green, blue), spread = high - low
  let light = (high + low) / 2
  let saturation = spread == 0 ? 0 : spread / (1 - abs(2 * light - 1))
  if light < 0.13 { return "black" }
  if light > 0.95 || (light > 0.88 && saturation < 0.45) { return "white" }
  if saturation < 0.14 { return "grey" }
  var hue = 0.0
  if high == red { hue = (green - blue) / spread }
  else if high == green { hue = (blue - red) / spread + 2 }
  else { hue = (red - green) / spread + 4 }
  hue *= 60
  if hue < 0 { hue += 360 }
  switch hue {
  case ..<15, 345...: return light > 0.75 ? "pink" : "red"
  case ..<42: return light < 0.35 ? "brown" : "orange"
  case ..<65: return light < 0.35 ? "brown" : "yellow"
  case ..<165: return "green"
  case ..<195: return "teal"
  case ..<255: return "blue"
  case ..<300: return "violet"
  default: return "pink"
  }
}

/// A scheme's button colour and page colour.
@MainActor func newsletterSchemeWords(design: String, palette: String, brand: ChatValue) -> String {
  let choice: [String:Any] = ["fonts":0, "palette":palette, "pictures":"each"]
  let arguments: [Any] = [design, choice, newsletterBrandInput(brand), newsletterText("native.languageCode")]
  guard let result = try? ClientsOfflineRenderer.value("design", arguments) else { return "" }
  let style = result["document"]["root"]["props"]
  var words: [String] = []
  for hex in [style["accentColor"].text, style["backgroundColor"].text] {
    guard let key = newsletterColourKey(hex) else { continue }
    let word = newsletterText("colourNames." + key)
    if !words.contains(word) { words.append(word) }
  }
  return words.joined(separator: ", ")
}

func newsletterBrandInput(_ brand: ChatValue) -> Any {
  brand == .null ? ["industry":NSNull(), "ownPictures":[String:Any](), "socialLinks":[Any]()] : brand.newsletterJSON
}

/// The design store: every design by name, shown with the pictures a person names, then tried and used.
struct NewsletterDesignStore: View {
  @ObservedObject var store: NewsletterStore
  let brand: ChatValue
  @Binding var selection: NewsletterStartSelection
  let settings: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var designs: [ChatValue] = []
  @State private var industries: [ChatValue] = []
  @State private var kinds: [ChatValue] = []
  @State private var kind = "all"
  @State private var colours: [String:String] = [:]
  @State private var path: [String] = []
  @State private var pictures = ""
  @State private var query = ""
  /// The designs a search found; nil while nothing is searched for.
  @State private var found: Set<String>?
  @State private var failed = false
  @State private var error = ""
  var body: some View {
    NavigationStack(path: $path) {
      ThemedForm {
        Section {
          if failed {
            Text(newsletterText("designs.failed")).foregroundStyle(.red)
            Button(newsletterText("actions.retry")) { load() }
          } else if designs.isEmpty {
            ProgressView(newsletterText("designs.loading"))
          } else {
            NewsletterPicturesChoice(brand: brand, industries: industries, value: pictures, select: choose)
            NewsletterChoices(title: "designs.kind", value: kind, options:
              [("all", newsletterText("designs.kindAll"))]
                + kinds.map { ($0.text, newsletterText("designs.categories." + $0.text)) }) { kind = $0 }
            TextField(newsletterText("designs.search"), text: $query).autocorrectionDisabled()
              .onChange(of: query) { search() }
            Button(newsletterText("designs.brandLink")) { dismiss(); settings() }
          }
          if !error.isEmpty { Text(error).foregroundStyle(.red) }
        } header: {
          Text(newsletterText("designs.storeLead"))
        }
        if !designs.isEmpty {
          Section {
            if shown.isEmpty { Text(newsletterText("designs.none")).foregroundStyle(.secondary) }
            ForEach(shown, id: \.id) { design in
              NavigationLink(value: design.id) {
                HStack(alignment: .top) {
                  let look = first(design)
                  NewsletterThumbnail(store: store, name: newsletterDesignName(look, brand)) {
                    (try newsletterDesignDocument(look, brand), .null)
                  }
                  VStack(alignment: .leading) {
                    Text(design["name"].text)
                    Text(design["summary"].text).font(.caption).foregroundStyle(.secondary)
                    if let words = colours[design.id], !words.isEmpty {
                      Text(newsletterText("designs.colours") + ": " + words).font(.caption).foregroundStyle(.secondary)
                    }
                  }
                }
              }
            }
          }
        }
      }
      .navigationTitle(newsletterText("designs.title"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() } }
      .navigationDestination(for: String.self) { id in
        if let design = designs.first(where: { $0.id == id }) {
          NewsletterDesignDetail(store: store, design: design, brand: brand, industries: industries, pictures: pictures,
            chosen: selection.source == "design/" + id ? selection : nil, choose: choose) { next in
              selection = next
              dismiss()
            }
        }
      }
      .task { load() }
    }
  }
  /// How the store shows a design: in its first colours and fonts, with the pictures a person named.
  private func first(_ design: ChatValue) -> NewsletterStartSelection {
    NewsletterStartSelection(source: "design/" + design.id, palette: design["palettes"].items.first?.text ?? "",
      font: 0, pictures: pictures)
  }
  private var shown: [ChatValue] {
    designs.filter { design in
      (kind == "all" || design["category"].text == kind) && (found?.contains(design.id) ?? true)
    }
  }
  /// The web's own search: every language's words, accents and a typing slip aside.
  private func search() {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !needle.isEmpty, let ids = try? ClientsOfflineRenderer.value("designSearch", [needle]) else {
      found = nil
      return
    }
    found = Set(ids.items.map(\.text))
  }
  private func load() {
    if pictures.isEmpty {
      pictures = !selection.source.isEmpty && selection.source.hasPrefix("design/") ? selection.pictures
        : brand["industry"].text.isEmpty ? "each" : brand["industry"].text
    }
    do {
      let catalogue = try ClientsOfflineRenderer.value("catalogue")
      industries = catalogue["industries"].items
      kinds = catalogue["designCategories"].items
      designs = try ClientsOfflineRenderer.value("designList", [newsletterText("native.languageCode")]).items
      failed = false
      if path.isEmpty && selection.source.hasPrefix("design/") { path = [String(selection.source.dropFirst(7))] }
      for design in designs where colours[design.id] == nil {
        let first = design["palettes"].items.first?.text ?? ""
        colours[design.id] = newsletterSchemeWords(design: design.id, palette: first, brand: brand)
      }
    } catch { failed = true }
  }
  /// An industry somebody names is the team's from then on; a mix and the team's own pictures are only a look.
  private func choose(_ next: String) {
    pictures = next
    error = ""
    guard next != "each", next != "own", next != brand["industry"].text else { return }
    Task {
      do { try await store.api.get(newsletterAPI + "/settings", "PUT", ["brand":["industry":next]]) }
      catch { self.error = newsletterRefusal(error, newsletterText("designs.brand.failed")) }
    }
  }
}

private struct NewsletterPicturesChoice: View {
  let brand: ChatValue
  let industries: [ChatValue]
  let value: String
  let select: (String) -> Void
  var body: some View {
    var options = [("each", newsletterText("designs.picturesEach"))]
    if case .object(let own) = brand["ownPictures"], !own.isEmpty {
      options.append(("own", newsletterText("designs.picturesOwn")))
    }
    options += industries.map { ($0.text, newsletterText("designs.industries." + $0.text)) }
    return NewsletterChoices(title: "designs.pictures", value: value, options: options, select: select)
  }
}

private struct NewsletterDesignDetail: View {
  @Environment(\.horizontalSizeClass) private var sizeClass
  let store: NewsletterStore
  let design: ChatValue
  let brand: ChatValue
  let industries: [ChatValue]
  let pictures: String
  let chosen: NewsletterStartSelection?
  let choose: (String) -> Void
  let use: (NewsletterStartSelection) -> Void
  @State private var palette = ""
  @State private var font = 0
  @State private var schemes: [(String, String)] = []
  @State private var width: NessieEmailWidth?
  @State private var document: ChatValue = .null
  private var look: NewsletterStartSelection {
    NewsletterStartSelection(source: "design/" + design.id, palette: palette, font: font, pictures: pictures)
  }
  var body: some View {
    ThemedForm {
      Section {
        Text(design["summary"].text)
        NewsletterPicturesChoice(brand: brand, industries: industries, value: pictures, select: choose)
        Picker(newsletterText("designs.colours"), selection: $palette) {
          ForEach(schemes, id: \.0) { Text($0.1).tag($0.0) }
        }.pickerStyle(.navigationLink)
        Picker(newsletterText("designs.fonts"), selection: $font) {
          ForEach(Array(design["fonts"].items.enumerated()), id: \.offset) { index, pair in
            Text(pair.text).tag(index)
          }
        }.pickerStyle(.navigationLink)
      }
      Section {
        Button(newsletterText("designs.use")) { use(look) }
      } footer: {
        Text(newsletterText("designs.useHelp"))
      }
      Section {
        let shown = width ?? (sizeClass == .regular ? .wide : .phone)
        NewsletterWidthPicker(width: shown) { width = $0 }
        NewsletterCanvas(store: store, document: document, width: shown).listRowInsets(EdgeInsets())
      } header: {
        Text(newsletterText("preview.title"))
      }
    }
    .onChange(of: palette.isEmpty ? "" : newsletterDesignName(look, brand), initial: true) { _, name in
      if !name.isEmpty, let next = try? newsletterDesignDocument(look, brand) { document = next }
    }
    .navigationTitle(design["name"].text)
    .onAppear {
      guard schemes.isEmpty else { return }
      schemes = design["palettes"].items.enumerated().map { index, item in
        let number = newsletterText("designs.colourScheme", ["number":String(index + 1)])
        let words = newsletterSchemeWords(design: design.id, palette: item.text, brand: brand)
        return (item.text, words.isEmpty ? number : number + " · " + words)
      }
      palette = chosen?.palette ?? design["palettes"].items.first?.text ?? ""
      font = chosen?.font ?? 0
    }
  }
}
