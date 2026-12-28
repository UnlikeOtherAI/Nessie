import SwiftUI

/// "Worked for 44m 26s": a finished turn, closed to one line, or the turn at work with a clock that runs.
struct T3Fold: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let model: T3SessionModel

  var body: some View {
    let open = row.open == true
    Button { model.toggle(row.run ?? "", loads: open ? [] : row.loads ?? []) } label: {
      HStack(spacing: 8) {
        if let since = row.since {
          T3Working(since: since, label: row.label ?? "", model: model)
        } else if row.label?.isEmpty == false {
          Text(row.label ?? "").t3Text(.label, .medium, .muted).monospacedDigit().lineLimit(1)
        }
        if model.loadingRuns.contains(row.run ?? "") { ProgressView().controlSize(.mini) } else {
          T3Chevron(open: open, size: 13, sideways: true)
        }
        Spacer(minLength: 8)
        if let agents = row.agents {
          HStack(spacing: 4) {
            Text(agents).t3Text(.label, .medium, .muted).monospacedDigit().lineLimit(1)
            T3Chevron(open: false, size: 11, sideways: true)
          }
        }
      }
      .padding(.horizontal, 8).frame(minHeight: row.agents == nil ? 38.5 : 44).contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .overlay(alignment: .bottom) { Rectangle().fill(look[.border]).frame(height: 0.5) }
    .padding(.bottom, 4)
    .accessibilityAddTraits(open ? .isSelected : [])
  }
}

/// "Working for 1m 12s", counted here with words T3's rules prepared a minute ahead.
private struct T3Working: View {
  let since: String
  let label: String
  let model: T3SessionModel
  @State private var clock: T3Clock?

  private func words(at now: Date) -> String {
    guard let clock, let start = DevTime.date(since) else { return label }
    let index = Int(now.timeIntervalSince(start)) - clock.from
    return clock.says.indices.contains(index) ? clock.says[index] : clock.says.last ?? label
  }

  var body: some View {
    TimelineView(.periodic(from: DevTime.date(since) ?? .now, by: 1)) { time in
      Text(words(at: time.date)).t3Text(.label, .medium, .muted).monospacedDigit().lineLimit(1)
    }
    .task(id: since) {
      while !Task.isCancelled {
        clock = try? await model.ask("working", ["since": .string(since)])
        try? await Task.sleep(for: .seconds(clock == nil ? 5 : 50))
      }
    }
  }
}

/// Tool calls that belong together, under one line that says what they were.
struct T3ToolGroup: View {
  let row: T3Row
  let model: T3SessionModel

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let thought = row.thought, !thought.isEmpty {
        HStack(alignment: .top, spacing: 4) {
          T3RowSymbol(icon: "brain").padding(.top, 3)
          Text(thought).t3Text(.label, .regular, .muted).lineLimit(4)
        }.padding(.vertical, 4)
      }
      Button { model.toggle(row.group ?? "") } label: {
        T3WorkLine(row: row, chevron: row.open == true)
      }.buttonStyle(.nessieFade)
    }
  }
}

/// The line of a tool call: its icon, what it did, and a chevron where there is more to read.
private struct T3WorkLine: View {
  let row: T3Row
  /// Nil when nothing opens.
  let chevron: Bool?

  private var ink: T3Look.Ink {
    row.tone == "warning" ? .warning : row.tone == "danger" ? .rose : row.failed == true ? .danger : .muted
  }

  var body: some View {
    HStack(spacing: 4) {
      HStack(spacing: 4) {
        T3RowSymbol(icon: row.icon ?? "", ink: ink)
          .opacity(row.failed == true && row.tone == nil ? 0.6 : 1)
        Text(row.label ?? "")
          .t3Text(.label, .regular, row.tone == nil ? .muted : ink).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
      }.modifier(T3Shimmer(live: row.live == true && chevron != true))
      if let chevron { T3Chevron(open: chevron).frame(width: 16) }
    }
    .frame(minHeight: 28).padding(.trailing, 4).contentShape(Rectangle())
  }
}

