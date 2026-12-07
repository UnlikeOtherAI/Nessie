import CoreGraphics
import Foundation

func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
  if !condition() {
    fputs("FAIL: \(message)\n", stderr)
    exit(1)
  }
}

// Narrow split width (700pt): 45% floor is 315pt, floor(380) would violate minDetailWidth=360,
// so max width caps at 700 - 360 = 340pt.
let b700 = PadColumnSizing.bounds(for: 700)
expect(b700 == 240...340, "expected 700pt bounds 240...340, got \(b700)")
expect(PadColumnSizing.clamp(100, totalWidth: 700) == 240, "clamp low on 700pt")
expect(PadColumnSizing.clamp(500, totalWidth: 700) == 340, "clamp high on 700pt")

// 820pt: 820 - 360 = 460pt, 45% of 820 = 369 -> max(380, 369) = 380pt.
let b820 = PadColumnSizing.bounds(for: 820)
expect(b820 == 240...380, "expected 820pt bounds 240...380, got \(b820)")

// 1032pt (iPad Air 13 portrait / standard regular): 45% = 464pt <= 520 and <= 1032-360 = 672.
let b1032 = PadColumnSizing.bounds(for: 1032)
expect(b1032 == 240...464, "expected 1032pt bounds 240...464, got \(b1032)")

// 1376pt (iPad Pro 13 landscape): 45% = 619pt -> capped at 520pt.
let b1376 = PadColumnSizing.bounds(for: 1376)
expect(b1376 == 240...520, "expected 1376pt bounds 240...520, got \(b1376)")

// Default resolution and stored fraction round-trip.
expect(PadColumnSizing.resolvedWidth(storedFraction: nil, totalWidth: 1032) == 320, "default 320pt")
expect(PadColumnSizing.resolvedWidth(storedFraction: -0.5, totalWidth: 1032) == 320, "negative fraction falls back")
expect(PadColumnSizing.resolvedWidth(storedFraction: .nan, totalWidth: 1032) == 320, "NaN fraction falls back")
let frac = PadColumnSizing.fraction(for: 412, totalWidth: 1032)
expect(PadColumnSizing.resolvedWidth(storedFraction: frac, totalWidth: 1032) == 412, "round-trip fraction on 1032pt")
expect(PadColumnSizing.resolvedWidth(storedFraction: 0.9, totalWidth: 1032) == 464, "clamped stored fraction")

// Section-scoped storage keys matching the web's independent per-section sidebar widths.
expect(PadColumnSizing.storageKey(section: "channels") == "nessie.pad.sidebarFraction.channels", "channels key")
expect(PadColumnSizing.storageKey(section: "projects") == "nessie.pad.sidebarFraction.projects", "projects key")
expect(PadColumnSizing.storageKey(section: "admin") != PadColumnSizing.storageKey(section: "channels"), "independent section keys")
expect(PadColumnSizing.storageKey(section: nil) == "nessie.pad.sidebarFraction.channels", "nil section default")
expect(PadColumnSizing.storageKey(section: "  ") == "nessie.pad.sidebarFraction.channels", "blank section default")

// Splitter hit-testing: pass through touches when resting so edge back-swipes and row taps are not stolen.
let splitterBounds = CGRect(x: 0, y: 0, width: PadColumnSizing.hitWidth, height: 800)
let centerPoint = CGPoint(x: splitterBounds.midX, y: splitterBounds.midY)
let topSeamPoint = CGPoint(x: splitterBounds.midX, y: 40)
expect(
  !PadColumnSizing.splitterClaimsPoint(centerPoint, in: splitterBounds, isPillVisible: false, isHoverEvent: false),
  "hidden splitter must not intercept touches"
)
expect(
  !PadColumnSizing.splitterClaimsPoint(topSeamPoint, in: splitterBounds, isPillVisible: true, isHoverEvent: false),
  "visible pill only intercepts touches inside its centered pill hit rect"
)
expect(
  PadColumnSizing.splitterClaimsPoint(centerPoint, in: splitterBounds, isPillVisible: true, isHoverEvent: false),
  "visible pill claims touches on the pill itself"
)
expect(
  PadColumnSizing.splitterClaimsPoint(topSeamPoint, in: splitterBounds, isPillVisible: false, isHoverEvent: true),
  "trackpad hover along the seam still claims hover events"
)

