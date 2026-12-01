import SwiftUI

struct AccountsWidgetLanguages: View {
  let widget: ChatValue
  let save: ([String: Any]) -> Void
  @State private var language = "en-GB"
  @State private var newLanguage = ""
  @State private var drafts: [String: String] = [:]
  private var settings: ChatValue { widget["appearance"]["localization"] }
  private var website: Bool { settings["mode"].text == "website" }
  private let slots = ["label", "title", "welcome", "consentText", "placeholder", "send", "startChatting", "closeChat",
    "name", "email", "optional", "readThem", "statusAgent", "statusPeople", "statusPerson", "statusLeaveMessage",
    "poweredBy", "sendFailed", "retry", "closed", "startNew", "replyByEmail", "handedOver", "joined", "typing",
    "newMessage", "nameRequired", "emailRequired", "emailInvalid", "consentRequired", "consentChanged"]

  private func update(_ key: String, _ value: Any) {
    var data = accountsJSON(settings) as? [String: Any] ?? [:]
    data[key] = value
    save(data)
  }
  private func row(_ slot: String) -> some View {
    let saved = (website ? settings["keys"] : settings["translations"][language])[slot].text
    let title = ["label": "web.look.label", "title": "web.look.panelTitle", "welcome": "web.look.welcome",
      "consentText": "web.intake.consentText"][slot] ?? "widgetWords." + slot
    let id = (website ? "keys" : language) + "." + slot
    let value = Binding(get: { drafts[id] ?? saved }, set: { drafts[id] = $0 })
    return VStack(alignment: .leading) {
      Text(accountsText(title)).font(.caption)
      TextField(accountsText(title), text: value, axis: .vertical)
      if value.wrappedValue != saved {
        Button(accountsText("common.save")) {
          var fields = accountsJSON(website ? settings["keys"] : settings["translations"][language]) as? [String: String] ?? [:]
          fields[slot] = value.wrappedValue.isEmpty ? nil : value.wrappedValue
          if website { update("keys", fields) }
          else {
            var translations = accountsJSON(settings["translations"]) as? [String: [String: String]] ?? [:]
            translations[language] = fields
            update("translations", translations)
          }
        }
      }
    }
  }
  private var languages: [String] {
    let added = Array((accountsJSON(settings["translations"]) as? [String: Any] ?? [:]).keys)
    return Set(["en-GB", "en-US", "cs", "de", "es", "fr", "it", language] + added).sorted()
  }
  var body: some View {
    DisclosureGroup(accountsText("web.translations.title")) {
      Picker(accountsText("web.translations.mode"), selection: Binding(get: { website ? "website" : "nessie" },
        set: { update("mode", $0) })) {
          ForEach(["website", "nessie"], id: \.self) { Text(accountsText("web.translations." + $0)).tag($0) }
        }
      let fallback = settings["fallbackLanguage"].text
      Picker(accountsText("web.translations.fallback"), selection: Binding(get: { fallback.isEmpty ? "en-GB" : fallback },
        set: { update("fallbackLanguage", $0) })) {
          ForEach(languages, id: \.self) { Text(Locale.current.localizedString(forIdentifier: $0) ?? $0).tag($0) }
        }
      if !website {
        Picker(accountsText("web.translations.editLanguage"), selection: $language) {
          ForEach(languages, id: \.self) { Text(Locale.current.localizedString(forIdentifier: $0) ?? $0).tag($0) }
        }
        TextField(accountsText("web.translations.languageTag"), text: $newLanguage).textInputAutocapitalization(.never)
        Button(accountsText("web.translations.addLanguage")) {
          let locale = newLanguage.trimmingCharacters(in: .whitespacesAndNewlines)
          var translations = accountsJSON(settings["translations"]) as? [String: [String: String]] ?? [:]
          translations[locale] = translations[locale] ?? [:]
          language = locale
          newLanguage = ""
          update("translations", translations)
        }.disabled(newLanguage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      ForEach(slots, id: \.self) { row($0) }
    }
  }
}
