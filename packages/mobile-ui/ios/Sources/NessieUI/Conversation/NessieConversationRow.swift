import SwiftUI

/// Opens one conversation. Supply a translated label for the source icon and for the current state.
/// `unreadLabel` is the translated phrase with the full count, even when the badge reads “99+”.
public struct NessieConversationRow: View {
  private let title: String
  private let time: String?
  private let unreadCount: Int
  private let isSelected: Bool
  private let action: () -> Void
  let sourceIcon: NessieIconName?
  let subtitle: String?
  let spokenLabel: String

  public init(
    _ title: String, preview: String? = nil, time: String? = nil, unreadCount: Int = 0,
    sourceIcon: NessieIconName? = nil, sourceLabel: String? = nil, isSelected: Bool = false,
    runningLabel: String? = nil, failedLabel: String? = nil, unreadLabel: String? = nil,
    action: @escaping () -> Void
  ) {
    func label(_ value: String?) -> String? {
      guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
      return value
    }

    self.title = title
    self.time = label(time)
    self.unreadCount = unreadCount
    self.isSelected = isSelected
    self.action = action

    let source = sourceIcon == nil ? nil : label(sourceLabel)
    self.sourceIcon = source == nil ? nil : sourceIcon
    let state = label(runningLabel) ?? label(failedLabel)
    let detail = [state, preview].compactMap(label)
    subtitle = detail.isEmpty ? nil : detail.joined(separator: " · ")
    let count = unreadCount > 0 ? (label(unreadLabel) ?? String(unreadCount)) : nil
    spokenLabel = [title, source, state, preview, time, count].compactMap(label).joined(separator: ", ")
  }

  public var body: some View {
    NessieListRow(
      title, subtitle: subtitle, meta: time, leading: sourceIcon.map { .icon($0) } ?? .none,
      accessory: unreadCount > 0 ? .badge(unreadCount) : .none,
      isEmphasized: unreadCount > 0, isSelected: isSelected, action: action
    )
    .accessibilityLabel(Text(verbatim: spokenLabel))
  }
}
