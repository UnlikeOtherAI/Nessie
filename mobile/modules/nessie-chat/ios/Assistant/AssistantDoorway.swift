import NessieUI
import SwiftUI
import UIKit

/// The one Help or Assistant button of a screen, at the end of its bar. A screen that has neither draws nothing.
struct AssistantToolbar: ViewModifier {
  let owner: String
  @ObservedObject private var store = AssistantStore.shared

  /// On an iPad a list can stand beside the page it opened. Only the page has the button then.
  private var stands: Bool { UIDevice.current.userInterfaceIdiom != .pad || store.state.front == owner }

  func body(content: Content) -> some View {
    content.toolbar {
      if stands, let doorway = store.state.doorway(owner) {
        NessieBarItems {
          NessieIconButton(doorway.icon, label: doorway.label) { store.open(from: owner) }
            .accessibilityIdentifier("nessie.assistant.open")
        }
      }
    }
  }
}

/// The same button among the controls of the Channels home, which draws its own.
struct AssistantHomeButton: View {
  let owner: String?
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var store = AssistantStore.shared

  var body: some View {
    if let owner, let doorway = store.state.doorway(owner) {
      Button { store.open(from: owner) } label: {
        Image(systemName: doorway.icon.symbol).font(.system(size: 19, weight: .medium))
          .foregroundStyle(palette.railInk).frame(width: 40, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel(doorway.label)
      .accessibilityIdentifier("nessie.assistant.open")
    }
  }
}

extension AssistantDoorway {
  var icon: NessieIconName { hasHelp ? .circleHelp : .message }

  /// The same button in a bar that UIKit draws.
  @MainActor func barItem(_ owner: String) -> UIBarButtonItem {
    let item = UIBarButtonItem(
      title: nil, image: UIImage(systemName: icon.symbol),
      primaryAction: UIAction { _ in AssistantStore.shared.open(from: owner) }, menu: nil)
    item.accessibilityLabel = label
    item.accessibilityIdentifier = "nessie.assistant.open"
    return item
  }
}

extension View {
  /// Names the help of a screen whose address does not say enough. Its button and sheet are the shared ones.
  func pageHelp(_ topic: String?, owner: String) -> some View {
    onChange(of: topic, initial: true) { _, topic in AssistantStore.shared.name(help: topic, owner: owner) }
  }
}
