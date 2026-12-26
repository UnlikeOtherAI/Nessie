import NessieUI
import SwiftUI
import UIKit

/// A tick: an empty ring, or blue with a check drawn into it.
public struct FamTick: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let isOn: Bool
  private let size: CGFloat?

  public init(isOn: Bool, size: CGFloat? = nil) {
    self.isOn = isOn
    self.size = size
  }

  public var body: some View {
    let side = size ?? FamSize.tick * unit
    let line = side > 40 ? 2.5 : 1.6
    Circle()
      .fill(isOn ? palette.action : .clear)
      .overlay { Circle().strokeBorder(isOn ? palette.action : palette.mark, lineWidth: line) }
      .overlay {
        FamCheck().trim(from: 0, to: isOn ? 1 : 0)
          .stroke(palette.onAction, style: StrokeStyle(lineWidth: side * 0.09, lineCap: .round, lineJoin: .round))
          .padding(side * 0.28)
      }
      .frame(width: side, height: side)
      .animation(reduceMotion ? nil : .easeOut(duration: FamMotion.tick), value: isOn)
  }
}

private struct FamCheck: Shape {
  func path(in rect: CGRect) -> Path {
    Path { path in
      path.move(to: CGPoint(x: rect.minX, y: rect.midY + rect.height * 0.06))
      path.addLine(to: CGPoint(x: rect.minX + rect.width * 0.36, y: rect.maxY - rect.height * 0.12))
      path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY + rect.height * 0.12))
    }
  }
}

/// A hairline under every row but the last.
public struct FamRows<Content: View>: View {
  @Environment(\.famPalette) private var palette
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    VStack(spacing: 0) { _VariadicView.Tree(FamRowLines(line: palette.line)) { content } }
  }
}

private struct FamRowLines: _VariadicView_MultiViewRoot {
  let line: Color

  @ViewBuilder func body(children: _VariadicView.Children) -> some View {
    let last = children.last?.id
    ForEach(children) { child in
      child
      if child.id != last { Rectangle().fill(line).frame(height: 1) }
    }
  }
}

