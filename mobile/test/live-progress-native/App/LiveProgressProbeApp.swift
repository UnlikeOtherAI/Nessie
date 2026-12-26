import ActivityKit
import NessieUI
import SwiftUI

/// Puts live progress on this simulator the way the server's pushes do, one state for each button.
@main
struct LiveProgressProbeApp: App {
  @State private var opened = ""

  init() {
    guard #available(iOS 17.2, *) else { return }
    if let origin = ProcessInfo.processInfo.environment["LIVE_PROGRESS_ORIGIN"] {
      LiveProgressCenter.shared.configure(apiOrigin: origin)
    }
    LiveProgressCenter.shared.start()
  }

  var body: some Scene {
    WindowGroup {
      ProbeScreen(opened: opened).onOpenURL { opened = $0.absoluteString }
    }
  }
}

private typealias Content = NessieLiveProgressAttributes.ContentState

private func content(
  _ state: String, parts: String = "steps", title: String? = nil, detail: String? = nil, detailKey: String? = nil,
  done: Int, of total: Int, step: (Int, Int, String)? = nil, fraction: Double? = nil
) -> Content {
  Content(
    state: state, parts: parts, title: title, detail: detail, detailKey: detailKey, done: done, total: total,
    fraction: fraction ?? (total == 0 ? 0 : Double(done) / Double(total)), stepDone: step?.0, stepTotal: step?.1,
    stepUnit: step?.2, changedAt: Int(Date().timeIntervalSince1970))
}

/// Made on each press, so a card says when it was put there.
private func states() -> [(String, Content)] { [
  ("Working", content("working", title: "Release 2.4", detail: "Signing the installers", done: 3, of: 8)),
  ("Counted step", content(
    "working", title: "Release 2.4", detail: "Translating the guides", done: 4, of: 8, step: (17, 41, "languages"),
    fraction: 0.55)),
  ("Tickets", content("working", parts: "tickets", detail: "Fix the login page", done: 2, of: 5)),
  ("In a column", content(
    "waiting", title: "Fix the login page", detail: "Review", detailKey: "review", done: 0, of: 0, fraction: 0.66)),
  ("Long title", content(
    "working", title: "Move every customer invoice of the last three years into the new accounting system",
    detail: "Checking the totals of March against the bank statement", done: 11, of: 24)),
  ("Done", content("done", title: "Release 2.4", done: 8, of: 8)),
  ("Failed", content("failed", title: "Release 2.4", detail: "Publishing", done: 6, of: 8)),
] }

private struct ProbeScreen: View {
  let opened: String

  var body: some View {
    ScrollView {
      VStack(spacing: NessieSpace.s12) {
        ForEach(states().map(\.0), id: \.self) { name in
          NessieButton(name, fullWidth: true) {
            if let content = states().first(where: { $0.0 == name })?.1 { show(content) }
          }
        }
        NessieButton("Take away", destructive: true, fullWidth: true) {
          if #available(iOS 17.2, *) { Task { await LiveProgressCenter.shared.clear() } }
        }
        Text(opened.isEmpty ? "Not opened by a tap" : opened).nessieText(.footnote, .inkMuted)
      }
      .padding(NessieSpace.s16)
    }
  }

  private func show(_ content: Content) {
    Task {
      let next = ActivityContent(state: content, staleDate: nil)
      if let shown = Activity<NessieLiveProgressAttributes>.activities.first(where: { $0.activityState == .active }) {
        let over = ["done", "failed", "stopped"].contains(content.state)
        if over { await shown.end(next, dismissalPolicy: .default) } else { await shown.update(next) }
      } else {
        _ = try? Activity.request(
          attributes: NessieLiveProgressAttributes(
            progressId: "probe", agentName: "Tabitha", path: "/channels/release",
            key: String(repeating: "k", count: 43)),
          content: next)
      }
    }
  }
}