// Gesture arbitration: defer detail edge back-swipe and vertical list scroll, allow resize in non-pop direction or on revealed pill.
expect(
  !PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: 2, y: 24), velocity: .zero,
    startedOnVisiblePill: false, startedInDetail: false, canDetailPop: false, isRTL: false
  ),
  "vertical drag near seam must scroll rather than resize"
)
expect(
  !PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: 16, y: 1), velocity: .zero,
    startedOnVisiblePill: false, startedInDetail: true, canDetailPop: true, isRTL: false
  ),
  "LTR rightward drag from pushed detail leading edge defers to interactivePopGestureRecognizer"
)
expect(
  !PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: -16, y: 1), velocity: .zero,
    startedOnVisiblePill: false, startedInDetail: true, canDetailPop: true, isRTL: true
  ),
  "RTL leftward drag from pushed detail leading edge defers to interactivePopGestureRecognizer"
)
expect(
  PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: -16, y: 1), velocity: .zero,
    startedOnVisiblePill: false, startedInDetail: true, canDetailPop: true, isRTL: false
  ),
  "LTR leftward drag into primary column still resizes even when detail can pop"
)
expect(
  PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: 16, y: 1), velocity: .zero,
    startedOnVisiblePill: false, startedInDetail: true, canDetailPop: false, isRTL: false
  ),
  "root detail without back stack allows rightward column widening"
)
expect(
  PadColumnSizing.shouldBeginSeamPan(
    translation: CGPoint(x: 16, y: 1), velocity: .zero,
    startedOnVisiblePill: true, startedInDetail: true, canDetailPop: true, isRTL: false
  ),
  "dragging an already revealed pill works in both directions"
)

// Section-bound resize session prevents committing under a different section after a mid-drag switch or cancel.
let session = PadColumnResizeSession(section: "projects", startWidth: 320)
expect(
  session.commitStorageKey(endedNormally: true, currentSection: "projects") == "nessie.pad.sidebarFraction.projects",
  "commit saves to the section captured when drag began"
)
expect(
  session.commitStorageKey(endedNormally: true, currentSection: "admin") == nil,
  "mid-drag section switch must not overwrite the destination section"
)
expect(
  session.commitStorageKey(endedNormally: false, currentSection: "projects") == nil,
  "cancelled drag must not commit"
)

// Unrestricted Apple SF Symbols for Meta/Facebook channels and cross-platform icon lane parity.
expect(menuSymbols["facebook-messenger"] == "bubble.left", "facebook-messenger uses unrestricted bubble.left")
expect(menuSymbols["facebook"] == "bubble.left", "facebook uses unrestricted bubble.left")

let laneFixtureJSON = """
[
  {"id":"h1","kind":"header","depth":0,"title":"Outbox","commands":[]},
  {"id":"o1","kind":"row","depth":0,"title":"To review","commands":[]},
  {"id":"o2","kind":"row","depth":0,"title":"Scheduled","icon":"clock","commands":[]},
  {"id":"o3","kind":"fold","depth":0,"title":"More","commands":[]},
  {"id":"o4","kind":"row","depth":1,"title":"Nested no icon","commands":[]},
  {"id":"h2","kind":"header","depth":0,"title":"Lists","commands":[]},
  {"id":"l1","kind":"row","depth":0,"title":"All lists","commands":[]},
  {"id":"l2","kind":"row","depth":0,"title":"Custom","commands":[]},
  {"id":"l3","kind":"row","depth":0,"title":"Folder","commands":[]},
  {"id":"l4","kind":"row","depth":1,"title":"Board","icon":"columns","commands":[]},
  {"id":"l5","kind":"row","depth":1,"title":"Plain child","commands":[]}
]
"""
let entries = try JSONDecoder().decode([MenuEntry].self, from: Data(laneFixtureJSON.utf8))
let lanes = menuIconLanes(entries)
expect(lanes == Set(["o1", "o2", "l4", "l5"]), "unexpected iOS icon lanes: \(lanes)")

print("pad-column-sizing: all checks passed")