struct T3WorkRow: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let model: T3SessionModel
  @State private var open = false
  @State private var detail: T3WorkDetail?
  @State private var failed = false

  private var item: ChatValue { model.items[row.item ?? ""] ?? .null }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if row.opens == true {
        Button {
          model.hold()
          withAnimation(.easeInOut(duration: 0.18)) { open.toggle() }
        } label: {
          T3WorkLine(row: row, chevron: open)
        }.buttonStyle(.nessieFade)
      } else if row.text != nil || row.tone != nil && row.at != nil {
        T3ErrorLine(row: row)
      } else {
        T3WorkLine(row: row, chevron: nil)
      }
      if open { more }
    }
    .contextMenu {
      Button { UIPasteboard.general.string = row.label } label: {
        Label(devText("t3Session.copy"), systemImage: "doc.on.doc")
      }
    }
  }

  private var more: some View {
    Group {
      if let detail {
        T3WorkBody(detail: detail)
      } else if failed {
        Text(devText("detail.bodyUnavailable")).t3Text(.small, .regular, .muted).padding(.leading, 28)
      } else {
        ProgressView().controlSize(.small).padding(.leading, 28).frame(minHeight: 28)
      }
    }
    .task(id: item) {
      do {
        let answer = try await model.work(item)
        if let answer { detail = answer } else { failed = detail == nil }
      } catch { if !Task.isCancelled { failed = detail == nil } }
    }
  }
}

/// A failure is never cut to one line.
private struct T3ErrorLine: View {
  @Environment(\.t3Look) private var look
  let row: T3Row

  var body: some View {
    let ink: T3Look.Ink = row.tone == "warning" ? .warning : .rose
    VStack(alignment: .leading, spacing: 2) {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Image(systemName: "exclamationmark.circle").font(look.symbol(14, .medium)).foregroundStyle(look[ink])
          .frame(width: 24 * look.scale)
        Text(row.label ?? "").t3Text(.label, .medium, ink).frame(maxWidth: .infinity, alignment: .leading)
        if let at = row.at { Text(T3Time.clock(at)).t3Text(.small, .regular, .muted).monospacedDigit() }
      }
      if let text = row.text {
        Text(text).t3Text(.label, .regular, .muted).textSelection(.enabled).padding(.leading, 28 * look.scale)
      }
    }.padding(.vertical, 4)
  }
}

/// What a tool was given and what it gave back.
private struct T3WorkBody: View {
  @Environment(\.t3Look) private var look
  let detail: T3WorkDetail
  @State private var height: CGFloat = 0

  var body: some View {
    let limit = 240 * look.scale
    ScrollView {
      VStack(alignment: .leading, spacing: 6) {
        if let prose = detail.prose { T3Markdown(text: prose, ink: .muted) }
        if let command = detail.command {
          Text(T3Highlight.colour(command, language: "bash", look: look)).t3Mono(look)
        }
        ForEach(Array((detail.args ?? []).enumerated()), id: \.offset) { _, argument in
          (Text(argument.key.isEmpty ? "" : argument.key + " ").foregroundStyle(look[.muted])
            + Text(argument.text).foregroundStyle(look[.foreground])).t3Mono(look)
        }
        if let output = detail.output, !output.isEmpty {
          Text(output).foregroundStyle(look[.muted]).t3Mono(look)
        }
        if let exit = detail.exit { Text("exit \(exit)").foregroundStyle(look[.danger]).t3Mono(look) }
      }
      .frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 8)
      .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height = $0 }
    }
    .frame(height: min(limit, max(height, 1)))
    .scrollBounceBehavior(.basedOnSize)
    .padding(.leading, detail.prose == nil ? 0 : 28).padding(.top, 2).padding(.bottom, 4)
  }
}

