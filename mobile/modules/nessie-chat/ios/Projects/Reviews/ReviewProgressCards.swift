import NessieUI
import SwiftUI

/// How each track of a review is getting on, and what can be done about one that runs, waits or stopped.
struct ReviewProgressCards: View {
  let review: ChatValue
  let busy: Bool
  /// Takes an action and a track. Nil for somebody who may only look.
  let control: ((String, String) -> Void)?

  var body: some View {
    let parts = review["parts"].items
    if parts.count == 1 {
      whole(parts, only: parts[0])
    } else {
      whole(parts, only: nil)
      ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
        card(part)
      }
    }
    if ["preparing", "running"].contains(review["state"].text) {
      Text(deepText("review.runningNote")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
  }

  private func counted(_ done: Int, _ total: Int) -> String {
    deepText("review.progressCount", ["done": String(done), "total": String(total)])
  }

  private func percent(_ fraction: Double) -> String {
    String(Int((fraction * 100).rounded())) + "%"
  }

  /// The whole review. Its only track is the same thing, so that track's reason and controls are here too.
  @ViewBuilder private func whole(_ parts: [ChatValue], only: ChatValue?) -> some View {
    let done = parts.reduce(0) { $0 + $1["done"].count }
    let total = parts.reduce(0) { $0 + $1["total"].count }
    let reason = only.map(why) ?? ""
    let actions = only.map(offered) ?? []
    if total > 0 || !reason.isEmpty || !actions.isEmpty {
      NessieCard {
        if total > 0 { bar(done: done, total: total) }
        if !reason.isEmpty { Text(reason).nessieText(.caption, .inkSubtle) }
        if let only { controls(only, actions) }
      }
      .nessiePageMargin()
    }
  }

  @ViewBuilder private func bar(done: Int, total: Int) -> some View {
    let fraction = Double(done) / Double(total)
    Text(deepText("review.progress")).nessieText(.label, .ink)
    NessieProgressBar(value: fraction, label: deepText("review.progress"))
    Text(counted(done, total) + " (" + percent(fraction) + ")").nessieText(.caption, .inkSubtle)
  }

  /// A track that has not said how it stands is where its review is.
  private func standing(_ part: ChatValue) -> (state: String, paused: Bool) {
    let own = !part["state"].text.isEmpty
    return own
      ? (part["state"].text, part["paused"].yes)
      : (review["state"].text, review["paused"].yes)
  }

  private func fraction(_ part: ChatValue) -> Double {
    if case .number(let completion) = part["completion"] { return min(max(completion, 0), 1) }
    let total = part["total"].count
    if total <= 0 { return part["state"].text == "finished" ? 1 : 0 }
    return min(max(Double(part["done"].count) / Double(total), 0), 1)
  }

  private func card(_ part: ChatValue) -> some View {
    let kind = part["kind"].text
    let (state, paused) = standing(part)
    let pill = reviewStatePill(state, paused: paused)
    let progress = fraction(part)
    let reason = why(part)
    return NessieCard {
      HStack(spacing: NessieSpace.s8) {
        NessiePill(reviewTrackName(kind), tone: reviewTrackTone(kind))
        NessiePill(pill.text, tone: pill.tone)
      }
      Text(status(part, state: state, paused: paused) + " · " + percent(progress)).nessieText(.caption, .inkMuted)
      NessieProgressBar(value: progress, label: reviewTrackName(kind))
      Text(projectsCount("deepTest.tracks.findingsCount", part["findings"].count)).nessieText(.caption, .inkSubtle)
      if !reason.isEmpty { Text(reason).nessieText(.caption, .inkSubtle) }
      controls(part, offered(part))
    }
    .nessiePageMargin()
  }

  private func status(_ part: ChatValue, state: String, paused: Bool) -> String {
    if noRules(part, state: state) || part["total"].count == 0 {
      return reviewStatePill(state, paused: paused).text
    }
    let stage = part["decepticonStage"].text
    if part["kind"].text == "decepticon" && !stage.isEmpty { return stage }
    return counted(part["done"].count, part["total"].count)
  }

  private func noRules(_ part: ChatValue, state: String) -> Bool {
    state == "failed" && part["decepticonStage"].text == "misconfigured"
  }

  /// Why a track needs somebody. The two reasons people meet most have words of their own.
  private func why(_ part: ChatValue) -> String {
    let state = standing(part).state
    if noRules(part, state: state) { return deepText("tracks.reason.noRules") }
    let unfinished = part["total"].count - part["done"].count
    if state == "stuck" && unfinished > 0 {
      return projectsCount("deepTest.tracks.reason.unfinished", unfinished)
    }
    return ["failed", "preparing", "stuck"].contains(state) ? part["statusReason"].text : ""
  }

  /// What can be done with a track: the action DeepTest takes, and its word.
  private func offered(_ part: ChatValue) -> [(action: String, word: String)] {
    guard control != nil, !review["jobId"].text.isEmpty else { return [] }
    let (state, paused) = standing(part)
    var actions: [(action: String, word: String)] = []
    if state == "running" { actions.append(("pause", "pause")) }
    if paused { actions.append(("resume", "resume")) }
    // DeepTest can only try a failed track again when it is Decepticon's.
    if state == "stuck" || (state == "failed" && part["kind"].text == "decepticon") {
      actions.append(("retry-blocked", "retry"))
    }
    if paused || ["preparing", "running", "stuck"].contains(state) { actions.append(("cancel", "cancel")) }
    return actions
  }

  @ViewBuilder private func controls(
    _ part: ChatValue, _ actions: [(action: String, word: String)]
  ) -> some View {
    if !actions.isEmpty {
      NessieButtonRow {
        ForEach(actions, id: \.action) { each in
          NessieButton(deepText("tracks.control." + each.word), size: .compact) {
            control?(each.action, part["kind"].text)
          }
          .disabled(busy)
        }
      }
    }
  }
}
