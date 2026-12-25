import NessieUI
import SwiftUI

/// What a row offers beyond a tap: the system's long-press menu, and dragging it onto a folder.
struct DocsRowGestures: ViewModifier {
  let page: DocsPage
  let writable: Bool
  let menu: [NessieMenuItem]
  let drop: (String) -> Void

  func body(content: Content) -> some View {
    let row = content.contextMenu {
      ForEach(menu) { item in
        Button(role: item.destructive ? .destructive : nil, action: item.action) {
          if let icon = item.icon {
            Label(item.title, systemImage: icon.symbol)
          } else {
            Text(item.title)
          }
        }
      }
    }
    if writable, page.kind == "folder" {
      row.draggable(page.id).dropDestination(for: String.self) { dropped, _ in
        guard let id = dropped.first, id != page.id else { return false }
        drop(id)
        return true
      }
    } else if writable {
      row.draggable(page.id)
    } else {
      row
    }
  }
}

/// One hardware-keyboard shortcut with nothing drawn: its title is what the system's shortcut list shows.
struct DocsShortcut: View {
  let title: String
  let key: KeyEquivalent
  var modifiers: EventModifiers = .command
  let action: (() -> Void)?

  var body: some View {
    if let action {
      Button(title, action: action)
        .keyboardShortcut(key, modifiers: modifiers)
        .opacity(0)
        .frame(width: 0, height: 0)
        .accessibilityHidden(true)
    }
  }
}
