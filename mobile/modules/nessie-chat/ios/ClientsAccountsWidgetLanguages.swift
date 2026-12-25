import SwiftUI

/// The widget's own word in one language, whatever language the app is in.
func accountsWidgetWord(_ slot: String, _ language: String) -> String {
  let choices = [language, String(language.prefix(2)), "en-GB"]
  for choice in choices {
    if let bundle = nativeStrings.url(forResource: choice, withExtension: "lproj").flatMap(Bundle.init(url:)) {
      return bundle.localizedString(forKey: "widgetWords." + slot, value: nil, table: "ClientsAccounts")
    }
  }
  return accountsText("widgetWords." + slot)
}

/// The site's i18n library stays with the site. The bridge accepts its plain-text results.
private let accountsWidgetAdapter = """
const adapter = {
  locale: i18next.resolvedLanguage || i18next.language,
  translate: (key, locale, values) => i18next.exists(key, { lng: locale })
    ? i18next.t(key, { lng: locale, ...values }) : undefined,
};
window.NessieChatI18n = adapter;
window.NessieChat?.setI18n(adapter);
i18next.on('languageChanged', (locale) => {
  window.NessieChatI18n = { ...adapter, locale };
  window.NessieChat?.setI18n(window.NessieChatI18n);
});
"""

private let accountsWidgetContent = ["label", "title", "welcome", "consentText"]
private let accountsWidgetControls = ["placeholder", "send", "startChatting", "closeChat", "name", "email",
  "optional", "readThem", "statusAgent", "statusPeople", "statusPerson", "statusLeaveMessage", "poweredBy",
  "sendFailed", "retry", "closed", "startNew", "replyByEmail", "handedOver", "joined", "typing", "newMessage",
  "nameRequired", "emailRequired", "emailInvalid", "consentRequired", "consentChanged"]

struct AccountsWidgetLanguages: View {
  let widget: ChatValue
  let appearance: (String, Any) -> Void
  @State private var language = "en-GB"
  @State private var newLanguage = ""

  private var settings: ChatValue { widget["appearance"]["localization"] }
  private var website: Bool { settings["mode"].text == "website" }
  private var translations: [String: Any] { accountsJSON(settings["translations"]) as? [String: Any] ?? [:] }
  private var languages: [String] {
    Set(["en-GB", "en-US", "cs", "de", "es", "fr", "it", language] + translations.keys).sorted()
  }
  private var tag: String? {
    let typed = newLanguage.trimmingCharacters(in: .whitespacesAndNewlines)
    let pattern = "^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$"
    guard typed.count <= 64, typed.range(of: pattern, options: .regularExpression) != nil else { return nil }
    return Locale.canonicalLanguageIdentifier(from: typed)
  }

  private func update(_ key: String, _ value: Any) {
    var data = accountsJSON(settings) as? [String: Any] ?? [:]
    data[key] = value
    appearance("localization", data)
  }

  private func name(_ value: String) -> String { chatLocale().localizedString(forIdentifier: value) ?? value }

  private func set(_ slot: String, _ value: String) {
    let held = website ? settings["keys"] : settings["translations"][language]
    var fields = accountsJSON(held) as? [String: Any] ?? [:]
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    fields[slot] = trimmed.isEmpty ? nil : trimmed
    if website {
      update("keys", fields)
    } else {
      var all = translations
      all[language] = fields
      update("translations", all)
    }
  }

  private func row(_ slot: String) -> some View {
    let saved = (website ? settings["keys"] : settings["translations"][language])[slot].text
    let title = ["label": "web.look.label", "title": "web.look.panelTitle", "welcome": "web.look.welcome",
      "consentText": "web.intake.consentText"][slot]
    let content = ["label": widget["appearance"]["label"].text, "title": widget["appearance"]["title"].text,
      "welcome": widget["appearance"]["welcome"].text, "consentText": widget["intake"]["consent"]["text"].text]
    let limit = website ? 200 : slot == "label" ? 40 : slot == "title" ? 60 : 300
    return AccountsSetting(
      title: title.map { accountsText($0) } ?? accountsWidgetWord(slot, chatLocale().identifier(.bcp47)),
      value: saved,
      placeholder: website ? accountsText("web.translations.keyExample", ["slot": slot])
        : content[slot] ?? accountsWidgetWord(slot, language),
      limit: limit, save: { set(slot, $0) })
      .id((website ? "keys" : language) + "." + slot)
  }

  var body: some View {
    DisclosureGroup(accountsText("web.translations.title")) {
      Picker(accountsText("web.translations.mode"), selection: Binding(get: { website ? "website" : "nessie" },
        set: { update("mode", $0) })) {
        ForEach(["nessie", "website"], id: \.self) { Text(accountsText("web.translations." + $0)).tag($0) }
      }
      AccountsHint(text: accountsText("web.translations.modeHelp"))
      AccountsHint(text: accountsText(website ? "web.translations.websiteHelp" : "web.translations.editHelp"))
      languagePickers
      if website {
        DisclosureGroup(accountsText("web.translations.connect")) {
          AccountsHint(text: accountsText("web.translations.adapterHelp"))
          AccountsCopyRow(title: accountsText("web.translations.example"), value: accountsWidgetAdapter)
        }
      } else {
        editor
      }
      ForEach(accountsWidgetContent, id: \.self) { row($0) }
      DisclosureGroup(accountsText("web.translations.controls")) {
        AccountsHint(text: accountsText("web.translations.placeholderHelp"))
        ForEach(accountsWidgetControls, id: \.self) { row($0) }
      }
      AccountsHint(text: accountsText("web.translations.disclosure"))
    }
  }

  @ViewBuilder private var languagePickers: some View {
    Picker(accountsText("web.look.language"), selection: Binding(get: { widget["appearance"]["language"].text },
      set: { appearance("language", $0) })) {
      Text(accountsText("web.look.languageAuto")).tag("auto")
      ForEach(["en-GB", "en-US", "cs", "de", "es", "fr", "it"], id: \.self) {
        Text(accountsText("web.look.languages." + $0)).tag($0)
      }
    }
    AccountsHint(text: accountsText("web.look.languageHelp"))
    let fallback = settings["fallbackLanguage"].text
    Picker(accountsText("web.translations.fallback"), selection: Binding(get: { fallback.isEmpty ? "en-GB" : fallback },
      set: { update("fallbackLanguage", $0) })) {
      ForEach(languages, id: \.self) { Text(name($0)).tag($0) }
    }
  }

  @ViewBuilder private var editor: some View {
    Picker(accountsText("web.translations.editLanguage"), selection: $language) {
      ForEach(languages, id: \.self) { Text(name($0)).tag($0) }
    }
    TextField(accountsText("web.translations.languageExample"), text: $newLanguage)
      .textInputAutocapitalization(.never).autocorrectionDisabled()
      .accessibilityLabel(accountsText("web.translations.languageTag"))
    Button(accountsText("web.translations.addLanguage")) {
      guard let tag else { return }
      var all = translations
      all[tag] = all[tag] ?? [String: Any]()
      language = tag
      newLanguage = ""
      update("translations", all)
    }
    .disabled(tag == nil || translations.count >= 30)
  }
}
