import Foundation

enum ClientsTable: String {
  case shared = "ClientsShared"
  case compose = "ClientsCompose"
}

/// A Clients string in the app's selected language. Write the key as a literal so the
/// translation lint can find it: `LC(.shared, key)` with a string literal key.
func LC(_ table: ClientsTable, _ key: String) -> String {
  localizedText(key, table: table.rawValue)
}
