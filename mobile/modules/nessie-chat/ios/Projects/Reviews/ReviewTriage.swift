import Foundation

/// Deciding about what a review found: which findings are on screen, how they are put into groups and what is
/// ticked. The web's `deep-test-triage.ts` and `useFindingsView.ts`, rule for rule.
let reviewSeverities = ["critical", "high", "medium", "low"]
let reviewTrackKinds = ["security", "decepticon", "architecture"]
let reviewTabs = ["findings", "reports", "checked", "reviews"]
/// A long list is shown this many rows at a time.
let reviewPageSize = 50
/// Below this many there is nothing to search, filter or group.
private let reviewFiltersFrom = 8

/// The lists of a review's findings, one for each decision and one of everything.
enum ReviewList: String, CaseIterable {
  case new, ticket, ignored, all
}

/// How findings can be put into groups: in the list, and into the epics an import makes.
enum ReviewGrouping: String {
  /// Not grouped. It is not named `none`, which would read as a missing value.
  case flat = "none"
  case severity, rule, area, review

  static let listChoices: [ReviewGrouping] = [.flat, .severity, .rule, .area]
  static let epicChoices: [ReviewGrouping] = [.severity, .rule, .area, .review, .flat]
}

struct ReviewFinding: Identifiable, Hashable {
  let id: String
  let title: String
  let severity: String
  let confidence: String
  /// "new", "ticket" or "ignored".
  let decision: String
  /// The first place it was found, as `path:line`.
  let location: String
  let track: String
  let ruleKey: String
  let ruleTitle: String
  /// The folder it is in; "" when it is about no one file.
  let area: String
  let ticketKey: String
  let ticketProgress: String
  let ignoredAt: String
  let ignoredBy: String

  init(_ value: ChatValue) {
    id = value.id
    title = value["title"].text
    severity = value["severity"].text
    confidence = value["confidence"].text
    decision = value["decision"].text
    location = value["where"].text
    track = value["track"].text
    ruleKey = value["rule"]["key"].text
    ruleTitle = value["rule"]["title"].text
    area = value["area"].text
    ticketKey = value["ticket"]["key"].text
    ticketProgress = value["ticket"]["progress"].text
    ignoredAt = value["ignored"]["at"].text
    ignoredBy = value["ignored"]["by"].text
  }

  /// The group an import makes an epic of, as the server names it (`deepTestFindingGroup`).
  func groupKey(_ by: ReviewGrouping) -> String {
    let value: String
    switch by {
    case .severity: value = severity
    case .rule: value = ruleKey
    case .area: value = area
    case .review, .flat: value = ""
    }
    return track + "|" + by.rawValue + "|" + String(decoding: Array(value.utf16.prefix(300)), as: UTF16.self)
  }
}

struct ReviewGroup: Identifiable {
  let by: ReviewGrouping
  let key: String
  /// One of its findings, which says what the group is called.
  let sample: ReviewFinding
  var findings: [ReviewFinding]

  var id: String { key }
}

private func reviewRank(_ severity: String) -> Int {
  reviewSeverities.firstIndex(of: severity) ?? -1
}

private func reviewOrder(_ left: Int, _ right: Int) -> ComparisonResult {
  left == right ? .orderedSame : left < right ? .orderedAscending : .orderedDescending
}

/// Sorted, keeping the order of what compares as the same.
private func reviewSorted<Item>(_ items: [Item], by compare: (Item, Item) -> ComparisonResult) -> [Item] {
  items.enumerated().sorted { left, right in
    let order = compare(left.element, right.element)
    return order == .orderedSame ? left.offset < right.offset : order == .orderedAscending
  }.map(\.element)
}

/// Worst first; within a severity, one rule's findings stay together.
private func reviewUrgency(_ left: ReviewFinding, _ right: ReviewFinding) -> ComparisonResult {
  let severity = reviewOrder(reviewRank(left.severity), reviewRank(right.severity))
  if severity != .orderedSame { return severity }
  let rule = left.ruleTitle.localizedCompare(right.ruleTitle)
  return rule != .orderedSame ? rule : left.location.localizedCompare(right.location)
}

/// The groups of these findings: by severity in its own order, otherwise the largest first.
func reviewGroups(_ findings: [ReviewFinding], by: ReviewGrouping) -> [ReviewGroup] {
  guard by != .flat else { return [] }
  var groups: [ReviewGroup] = []
  var places: [String: Int] = [:]
  for finding in findings {
    let key = finding.groupKey(by)
    if let place = places[key] {
      groups[place].findings.append(finding)
    } else {
      places[key] = groups.count
      groups.append(ReviewGroup(by: by, key: key, sample: finding, findings: [finding]))
    }
  }
  return reviewSorted(groups) { left, right in
    if by == .severity {
      return reviewOrder(reviewRank(left.sample.severity), reviewRank(right.sample.severity))
    }
    let size = reviewOrder(right.findings.count, left.findings.count)
    return size != .orderedSame ? size : left.key.localizedCompare(right.key)
  }
}

struct ReviewSeverityCount: Identifiable {
  let severity: String
  let count: Int

  var id: String { severity }
}

/// How many of these there are at each severity, worst first, without the ones there are none of.
func reviewSeverityCounts(_ findings: [ReviewFinding]) -> [ReviewSeverityCount] {
  reviewSeverities
    .map { severity in
      ReviewSeverityCount(severity: severity, count: findings.filter { $0.severity == severity }.count)
    }
    .filter { $0.count > 0 }
}

