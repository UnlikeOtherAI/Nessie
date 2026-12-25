import NessieUI
import SwiftUI

/// A changed text line by line, in the letters a file is read in (`LineDiffView` on the web).
struct AdminTextDiff: View {
  let lines: [AdminDiffLine]

  var body: some View {
    NessieTextDiff(
      lines.map { line in
        let run = NessieRichRun(line.text + "\n", code: true)
        switch line.kind {
        case .same: return NessieTextChange(.same, run)
        case .removed: return NessieTextChange(.removed, run)
        case .added: return NessieTextChange(.added, run)
        }
      },
      names: NessieTextDiffNames(removed: docsText("versions.removed"), added: docsText("versions.added")))
  }
}
