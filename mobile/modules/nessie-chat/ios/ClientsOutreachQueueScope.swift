import NessieUI
import SwiftUI

func reachStageName(_ summary: ChatValue, _ stage: String) -> String {
  summary["lifecycle"].items.first { $0["key"].text == stage }?["label"].text ?? stage
}

/// What narrows the list from outside the filter sheet, each with its own way out.
struct ReachScopeChips: View {
  let criteria: [String: String]
  let summary: ChatValue
  let requests: [String: String]
  let clear: (String) -> Void

  var body: some View {
    if ["unsent", "lifecycle", "request"].contains(where: { criteria[$0] != nil }) {
      NessieChipStrip {
        if criteria["unsent"] != nil {
          NessieChip(reachText("b.sales.unsent"), onRemove: { clear("unsent") })
        }
        if let stage = criteria["lifecycle"] {
          NessieChip(reachStageName(summary, stage), onRemove: { clear("lifecycle") })
        }
        if let request = criteria["request"] {
          NessieChip(reachText("b.queue.requestChip", ["request": requests[request] ?? ""]),
            onRemove: { clear("request") })
        }
      }
    }
  }
}

struct ReachQueueEmpty: View {
  let api: ChatAPI
  let criteria: [String: String]
  let counts: ChatValue
  let openStage: (String) -> Void
  let openQueue: () -> Void

  private var view: String { criteria["view"] ?? "" }

  /// No agent has prepared anything for this reader yet.
  private var firstTime: Bool {
    view == "to_review"
      && ["delivery", "lifecycle", "unsent", "request", "conversationId", "contactId"].allSatisfy { criteria[$0] == nil }
      && counts != .null && reachViews.allSatisfy { counts[$0].count < 1 }
  }

  var body: some View {
    if criteria["delivery"] != nil {
      NessieEmptyState(reachText("b.tracking.noMatches"))
    } else if criteria["mine"] != nil {
      NessieEmptyState(reachText("b.empty.mine"))
    } else if firstTime {
      NessieEmptyState(reachText("b.empty.firstTitle"), message: reachText("b.empty.firstBody"))
    } else if let stage = criteria["lifecycle"] {
      NessieEmptyState(reachText("b.empty.lifecycle")) {
        VStack(spacing: NessieSpace.s8) {
          ClientsInboxReplacementStage(api: api, stage: stage, open: openStage)
          NessieButton(reachText("b.empty.openQueue"), variant: .secondary, action: openQueue)
        }
      }
    } else {
      NessieEmptyState(reachText("b.empty." + (criteria["unsent"] != nil && view.isEmpty ? "unsent" : view)))
    }
  }
}
