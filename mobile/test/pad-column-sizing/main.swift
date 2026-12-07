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

print("pad-column-sizing: all checks passed")
