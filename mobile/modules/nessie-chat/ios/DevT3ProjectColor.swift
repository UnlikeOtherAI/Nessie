import NessieUI
import SwiftUI

// T3's ProjectIconColor order is part of the project-name hash. The two shades of each project
// colour keep the letters readable on the tinted tile in light and dark appearances.
private let projectColors: [(name: String, light: String, dark: String)] = [
  ("gray", "#374151", "#9ca3af"),
  ("red", "#991b1b", "#f87171"),
  ("orange", "#9a3412", "#fb923c"),
  ("amber", "#92400e", "#fbbf24"),
  ("yellow", "#854d0e", "#facc15"),
  ("lime", "#3f6212", "#a3e635"),
  ("green", "#166534", "#4ade80"),
  ("emerald", "#065f46", "#34d399"),
  ("teal", "#115e59", "#2dd4bf"),
  ("cyan", "#155e75", "#22d3ee"),
  ("sky", "#075985", "#38bdf8"),
  ("blue", "#1e40af", "#60a5fa"),
  ("indigo", "#3730a3", "#818cf8"),
  ("violet", "#5b21b6", "#a78bfa"),
  ("purple", "#6b21a8", "#c084fc"),
  ("fuchsia", "#86198f", "#e879f9"),
  ("pink", "#9d174d", "#f472b6"),
  ("rose", "#9f1239", "#fb7185"),
]

func devT3ProjectInk(_ name: String, project: String, dark: Bool) -> Color? {
  let color = projectColors.first { $0.name == name } ?? {
    // Older snapshots can have the initials without a colour. Match T3's NFKC code point hash.
    let seed = project.precomposedStringWithCompatibilityMapping
      .trimmingCharacters(in: .whitespacesAndNewlines).lowercased(with: Locale(identifier: "en_US"))
    let index = (seed.isEmpty ? "project" : seed).unicodeScalars.reduce(0) {
      ($0 * 31 + Int($1.value)) % projectColors.count
    }
    return projectColors[index]
  }()
  return NessieColor.css(dark ? color.dark : color.light)
}
