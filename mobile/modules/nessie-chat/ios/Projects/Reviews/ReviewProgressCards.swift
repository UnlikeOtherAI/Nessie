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
    let total = parts.reduce(0) { $0 + $1["total"].count }
    // With one track its own card says the same.
    if total > 0, parts.count > 1 { overall(done: parts.reduce(0) { $0 + $1["done"].count }, total: total) }
    ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
      card(part)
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

  private func overall(done: Int, total: Int) -> some View {
    let fraction = Double(done) / Double(total)
    return NessieCard {
      Text(deepText("review.progress")).nessieText(.label, .ink)
      NessieProgressBar(value: fraction, label: deepText("review.progress"))
      Text(counted(done, total) + " (" + percent(fraction) + ")").nessieText(.caption, .inkSubtle)
    }
    .nessiePageMargin()
  }

  private func fraction(_ part: ChatValue) -> Double {
    if case .number(let completion) = part["completion"] { return min(max(completion, 0), 1) }
    let total = part["total"].count
    if total <= 0 { return part["state"].text == "finished" ? 1 : 0 }
    return min(max(Double(part["done"].count) / Double(total), 0), 1)
  }

  private func card(_ part: ChatValue) -> some View {
    let kind = part["kind"].text
    let own = !part["state"].text.isEmpty
    let state = own ? part["state"].text : review["state"].text
    let paused = own ? part["paused"].yes : review["paused"].yes
    let pill = reviewStatePill(state, paused: paused)
    let progress = fraction(part)
    let reason = why(part, state: state)
    return NessieCard {
      HStack(spacing: NessieSpace.s8) {
        NessiePill(reviewTrackName(kind), tone: reviewTrackTone(kind))
        NessiePill(pill.text, tone: pill.tone)
      }
      Text(status(part, state: state, paused: paused) + " · " + percent(progress)).nessieText(.caption, .inkMuted)
      NessieProgressBar(value: progress, label: reviewTrackName(kind))
      Text(projectsCount("deepTest.tracks.findingsCount", part["findings"].count)).nessieText(.caption, .inkSubtle)
      if let control, !review["jobId"].text.isEmpty {
        controls(kind: kind, state: state, paused: paused) { control($0, kind) }
      }
      if !reason.isEmpty { Text(reason).nessieText(.caption, .inkSubtle) }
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
  private func why(_ part: ChatValue, state: String) -> String {
    if noRules(part, state: state) { return deepText("tracks.reason.noRules") }
    let unfinished = part["total"].count - part["done"].count
    if state == "stuck" && unfinished > 0 {
      return projectsCount("deepTest.tracks.reason.unfinished", unfinished)
    }
    return ["failed", "preparing", "stuck"].contains(state) ? part["statusReason"].text : ""
  }

  private func controls(kind: String, state: String, paused: Bool, run: @escaping (String) -> Void) -> some View {
    // DeepTest can only try a failed track again when it is Decepticon's.
    let retries = state == "stuck" || (state == "failed" && kind == "decepticon")
    let cancels = paused || ["preparing", "running", "stuck"].contains(state)
    return NessieButtonRow {
      if state == "running" {
        NessieButton(deepText("tracks.control.pause"), size: .compact) { run("pause") }.disabled(busy)
      }
      if paused {
        NessieButton(deepText("tracks.control.resume"), size: .compact) { run("resume") }.disabled(busy)
      }
      if retries {
        NessieButton(deepText("tracks.control.retry"), size: .compact) { run("retry-blocked") }.disabled(busy)
      }
      if cancels {
        NessieButton(deepText("tracks.control.cancel"), size: .compact) { run("cancel") }.disabled(busy)
      }
    }
  }
}
