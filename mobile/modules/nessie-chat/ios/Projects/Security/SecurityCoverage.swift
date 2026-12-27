import NessieUI
import SwiftUI

/// How far a review looked: the files it read, each rule it checked and what it cannot tell.
struct SecurityCoverage: View {
  let coverage: ChatValue

  var body: some View {
    let files = coverage["files"]
    if files != .null {
      NessieSectionHeader(deepText("coverage.files.title"))
      Text(deepText("coverage.files.text", ["total": String(files["total"].count)]))
        .nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieStatGrid {
        ForEach(["checked", "context", "leftOut"], id: \.self) { kind in
          NessieStatTile(
            deepText("coverage.files." + kind), value: String(files[kind].count),
            caption: deepText("coverage.files." + kind + "Detail"))
        }
      }
      .nessiePageMargin()
    }
    NessieSection(deepText("coverage.rules.title"), footer: deepText("coverage.rules.text")) {
      ForEach(coverage["rules"].items, id: \.self) { rule in
        let problems = rule["problems"].count
        NessieListRow(
          rule["title"].text,
          subtitle: deepText("coverage.rules.narrow", [
            "checked": String(rule["checked"].count), "passed": String(rule["passed"].count),
            "problems": String(problems), "undecided": String(rule["undecided"].count)
          ]),
          leading: .dot(problems > 0 ? .danger : .success))
      }
    }
    if !coverage["limits"].items.isEmpty {
      NessieSection(deepText("coverage.limits.title")) {
        ForEach(Array(coverage["limits"].items.enumerated()), id: \.offset) { _, limit in
          NessieListRow(limit.text)
        }
      }
    }
  }
}
