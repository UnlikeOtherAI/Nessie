import SwiftUI

/// A local preview cannot create a visitor, send a message, or mark the installation live.
struct AccountsWidgetPreview: View {
  let widget: ChatValue
  @State private var state = "closed"
  @State private var language = "en-GB"
  private var look: ChatValue { widget["appearance"] }
  private var accent: Color {
    let value = UInt32(look["accent"].text.dropFirst(), radix: 16) ?? 0x0266FA
    return Color(red: Double(value >> 16) / 255, green: Double(value >> 8 & 255) / 255,
      blue: Double(value & 255) / 255)
  }
  private func word(_ key: String, _ fallback: String) -> String {
    let localization = look["localization"]
    let choices = [language, String(language.prefix(2)), localization["fallbackLanguage"].text]
    return choices.lazy.map { localization["translations"][$0][key].text }.first { !$0.isEmpty } ?? fallback
  }
  private var icon: String {
    ["chat": "bubble.left", "message": "envelope", "help": "questionmark", "sparkle": "sparkles",
      "headset": "headphones", "wave": "hand.wave"][look["icon"]["name"].text] ?? "bubble.left"
  }
  var body: some View {
    DisclosureGroup(accountsText("web.page.preview")) {
      Picker(accountsText("web.preview.title"), selection: $state) {
        ForEach(["closed", "form", "chat"], id: \.self) { Text(accountsText("web.preview.states." + $0)).tag($0) }
      }
      Picker(accountsText("web.preview.language"), selection: $language) {
        ForEach(["cs", "de", "en-GB", "en-US", "es", "fr", "it"], id: \.self) {
          Text(accountsText("web.look.languages." + $0)).tag($0)
        }
      }
      VStack(alignment: look["position"].text == "bottom-left" ? .leading : .trailing, spacing: 10) {
        if state != "closed" {
          VStack(alignment: .leading, spacing: 12) {
            Text(word("title", look["title"].text)).font(.headline)
            Text(word("welcome", look["welcome"].text))
            if state == "form" {
              ForEach(["name", "email"], id: \.self) { key in
                if widget["intake"][key].text != "off" { Text(word(key, accountsText("web.intake." + key))) }
              }
              if widget["intake"]["consent"]["required"].yes {
                Label(word("consentText", widget["intake"]["consent"]["text"].text), systemImage: "square")
              }
            } else { Text(word("placeholder", accountsText("widgetWords.placeholder"))).foregroundStyle(.secondary) }
          }.padding().frame(maxWidth: .infinity, alignment: .leading).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
        HStack {
          if look["icon"]["kind"].text == "emoji" { Text(look["icon"]["emoji"].text) }
          else { Image(systemName: icon) }
          if look["shape"].text == "pill" { Text(word("label", look["label"].text)) }
        }.foregroundStyle(.white).padding().background(accent, in: Capsule())
      }.frame(maxWidth: .infinity).padding()
    }
  }
}
