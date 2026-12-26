import SwiftUI

/// The anatomy every row shares: a leading mark, the text, a trailing accessory, the row's padding and
/// its least height. Build a row the library does not have from this, not from an `HStack`.
public struct NessieRowLayout<Leading: View, Content: View, Trailing: View>: View {
  private let leading: Leading
  private let content: Content
  private let trailing: Trailing

  public init(
    @ViewBuilder leading: () -> Leading, @ViewBuilder content: () -> Content,
    @ViewBuilder trailing: () -> Trailing
  ) {
    self.leading = leading()
    self.content = content()
    self.trailing = trailing()
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s12) {
      leading
      content.frame(maxWidth: .infinity, alignment: .leading)
      trailing
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .frame(minHeight: NessieSize.rowMinHeight)
    .contentShape(Rectangle())
  }
}

/// What a row shows before its text.
public enum NessieRowLeading {
  case none
  case icon(NessieIconName, tone: NessieTone = .neutral)
  case avatar(NessieAvatar)
  /// An unread or live mark.
  case dot(NessieTone)
  /// A service's or network's own mark.
  case mark(NessieMarkName)
  case stage(NessieStage)
}

/// A lifecycle stage named under a row's text: the stage's mark and name, in its colour.
public struct NessieStageTag {
  public let name: String
  public let stage: NessieStage

  public init(_ name: String, stage: NessieStage) {
    self.name = name
    self.stage = stage
  }
}

/// What a row shows after its text.
public enum NessieRowAccessory {
  case none
  /// The row opens something.
  case chevron
  /// The current value of what the row opens.
  case value(String)
  /// The row is the chosen one.
  case check
  case badge(Int)
  case pill(String, tone: NessieTone = .neutral)
}

/// The row of every list: a title, an optional second line, an optional time or amount beside the
/// title, a leading mark and a trailing accessory. With an action the whole row is the button.
/// A row that has both a time and a badge or pill puts the badge under the time, on the second line.
public struct NessieListRow: View {
  @Environment(\.nessiePalette) private var palette
  private let title: String
  private let subtitle: String?
  private let meta: String?
  private let leading: NessieRowLeading
  private let accessory: NessieRowAccessory
  private let isEmphasized: Bool
  private let isSelected: Bool
  private let destructive: Bool
  private let titleLines: Int
  private let subtitleLines: Int
  private let stageTag: NessieStageTag?
  private let action: (() -> Void)?

  /// `isEmphasized` is for unread or new. `meta` is a short time, date or amount.
  /// `titleLines` and `subtitleLines` are how many lines each may take before it is cut.
  public init(
    _ title: String, subtitle: String? = nil, meta: String? = nil, leading: NessieRowLeading = .none,
    accessory: NessieRowAccessory = .none, isEmphasized: Bool = false, isSelected: Bool = false,
    destructive: Bool = false, titleLines: Int = 2, subtitleLines: Int = 2,
    stageTag: NessieStageTag? = nil, action: (() -> Void)? = nil
  ) {
    self.title = title
    self.subtitle = subtitle
    self.meta = meta
    self.leading = leading
    self.accessory = accessory
    self.isEmphasized = isEmphasized
    self.isSelected = isSelected
    self.destructive = destructive
    self.titleLines = titleLines
    self.subtitleLines = subtitleLines
    self.stageTag = stageTag
    self.action = action
  }

  @ViewBuilder private var leadingView: some View {
    switch leading {
    case .none: EmptyView()
    case .icon(let name, let tone):
      NessieIcon(name, size: .lg)
        .foregroundStyle(destructive ? palette.dangerText : (tone == .neutral ? palette.inkSubtle : tone.fill(palette)))
    // The title already says the name the picture would speak.
    case .avatar(let avatar): avatar.accessibilityHidden(true)
    case .dot(let tone): NessieDot(tone)
    case .mark(let name): NessieBrandMark(name, size: .lg)
    case .stage(let stage): NessieStageMark(stage, size: .lg)
    }
  }