/// Something to tick off: the tick is its own target, and the words open it.
public struct FamTickRow<Trailing: View>: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  private let title: String
  private let note: String?
  private let isLate: Bool
  private let isDone: Bool
  private let tickLabel: String
  private let openLabel: String
  private let onToggle: () -> Void
  private let onOpen: () -> Void
  private let trailing: Trailing

  public init(
    _ title: String, note: String? = nil, isLate: Bool = false, isDone: Bool, tickLabel: String, openLabel: String,
    onToggle: @escaping () -> Void, onOpen: @escaping () -> Void, @ViewBuilder trailing: () -> Trailing
  ) {
    self.title = title
    self.note = note
    self.isLate = isLate
    self.isDone = isDone
    self.tickLabel = tickLabel
    self.openLabel = openLabel
    self.onToggle = onToggle
    self.onOpen = onOpen
    self.trailing = trailing()
  }

  public var body: some View {
    HStack(spacing: FamSpace.inner) {
      Button(action: onToggle) {
        FamTick(isOn: isDone)
          .padding(.vertical, FamSpace.inner).padding(.trailing, FamSpace.tight)
          .contentShape(Rectangle().inset(by: -10))
      }
      .buttonStyle(.plain)
      .accessibilityLabel(tickLabel)
      .accessibilityAddTraits(isDone ? .isSelected : [])
      Button(action: onOpen) {
        VStack(alignment: .leading, spacing: FamSpace.hair) {
          Text(title).famText(.body, isDone ? \.inkMuted : \.ink).strikethrough(isDone, color: palette.inkMuted)
            .multilineTextAlignment(.leading)
          if let note, !note.isEmpty, !isDone { Text(note).famText(.note, isLate ? \.danger : \.inkMuted) }
        }
        .frame(maxWidth: .infinity, minHeight: view.press, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(openLabel)
      trailing
    }
    .frame(minHeight: max(FamSize.row, view.press))
  }
}

/// The title of a page that is being written, as large as it reads. It wraps, and never takes a line break.
public struct FamTitleField: View {
  @Environment(\.famPalette) private var palette
  @FocusState private var focused: Bool
  @Binding private var text: String
  private let placeholder: String
  private let label: String

  public init(_ placeholder: String, text: Binding<String>, label: String? = nil) {
    self.placeholder = placeholder
    self._text = text
    self.label = label ?? placeholder
  }

  public var body: some View {
    TextField(
      label, text: Binding(get: { text }, set: { text = $0.replacingOccurrences(of: "\n", with: " ") }),
      prompt: Text(placeholder).foregroundColor(palette.inkMuted), axis: .vertical
    )
    .focused($focused)
    .famText(.title, \.ink)
    .tint(palette.link)
    .accessibilityLabel(label)
    .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { note in
      guard let field = note.object as? UITextView else { return }
      // The first press leaves the caret before the first letter: writing goes on where the title ends.
      DispatchQueue.main.async {
        guard focused, field.selectedRange == NSRange(location: 0, length: 0) else { return }
        field.selectedRange = NSRange(location: field.text.utf16.count, length: 0)
      }
    }
  }
}

/// One field: ask, add, look for. What it can do beside typing stands at its end.
public struct FamField<Actions: View>: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  @FocusState private var focused: Bool
  @Binding private var text: String
  private let placeholder: String
  private let label: String
  private let icon: NessieIconName?
  private let submit: SubmitLabel
  private let onSubmit: () -> Void
  private let actions: Actions

  public init(
    _ placeholder: String, text: Binding<String>, label: String? = nil, icon: NessieIconName? = nil,
    submit: SubmitLabel = .done, onSubmit: @escaping () -> Void = {}, @ViewBuilder actions: () -> Actions
  ) {
    self.placeholder = placeholder
    self._text = text
    self.label = label ?? placeholder
    self.icon = icon
    self.submit = submit
    self.onSubmit = onSubmit
    self.actions = actions()
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: FamRadius.field, style: .continuous)
    HStack(spacing: FamSpace.hair) {
      if let icon { NessieIcon(icon).foregroundStyle(palette.inkMuted).padding(.trailing, FamSpace.small) }
      TextField(label, text: $text, prompt: Text(placeholder).foregroundColor(palette.inkMuted))
        .famText(.body, \.ink)
        .tint(palette.link)
        .focused($focused)
        .submitLabel(submit)
        .onSubmit(onSubmit)
        .accessibilityLabel(label)
        .frame(minHeight: view.press)
      actions
    }
    .padding(.leading, FamSpace.pad)
    .padding(.trailing, 6)
    .frame(minHeight: max(FamSize.field, view.press + FamSpace.small))
    .background(palette.surface, in: shape)
    .overlay { if focused { shape.strokeBorder(palette.link, lineWidth: 2) } }
    .contentShape(shape)
    .onTapGesture { focused = true }
  }
}

extension FamField where Actions == EmptyView {
  public init(
    _ placeholder: String, text: Binding<String>, label: String? = nil, icon: NessieIconName? = nil,
    submit: SubmitLabel = .done, onSubmit: @escaping () -> Void = {}
  ) {
    self.init(placeholder, text: text, label: label, icon: icon, submit: submit, onSubmit: onSubmit) { EmptyView() }
  }
}

/// The square a row's icon stands on.
public struct FamRowIcon: View {
  @Environment(\.famPalette) private var palette
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let icon: NessieIconName
  private let colour: FamPersonColour?

  /// With a person's colour it stands on their wash: a young child's day.
  public init(_ icon: NessieIconName, colour: FamPersonColour? = nil) {
    self.icon = icon
    self.colour = colour
  }

  public var body: some View {
    let ink = colour?.ink(palette) ?? palette.ink
    let fill = colour.map { $0.ink(palette).opacity(palette.tint + 0.04) } ?? palette.surface
    NessieIcon(icon).foregroundStyle(ink)
      .frame(width: 38 * unit, height: 38 * unit)
      .background(fill, in: RoundedRectangle(cornerRadius: FamRadius.button, style: .continuous))
  }
}

