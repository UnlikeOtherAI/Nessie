import SwiftUI

/// A server's refusal as a sentence in the person's language, never the server's own English.
/// Words the app wrote itself and transport failures keep their own description.
func accountsRefusal(_ error: Error, _ codes: [String: String] = [:], fallback: String = "accounts.error") -> String {
  guard let failure = error as? ChatFailure, failure.status != nil else { return error.localizedDescription }
  return accountsText(codes[failure.code] ?? fallback)
}

/// `key_one`, `key_few` or `key_other` for a count, in the language the app speaks.
func accountsCount(_ key: String, _ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "_one" : language == "cs" && (2...4).contains(count) ? "_few" : "_other"
  return accountsText(key + form, ["count": String(count)])
}

/// A quiet explanation under a control.
struct AccountsHint: View {
  let text: String
  var body: some View { Text(text).font(.footnote).foregroundStyle(.secondary) }
}

/// Who can read and reply under each choice, both on screen beside the choice.
struct AccountsAudienceHints: View {
  let api: ChatAPI
  var body: some View {
    let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
    ForEach(["personal", "team"], id: \.self) { choice in
      AccountsHint(text: accountsText("audience." + choice) + " · "
        + accountsText("audience." + choice + "Hint", ["team": team]))
    }
  }
}

/// What a person must do something about.
struct AccountsWarning: View {
  let text: String
  var body: some View { Text(text).font(.footnote).foregroundStyle(.orange) }
}
