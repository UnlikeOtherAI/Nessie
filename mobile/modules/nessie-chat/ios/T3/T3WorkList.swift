import SwiftUI

/// Tool calls or agents under each other. An opened group has a box of its own, which scrolls once it is full, so
/// that opening eighty calls does not push the conversation away.
struct T3WorkList: View {
  let row: T3Row
  let model: T3SessionModel
  let openThread: (String) -> Void

  var body: some View {
    Group {
      switch row.box {
      case "tools": T3WorkBox(count: row.rows?.count ?? 0, height: 256, fadesAbove: true) { lines }
      case "thoughts":
        T3WorkBox(count: row.rows?.count ?? 0, height: 336, fadesAbove: false) {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(row.rows ?? []) { T3Thought(row: $0, model: model) }
          }.padding(.vertical, 3.5)
        }.padding(.leading, 24.5)
      default: lines
      }
    }.padding(.bottom, row.joined == true ? 0 : 3.5)
  }

  private var lines: some View {
    VStack(alignment: .leading, spacing: 1) {
      ForEach(row.rows ?? []) { line in
        switch line.kind {
        case "subagent": T3Subagent(row: line, openThread: openThread)
        case "more":
          Button { model.toggle(line.group ?? "") } label: {
            Text(line.label ?? "").t3Text(.label, .regular, .muted)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.leading, 28)
              .contentShape(Rectangle())
          }.buttonStyle(.nessieFade)
        default: T3WorkRow(row: line, model: model)
        }
      }
    }
  }
}

/// As tall as what it holds, up to T3's limit. An edge fades while there is more past it.
private struct T3WorkBox<Content: View>: View {
  @Environment(\.t3Look) private var look
  let count: Int
  let height: CGFloat
  let fadesAbove: Bool
  @ViewBuilder let content: () -> Content
  @State private var rest = T3BoxRest(above: 0, below: 0)
  @Namespace private var end

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          content().frame(maxWidth: .infinity, alignment: .leading)
          Color.clear.frame(height: 0).id(end)
        }
        .onGeometryChange(for: T3BoxRest.self, of: { list in
          let frame = list.frame(in: .scrollView)
          let shown = list.bounds(of: .scrollView)?.height ?? frame.height
          return T3BoxRest(above: min(12, max(0, -frame.minY)), below: min(12, max(0, frame.maxY - shown)))
        }) { rest = $0 }
      }
      .scrollBounceBehavior(.basedOnSize)
      .frame(maxHeight: height).fixedSize(horizontal: false, vertical: true)
      .overlay(alignment: .top) { if fadesAbove { fade(.top, rest.above) } }
      .overlay(alignment: .bottom) { fade(.bottom, rest.below) }
      .onChange(of: count) { old, new in
        // Whoever reads the last call of a group at work keeps reading the last one.
        if new > old, rest.above > 0, rest.below == 0 { proxy.scrollTo(end, anchor: .bottom) }
      }
    }
  }

  private func fade(_ edge: UnitPoint, _ rest: CGFloat) -> some View {
    LinearGradient(
      colors: [look[.screen], look[.screen].opacity(0)], startPoint: edge, endPoint: edge == .top ? .bottom : .top
    ).frame(height: 12).opacity(rest / 12).allowsHitTesting(false)
  }
}

/// How much of a box lies past its edges, counted as far as the fade needs it.
private struct T3BoxRest: Equatable { let above, below: CGFloat }

/// One thought of an opened group of thoughts, in full.
private struct T3Thought: View {
  let row: T3Row
  let model: T3SessionModel
  @State private var failed = false

  var body: some View {
    let item = model.items[row.item ?? ""] ?? .null
    Group {
      if let detail = model.details[row.id] {
        T3Markdown(text: detail.prose ?? "", files: detail.paths, ink: .muted)
      } else if failed {
        Text(devText("detail.bodyUnavailable")).t3Text(.tiny, .regular, .muted)
      } else { Text(row.label ?? "").t3Text(.label, .regular, .muted) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: item) { failed = await !model.read(row, item) }
  }
}
