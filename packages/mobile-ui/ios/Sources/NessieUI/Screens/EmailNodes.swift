import SwiftUI

/// The parts of an email, one under another with nothing between them: each brings its own space.
struct EmailStack: View {
  @Environment(\.emailDrawing) private var drawing
  let nodes: [NessieEmailNode]

  var body: some View {
    VStack(alignment: nodes.first?.align.horizontal ?? .leading, spacing: 0) {
      ForEach(Array(nodes.enumerated()), id: \.offset) { _, node in
        if drawing.hugging {
          EmailNode(node: node)
        } else {
          EmailNode(node: node).frame(maxWidth: .infinity, alignment: node.align.alignment)
        }
      }
    }
  }
}

extension NessieEmailNode {
  fileprivate var align: NessieEmailAlign {
    switch self {
    case .text(let text): return text.align
    case .picture(let picture): return picture.align
    case .button(let button): return button.align
    case .rule(let rule): return rule.align
    case .box(let box): return box.align
    case .row(let row): return row.align
    case .space, .slot: return .left
    }
  }
}

private struct EmailNode: View {
  @Environment(\.emailDrawing) private var drawing
  let node: NessieEmailNode

  var body: some View {
    switch node {
    case .text(let text): EmailWords(text: text)
    case .picture(let picture): EmailPictureView(picture: picture)
    case .button(let button): EmailButtonView(button: button)
    case .rule(let rule):
      EmailShare(share: rule.share, length: rule.length.map(drawing.points), most: nil) {
        emailColor(rule.color).frame(height: max(0.5, drawing.points(rule.thickness)))
      }.accessibilityHidden(true)
    case .space(let height): Color.clear.frame(width: 0, height: drawing.points(height)).accessibilityHidden(true)
    case .box(let box): EmailBoxView(box: box)
    case .row(let row): EmailRowView(row: row)
    case .slot(let slot): EmailSlotView(slot: slot)
    }
  }
}

private struct EmailBoxView: View {
  @Environment(\.emailDrawing) private var drawing
  let box: NessieEmailBox

  var body: some View {
    let frame = box.frame
    let width = box.width.map(drawing.points)
    let content = EmailStack(nodes: frame.nodes)
      .environment(\.emailDrawing, inside)
      .padding(drawing.insets(frame))
      .frame(width: width)
      .frame(minHeight: drawing.points(frame.minHeight), alignment: frame.valign.alignment)
      .background(EmailFace(frame: frame))
    // Square things in a rounded box are cut to its corners; a place for blocks keeps its handles outside.
    if frame.radius > 0 && frame.cutsCorners {
      content.clipShape(RoundedRectangle(cornerRadius: drawing.points(frame.radius)))
    } else {
      content
    }
  }

  private var inside: EmailDrawing {
    var inside = drawing
    inside.hugging = box.hug
    return inside
  }
}

extension NessieEmailFrame {
  fileprivate var cutsCorners: Bool {
    nodes.contains { node in
      switch node {
      case .row(let row): return !row.cells.contains { cell in cell.frame.fill == nil }
      case .box(let box): return box.frame.fill != nil && !box.hug && box.width == nil
      default: return false
      }
    }
  }
}

/// A surface: its colour, its picture under a veil and its outline.
private struct EmailFace: View {
  @Environment(\.emailDrawing) private var drawing
  let frame: NessieEmailFrame

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: drawing.points(frame.radius))
    ZStack {
      emailColor(frame.fill)
      if let background = frame.background {
        if let image = background.source.flatMap({ drawing.pictures[$0] }) {
          Color.clear.overlay { Image(uiImage: image).resizable().scaledToFill() }.clipped()
        }
        emailColor(background.veil).opacity(background.veilOpacity)
      }
    }
    .clipShape(shape)
    .overlay {
      if let border = frame.border {
        let width = drawing.points(border.width)
        shape.strokeBorder(emailColor(border.color),
          style: StrokeStyle(lineWidth: width, dash: border.dashed ? [width * 3, width * 2] : []))
      }
    }
    .accessibilityHidden(true)
  }
}

private struct EmailRowView: View {
  @Environment(\.emailDrawing) private var drawing
  let row: NessieEmailRow

  var body: some View {
    EmailRowLayout(row: row, phone: drawing.phone, scale: drawing.scale) {
      ForEach(Array(row.cells.enumerated()), id: \.offset) { _, cell in
        EmailStack(nodes: cell.frame.nodes)
          .environment(\.emailDrawing, inside(cell))
          .padding(drawing.insets(cell.frame))
      }
      ForEach(Array(row.cells.enumerated()), id: \.offset) { _, cell in
        EmailFace(frame: cell.frame).allowsHitTesting(false)
      }
      .zIndex(-1)
    }
  }

  private func inside(_ cell: NessieEmailCell) -> EmailDrawing {
    var inside = drawing
    inside.hugging = cell.width == .hug
    return inside
  }
}

private struct EmailPictureView: View {
  @Environment(\.emailDrawing) private var drawing
  let picture: NessieEmailPicture
  /// The size of the grey frame that waits for a picture, as the web's previews draw it.
  private static let emptyRatio = 536.0 / 220