extension View {
  fileprivate func t3Mono(_ look: T3Look) -> some View {
    font(look.font(.tiny, mono: true)).lineSpacing(3 * look.scale).textSelection(.enabled)
      .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// An agent this session started, with how it stands. Its own session opens from here.
struct T3Subagent: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let openThread: (String) -> Void

  private var ink: T3Look.Ink {
    switch row.tone {
    case "working": .sky
    case "completed": .emerald
    case "failed": .rose
    default: .muted
    }
  }

  var body: some View {
    let line = HStack(spacing: 8) {
      T3ProviderIcon(mark: T3Mark(driver: row.driver ?? "", label: "")).frame(width: 24 * look.scale)
      Text(row.label ?? "").t3Text(.label, .medium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
      if let elapsed = row.elapsed { Text(elapsed).t3Text(.small, .regular, .muted).monospacedDigit().lineLimit(1) }
      Circle().fill(look[ink]).frame(width: 6, height: 6)
      Text(row.status ?? "").t3Text(.small, .regular, .muted).lineLimit(1)
      if row.thread != nil { T3Chevron(open: false, sideways: true) }
    }
    .frame(minHeight: 36).padding(.trailing, 4).contentShape(Rectangle())
    if let thread = row.thread {
      Button { openThread(thread) } label: { line }.buttonStyle(.nessieFade)
    } else { line }
  }
}

/// Where the session changed hands, or its history was made shorter.
struct T3Divider: View {
  @Environment(\.t3Look) private var look
  let row: T3Row

  private static let symbols = [
    "compaction": "arrow.down.right.and.arrow.up.left", "handoff": "arrow.left.arrow.right",
    "moved": "arrow.up.right", "failed": "exclamationmark.circle"
  ]

  var body: some View {
    let ink: T3Look.Ink = row.failed == true ? .failure : .muted
    HStack(spacing: 12) {
      line
      VStack(spacing: 4) {
        HStack(spacing: 6) {
          Image(systemName: Self.symbols[row.icon ?? ""] ?? "circle").font(look.symbol(12)).foregroundStyle(look[ink])
          Text(row.label ?? "").t3Text(.small, .medium, ink).multilineTextAlignment(.center)
        }.modifier(T3Shimmer(live: row.live == true))
        if let to = row.to {
          T3Wrap(spacing: 6) {
            ForEach(Array((row.from ?? []).enumerated()), id: \.offset) { index, mark in
              end(mark, comma: index < (row.from?.count ?? 0) - 1)
            }
            Image(systemName: "arrow.right").font(look.symbol(12)).foregroundStyle(look[.muted])
            end(to, comma: false)
          }
        }
      }.layoutPriority(1)
      line
    }
    .padding(.top, 12).padding(.bottom, 8)
    .accessibilityElement(children: .combine)
  }

  private var line: some View { Rectangle().fill(look[.border]).frame(minWidth: 16, maxHeight: 1) }

  private func end(_ mark: T3Mark, comma: Bool) -> some View {
    HStack(spacing: 6) {
      T3ProviderIcon(mark: mark, size: 14)
      Text((mark.name ?? mark.label) + (comma ? "," : "")).t3Text(.small, .regular, .muted).lineLimit(1)
    }
  }
}

/// Puts views beside each other and starts a new line where the width ends, each line centred.
struct T3Wrap: Layout {
  var spacing: CGFloat = 6

  private func lines(_ width: CGFloat, _ subviews: Subviews) -> [(range: Range<Int>, size: CGSize)] {
    var result: [(range: Range<Int>, size: CGSize)] = []
    var start = 0
    var line = CGSize.zero
    for (index, view) in subviews.enumerated() {
      let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
      if index > start, line.width + spacing + size.width > width {
        result.append((start..<index, line))
        start = index
        line = size
      } else {
        let width = line.width + (index > start ? spacing : 0) + size.width
        line = CGSize(width: width, height: max(line.height, size.height))
      }
    }
    if start < subviews.count { result.append((start..<subviews.count, line)) }
    return result
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let lines = lines(proposal.width ?? .infinity, subviews)
    return CGSize(
      width: lines.map(\.size.width).max() ?? 0,
      height: lines.map(\.size.height).reduce(0, +) + spacing * CGFloat(max(0, lines.count - 1)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var top = bounds.minY
    for line in lines(bounds.width, subviews) {
      var left = bounds.midX - line.size.width / 2
      for index in line.range {
        let size = subviews[index].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
        subviews[index].place(
          at: CGPoint(x: left, y: top + (line.size.height - size.height) / 2), proposal: ProposedViewSize(size))
        left += size.width + spacing
      }
      top += line.size.height + spacing
    }
  }
}
