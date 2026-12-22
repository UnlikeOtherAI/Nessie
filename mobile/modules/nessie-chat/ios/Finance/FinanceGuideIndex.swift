import Foundation

struct GuideTopic {
  let title: String
  let summary: String
  let groups: [Int]

  init(_ title: String, _ summary: String, _ groups: [Int]) {
    self.title = title
    self.summary = summary
    self.groups = groups
  }
}

struct GuideGroup {
  let title: String
  let facts: [(String, String)]

  init(_ title: String, _ facts: [(String, String)]) {
    self.title = title
    self.facts = facts
  }
}

struct GuideMatch {
  let path: [String]
  let page: String
  let filters: [String: String]

  init(_ path: String, _ page: String, _ filters: [String: String] = [:]) {
    self.path = path.split(separator: "/").map(String.init)
    self.page = page
    self.filters = filters
  }

  func matches(_ parts: [String], query: [String: String]) -> Bool {
    guard path.count == parts.count, zip(path, parts).allSatisfy({ $0 == "*" || $0 == $1 }) else { return false }
    return filters.allSatisfy { key, value in
      value == "+" ? query[key] != nil : query[key] == value
    }
  }
}

extension FinanceRoute {
  var guidePage: String {
    let parts = path.split(separator: "/").map(String.init)
    return financeGuideRoutes.first { $0.matches(parts, query: params) }?.page ?? "unknown"
  }
}