  @ViewBuilder private var accessoryView: some View {
    switch accessory {
    case .none: EmptyView()
    case .chevron: NessieIcon(.chevronRight, size: .sm, role: .inkSubtle)
    case .value(let value):
      HStack(spacing: NessieSpace.s4) {
        Text(value).nessieText(.body, .inkMuted).lineLimit(1)
        NessieIcon(.chevronRight, size: .sm, role: .inkSubtle)
      }
    case .check: NessieIcon(.check, role: .link)
    case .badge(let count): NessieBadge(count)
    case .pill(let text, let tone): NessiePill(text, tone: tone)
    }
  }

  /// Whether the accessory shares the second line with the subtitle instead of the trailing slot.
  private var stacksAccessory: Bool {
    guard meta != nil else { return false }
    switch accessory {
    case .badge, .pill: return true
    case .none, .chevron, .value, .check: return false
    }
  }

  @ViewBuilder private var subtitleView: some View {
    if let subtitle, !subtitle.isEmpty {
      Text(subtitle).nessieText(.label, .inkMuted).lineLimit(subtitleLines).multilineTextAlignment(.leading)
    }
  }

  private var row: some View {
    NessieRowLayout {
      leadingView
    } content: {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          Text(title)
            .nessieText(isEmphasized ? .bodyStrong : .body, destructive ? .dangerText : .ink)
            .lineLimit(titleLines)
            .multilineTextAlignment(.leading)
          if let meta {
            Spacer(minLength: NessieSpace.s0)
            Text(meta).nessieText(.caption, .inkSubtle).lineLimit(1)
          }
        }
        if stacksAccessory {
          HStack(alignment: .center, spacing: NessieSpace.s8) {
            subtitleView
            Spacer(minLength: NessieSpace.s0)
            accessoryView
          }
        } else {
          subtitleView
        }
        if let stageTag { NessiePill(stageTag.name, stage: stageTag.stage) }
      }
    } trailing: {
      if !stacksAccessory { accessoryView }
    }
    .background(isSelected ? palette.accentSoft : Color.clear)
  }

  public var body: some View {
    if let action {
      Button(action: action) { row }
        .buttonStyle(.nessiePressable)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    } else {
      row.accessibilityElement(children: .combine).accessibilityAddTraits(isChosen ? .isSelected : [])
    }
  }

  /// What a screen reader calls selected: the open row, and the ticked one of several.
  private var isChosen: Bool {
    if case .check = accessory { return true }
    return isSelected
  }
}

/// A fact: a label and its value. The two share a line and stack when the value is long.
public struct NessieValueRow: View {
  private let label: String
  private let value: String
  private let isMonospaced: Bool
  private let tone: NessieTone?

  /// `isMonospaced` is for identifiers, addresses and codes. `tone` colours a value that is a state.
  public init(_ label: String, value: String, isMonospaced: Bool = false, tone: NessieTone? = nil) {
    self.label = label
    self.value = value
    self.isMonospaced = isMonospaced
    self.tone = tone
  }

  private var labelText: some View { Text(label).nessieText(.body, .inkMuted) }

  @ViewBuilder private var valueText: some View {
    if let tone {
      NessiePill(value, tone: tone)
    } else {
      Text(value).nessieText(isMonospaced ? .mono : .body, .ink).textSelection(.enabled)
    }
  }

  public var body: some View {
    NessieRowLayout {
      EmptyView()
    } content: {
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s12) {
          labelText
          Spacer(minLength: NessieSpace.s0)
          valueText
        }
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          labelText
          valueText
        }
      }
    } trailing: {
      EmptyView()
    }
    .accessibilityElement(children: .combine)
  }
}

/// A setting that is on or off. It saves the moment it changes; there is no Save button beside it.
public struct NessieSwitchRow: View {
  @Environment(\.nessiePalette) private var palette
  @Binding private var isOn: Bool
  private let title: String
  private let detail: String?
  private let icon: NessieIconName?
  private let isBusy: Bool
  private let lockedReason: String?
  private let mark: NessieMarkName?

