import Foundation

/// The string catalogue a Clients string lives in. Each section keeps its own
/// catalogue beside its screens (`Clients/<Folder>/<rawValue>.xcstrings`) so
/// sections never edit one another's strings. `pnpm lint:translations` checks
/// every catalogue in every supported language and every `LC(.table, key)` call.
enum ClientsTable: String {
  case shared = "ClientsShared"
  case dashboard = "ClientsDashboard"
  case inbox = "ClientsInbox"
  case outbox = "ClientsOutbox"
  case contacts = "ClientsContacts"
  case addContacts = "ClientsAddContacts"
  case records = "ClientsRecords"
  case crmSettings = "ClientsCrmSettings"
  case businesses = "ClientsBusinesses"
  case newsletter = "ClientsNewsletter"
  case newsletterContent = "ClientsNewsletterContent"
  case forms = "ClientsForms"
  case outreach = "ClientsOutreach"
  case accounts = "ClientsAccounts"
  case connect = "ClientsConnect"
  case settings = "ClientsSettings"
  case mail = "ClientsMail"
  case calendar = "ClientsCalendar"
}

/// A Clients string in the app's selected language. Write the key as a literal so the
/// translation lint can find it: `LC(.outbox, key)` with a string literal key.
func LC(_ table: ClientsTable, _ key: String) -> String {
  localizedText(key, table: table.rawValue)
}

/// A Clients string with `%@` / `%lld` placeholders, formatted in the app's locale:
/// `LCF(.outbox, key, count)`. Pass counts as `Int64` for `%lld`.
func LCF(_ table: ClientsTable, _ key: String, _ arguments: CVarArg...) -> String {
  let format = LC(table, key)
  return String(format: format, locale: chatLocale(), arguments: arguments)
}