  var body: some View {
    let image = picture.source.flatMap { drawing.pictures[$0] }
    let shape = RoundedRectangle(cornerRadius: drawing.points(picture.radius))
    Group {
      if let square = picture.square.map(drawing.points) {
        fill(image).frame(width: square, height: square).clipShape(shape)
      } else if let height = picture.height.map(drawing.points) {
        let ratio = image.map { $0.size.width / max(1, $0.size.height) } ?? picture.ratio ?? 1
        fill(image).frame(width: height * ratio, height: height).clipShape(shape)
      } else {
        let ratio = image.map { $0.size.width / max(1, $0.size.height) } ?? picture.ratio ?? Self.emptyRatio
        EmailShare(share: picture.share, length: nil, most: picture.maxWidth.map(drawing.points)) {
          fill(image).aspectRatio(max(0.05, ratio), contentMode: .fit).clipShape(shape)
        }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(picture.alt)
    .accessibilityAddTraits(.isImage)
    .accessibilityHidden(picture.alt.isEmpty)
  }

  @ViewBuilder private func fill(_ image: UIImage?) -> some View {
    if let image {
      Color.clear.overlay { Image(uiImage: image).resizable().scaledToFill() }.clipped()
    } else {
      Rectangle().fill(emailColor("#e5e7eb")).overlay {
        NessieIcon(.image, size: .lg).foregroundStyle(emailColor("#9ca3af"))
      }
    }
  }
}

private struct EmailButtonView: View {
  @Environment(\.emailDrawing) private var drawing
  @Environment(\.emailEditing) private var editing
  @Environment(\.emailBlock) private var block
  let button: NessieEmailButton

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: drawing.points(button.radius))
    label
      .font(Font(drawing.font(.body, size: button.size, weight: 700)))
      .foregroundStyle(emailColor(button.color))
      .multilineTextAlignment(.center)
      .padding(.horizontal, drawing.points(button.paddingX))
      .padding(.vertical, drawing.points(button.paddingY))
      .frame(maxWidth: button.full ? .infinity : nil)
      .background(emailColor(button.background), in: shape)
      .overlay {
        if let border = button.border { shape.strokeBorder(emailColor(border), lineWidth: drawing.points(2)) }
      }
  }

  @ViewBuilder private var label: some View {
    if let edit = button.edit, let editing, editing.selection == block.id {
      EmailField(text: button.label, edit: edit, block: block, editing: editing)
        .fixedSize(horizontal: !button.full, vertical: true)
    } else {
      Text(button.label.isEmpty ? " " : button.label)
    }
  }
}

/// Words, each paragraph with its own space, indent and mark.
private struct EmailWords: View {
  @Environment(\.emailDrawing) private var drawing
  @Environment(\.emailEditing) private var editing
  @Environment(\.emailBlock) private var block
  let text: NessieEmailText

  private var size: Double { drawing.phone ? text.phoneSize ?? text.size : text.size }

  var body: some View {
    if let edit = text.edit, let editing, editing.selection == block.id {
      if edit.rich, let rich = editing.richText {
        rich(block.id)
      } else {
        let words = text.paragraphs.map(\.words).joined(separator: "\n")
        EmailField(text: words, edit: edit, block: block, editing: editing)
          .font(Font(drawing.font(text.face, size: size, weight: text.weight)))
          .foregroundStyle(emailColor(text.color))
          .multilineTextAlignment(text.align.text)
      }
    } else {
      VStack(alignment: text.align.horizontal, spacing: 0) {
        ForEach(Array(text.paragraphs.enumerated()), id: \.offset) { _, paragraph in
          line(paragraph)
        }
      }
    }
  }

  private func line(_ paragraph: NessieEmailParagraph) -> some View {
    let align = paragraph.align ?? text.align
    let base = drawing.font(text.face, size: size, weight: text.weight)
    // A line of an email is as tall as its size times its line height, the letters in the middle of it.
    let extra = drawing.points(size * text.lineHeight) - base.lineHeight
    return Text(words(paragraph))
      .kerning(drawing.points(text.letterSpacing))
      .lineSpacing(max(0, extra))
      .multilineTextAlignment(align.text)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.vertical, extra / 2)
      .frame(maxWidth: drawing.hugging ? nil : .infinity, alignment: align.alignment)
      .padding(.leading, drawing.points(paragraph.indent))
      .overlay(alignment: .topLeading) { mark(paragraph, base: base, above: extra / 2) }
      .padding(.top, drawing.points(paragraph.before))
  }

  @ViewBuilder private func mark(_ paragraph: NessieEmailParagraph, base: UIFont, above: CGFloat) -> some View {
    if paragraph.quote == true {
      emailColor("#d1d5db").frame(width: drawing.points(3)).accessibilityHidden(true)
    }
    if let marker = paragraph.marker {
      Text(marker).font(Font(base)).foregroundStyle(emailColor(text.color))
        .padding(.top, above)
        .frame(width: drawing.points(max(0, paragraph.indent - 6)), alignment: .trailing)
    }
  }

  private func words(_ paragraph: NessieEmailParagraph) -> AttributedString {
    var words = AttributedString()
    for run in paragraph.runs {
      var part = AttributedString(text.uppercase ? run.text.uppercased() : run.text)
      part.font = Font(drawing.font(
        run.face ?? text.face, size: run.size ?? size, weight: run.weight ?? text.weight, italic: run.italic == true))
      part.foregroundColor = emailColor(run.color ?? text.color)
      if run.underline == true { part.underlineStyle = .single }
      if run.strike == true { part.strikethroughStyle = .single }
      words.append(part)
    }
    // A line nobody has written yet still has its height.
    if words.characters.isEmpty {
      words = AttributedString(" ")
      words.font = Font(drawing.font(text.face, size: size, weight: text.weight))
    }
    return words
  }
}
