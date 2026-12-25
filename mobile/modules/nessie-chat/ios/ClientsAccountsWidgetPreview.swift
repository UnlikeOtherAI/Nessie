import NessieUI
import SwiftUI

/// A local preview cannot create a visitor, send a message, or mark the installation live.
struct AccountsWidgetPreview: View {
  let widget: ChatValue
  @State private var state = "closed"
  @State private var language = "en-GB"
  private var look: ChatValue { widget["appearance"] }
  private var accent: Color { accountsWidgetColour(look["accent"].text) }
  private func word(_ key: String, _ fallback: String) -> String {
    let localization = look["localization"]
    let choices = [language, String(language.prefix(2)), localization["fallbackLanguage"].text]
    return choices.lazy.map { localization["translations"][$0][key].text }.first { !$0.isEmpty } ?? fallback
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
          panel
        }
        bubble
      }.frame(maxWidth: .infinity).padding()
    }
  }

  private var panel: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(word("title", look["title"].text)).font(.headline)
      Text(word("welcome", look["welcome"].text))
      if state == "form" { form } else {
        Text(word("placeholder", accountsWidgetWord("placeholder", language))).foregroundStyle(.secondary)
      }
    }
    .padding().frame(maxWidth: .infinity, alignment: .leading)
    .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
  }

  @ViewBuilder private var form: some View {
    ForEach(["name", "email"], id: \.self) { key in
      if widget["intake"][key].text != "off" { Text(word(key, accountsWidgetWord(key, language))) }
    }
    let consent = widget["intake"]["consent"]
    if consent["required"].yes { Label(word("consentText", consent["text"].text), systemImage: "square") }
  }

  private var bubble: some View {
    HStack {
      if look["icon"]["kind"].text == "emoji" {
        Text(look["icon"]["emoji"].text)
      } else {
        NessieBrandMark(accountsWidgetMark(look["icon"]["name"].text), size: .lg,
          tint: accountsWidgetInk(look["accent"].text))
      }
      if look["shape"].text == "pill" { Text(word("label", look["label"].text)) }
    }
    .foregroundStyle(accountsWidgetInk(look["accent"].text)).padding().background(accent, in: Capsule())
  }
}