/// What the reader chose on a review page: its tab, the review shown, and what its list of findings shows and
/// has ticked. An address opens it; the page keeps it, so a finding opened and closed comes back to it.
struct ReviewViewState: Equatable {
  var tab = "findings"
  /// "" is the latest review.
  var reviewID = ""
  /// Nil until chosen: the list then follows what there is to decide.
  private(set) var list: ReviewList?
  var severity = "" {
    didSet { if severity != oldValue { closeGroup() } }
  }
  var track = "" {
    didSet { if track != oldValue { closeGroup() } }
  }
  var grouping = ReviewGrouping.flat {
    didSet { if grouping != oldValue { closeGroup() } }
  }
  /// The key of the group the reader opened.
  var group = "" {
    didSet { if group != oldValue { visible = reviewPageSize } }
  }
  var search = "" {
    didSet { if search != oldValue { visible = reviewPageSize } }
  }
  var selecting = false {
    didSet { if !selecting { ticked = [] } }
  }
  var ticked: Set<String> = []
  var visible = reviewPageSize

  init() {}

  init(query: [String: String]) {
    tab = reviewTabs.first { $0 == query["tab"] } ?? "findings"
    reviewID = query["review"] ?? ""
    list = ReviewList(rawValue: query["show"] ?? "")
    severity = reviewSeverities.first { $0 == query["severity"] } ?? ""
    track = reviewTrackKinds.first { $0 == query["track"] } ?? ""
    grouping = ReviewGrouping.listChoices.first { $0.rawValue == query["by"] } ?? .flat
    group = grouping == .flat ? "" : query["in"] ?? ""
    search = query["q"] ?? ""
  }

  /// A list holds one kind of decision, so its ticks leave with it.
  mutating func show(_ next: ReviewList) {
    list = next
    ticked = []
    closeGroup()
  }

  /// Another tab starts the findings from the top again.
  mutating func open(tab next: String) {
    guard next != tab else { return }
    tab = next
    list = nil
    severity = ""
    track = ""
    grouping = .flat
    search = ""
  }

  mutating func tick(_ findings: [ReviewFinding], _ on: Bool) {
    for finding in findings {
      if on { ticked.insert(finding.id) } else { ticked.remove(finding.id) }
    }
  }

  /// Whether the severity, the track and the search leave this one; `search` comes trimmed and lowercased.
  func keeps(_ finding: ReviewFinding, search: String) -> Bool {
    if !severity.isEmpty && finding.severity != severity { return false }
    if !track.isEmpty && finding.track != track { return false }
    if search.isEmpty { return true }
    let texts = [finding.title, finding.location, finding.ruleTitle, finding.ticketKey]
    return texts.contains { $0.lowercased().contains(search) }
  }

  private mutating func closeGroup() {
    group = ""
    visible = reviewPageSize
  }
}

/// The list of findings as the reader's choices leave it.
struct ReviewListing {
  let findings: [ReviewFinding]
  let list: ReviewList
  let grouping: ReviewGrouping
  /// The tracks that found something.
  let tracks: [String]
  /// Every group of what the filters leave.
  let groups: [ReviewGroup]
  /// The group the reader opened.
  let group: ReviewGroup?
  /// Everything the filters leave, in the open group when there is one.
  let shown: [ReviewFinding]
  let filtering: Bool
  let selectable: Bool
  let selecting: Bool
  let selected: [ReviewFinding]

  init(_ findings: [ReviewFinding], state: ReviewViewState, canDecide: Bool) {
    self.findings = findings
    let undecided = findings.contains { $0.decision == "new" }
    let list = state.list ?? (canDecide && undecided ? .new : .all)
    let search = state.search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let filtered = reviewSorted(findings.filter { finding in
      (list == .all || finding.decision == list.rawValue) && state.keeps(finding, search: search)
    }, by: reviewUrgency)
    let groups = reviewGroups(filtered, by: state.grouping)
    let group = groups.first { $0.key == state.group }
    let selectable = canDecide && (list == .new || list == .ignored)
    self.list = list
    self.grouping = state.grouping
    self.tracks = reviewTrackKinds.filter { kind in findings.contains { $0.track == kind } }
    self.groups = groups
    self.group = group
    self.shown = group?.findings ?? filtered
    self.filtering = !search.isEmpty || !state.severity.isEmpty || !state.track.isEmpty
    self.selectable = selectable
    self.selecting = selectable && state.selecting
    self.selected = selectable
      ? findings.filter { $0.decision == list.rawValue && state.ticked.contains($0.id) }
      : []
  }

  var grouped: Bool { grouping != .flat && group == nil }

  func count(_ list: ReviewList) -> Int {
    list == .all ? findings.count : findings.filter { $0.decision == list.rawValue }.count
  }

  /// What still needs a decision and everything are always offered; the others once they hold something.
  var lists: [ReviewList] {
    ReviewList.allCases.filter { $0 == .new || $0 == .all || $0 == list || count($0) > 0 }
  }

  var showsFilters: Bool { count(list) >= reviewFiltersFrom || filtering || grouping != .flat }

  /// What the decision bar acts on: the ticked ones, or everything still to decide.
  var acting: [ReviewFinding] {
    if !selected.isEmpty { return selected }
    return list == .new ? shown : []
  }

  /// Stays while somebody types a search, so the page is not rebuilt under the keyboard.
  var showsDecisionBar: Bool { selectable && (list == .new ? count(.new) > 0 : selecting) }
}
