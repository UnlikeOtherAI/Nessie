import Foundation

/// Names the business on a request for its books. Every business keeps its own, and a request that names
/// none is answered for the team's default one. Keep in step with `book-scope.ts` on the web.
enum FinanceBookPath {
  private static let books = ["cash", "general-ledger", "bank-connections", "expense-review"]

  static func named(_ path: String, _ business: String?) -> String {
    let root = "/api/v1/finance/"
    let local = path.hasPrefix(root) ? path.dropFirst(root.count) : Substring(path)
    let area = String(local.prefix { $0 != "/" && $0 != "?" })
    guard let business, books.contains(area), !path.contains("entityId=") else { return path }
    let plain = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
    let value = business.addingPercentEncoding(withAllowedCharacters: plain) ?? ""
    return path + (path.contains("?") ? "&" : "?") + "entityId=" + value
  }
}
