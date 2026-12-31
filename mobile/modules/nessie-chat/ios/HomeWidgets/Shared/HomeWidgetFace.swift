import SwiftUI
#if !NESSIE_WIDGET_EXTENSION
import NessieUI
#endif

/// Everything of a widget in front of its background. The gallery and the Home Screen draw the same one.
struct HomeWidgetFace: View {
  @Environment(\.colorScheme) private var scheme
  let design: HomeWidgetDesign
  let content: HomeWidgetContent
  let size: HomeWidgetSize
  var now = Date.now
  /// The system took the background away or tints the widget, so its colours no longer stand on what they were
  /// chosen for.
  var isBare = false
  /// Where a part leads. Nil where parts cannot be tapped.
  var address: (String) -> URL? = { _ in nil }

  var body: some View {
    if let layout = design.layout(size) {
      HomeWidgetPart(
        node: layout, values: HomeWidgetValues(content: content, now: now),
        paint: HomeWidgetPaint(ink: design.ink, scheme: scheme, isBare: isBare, address: address), axis: .vertical)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

struct HomeWidgetPaint {
  let ink: HomeWidgetColor
  let scheme: ColorScheme
  let isBare: Bool
  let address: (String) -> URL?

  func color(_ chosen: HomeWidgetColor?) -> Color {
    let channels = (chosen ?? ink).channels(scheme)
    // On black, or tinted by the system, dark ink would disappear.
    return isBare && channels.luminance < 0.45 ? .white.opacity(channels.alpha) : channels.color
  }

  func ground(_ chosen: HomeWidgetColor) -> Color {
    isBare ? .white.opacity(0.14 * chosen.channels(scheme).alpha) : chosen.channels(scheme).color
  }
}

/// One part of a layout and the parts in it.
struct HomeWidgetPart: View {
  let node: HomeWidgetNode
  let values: HomeWidgetValues
  let paint: HomeWidgetPaint
  /// The direction of the stack this part is in.
  let axis: Axis

  var body: some View {
    if values.allows(node.when) {
      if let target = node.link.map(values.string), !target.isEmpty, let address = paint.address(target) {
        Link(destination: address) { framed }
      } else {
        framed
      }
    }
  }

  private var framed: some View {
    content
      .frame(width: node.width, height: node.height, alignment: alignment)
      .frame(
        maxWidth: grows(.horizontal) ? .infinity : nil, maxHeight: grows(.vertical) ? .infinity : nil,
        alignment: alignment)
      .modifier(HomeWidgetGround(stack: stack, paint: paint))
      .opacity(node.opacity)
      .layoutPriority(axis == .vertical ? priority : 0)
  }

  /// Words keep their lines, a list takes what is left, and a spacer what the list leaves.
  private var priority: Double {
    switch node.kind {
    case .spacer: return 0
    case .list, .chart: return 1
    default: return node.grow ? 1 : 2
    }
  }

  private func grows(_ side: Axis) -> Bool {
    if node.grow { return axis == side }
    if case .text(let words) = node.kind, words.align != nil { return side == .horizontal && axis == .vertical }
    return false
  }

  private var stack: HomeWidgetNode.Stack? {
    switch node.kind {
    case .row(let stack), .column(let stack), .layer(let stack): return stack
    default: return nil
    }
  }

  private var alignment: Alignment {
    switch node.kind {
    case .row(let stack): return Alignment(horizontal: stack.justify.across, vertical: (stack.align ?? .center).down)
    case .column(let stack): return Alignment(horizontal: stack.align.across, vertical: (stack.justify ?? .start).down)
    case .layer(let stack):
      return Alignment(horizontal: (stack.align ?? .center).across, vertical: (stack.justify ?? .center).down)
    case .text(let words): return Alignment(horizontal: words.align.across, vertical: .center)
    case .list: return .topLeading
    default: return .center
    }
  }

  private func parts(_ children: [HomeWidgetNode], _ axis: Axis) -> some View {
    ForEach(Array(children.enumerated()), id: \.offset) { _, child in
      HomeWidgetPart(node: child, values: values, paint: paint, axis: axis)
    }
  }

  @ViewBuilder private var content: some View {
    switch node.kind {
    case .row(let stack):
      // On one line of writing, so a small word beside a large number does not hang below it.
      let line = stack.align == .end ? VerticalAlignment.lastTextBaseline : (stack.align ?? .center).down
      HStack(alignment: line, spacing: stack.spacing ?? 6) {
        parts(stack.children, .horizontal)
      }
      .padding(stack.insets)
    case .column(let stack):
      VStack(alignment: stack.align.across, spacing: stack.spacing ?? 4) { parts(stack.children, .vertical) }
        .padding(stack.insets)
    case .layer(let stack):
      ZStack(alignment: alignment) { parts(stack.children, .vertical) }.padding(stack.insets)
    case .text(let words):
      values.text(words.text, caps: words.caps)
        .font(.system(size: words.size, weight: words.weight, design: words.design))
        .foregroundStyle(paint.color(words.color))
        .multilineTextAlignment(words.align == .center ? .center : words.align == .end ? .trailing : .leading)
        .lineLimit(words.lines)
        .minimumScaleFactor(0.75)
    case .icon(let name, let size, let color):
      Image(systemName: name)
        .font(.system(size: size, weight: .semibold))
        .foregroundStyle(paint.color(color))
        .accessibilityHidden(true)
    case .drawing(let drawing):
      Canvas { canvas, size in
        canvas.withCGContext { drawing.draw(in: $0, rect: CGRect(origin: .zero, size: size)) }
      }
      .accessibilityHidden(true)
    case .progress(let progress): HomeWidgetProgress(progress: progress, values: values, paint: paint)
    case .chart(let source, let column, let isBars, let color):
      HomeWidgetChart(
        numbers: values.rows(source).compactMap { $0[column]?.number }, isBars: isBars, color: paint.color(color))
    case .list(let source, let most, let spacing, let row, let empty):
      list(values.rows(source), most: most, spacing: spacing, row: row, empty: empty)
    case .spacer:
      Spacer(minLength: 0)
    case .divider(let color):
      Rectangle().fill(paint.color(color).opacity(color == nil ? 0.2 : 1))
        .frame(width: axis == .horizontal ? 1 : nil, height: axis == .vertical ? 1 : nil)
    }
  }

  /// As many rows as fit whole: a row cut in half reads as a mistake.
  @ViewBuilder private func list(
    _ rows: [[String: HomeWidgetScalar]], most: Int, spacing: CGFloat, row: HomeWidgetNode, empty: HomeWidgetNode?
  ) -> some View {
    let shown = Array(rows.prefix(max(1, most)))
    if shown.isEmpty {
      if let empty { HomeWidgetPart(node: empty, values: values, paint: paint, axis: .vertical) }
    } else {
      ViewThatFits(in: .vertical) {
        ForEach(Array((1...shown.count).reversed()), id: \.self) { count in
          VStack(alignment: .leading, spacing: spacing) {
            ForEach(0..<count, id: \.self) { index in
              HomeWidgetPart(node: row, values: values.at(shown[index]), paint: paint, axis: .vertical)
            }
          }
        }
      }
    }
  }
}

extension HomeWidgetNode.Stack {
  fileprivate var insets: EdgeInsets {
    EdgeInsets(top: padding.height, leading: padding.width, bottom: padding.height, trailing: padding.width)
  }
}

extension HomeWidgetNode.Align {
  fileprivate var across: HorizontalAlignment { self == .center ? .center : self == .end ? .trailing : .leading }
  fileprivate var down: VerticalAlignment { self == .center ? .center : self == .end ? .bottom : .top }
}

extension HomeWidgetNode.Align? {
  fileprivate var across: HorizontalAlignment { (self ?? .start).across }
}

private struct HomeWidgetGround: ViewModifier {
  let stack: HomeWidgetNode.Stack?
  let paint: HomeWidgetPaint

  func body(content: Content) -> some View {
    if let stack, stack.fill != nil || stack.radius > 0 {
      let shape = RoundedRectangle(cornerRadius: stack.radius, style: .continuous)
      content.background { if let fill = stack.fill { shape.fill(paint.ground(fill)) } }.clipShape(shape)
    } else {
      content
    }
  }
}

private struct HomeWidgetProgress: View {
  let progress: HomeWidgetNode.Progress
  let values: HomeWidgetValues
  let paint: HomeWidgetPaint

  var body: some View {
    let done = values.fraction(progress.value, of: progress.total)
    let color = paint.color(progress.color)
    let track = progress.track.map { paint.ground($0) } ?? color.opacity(0.22)
    Group {
      if progress.isRing {
        let line = StrokeStyle(lineWidth: progress.thickness, lineCap: .round)
        ZStack {
          Circle().stroke(track, style: line)
          Circle().trim(from: 0, to: done).stroke(color, style: line).rotationEffect(.degrees(-90))
        }
        .padding(progress.thickness / 2)
        .aspectRatio(1, contentMode: .fit)
      } else {
        GeometryReader { room in
          ZStack(alignment: .leading) {
            Capsule().fill(track)
            Capsule().fill(color).frame(width: done > 0 ? max(progress.thickness, room.size.width * done) : 0)
          }
        }
        .frame(height: progress.thickness)
      }
    }
    .accessibilityElement()
    .accessibilityValue(Text(done, format: .percent.precision(.fractionLength(0))))
  }
}

private struct HomeWidgetChart: View {
  let numbers: [Double]
  let isBars: Bool
  let color: Color

  var body: some View {
    GeometryReader { room in
      if isBars { bars(room.size) } else { line(room.size) }
    }
    .accessibilityElement()
    .accessibilityValue(Text(verbatim: numbers.map { $0.formatted() }.joined(separator: ", ")))
  }

  /// Bars stand on zero; a line shows how something moves, so it uses the whole height.
  private func bars(_ size: CGSize) -> some View {
    let top = max(numbers.max() ?? 0, 0.0001)
    let step = size.width / CGFloat(max(numbers.count, 1))
    return HStack(alignment: .bottom, spacing: step * 0.28) {
      ForEach(Array(numbers.enumerated()), id: \.offset) { _, number in
        UnevenRoundedRectangle(topLeadingRadius: min(4, step * 0.2), topTrailingRadius: min(4, step * 0.2))
          .fill(color)
          .frame(height: max(2, size.height * CGFloat(max(number, 0) / top)))
      }
    }
    .frame(width: size.width, height: size.height, alignment: .bottom)
  }

  @ViewBuilder private func line(_ size: CGSize) -> some View {
    if numbers.count > 1, let low = numbers.min(), let high = numbers.max() {
      let span = max(high - low, 0.0001)
      let points = numbers.enumerated().map { index, number in
        CGPoint(
          x: size.width * CGFloat(index) / CGFloat(numbers.count - 1),
          y: 2 + (size.height - 4) * CGFloat(1 - (number - low) / span))
      }
      Path { path in
        path.addLines(points)
        path.addLine(to: CGPoint(x: size.width, y: size.height))
        path.addLine(to: CGPoint(x: 0, y: size.height))
        path.closeSubpath()
      }
      .fill(LinearGradient(colors: [color.opacity(0.32), color.opacity(0)], startPoint: .top, endPoint: .bottom))
      Path { $0.addLines(points) }
        .stroke(color, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
    }
  }
}
