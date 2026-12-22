import SwiftUI
import UIKit

/// The header every tab shares, on the first screens of the phone's stack (`TabHeader.swift`), and
/// what its controls do.
extension PhoneStackHost {
  /// How long a control pressed before the session is there waits for it.
  private static let pressPatience: TimeInterval = 15

  /// The Channels home's data, whichever tab is up.
  private var headerStore: ChannelsHomeStore? {
    (sections.screens["/channels"] as? HomeScreenController ?? shownHome)?.store
  }

  func followHeader() { tabHeader.follow(headerStore, team: sections.team) }

  /// Put the header on a tab's first screen. A screen that has it keeps it as it is.
  func dress(_ root: UIViewController) {
    guard pad == nil else { return }
    followHeader()
    var bar: StackBar?
    var layer: () -> String? = { nil }
    if let menu = root as? MenuScreenController {
      bar = menu.bar
      menu.barIsRoot = true
      layer = { [weak menu] in menu?.layerKey }
    } else if let web = root as? WebScreenController {
      bar = web.bar
      layer = { [weak web] in web?.layerKey }
    }
    if let bar, bar.leading != "team" {
      StackBarBuilder.apply(bar, to: root, root: true, palette: palette, actions: rootActions(layer))
      return
    }
    // The app's own screens have nothing to add. Help is the page's, and the same on each of its tabs.
    let hosted = root is MenuScreenController || root is WebScreenController
    StackBarBuilder.applyTab(
      bar?.own ?? (hosted ? sections.help : []), header: tabHeader, width: navigation.view.bounds.width, to: root,
      actions: rootActions(layer))
  }

  func keepHelp(of bar: StackBar) { sections.help = bar.own.filter { $0.id == "site-agent-help" } }

  /// What the header says changed, or the room it has.
  func redress() {
    guard pad == nil, let root = screens.first, StackBarBuilder.isTab(root) else { return }
    dress(root)
  }

  /// The team, the recent channels, the alerts, Focus and the account are the app's own to open. Anything
  /// else a header offers is the page's, and is asked of the layer the page stands on.
  func rootActions(_ layer: @escaping () -> String?) -> StackBarActions {
    StackBarActions(
      perform: { [weak self] id, entry in
        guard let self else { return }
        switch id {
        case "team":
          self.endEditing()
          self.send("stack", "team-picker", "", nil)
        case "alerts": self.openShared("/alerts")
        case "recents": if let entry, entry != "empty" { self.openShared("/channels/" + entry) }
        case "focus" where self.pad == nil, "account" where self.pad == nil: self.press(id)
        default: if let key = layer() { self.actions(key).perform(id, entry) }
        }
      },
      back: { [weak self] in if let key = layer() { self?.actions(key).back() } })
  }

  /// Over the Channels home the app opens a conversation by itself. Over another tab the page is asked.
  private func openShared(_ address: String) {
    if let home = screens.first as? HomeScreenController, home.api?.isActive == true {
      openFromHome(address)
    } else {
      openAddress(address)
    }
  }

  /// Focus and the account need the person's session. Pressed before it is there, they wait for it.
  private func press(_ id: String) {
    guard let api = homeAPI else {
      sections.held = (id, Date())
      send("stack", "wake-web", "", nil)
      return
    }
    sections.held = nil
    if id == "account" { presentAccount(api) } else { send(api.owner, id, "", nil) }
  }

  func pressHeld() {
    guard let held = sections.held else { return }
    sections.held = nil
    if Date().timeIntervalSince(held.at) < Self.pressPatience { press(held.id) }
  }

  /// The keyboard belongs to the screen it was opened on. Left to UIKit it comes back when the sheet over
  /// that screen closes, although the person has chosen another tab in it.
  func endEditing() { surface?.window?.endEditing(true) }

  // MARK: - The account

  /// The account sheet, over whichever tab the person is on.
  private func presentAccount(_ api: ChatAPI) {
    guard accountSheet == nil, container.presentedViewController == nil else { return }
    endEditing()
    let home = sections.screens["/channels"] as? HomeScreenController
    var chosen: (id: String, value: String)?
    let close: () -> Void = { [weak self] in self?.accountSheet?.dismiss(animated: true) }
    let menu = ChatAccountMenu(
      api: api,
      action: { [weak self] id, value in
        // The menu asks for other accounts when it opens; only leaving it closes it.
        if id == "accounts" || id == "switch-account" {
          self?.send(api.owner, id, value, nil)
        } else {
          chosen = (id, value)
          close()
        }
      }, close: close)
      .background(NativeChatStatusInkObserver())
    let sheet = NativeChatSheetController(rootView: LocalizedChatRoot(palette: palette, content: menu))
    sheet.sheetPresentationController?.detents = [.large()]
    sheet.sheetPresentationController?.prefersGrabberVisible = true
    sheet.view.backgroundColor = UIColor(palette.surface)
    sheet.onDismiss = { [weak self, weak home] in
      home?.homeNavigation.covered = false
      guard let self, let chosen else { return }
      if chosen.id == "navigate" {
        self.openShared(chosen.value)
      } else {
        self.send(api.owner, chosen.id, chosen.value, nil)
      }
    }
    accountSheet = sheet
    home?.homeNavigation.covered = true
    container.present(sheet, animated: true)
  }
}