  /// `mark` is a service's own mark, in place of `icon`.
  /// `lockedReason` says who decided the value when the person cannot change it; the switch stays visible.
  public init(
    _ title: String, detail: String? = nil, icon: NessieIconName? = nil, isOn: Binding<Bool>,
    isBusy: Bool = false, lockedReason: String? = nil, mark: NessieMarkName? = nil
  ) {
    self.title = title
    self.detail = detail
    self.icon = icon
    self.mark = mark
    self._isOn = isOn
    self.isBusy = isBusy
    self.lockedReason = lockedReason
  }

  public var body: some View {
    Toggle(isOn: $isOn) {
      HStack(spacing: NessieSpace.s12) {
        if let mark {
          NessieBrandMark(mark, size: .lg)
        } else if let icon {
          NessieIcon(icon, size: .lg, role: .inkSubtle)
        }
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(title).nessieText(.body, .ink)
          if let line = lockedReason ?? detail, !line.isEmpty {
            Text(line).nessieText(.footnote, .inkMuted)
          }
        }
        if isBusy {
          Spacer(minLength: NessieSpace.s0)
          ProgressView().controlSize(.small)
        }
      }
    }
    .tint(palette.accent)
    .disabled(lockedReason != nil)
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .frame(minHeight: NessieSize.rowMinHeight)
  }
}

public enum NessieChoiceKind: String, CaseIterable, Sendable {
  /// One of several.
  case single
  /// Any number of several.
  case multiple
}

/// The mark of a choice row: a radio for one of several, a checkbox for any number.
public struct NessieSelectionMark: View {
  @Environment(\.nessiePalette) private var palette
  private let kind: NessieChoiceKind
  private let isOn: Bool
  private let isMixed: Bool

  public init(_ kind: NessieChoiceKind, isOn: Bool, isMixed: Bool = false) {
    self.kind = kind
    self.isOn = isOn
    self.isMixed = isMixed
  }

  private var icon: NessieIconName {
    switch kind {
    case .single: return isOn ? .radioOn : .radioOff
    case .multiple: return isMixed ? .checkboxMixed : (isOn ? .checkboxOn : .checkboxOff)
    }
  }

  public var body: some View {
    NessieIcon(icon, size: .lg).foregroundStyle(isOn || isMixed ? palette.accent : palette.inkSubtle)
  }
}

/// One choice of a list of choices, with room for a line that explains it.
public struct NessieChoiceRow: View {
  @Environment(\.isEnabled) private var isEnabled
  private let title: String
  private let detail: String?
  private let kind: NessieChoiceKind
  private let isSelected: Bool
  private let lockedReason: String?
  private let titleFont: Font?
  private let action: () -> Void

  /// `lockedReason` says why this choice cannot be taken; it stays in the list, dimmed. `.disabled()` dims a
  /// choice that is only busy. `titleFont` draws the title as a sample of what it names, a font's own family.
  public init(
    _ title: String, detail: String? = nil, kind: NessieChoiceKind = .single, isSelected: Bool,
    lockedReason: String? = nil, titleFont: Font? = nil, action: @escaping () -> Void
  ) {
    self.title = title
    self.detail = detail
    self.kind = kind
    self.isSelected = isSelected
    self.lockedReason = lockedReason
    self.titleFont = titleFont
    self.action = action
  }

  @ViewBuilder private var titleText: some View {
    if let titleFont {
      Text(title).nessieText(.body, .ink).font(titleFont)
    } else {
      Text(title).nessieText(.body, .ink)
    }
  }

  public var body: some View {
    Button(action: action) {
      NessieRowLayout {
        NessieSelectionMark(kind, isOn: isSelected)
      } content: {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          titleText.multilineTextAlignment(.leading)
          ForEach([detail, lockedReason].compactMap { $0 }.filter { !$0.isEmpty }, id: \.self) { line in
            Text(line).nessieText(.footnote, .inkMuted).multilineTextAlignment(.leading)
          }
        }
      } trailing: {
        EmptyView()
      }
    }
    .buttonStyle(.nessiePressable)
    .disabled(lockedReason != nil)
    .opacity(isEnabled && lockedReason == nil ? 1 : NessieOpacity.disabled)
    .accessibilityAddTraits(isSelected ? .isSelected : [])
  }
}
