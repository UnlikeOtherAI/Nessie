import Foundation
import SwiftUI

/// A simulator-only host for the production Finance views. No signed-in app or live Finance data is involved.
@main
struct FinancePreviewApp: App {
  @StateObject private var palette = ChatPalette()
  @State private var paths = [String]()

  var body: some Scene {
    WindowGroup {
      NavigationStack(path: $paths) {
        screen(UserDefaults.standard.string(forKey: "previewPath") ?? "/finance")
          .navigationDestination(for: String.self, destination: screen)
      }
      .environmentObject(palette)
    }
  }

  @ViewBuilder private func screen(_ path: String) -> some View {
    if let route = FinanceRoute(path) {
      PreviewScreen(route: route, path: path) { paths.append($0) }
    } else {
      Text(verbatim: path)
    }
  }
}

private struct PreviewScreen: View {
  let route: FinanceRoute
  let open: (String) -> Void
  @StateObject private var api: ChatAPI

  init(route: FinanceRoute, path: String, open: @escaping (String) -> Void) {
    self.route = route
    self.open = open
    let grant = ["userId": "sample", "organizationId": "org", "teamId": "team", "owner": "preview",
                 "generation": "offline", "token": "offline", "path": path]
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [FinanceResponses.self]
    guard let api = ChatAPI(grant, "https://finance.invalid", drafts: nil, configuration: config)
    else { fatalError("Invalid fixture") }
    _api = StateObject(wrappedValue: api)
  }

  var body: some View {
    FinancePage(api: api, route: route) { event, value in
      if event == "navigate" { open(value) }
    }
  }
}

/// Intercept only this host's example origin. Unlisted requests fail closed.
private class FinanceResponses: URLProtocol {
  override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "finance.invalid" }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}

  override func startLoading() {
    guard let url = request.url else { return }
    let data = request.httpMethod == "GET" ? FinanceExamples().result(url.path) : nil
    let status = data == nil ? 403 : 200
    guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": "application/json"]) else { return }
    do {
      let bytes = try JSONSerialization.data(withJSONObject: ["data": data ?? [:]])
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: bytes)
      client?.urlProtocolDidFinishLoading(self)
    } catch { client?.urlProtocol(self, didFailWithError: error) }
  }
}

private struct FinanceExamples {
  typealias Row = [String: Any]
  let mode = UserDefaults.standard.string(forKey: "previewMode") ?? "books"
  let business = "7f84ebe5-fea1-410b-9531-77617b4af9a0"
  let first = "2f697de2-11c2-4971-b5eb-2c2885c8d317"
  let second = "7c235307-0a60-40ab-8d35-f62766571cb8"
  let team = ["teamId": "team", "organizationId": "org"]

  func result(_ path: String) -> Row? {
    if path == "/api/auth/me" {
      return ["context": scoped(["allowedSections": mode == "denied" ? [] : ["finance"]]),
              "user": ["id": "sample"], "session": ["sessionId": "offline"]]
    }
    if path == "/api/v1/finance/terms/status" { return terms }
    if path == "/api/v1/finance/me/receipts" {
      return scoped(["rows": [receipt(first, "Rail fare", "23.40", "sent"),
                              receipt(second, "Stationery", "9.15", "returned")], "more": false])
    }
    if path == "/api/v1/finance/me/payslips" {
      return scoped(["rows": [period(second, "11", "finalized")], "available": true,
                     "verifiedUntil": ISO8601DateFormatter().string(from: Date().addingTimeInterval(180))])
    }
    if mode == "employee" { return nil }
    if path == "/api/v1/finance/payroll/access" || path == "/api/v1/finance/payroll" { return payroll }
    if mode == "payroll" { return nil }
    return books(path)
  }

  private func scoped(_ values: Row) -> Row { values.merging(team) { _, fresh in fresh } }

  private var terms: Row {
    let digest = String(repeating: "a", count: 64)
    let language = chatLocale().language.languageCode?.identifier == "cs" ? "cs" : "en"
    let doc: Row = ["version": "1", "language": language, "contentSha256": digest,
                    "topSummary": "Sample agreement", "clauses": [["heading": "Example", "body": "Offline preview"]]]
    return ["accepted": mode != "terms", "document": doc, "currentVersion": "1", "acceptedVersion": "1",
            "termsContentSha256": digest]
  }

  private func receipt(_ id: String, _ name: String, _ amount: String, _ state: String) -> Row {
    let facts: Row = ["date": "2026-12-04", "label": name, "money": ["amount": amount, "currency": "GBP"]]
    return ["id": id, "revision": 1, "facts": facts, "state": state]
  }

  private func period(_ id: String, _ month: String, _ status: String) -> Row {
    ["id": id, "startOn": "2026-\(month)-01", "endOn": month == "12" ? "2026-12-31" : "2026-11-30",
     "payOn": month == "12" ? "2026-12-24" : "2026-11-30", "version": 1, "currency": "GBP",
     "employerId": business, "status": status]
  }

  private var payroll: Row {
    scoped(["peopleVisible": true, "runsVisible": true, "canExportPapers": true, "payment": "recorded",
            "filing": "unsupported", "actions": ["view", "edit", "export"], "allowedCommands": ["period", "terms"],
            "employees": [], "employers": [["id": business, "name": "Maple Studio"]],
            "periods": [period(first, "12", "draft"), period(second, "11", "finalized")]])
  }

  private func books(_ path: String) -> Row? {
    let entity = scoped(["id": business, "slug": "maple", "label": "Maple Studio",
                         "name": "Maple Studio", "countryCode": "GB", "currency": "GBP"])
    switch path {
    case "/api/v1/finance/entities": return scoped(["entities": [entity], "defaultEntityId": business])
    case "/api/v1/finance/cash": return scoped(["area": "preferences", "page": 1, "write": true])
    case "/api/v1/finance/cash/reports/home":
      return scoped(["started": true, "awaitingEntry": 2, "unmatchedLines": 3])
    case "/api/v1/finance/cash/reports/overview":
      return scoped(["through": "2026-12-04", "balances": [["currency": "GBP", "amount": "1451.25"]]])
    case "/api/v1/finance/general-ledger": return scoped([:])
    case "/api/v1/finance/native/context":
      let actions = ["invoice", "credit", "settlement"].map { ["resourceType": "finance_" + $0, "action": "view"] }
      return scoped(["entity": entity, "contractVersion": 1, "admittedActions": actions])
    case "/api/v1/finance/clients/capabilities":
      return ["state": "ready", "binding": team, "roles": [["state": "ready"]]]
    default: return nil
    }
  }
}
