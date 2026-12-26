import Foundation

/// Names the business on a request for its books. Every business keeps its own, and a request that names
/// none is answered for the team's default one. Keep in step with `book-scope.ts` on the web.
enum FinanceBookPath {
  private static let books = ["cash", "general-ledger", "bank-connections", "expense-review"]

  static func named(_ path: String, _ business: String?) -> String {
    let root = "/api/v1/finance/"
    let local = path.hasPrefix(root) ? path.dropFirst(root.count) : Substring(path)
    guard let business, keptByBusiness(local), !path.contains("entityId=") else { return path }
    return adding(business, to: path)
  }

  // Payroll is listed route by route: time, imports, calculation, country facts and detail requests take
  // no business, and several of them refuse a request that names one.
  private static func keptByBusiness(_ local: Substring) -> Bool {
    let parts = local.prefix { $0 != "?" }.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard parts[0] == "payroll" else { return books.contains(parts[0]) }
    if parts.count < 3 { return parts.count == 1 || ["access", "setup", "commands"].contains(parts[1]) }
    return ["periods", "months", "payslips"].contains(parts[1])
  }

  private static func adding(_ business: String, to path: String) -> String {
    let plain = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
    let value = business.addingPercentEncoding(withAllowedCharacters: plain) ?? ""
    return path + (path.contains("?") ? "&" : "?") + "entityId=" + value
  }

  /// The business a page works on: the one its address names, else the one last chosen, else the team's
  /// default. Nil only while the team keeps no named businesses, or before its default has been read.
  static func current(_ named: String?, _ chosen: String?, _ teamDefault: String?) -> String? {
    named ?? chosen ?? teamDefault.flatMap { $0.isEmpty ? nil : $0 }
  }

  /// A link to one record names its business when the team keeps books for more than one, so it opens the
  /// same books anywhere. Pass nil when there is only one.
  static func record(_ address: String, _ business: String?) -> String {
    guard let business, let url = URLComponents(string: address), pointsAtRecord(url) else { return address }
    return adding(business, to: address)
  }

  private static func pointsAtRecord(_ url: URLComponents) -> Bool {
    let parts = url.path.split(separator: "/").map(String.init)
    let live = parts.count > 2 && parts[0] == "finance" && parts[1] == "live"
      // A CRM client, the compliance calendar and a person's own pages are not one business's records.
      && !["clients", "compliance", "me"].contains(parts[2])
    let settings = parts.count > 1 && parts[0] == "admin" && parts[1] == "finance"
    let query = url.queryItems ?? []
    guard live || settings, !query.contains(where: { $0.name == "entityId" }) else { return false }
    return parts.contains { UUID(uuidString: $0) != nil }
      || query.contains { $0.name != "bankReturn" && UUID(uuidString: $0.value ?? "") != nil }
  }
}
