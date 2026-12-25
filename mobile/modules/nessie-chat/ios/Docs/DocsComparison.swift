import NessieUI
import SwiftUI

/// Two texts as one: the words only the older one has, the words only the newer one has, and everything between.
struct DocsComparison: View {
  let changes: [DocsChange]

  var body: some View {
    NessieTextDiff(changes.map(\.shown), names: DocsComparison.names)
  }

  static var names: NessieTextDiffNames {
    NessieTextDiffNames(
      removed: docsText("versions.removed"), added: docsText("versions.added"),
      formatting: docsText("versions.formatting"))
  }
}

extension DocsChange {
  fileprivate var shown: NessieTextChange {
    let has = Set(marks.components(separatedBy: "|"))
    let run = NessieRichRun(
      text, bold: has.contains("bold") || marks.contains("heading-"), italic: has.contains("italic"),
      code: has.contains("code"), strike: has.contains("strike"), underline: has.contains("underline"))
    switch kind {
    case .same: return NessieTextChange(.same, run)
    case .removed: return NessieTextChange(.removed, run)
    case .added: return NessieTextChange(.added, run)
    case .formatting: return NessieTextChange(.formatting, run)
    }
  }
}
