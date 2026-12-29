import NessieUI
import SwiftUI

private struct DevHistoryRows: PreferenceKey {
  static let defaultValue: [String: CGRect] = [:]
  static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
    value.merge(nextValue()) { _, latest in latest }
  }
}

/// What a row was drawn from. Its height holds for as long as this does.
struct T3RowVersion: Equatable {
  let row: T3Row
  let labels: T3Labels
  let width, scale: CGFloat
}

private struct T3RowHeight: Equatable {
  let version: T3RowVersion
  let height: CGFloat
}

/// One row of a conversation. Every row stands in the stack at the height it was measured at; far from the screen
/// it keeps that height and nothing else. A lazy stack guesses the heights it has not seen, and could take back
/// its own guess for ever once a group of tool calls opened above them.
struct T3HistoryRow<Content: View>: View {
  let version: T3RowVersion
  let viewport: CGFloat
  @ViewBuilder let content: () -> Content
  @State private var kept: T3RowHeight?
  @State private var far = false

  var body: some View {
    let version = version
    let reach = viewport * 2
    Group {
      if far, let kept, kept.version == version { Color.clear.frame(height: kept.height) } else {
        content().onGeometryChange(
          for: T3RowHeight.self, of: { T3RowHeight(version: version, height: $0.size.height) }
        ) { kept = $0 }
      }
    }
    .onGeometryChange(for: Bool.self, of: { row in
      let frame = row.frame(in: .scrollView)
      return frame.maxY < -reach || frame.minY > viewport + reach
    }) { far = $0 }
    .background {
      if !far {
        GeometryReader { row in
          Color.clear.preference(key: DevHistoryRows.self, value: [version.row.id: row.frame(in: .scrollView)])
        }
      }
    }
    .id(version.row.id)
  }
}

/// Save a real message just before applying the response, after any scrolling
/// during the request. The earlier button moves or disappears on every page.
final class DevHistoryAnchor {
  fileprivate var visible: (id: String, point: UnitPoint)?
  fileprivate var pending: (id: String, point: UnitPoint)?

  func capture() { pending = visible }

  fileprivate func observe(_ rows: [String: CGRect], viewport: CGFloat, scrollable: Bool) {
    visible = nil
    guard scrollable, viewport > 0 else { return }
    let candidates = rows.filter { $0.value.maxY > 0 && $0.value.minY < viewport }
    guard let (id, frame) = candidates.min(by: {
      abs($0.value.midY - viewport / 2) < abs($1.value.midY - viewport / 2)
    }) else { return }
    // scrollTo aligns the same fraction of the row and viewport. Solve for
    // that fraction so the row returns to its precise previous screen offset.
    let space = viewport - frame.height
    let fraction = abs(space) < 1 ? 0 : frame.minY / space
    visible = (id, UnitPoint(x: 0.5, y: fraction))
  }
}

/// T3 loads ahead of an upward gesture. Keep samples outside SwiftUI state so a long
/// transcript doesn't re-render for every point of scrolling.
private final class DevHistoryMotion {
  var offset: CGFloat = 0
  var height: CGFloat = 0
  var time: TimeInterval = 0
  var speed: CGFloat = 0
  var requested = ""
  var consecutive = 0
  var tracking = false

  func moved(_ frame: CGRect, viewport: CGFloat) -> Bool {
    let now = ProcessInfo.processInfo.systemUptime
    let elapsed = now - time
    // Rubber-banding a short page back into place isn't a change of direction.
    let distance = min(max(0, -frame.minY), max(0, frame.height - viewport))
    let delta = offset - distance
    let resized = abs(frame.height - height) > 2
    offset = distance
    height = frame.height
    time = now
    guard tracking, !resized, viewport > 0 else { speed = 0; return false }
    if delta < -1 { consecutive = 0; tracking = false }
    guard delta > 1 else { return false }
    let instant = min(8000, delta / max(0.008, elapsed))
    speed = elapsed > 0.4 ? 0 : speed * 0.6 + instant * 0.4
    let base = min(max(700, viewport * 1.25), max(0, height - viewport) * 0.65)
    return distance <= min(max(2400, viewport * 3), base + speed * 0.6)
  }
}

/// A session opens at its end and stays there while it grows, unless the reader has gone up.
private struct T3Follow: ViewModifier {
  let follows: Bool
  func body(content: Content) -> some View {
    if #available(iOS 18.0, *) {
      content.defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.top, for: .alignment)
        .defaultScrollAnchor(follows ? .bottom : nil, for: .sizeChanges)
    } else {
      content.defaultScrollAnchor(.bottom)
    }
  }
}

/// Asks a conversation for one of its rows, or for its end.
struct T3Jump: Equatable {
  private(set) var count = 0
  private(set) var row: String?

  mutating func go(to row: String? = nil) {
    count += 1
    self.row = row
  }
}

struct T3History<Content: View>: View {
  let cursor: String
  let anchor: DevHistoryAnchor
  let enabled: Bool
  let retry: Int
  /// False while something was just opened, so that it opens where it stands.
  let follows: Bool
  let jump: T3Jump
  @Binding var aboveLatest: Bool
  let earlier: () -> Void
  /// The rows, for a viewport of this size.
  @ViewBuilder let content: (CGSize) -> Content
  @State private var motion = DevHistoryMotion()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Namespace private var bottom

  var body: some View {
    GeometryReader { viewport in
      ScrollViewReader { proxy in
        ScrollView {
          VStack(alignment: .leading, spacing: NessieSpace.s0) {
            content(viewport.size)
            Color.clear.frame(height: NessieSpace.s0).id(bottom)
          }
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .scrollView) }) { frame in
              let height = viewport.size.height
              let above = frame.maxY > height + 120
              if above != aboveLatest { aboveLatest = above }
              if motion.moved(frame, viewport: height) { request() }
            }
        }
        .modifier(T3Follow(follows: follows && !aboveLatest))
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: jump) {
          motion.tracking = false
          motion.consecutive = 0
          withAnimation(reduceMotion ? nil : .default) {
            if let row = jump.row { proxy.scrollTo(row, anchor: .top) } else { proxy.scrollTo(bottom, anchor: .bottom) }
          }
        }
        .onPreferenceChange(DevHistoryRows.self) { rows in
          anchor.observe(rows, viewport: viewport.size.height, scrollable: motion.height > viewport.size.height)
        }
        .onChange(of: cursor) {
          if let target = anchor.pending {
            anchor.pending = nil
            proxy.scrollTo(target.id, anchor: target.point)
          }
        }
        .onChange(of: retry) {
          motion.requested = ""
          motion.consecutive = 0
          motion.tracking = false
        }
      }
      .simultaneousGesture(DragGesture().onChanged { drag in
        let delta = drag.velocity.height
        if delta < -1 { motion.consecutive = 0; motion.tracking = false }
        if delta > 1 {
          motion.tracking = true
          // Short histories can have no scroll range at all.
          if motion.offset <= 0 { request() }
        }
      })
      .task(id: cursor) {
        guard (1...3).contains(motion.consecutive), cursor != motion.requested else { return }
        // Let SwiftUI restore the visible row before deciding whether another page fits.
        try? await Task.sleep(for: .milliseconds(50))
        guard !Task.isCancelled, motion.offset <= max(500, viewport.size.height * 0.75) else { return }
        request(continuing: true)
      }
    }
  }

  private func request(continuing: Bool = false) {
    guard enabled, !cursor.isEmpty, cursor != motion.requested else { return }
    motion.requested = cursor
    motion.consecutive = continuing ? motion.consecutive + 1 : 1
    earlier()
  }
}
