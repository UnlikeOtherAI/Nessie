import SwiftUI

/// The blocks a place holds, the email's gap between them.
struct EmailSlotView: View {
  @Environment(\.emailDrawing) private var drawing
  @Environment(\.emailEditing) private var editing
  @Environment(\.emailInside) private var inside
  let slot: NessieEmailSlot

  var body: some View {
    let blocks = slot.blocks.filter { editing != nil || !$0.nodes.isEmpty }
    VStack(alignment: .leading, spacing: drawing.points(drawing.page?.gap ?? 0)) {
      ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
        EmailBlockView(block: block, place: NessieEmailPlace(slot: slot.id, index: index), count: blocks.count)
      }
      if let editing, blocks.isEmpty {
        EmailEmptySlot(slot: slot.id, editing: editing)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(EmailSlotFrames(id: slot.id, refuses: slot.refuses, inside: inside))
  }
}

/// Reports where a place is while the email is edited.
struct EmailSlotFrames: View {
  @Environment(\.emailEditing) private var editing
  let id: String
  let refuses: [String]
  let inside: [String]

  var body: some View {
    if editing != nil {
      GeometryReader { proxy in
        Color.clear.preference(key: EmailFrames.self, value: EmailFrames.Value(slots: [
          id: EmailSlotFrame(id: id, refuses: refuses, inside: inside, frame: proxy.frame(in: .named(emailSpace)))
        ]))
      }
    }
  }
}

/// A column, card or section with nothing in it yet: the one tap that puts something there.
private struct EmailEmptySlot: View {
  @Environment(\.emailMarks) private var marks
  @Environment(\.nessiePalette) private var palette
  let slot: String
  let editing: NessieEmailEditor

  var body: some View {
    let place = NessieEmailPlace(slot: slot, index: 0)
    let aimed = marks.place == place
    Button { editing.onAdd(place) } label: {
      NessieIcon(.plus, size: .md).foregroundStyle(palette.accent)
        .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget)
        .background(palette.surface.opacity(0.7), in: RoundedRectangle(cornerRadius: NessieRadius.sm))
        .overlay {
          RoundedRectangle(cornerRadius: NessieRadius.sm)
            .strokeBorder(aimed ? palette.accent : palette.borderStrong,
              style: StrokeStyle(lineWidth: aimed ? NessieSpace.s2 : NessieSize.borderWidth, dash: aimed ? [] : [4, 3]))
        }
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(editing.labels.add)
  }
}

/// What a drag is doing: the block picked up and where it would land.
struct EmailMarks {
  var dragging: String?
  var place: NessieEmailPlace?
  var pick: (NessieEmailBlock) -> Void = { _ in }
}

private struct EmailMarksKey: EnvironmentKey {
  static var defaultValue: EmailMarks { EmailMarks() }
}

extension EnvironmentValues {
  var emailMarks: EmailMarks {
    get { self[EmailMarksKey.self] }
    set { self[EmailMarksKey.self] = newValue }
  }
}

/// One block: only drawn in a preview; in an editor also selected, dragged and added beside.
struct EmailBlockView: View {
  @Environment(\.emailEditing) private var editing
  @Environment(\.emailInside) private var inside
  @Environment(\.emailMarks) private var marks
  @Environment(\.nessiePalette) private var palette
  let block: NessieEmailBlock
  let place: NessieEmailPlace
  let count: Int

  var body: some View {
    if let editing {
      edited(editing)
        .environment(\.emailInside, inside + [block.id])
        .environment(\.emailBlock, EmailBlockRef(id: block.id, name: editing.labels.name(block.type)))
        .zIndex(block.holds(editing.selection) ? 1 : 0)
    } else {
      EmailStack(nodes: block.nodes)
    }
  }

  private func edited(_ editing: NessieEmailEditor) -> some View {
    let selected = editing.selection == block.id
    // A block holding others, or being typed in, keeps its parts reachable; any other is one thing to a screen reader.
    let open = selected || !block.slots.isEmpty
    return Group {
      if block.nodes.isEmpty {
        Text(editing.labels.name(block.type)).nessieText(.caption, .inkSubtle)
          .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget)
      } else {
        EmailStack(nodes: block.nodes)
      }
    }
    .contentShape(Rectangle())
    .accessibilityElement(children: open ? .contain : .ignore)
    .accessibilityHidden(!open)
    .background { EmailBlockHandle(block: block, selected: selected, editing: editing) }
    .background(frames)
    .overlay {
      if selected {
        Rectangle().strokeBorder(palette.accent, lineWidth: NessieSpace.s2).padding(-NessieSpace.s4)
          .allowsHitTesting(false).accessibilityHidden(true)
      }
    }
    .opacity(marks.dragging == block.id ? NessieOpacity.disabled : 1)
    .onTapGesture { editing.onSelect(block.id) }
    .onDrag {
      marks.pick(block)
      return NSItemProvider(object: block.id as NSString)
    }
    .overlay(alignment: .top) {
      if marks.place == place {
        line
      } else if selected {
        add(editing.labels.addAbove, at: place.index, edge: -1)
      }
    }
    .overlay(alignment: .bottom) {
      if place.index == count - 1 && marks.place == NessieEmailPlace(slot: place.slot, index: count) {
        line
      } else if selected {
        add(editing.labels.addBelow, at: place.index + 1, edge: 1)
      }
    }
  }

  private var line: some View {
    palette.accent.frame(height: NessieSpace.s4).clipShape(Capsule()).allowsHitTesting(false).accessibilityHidden(true)
  }

  /// Stands on the block's edge from outside, so it never covers the words being typed.
  private func add(_ label: String, at index: Int, edge: CGFloat) -> some View {
    Button { editing?.onAdd(NessieEmailPlace(slot: place.slot, index: index)) } label: {
      NessieIcon(.plus, size: .sm).foregroundStyle(palette.onAccent)
        .frame(width: NessieSpace.s24, height: NessieSpace.s24)
        .background(palette.accent, in: Circle())
        .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .offset(y: edge * (NessieSize.touchTarget / 2 + NessieSpace.s12))
  }

  private var frames: some View {
    GeometryReader { proxy in
      Color.clear.preference(key: EmailFrames.self, value: EmailFrames.Value(blocks: [
        block.id: EmailFrames.Block(place: place, frame: proxy.frame(in: .named(emailSpace)))
      ]))
    }
  }
}

/// The block itself to a screen reader: its name and words, selecting it, and everything done to it without a drag.
private struct EmailBlockHandle: View {
  let block: NessieEmailBlock
  let selected: Bool
  let editing: NessieEmailEditor

  var body: some View {
    let name = editing.labels.name(block.type)
    let words = block.words
    Color.clear
      .accessibilityElement()
      .accessibilityLabel(words.isEmpty ? name : name + ", " + words)
      .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
      .accessibilityAction { editing.onSelect(block.id) }
      .accessibilityActions {
        ForEach(editing.actions(block.id)) { action in Button(action.label, action: action.run) }
      }
  }
}
