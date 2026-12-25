import UIKit

/// The screens the stack builds, and what each of them asks of it.
extension PhoneStackHost {
  var sessions: [String: ChatAPI] { ChatSessions.shared.sessions }

  // MARK: - The Channels home

  var home: HomeScreenController? { (screens.first as? HomeScreenController) ?? pad?.homeController }

  func homeScreen(_ api: ChatAPI, inSplitColumn: Bool = false) -> HomeScreenController {
    let home = HomeScreenController(api: api, palette: palette, inSplitColumn: inSplitColumn) { [weak self] id, value in
      self?.send(api.owner, id, value, nil)
    }
    connect(home)
    return home
  }

  func connect(_ home: HomeScreenController) {
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
  }

  func syncPadHome() {
    guard let pad else { return }
    let activeAPI: ChatAPI? = homeOwner.flatMap { owner in
      guard let api = sessions[owner], api.isActive, api.path == "/channels-home" else { return nil }
      return api
    }
    if let activeAPI {
      if let cachedHome = pad.homeController, cachedHome.matchesCachedScope(of: activeAPI) {
        cachedHome.attach(api: activeAPI) { [weak self] id, value in
          self?.send(activeAPI.owner, id, value, nil)
        }
      } else if pad.homeController?.api !== activeAPI {
        pad.setHome(homeScreen(activeAPI, inSplitColumn: true))
      }
    } else if pad.homeController != nil, pad.homeController?.isCachedOnly != true {
      pad.setHome(nil)
    }
  }

  // MARK: - Lists, conversations and mail

  func menuScreen(_ address: String) -> MenuScreenController {
    MenuScreenController(address: address, palette: palette) { [weak self] owner, revision, id, value in
      self?.send("menu/" + owner, id, value, revision)
    }
  }

  func conversation(_ screen: ChatScreenController?, _ id: String, _ value: String) {
    if let screen, !screen.api.isActive { return }
    coreAction(owner: screen.flatMap { $0.homeOwned ? nil : $0.api.owner }, id, value)
  }

  func inboxScreen(
    api: ChatAPI, path: String, inboxRoute: ChatPath.InboxRoute, ledgerKey: String?
  ) -> InboxScreenController {
    InboxScreenController(
      api: api, path: path, route: inboxRoute, ledgerKey: ledgerKey, palette: palette
    ) { [weak self] screen, id, value in
      self?.coreAction(owner: screen.homeOwned ? nil : screen.api.owner, id, value)
    }
  }

  func samePage(_ left: String?, _ right: String) -> Bool {
    guard let left else { return false }
    return left.split(separator: "?").first == right.split(separator: "?").first
  }
}
