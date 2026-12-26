import NessieUI
import SwiftUI

struct NewsletterStyle: View {
  let style: ChatValue
  let catalogue: ChatValue
  let changed: (ChatValue) -> Void
  var body: some View {
    DisclosureGroup(newsletterText("builder.style.title")) {
      NewsletterFontField(title: "builder.style.font", value: style["fontFamily"].text, optional: false,
        catalogue: catalogue) { pick("fontFamily", $0) }
      NewsletterFontField(title: "builder.style.headingFont", value: style["headingFontFamily"].text, optional: true,
        catalogue: catalogue) { pick("headingFontFamily", $0) }
      ForEach(["accentColor", "textColor", "cardColor", "backgroundColor"], id: \.self) { key in
        // The card is white until a colour is chosen.
        let value = key == "cardColor" && style[key].text.isEmpty ? "#ffffff" : style[key].text
        NewsletterColor(title: "builder.style." + key, value: value) { changed(style.changing(key, to: .string($0))) }
      }
      NewsletterChoices(title: "builder.style.buttonShape",
        value: style["buttonShape"].text.isEmpty ? "rounded" : style["buttonShape"].text,
        options: catalogue["choices"]["buttonShape"].items.map {
          ($0.text, newsletterText("builder.choices.buttonShape." + $0.text))
        }) { changed(style.changing("buttonShape", to: .string($0))) }
    }
  }
  private func pick(_ key: String, _ family: String) {
    if family.isEmpty, case .object(var values) = style {
      values.removeValue(forKey: key)
      changed(.object(values))
    } else {
      changed(style.changing(key, to: .string(family)))
    }
  }
}

/// How many families the list shows at once; the search narrows the rest.
private let newsletterFontsShown = 60

/// Any family of the web's list, most used first, found by its kind and name.
private struct NewsletterFontField: View {
  let title: String
  let value: String
  let optional: Bool
  let catalogue: ChatValue
  let select: (String) -> Void
  @State private var choosing = false
  @State private var query = ""
  @State private var kind = "all"
  private var fonts: [ChatValue] { catalogue["fonts"].items }
  private var shown: String {
    value.isEmpty ? newsletterText(optional ? "builder.style.sameFont" : "builder.fonts.choose") : value
  }
  private var matches: [ChatValue] {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return fonts.filter { font in
      (kind == "all" || font["category"].text == kind) && (needle.isEmpty
        || font["family"].text.localizedCaseInsensitiveContains(needle)
        || font["category"].text.localizedCaseInsensitiveContains(needle))
    }
  }
  /// What Gmail and Outlook show in place of the chosen family.
  private var fallback: String {
    value.isEmpty ? "" : fonts.first { $0["family"].text == value }?["fallback"].text ?? ""
  }
  var body: some View {
    Button { query = ""; kind = "all"; choosing = true } label: { LabeledContent(newsletterText(title), value: shown) }
      .sheet(isPresented: $choosing) {
        NavigationStack {
          ThemedList {
            Section {
              TextField(newsletterText("builder.fonts.search"), text: $query).autocorrectionDisabled()
              if optional && !value.isEmpty {
                Button(newsletterText("builder.style.useSameFont")) { use("") }
              }
              NewsletterChoices(title: "builder.fonts.kind", value: kind, options:
                [("all", newsletterText("builder.fonts.all"))]
                  + catalogue["fontCategories"].items.map {
                    ($0.text, newsletterText("builder.style.fontCategory." + $0.text))
                  }) { kind = $0 }
              if matches.isEmpty { Text(newsletterText("builder.fonts.none", ["query":query])) }
              ForEach(matches.prefix(newsletterFontsShown).map { ($0["family"].text, $0["category"].text) },
                id: \.0) { family, category in
                NewsletterFontRow(family: family, category: category, isSelected: family == value) { use(family) }
              }
              if matches.count > newsletterFontsShown {
                Text(newsletterText("builder.fonts.more", ["count":String(matches.count - newsletterFontsShown)]))
                  .font(.caption).foregroundStyle(.secondary)
              }
            } header: {
              Text(newsletterText("builder.fonts.lead", ["count":String(fonts.count)]))
            }
          }
          .navigationTitle(newsletterText("builder.fonts.title"))
          .toolbar { Button(newsletterText("actions.cancel")) { choosing = false } }
        }
      }
    if !fallback.isEmpty {
      Text(newsletterText("builder.style.fontFallback", ["fallback":fallback]))
        .font(.caption).foregroundStyle(.secondary)
    }
  }
  private func use(_ family: String) {
    select(family)
    choosing = false
  }
}

private struct NewsletterFontRow: View {
  let family: String
  let category: String
  let isSelected: Bool
  let pick: () -> Void
  @State private var sample: Font?

  var body: some View {
    NessieChoiceRow(
      family, detail: newsletterText("builder.style.fontCategory." + category), isSelected: isSelected,
      titleFont: sample, action: pick
    )
    .listRowInsets(EdgeInsets())
    .task { sample = await newsletterFontSample(family) }
  }
}

/// One of the email's colours: the web's named ones as swatches, or any other.
struct NewsletterColor: View {
  let title: String
  let value: String
  let changed: (String) -> Void
  private let named = [
    ("#000000", "black"), ("#ffffff", "white"), ("#6b7280", "grey"), ("#ef4444", "red"), ("#f97316", "orange"),
    ("#f59e0b", "amber"), ("#eab308", "yellow"), ("#22c55e", "green"), ("#14b8a6", "teal"), ("#3b82f6", "blue"),
    ("#6366f1", "indigo"), ("#8b5cf6", "violet"), ("#ec4899", "pink"), ("#a16207", "brown")
  ]
  var body: some View {
    NessieColorPicker(
      newsletterText(title), value: value,
      swatches: named.map { NessieSwatch($0.0, name: newsletterText("colourNames." + $0.1)) },
      onChange: changed)
  }
}
