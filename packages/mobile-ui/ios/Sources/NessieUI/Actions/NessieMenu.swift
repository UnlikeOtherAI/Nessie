import SwiftUI

/// One choice in a menu.
public struct NessieMenuItem: Identifiable {
  public let id: String
  public var title: String
  public var icon: NessieIconName?
  public var destructive: Bool
  public var disabled: Bool
  /// Marks the current choice of a menu that picks one of several.
  public var selected: Bool
  public var action: () -> Void

  public init(
    id: String? = nil, _ title: String, icon: NessieIconName? = nil, destructive: Bool = false,
    disabled: Bool = false, selected: Bool = false, action: @escaping () -> Void
  ) {
    self.id = id ?? title
    self.title = title
    self.icon = icon
    self.destructive = destructive
    self.disabled = disabled
    self.selected = selected
    self.action = action
  }
}

/// The system menu, opened from any label. Sections are separated by a rule; destructive items go last.
public struct NessieMenu<Label: View>: View {
  private let sections: [[NessieMenuItem]]
  private let label: Label

  public init(sections: [[NessieMenuItem]], @ViewBuilder label: () -> Label) {
    self.sections = sections
    self.label = label()
  }

  public init(items: [NessieMenuItem], @ViewBuilder label: () -> Label) {
    self.init(sections: [items], label: label)
  }

  public var body: some View {
    Menu { NessieMenuContent(sections: sections) } label: { label }
  }
}

/// The choices of a menu, whether a button opens it or a long press does.
struct NessieMenuContent: View {
  let sections: [[NessieMenuItem]]

  var body: some View {
    ForEach(Array(sections.enumerated()), id: \.offset) { _, items in
      Section {
        ForEach(items) { item in
          Button(role: item.destructive ? .destructive : nil, action: item.action) {
            if item.selected {
              SwiftUI.Label(item.title, systemImage: NessieIconName.check.symbol)
            } else if let icon = item.icon {
              SwiftUI.Label(item.title, systemImage: icon.symbol)
            } else {
              Text(item.title)
            }
          }
          .disabled(item.disabled)
        }
      }
    }
  }
}

/// The “More” button of a bar or a row: the actions that did not fit.
public struct NessieMoreButton: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let sections: [[NessieMenuItem]]

  public init(sections: [[NessieMenuItem]]) { self.sections = sections }

  public init(items: [NessieMenuItem]) { self.sections = [items] }

  public var body: some View {
    NessieMenu(sections: sections) {
      NessieIcon(.more, size: .lg)
        .foregroundStyle(palette.ink)
        .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        .contentShape(Rectangle())
    }
    .accessibilityLabel(strings.more)
  }
}