/// A row that opens something: a mark, a name, a line about it, and what it is worth knowing at the end.
public struct FamRow<Mark: View, Trailing: View>: View {
  @Environment(\.famView) private var view
  private let title: String
  private let line: String?
  private let lines: Int
  private let isNew: Bool
  private let action: (() -> Void)?
  private let mark: Mark
  private let trailing: Trailing

  public init(
    _ title: String, line: String? = nil, lines: Int = 1, isNew: Bool = false, action: (() -> Void)? = nil,
    @ViewBuilder mark: () -> Mark, @ViewBuilder trailing: () -> Trailing
  ) {
    self.title = title
    self.line = line
    self.lines = lines
    self.isNew = isNew
    self.action = action
    self.mark = mark()
    self.trailing = trailing()
  }

  private var row: some View {
    HStack(spacing: FamSpace.inner) {
      mark
      VStack(alignment: .leading, spacing: FamSpace.hair) {
        Text(title).famText(.item, \.ink, weight: isNew ? .semibold : nil).multilineTextAlignment(.leading)
        if let line, !line.isEmpty {
          Text(line).famText(.note, isNew ? \.ink : \.inkMuted).lineLimit(lines).multilineTextAlignment(.leading)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      trailing
    }
    .padding(.vertical, 9)
    .frame(minHeight: max(60, view.press))
    .contentShape(Rectangle())
  }

  @ViewBuilder public var body: some View {
    if let action {
      Button(action: action) { row }.buttonStyle(FamPressStyle(spread: FamSpace.small))
    } else {
      row
    }
  }
}

/// The arrow at the end of a row that opens something.
public struct FamChevron: View {
  public init() {}

  public var body: some View { NessieIcon(.chevronRight, size: .sm, role: .borderStrong) }
}

/// Helpers side by side, as many as fit.
public struct FamHelperGrid<Content: View>: View {
  @Environment(\.famView) private var view
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: view.portrait + 40, maximum: 260), spacing: FamSpace.inner)],
      alignment: .leading, spacing: FamSpace.inner
    ) { content }
  }
}

/// A helper: its picture on a plain tile, its name, and what it is for.
public struct FamHelperTile: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  private let name: String
  private let job: String?
  private let portrait: Image?
  private let action: () -> Void

  /// A young child's tile leaves the job out.
  public init(_ name: String, job: String? = nil, portrait: Image?, action: @escaping () -> Void) {
    self.name = name
    self.job = job
    self.portrait = portrait
    self.action = action
  }

  public var body: some View {
    let centred = view == .young
    Button(action: action) {
      VStack(alignment: centred ? .center : .leading, spacing: 0) {
        Group {
          if let portrait {
            portrait.resizable().scaledToFit()
          } else {
            NessieIcon(.bot, size: .hero, role: .inkMuted)
          }
        }
        .frame(height: view.portrait)
        .padding(.bottom, 10)
        Text(name).famText(.section, \.ink)
        if let job, !job.isEmpty { Text(job).famText(.note, \.inkMuted).multilineTextAlignment(.leading) }
      }
      .padding(14)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: centred ? .top : .topLeading)
      .background(palette.surface, in: RoundedRectangle(cornerRadius: FamRadius.tile, style: .continuous))
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(job.map { name + ", " + $0 } ?? name)
  }
}

/// A young child's job: one thing and one large tick.
public struct FamJobCard: View {
  @Environment(\.famPalette) private var palette
  private let title: String
  private let label: String
  private let isDone: Bool
  private let action: () -> Void

  public init(_ title: String, label: String, isDone: Bool, action: @escaping () -> Void) {
    self.title = title
    self.label = label
    self.isDone = isDone
    self.action = action
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: FamRadius.tile, style: .continuous)
    Button(action: action) {
      HStack(spacing: FamSpace.pad) {
        Text(title).famText(.lead, \.ink).multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
        FamTick(isOn: isDone, size: 60)
      }
      .padding(.horizontal, 20)
      .padding(.vertical, 18)
      .background(isDone ? palette.goodSoft : .clear, in: shape)
      .overlay { if !isDone { shape.strokeBorder(palette.line, lineWidth: 1) } }
      .contentShape(shape)
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(label)
    .accessibilityAddTraits(isDone ? .isSelected : [])
  }
}
