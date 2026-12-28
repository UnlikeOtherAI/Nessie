import Foundation

// The review pages' rules, run without an app, on made-up findings.
var failures = 0
func expect<Value: Equatable>(_ name: String, _ got: Value, _ want: Value) {
  if got == want { return }
  failures += 1
  print("FAIL \(name): got \(got), wanted \(want)")
}

func value(_ json: String) -> ChatValue {
  ChatValue.decodeJSON(Data(json.utf8)) ?? .null
}

func finding(
  _ id: String, _ severity: String, _ decision: String, rule: String = "access", area: String = "src/orders",
  track: String = "security"
) -> ReviewFinding {
  ReviewFinding(value("""
    {"id":"\(id)","title":"Finding \(id)","severity":"\(severity)","decision":"\(decision)","track":"\(track)",
     "where":"\(area)/\(id).ts:1","area":"\(area)","confidence":"likely",
     "rule":{"key":"\(rule)","title":"Rule \(rule)"}}
    """))
}

let findings = [
  finding("a", "low", "new", rule: "defaults", area: "config"),
  finding("b", "critical", "new"),
  finding("c", "high", "ticket"),
  finding("d", "high", "new", rule: "defaults"),
  finding("e", "medium", "ignored", track: "architecture")
]

var state = ReviewViewState()
var listing = ReviewListing(findings, state: state, canDecide: true)
expect("what needs a decision comes first", listing.list, .new)
expect("worst first", listing.shown.map(\.id), ["b", "d", "a"])
expect("every list that holds something", listing.lists, [.new, .ticket, .ignored, .all])
expect("everything to decide is acted on", listing.acting.map(\.id), ["b", "d", "a"])
expect("few findings need no filters", listing.showsFilters, false)
expect("both tracks", listing.tracks, ["security", "architecture"])
expect("a reader starts at everything", ReviewListing(findings, state: state, canDecide: false).list, .all)
expect("a reader has no bar", ReviewListing(findings, state: state, canDecide: false).showsDecisionBar, false)

state.selecting = true
state.tick([findings[0], findings[2]], true)
listing = ReviewListing(findings, state: state, canDecide: true)
expect("only the list's own findings count as ticked", listing.selected.map(\.id), ["a"])
state.search = "  RULE ACCESS "
listing = ReviewListing(findings, state: state, canDecide: true)
expect("search looks at the rule, whatever the case", listing.shown.map(\.id), ["b"])
expect("a hidden tick stays", listing.selected.map(\.id), ["a"])
state.show(.all)
expect("another list drops the ticks", state.ticked, [])
state.search = ""

state.grouping = .severity
listing = ReviewListing(findings, state: state, canDecide: true)
expect("severity groups keep their order", listing.groups.map { $0.sample.severity },
  ["critical", "high", "medium", "low"])
state.grouping = .rule
listing = ReviewListing(findings, state: state, canDecide: true)
expect("other groups are largest first", listing.groups.map(\.findings.count), [2, 2, 1])
expect("a group is named as the server names it", findings[1].groupKey(.rule), "security|rule|access")
expect("one epic for a whole review", findings[1].groupKey(.review), "security|review|")
state.group = listing.groups[0].key
listing = ReviewListing(findings, state: state, canDecide: true)
expect("an open group shows its own", listing.shown.count, 2)
state.severity = "low"
expect("another filter closes the group", state.group, "")

let opened = ReviewViewState(query: ["tab": "reviews", "show": "ignored", "by": "area", "severity": "nonsense"])
expect("an address opens its tab", opened.tab, "reviews")
expect("an address opens its list", opened.list, .ignored)
expect("an address opens its grouping", opened.grouping, .area)
expect("what is no severity filters nothing", opened.severity, "")

var draft = RepositoryDraft(security: true)
draft.address = "https://token@example.com/team/shop.git"
draft.token = "made-up"
expect("an address may not carry a token", draft.filled, false)
draft.address = "northwind/shop"
expect("GitHub takes owner and name", draft.filled, true)
draft.host = "git"
expect("another server wants a whole address", draft.filled, false)

let kept = RepositoryDraft(
  current: value(#"{"label":"northwind/shop","host":"github","branch":"main","hasToken":true}"#), security: true)
expect("a stored token serves the same repository", kept.ready, true)
var moved = kept
moved.address = "northwind/other"
expect("another repository wants its own token", moved.filled, false)
moved.token = "made-up"
expect("and permission", moved.ready, false)
moved.allowed = true
expect("given both, it is ready", moved.ready, true)

var scope = ReviewScope(project: value(#"{"defaultTracks":["architecture","security"]}"#))
expect("tracks go in their own order",
  scope.request(security: true)["tracks"] as? [String] ?? [], ["security", "architecture"])
expect("an ordinary project names no track", scope.request(security: false)["tracks"] == nil, true)
scope.partial = true
scope.changedSince = " "
expect("changes need somewhere to count from", scope.ready, false)

if failures > 0 {
  print("\(failures) review checks failed")
  exit(1)
}
print("native review pages: lists, groups, ticks, repository and scope check out")
