import SwiftUI

/// One labelled value of a `NessieDataRow`.
public struct NessieDataCell: Identifiable {
  public let label: String
  public let value: String
  /// The value's share of the largest in its column, drawn as a bar under it.
  public let share: Double?
  public var id: String { label }

  public init(_ label: String, _ value: String, share: Double? = nil) {
    self.label = label
    self.value = value
    self.share = share
  }
}

/// A table row for a phone: what would be a line of columns becomes a title, an amount and a few
/// labelled values. Use it when each row is something a person decides about: an invoice, a run, a record.
public struct NessieDataRow: View {
  private let title: String
  private let subtitle: String?
  private let amount: String?
  private let status: String?
  private let statusTone: NessieTone
  private let cells: [NessieDataCell]
  private let action: (() -> Void)?

  /// `amount` is already formatted by the host: the row never formats money or numbers itself.
  public init(
    _ title: String, subtitle: String? = nil, amount: String? = nil, status: String? = nil,
    statusTone: NessieTone = .neutral, cells: [NessieDataCell] = [], action: (() -> Void)? = nil
  ) {
    self.title = title
    self.subtitle = subtitle
    self.amount = amount
    self.status = status
    self.statusTone = statusTone
    self.cells = cells
    self.action = action
  }

  private var row: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s12) {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(title).nessieText(.bodyStrong, .ink).multilineTextAlignment(.leading)
          if let subtitle, !subtitle.isEmpty { Text(subtitle).nessieText(.label, .inkMuted) }
        }
        Spacer(minLength: NessieSpace.s0)
        VStack(alignment: .trailing, spacing: NessieSpace.s4) {
          if let amount { Text(amount).nessieText(.bodyStrong, .ink).monospacedDigit() }
          if let status { NessiePill(status, tone: statusTone) }
        }
      }
      if !cells.isEmpty {
        VStack(spacing: NessieSpace.s2) {
          ForEach(cells) { cell in
            HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s12) {
              Text(cell.label).nessieText(.caption, .inkSubtle)
              Spacer(minLength: NessieSpace.s0)
              Text(cell.value).nessieText(.label, .inkMuted).monospacedDigit().multilineTextAlignment(.trailing)
            }
            if let share = cell.share { NessieCellBar(share: share) }
          }
        }
      }
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s12)
    .frame(maxWidth: .infinity, minHeight: NessieSize.rowMinHeight, alignment: .leading)
    .contentShape(Rectangle())
  }

  public var body: some View {
    if let action {
      Button(action: action) { row }.buttonStyle(.nessiePressable)
    } else {
      row.accessibilityElement(children: .combine)
    }
  }
}

/// The length of a value beside the others of its column. The words above it say the value.
private struct NessieCellBar: View {
  let share: Double
  @Environment(\.nessiePalette) private var palette

  var body: some View {
    Capsule().fill(palette.surfaceSunken)
      .overlay(alignment: .leading) {
        GeometryReader { geometry in
          Capsule().fill(palette.accent).frame(width: geometry.size.width * min(max(share, 0), 1))
        }
      }
      .frame(height: NessieSpace.s4)
      .accessibilityHidden(true)
  }
}

/// One action revealed by swiping a row.
public struct NessieSwipeAction: Identifiable {
  public let id: String
  public let title: String
  public let icon: NessieIconName
  public let tone: NessieTone
  public let action: () -> Void

  /// `danger` is for an action that removes the row.
  public init(_ title: String, icon: NessieIconName, tone: NessieTone = .accent, action: @escaping () -> Void) {
    self.id = title
    self.title = title
    self.icon = icon
    self.tone = tone
    self.action = action
  }
}

private struct NessieSwipeModifier: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  let leading: [NessieSwipeAction]
  let trailing: [NessieSwipeAction]

  private func buttons(_ actions: [NessieSwipeAction]) -> some View {
    ForEach(actions) { item in
      Button(role: item.tone == .danger ? .destructive : nil, action: item.action) {
        Label(item.title, systemImage: item.icon.symbol)
      }
      .tint(item.tone.fill(palette))
    }
  }

  func body(content: Content) -> some View {
    content
      .swipeActions(edge: .leading, allowsFullSwipe: true) { buttons(leading) }
      .swipeActions(edge: .trailing, allowsFullSwipe: true) { buttons(trailing) }
  }
}

extension View {
  /// Swipe actions for a row of a `NessieList`. The first action of each side is the one a full swipe runs.
  /// Every swipe action must also be reachable another way: a menu, the detail screen.
  public func nessieSwipeActions(
    leading: [NessieSwipeAction] = [], trailing: [NessieSwipeAction] = []
  ) -> some View {
    modifier(NessieSwipeModifier(leading: leading, trailing: trailing))
  }
}
