import NessieUI
import SwiftUI

/// Under the list: what to do with what is ticked, or with everything still to decide.
struct ReviewDecisionBar: View {
  let listing: ReviewListing
  let busy: Bool
  let clear: () -> Void
  /// Ignores the findings, or stops ignoring them.
  let ignore: ([ReviewFinding], Bool) -> Void
  let createTickets: ([ReviewFinding]) -> Void

  var body: some View {
    let selected = listing.selected
    let acting = listing.acting
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      // With nothing ticked the bar is about everything still to decide.
      Text(selected.isEmpty && !acting.isEmpty
        ? projectsCount("deepTest.triage.undecided", acting.count)
        : ticketsText("ticketTriage.selected", ["count": String(selected.count)]))
        .nessieText(.label, .inkMuted)
      if listing.selecting && selected.isEmpty {
        Text(deepText(listing.list == .new ? "triage.hint" : "triage.restoreHint")).nessieText(.caption, .inkSubtle)
      }
      if !acting.isEmpty {
        NessieButtonRow {
          if !selected.isEmpty {
            NessieButton(deepText("triage.clear"), variant: .plain, size: .compact, action: clear)
              .disabled(busy)
            NessieButton(
              deepText(listing.list == .new ? "triage.ignore" : "triage.restore"), size: .compact
            ) { ignore(selected, listing.list == .new) }
              .disabled(busy)
          }
          // Quiet until something is ticked: most people want tickets for some of it, not for all.
          NessieButton(
            projectsCount("deepTest.triage." + (selected.isEmpty ? "createAll" : "createSelected"), acting.count),
            variant: selected.isEmpty ? .secondary : .primary, size: .compact
          ) { createTickets(acting) }
            .disabled(busy)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
