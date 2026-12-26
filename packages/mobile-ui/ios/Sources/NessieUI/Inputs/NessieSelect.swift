import SwiftUI

/// One choice of a select, a segmented control or a choice list.
public struct NessieOption<Value: Hashable>: Identifiable {
  public let value: Value
  public let title: String
  public let detail: String?
  public let icon: NessieIconName?
  public var id: Value { value }

  public init(_ value: Value, _ title: String, detail: String? = nil, icon: NessieIconName? = nil) {
    self.value = value
    self.title = title
    self.detail = detail
    self.icon = icon
  }
}

/// Picks one of a short, fixed list from a menu. For a long or searchable list use `NessieSelectSheet`.
public struct NessieSelect<Value: Hashable>: View {
  @Environment(\.nessiePalette) private var palette
  @Binding private var selection: Value?
  private let placeholder: String
  private let options: [NessieOption<Value>]
  private let hasError: Bool

  public init(
    _ placeholder: String, selection: Binding<Value?>, options: [NessieOption<Value>], hasError: Bool = false
  ) {
    self.placeholder = placeholder
    self._selection = selection
    self.options = options
    self.hasError = hasError
  }

  /// For a value that is always set.
  public init(_ placeholder: String, selection: Binding<Value>, options: [NessieOption<Value>]) {
    self.init(
      placeholder,
      selection: Binding<Value?>(
        get: { selection.wrappedValue },
        set: { if let value = $0 { selection.wrappedValue = value } }),
      options: options)
  }

  public var body: some View {
    let current = options.first { $0.value == selection }
    Menu {
      Picker(placeholder, selection: $selection) {
        ForEach(options) { option in
          if let icon = option.icon {
            Label(option.title, systemImage: icon.symbol).tag(Optional(option.value))
          } else {
            Text(option.title).tag(Optional(option.value))
          }
        }
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } label: {
      HStack(spacing: NessieSpace.s8) {
        Text(current?.title ?? placeholder)
          .nessieText(.body, current == nil ? .inkSubtle : .ink)
          .multilineTextAlignment(.leading)
        Spacer(minLength: NessieSpace.s8)
        NessieIcon(.unfold, size: .sm, role: .inkSubtle)
      }
      .modifier(NessieFieldChrome(focused: false, hasError: hasError))
      .contentShape(Rectangle())
    }
    .accessibilityLabel(placeholder)
    .accessibilityValue(current?.title ?? "")
    .nessieSectionInset()
  }
}

/// Switches between two to four views of the same thing. More than four, or long titles: use `NessieTabStrip`.
public struct NessieSegmentedControl<Value: Hashable>: View {
  @Binding private var selection: Value
  private let label: String
  private let options: [NessieOption<Value>]

  /// `label` is spoken, not shown.
  public init(_ label: String, selection: Binding<Value>, options: [NessieOption<Value>]) {
    self.label = label
    self._selection = selection
    self.options = options
  }

  public var body: some View {
    Picker(label, selection: $selection) {
      ForEach(options) { option in Text(option.title).tag(option.value) }
    }
    .pickerStyle(.segmented)
    .labelsHidden()
    .nessieSectionInset()
  }
}

/// One tab of a `NessieTabStrip`.
public struct NessieTab<Value: Hashable>: Identifiable {
  public let value: Value
  public let title: String
  public let count: Int?
  public var id: Value { value }

  public init(_ value: Value, _ title: String, count: Int? = nil) {
    self.value = value
    self.title = title
    self.count = count
  }
}

/// The sections of a screen, as a strip that scrolls sideways. It sits under the top bar and never wraps.
public struct NessieTabStrip<Value: Hashable>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.nessieLook) private var look
  @Binding private var selection: Value
  private let tabs: [NessieTab<Value>]

  public init(selection: Binding<Value>, tabs: [NessieTab<Value>]) {
    self._selection = selection
    self.tabs = tabs
  }

  public var body: some View {
    ScrollViewReader { strip in
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: NessieSpace.s20) {
          ForEach(tabs) { tab in
            let selected = tab.value == selection
            Button { selection = tab.value } label: {
              HStack(spacing: NessieSpace.s6) {
                Text(tab.title).nessieText(selected ? .labelStrong : .label, selected ? .ink : .inkMuted)
                if let count = tab.count, count > 0 { NessieBadge(count, tone: selected ? .accent : .neutral) }
              }
              .frame(minHeight: NessieSize.touchTarget)
              .overlay(alignment: .bottom) {
                Rectangle().fill(selected ? palette.accent : Color.clear).frame(height: NessieSpace.s2)
              }
              .contentShape(Rectangle())
            }
            .buttonStyle(.nessieFade)
            .accessibilityAddTraits(selected ? .isSelected : [])
          }
        }
        .padding(.horizontal, look.margin)
      }
      // The chosen tab comes into view whole, with the ones beside it.
      .onAppear { strip.scrollTo(selection, anchor: .center) }
      .onChange(of: selection) { _, chosen in
        withAnimation(reduceMotion ? nil : .nessie()) { strip.scrollTo(chosen, anchor: .center) }
      }
    }
    .overlay(alignment: .bottom) { NessieDivider() }
    .nessieAnimation(NessieMotion.fast, value: selection)
  }
}

/// A small whole number, changed one step at a time.
public struct NessieStepper: View {
  @Environment(\.nessieStrings) private var strings
  @Binding private var value: Int
  private let range: ClosedRange<Int>
  private let label: String

  /// `label` is spoken, not shown; put the visible label in the row or form field around it.
  public init(_ label: String, value: Binding<Int>, in range: ClosedRange<Int>) {
    self.label = label
    self._value = value
    self.range = range
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s4) {
      NessieIconButton(.minus, label: strings.decrease, variant: .tinted, size: .compact) { value -= 1 }
        .disabled(value <= range.lowerBound)
      Text(String(value)).nessieText(.bodyStrong).monospacedDigit().frame(minWidth: NessieSpace.s32)
      NessieIconButton(.plus, label: strings.increase, variant: .tinted, size: .compact) { value += 1 }
        .disabled(value >= range.upperBound)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
    .accessibilityValue(String(value))
    .accessibilityAdjustableAction { direction in
      switch direction {
      case .increment: if value < range.upperBound { value += 1 }
      case .decrement: if value > range.lowerBound { value -= 1 }
      @unknown default: break
      }
    }
    .nessieSectionInset()
  }
}

public enum NessieDateMode: String, CaseIterable, Sendable {
  case date, time, dateTime
}

/// A date, a time, or both, picked with the system picker.
public struct NessieDateField: View {
  @Binding private var selection: Date
  private let label: String
  private let mode: NessieDateMode
  private let range: ClosedRange<Date>

  public init(
    _ label: String, selection: Binding<Date>, mode: NessieDateMode = .date,
    in range: ClosedRange<Date> = Date.distantPast...Date.distantFuture
  ) {
    self.label = label
    self._selection = selection
    self.mode = mode
    self.range = range
  }

  private var components: DatePickerComponents {
    switch mode {
    case .date: return .date
    case .time: return .hourAndMinute
    case .dateTime: return [.date, .hourAndMinute]
    }
  }

  public var body: some View {
    DatePicker(selection: $selection, in: range, displayedComponents: components) {
      Text(label).nessieText(.body, .ink)
    }
    .datePickerStyle(.compact)
    .frame(minHeight: NessieSize.rowMinHeight)
    .nessieSectionInset(vertical: NessieSpace.s0)
  }
}
