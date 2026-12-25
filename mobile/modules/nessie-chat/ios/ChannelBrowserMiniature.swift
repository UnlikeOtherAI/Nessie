import NessieUI
import SwiftUI
import UIKit

/// The live browser in the corner of the conversation's messages, on a tablet wide enough to keep its words
/// beside it. A phone reaches the browser from the conversation's menu instead.
struct ChannelBrowserMiniatureSlot: View {
  let api: ChatAPI
  let channel: String
  let thread: String
  /// The agent whose browser this is; nil for the person's own.
  let agent: ChatValue?
  let navigate: (String) -> Void

  var body: some View {
    GeometryReader { area in
      if UIDevice.current.userInterfaceIdiom != .phone && area.size.width > 520 {
        ChannelBrowserMiniatureWatch(
          api: api, channel: channel, thread: thread, agent: agent,
          width: min(max(208, area.size.width * 0.34), 288), navigate: navigate)
          .padding(NessieSpace.s12)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
      }
    }
  }
}

/// Waits for this agent's browser to be live; no other agent's session is ever shown here.
private struct ChannelBrowserMiniatureWatch: View {
  let api: ChatAPI
  let channel: String
  let thread: String
  let agent: ChatValue?
  let width: CGFloat
  let navigate: (String) -> Void

  @State private var live = ""

  var body: some View {
    Group {
      if live.isEmpty {
        Color.clear.frame(width: 1, height: 1).allowsHitTesting(false)
      } else {
        ChannelBrowserMiniatureFace(
          api: api, session: live, channel: channel, agentName: agent?["name"].text, width: width,
          navigate: navigate)
          .id(live)
      }
    }
    .task(id: thread + (agent?.id ?? "")) {
      while !Task.isCancelled && api.isActive {
        await read()
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
  }

  private func read() async {
    do {
      let list = try await api.get("/api/v1/executors/threads/" + thread + "/browser-sessions?active=1")
      guard !Task.isCancelled else { return }
      live = list["sessions"].items.first { $0["agentId"].text == (agent?.id ?? "") }?.id ?? ""
    } catch {
      if chatAccessLost(error) { live = "" }
    }
  }
}

/// How a person left one browser's miniature. Closing it means "not this one": the next browser arrives with its
/// miniature again.
private enum ChannelBrowserMiniatureChoice {
  private static func key(_ user: String) -> String {
    PersonStore.key("browserPip", user: user, earlier: "nessie.browserPip")
  }

  private static func stored(_ user: String) -> [[String]] {
    (UserDefaults.standard.array(forKey: key(user)) as? [[String]] ?? []).filter { $0.count == 2 }
  }

  static func read(_ session: String, user: String) -> String {
    stored(user).first { $0[0] == session }?[1] ?? "shown"
  }

  static func write(_ session: String, _ choice: String, user: String) {
    var next = stored(user).filter { $0[0] != session }
    if choice != "shown" { next.append([session, choice]) }
    UserDefaults.standard.set(Array(next.suffix(20)), forKey: key(user))
  }
}

private struct ChannelBrowserMiniatureFace: View {
  @StateObject private var model: ChannelBrowserSessionModel
  @StateObject private var canvas = ChannelBrowserCanvas()
  @State private var choice: String
  private let api: ChatAPI
  private let channel: String
  /// Nil for the person's own browser.
  private let agentName: String?
  private let width: CGFloat
  private let navigate: (String) -> Void

  init(
    api: ChatAPI, session: String, channel: String, agentName: String?, width: CGFloat,
    navigate: @escaping (String) -> Void
  ) {
    _model = StateObject(wrappedValue: ChannelBrowserSessionModel(api: api, session: session))
    _choice = State(initialValue: ChannelBrowserMiniatureChoice.read(session, user: api.userID))
    self.api = api
    self.channel = channel
    self.agentName = agentName
    self.width = width
    self.navigate = navigate
  }

  private var title: String {
    agentName.map { String(format: L("%@’s browser"), $0) } ?? L("Your browser")
  }
  private var openLabel: String {
    agentName.map { String(format: L("Open %@’s browser"), $0) } ?? L("Open your browser")
  }
  private var restoreLabel: String {
    agentName.map { String(format: L("Show %@’s browser"), $0) } ?? L("Show your browser")
  }
  private var route: String { "/channels/" + channel + "/tools/browser" }

  private var yours: Bool { model.controlling && model.detail["controlLeaseActive"].yes }
  private var someone: Bool {
    !yours && model.detail["controlLeaseActive"].yes && !model.detail["controlledByUserId"].text.isEmpty
  }
  private var agentDriving: Bool { !yours && !someone && !model.resumed }

  private var status: String {
    if !model.live { return L("Browser closed") }
    if yours { return L("You have control") }
    if someone { return L("Someone else has control") }
    if agentDriving { return String(format: L("%@ has control"), agentName ?? L("Agent")) }
    return model.canControl ? L("No one has control") : L("View only")
  }

  var body: some View {
    // May draw nothing: a preview the person hid follows the browser no more.
    Group {
      if choice == "shown" {
        card
      } else if choice == "minimised" {
        NessieButton(title, icon: .chevronUp, size: .compact) { choose("shown") }
          .accessibilityLabel(restoreLabel)
      }
    }
    .task {
      while !Task.isCancelled && api.isActive {
        await model.load()
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
  }

  private var card: some View {
    NessieCard {
      Button {
        navigate(route)
      } label: {
        picture
      }
      .buttonStyle(.plain)
      .accessibilityLabel(openLabel)
      HStack(spacing: NessieSpace.s4) {
        Text(status).nessieText(.caption, .ink)
        Spacer(minLength: NessieSpace.s4)
        NessieIconButton(.minus, label: L("Minimise preview"), size: .compact) { choose("minimised") }
        NessieIconButton(.close, label: L("Hide preview"), size: .compact) { choose("closed") }
      }
      if model.live && model.canControl {
        if yours {
          NessieButton(
            agentName.map { String(format: L("Hand back to %@"), $0) } ?? L("Hand back"), size: .compact,
            isLoading: model.busy
          ) { Task { await model.handBack() } }
        } else {
          NessieButton(L("Take control"), size: .compact) { navigate(route + "?take=" + model.session) }
            .disabled(someone)
        }
      }
    }
    .frame(width: width)
    .task {
      await canvas.run(api: api, session: model.session, watch: true) { await model.load() }
    }
  }

  private var picture: some View {
    Color.clear
      .aspectRatio(16 / 10, contentMode: .fit)
      .overlay(alignment: .top) {
        if let image = canvas.picture {
          Image(uiImage: image).resizable()
            .aspectRatio(contentMode: canvas.viewport.height > canvas.viewport.width ? .fit : .fill)
        } else {
          Text(L("Waiting for the first picture…")).nessieText(.caption, .inkMuted)
            .frame(maxHeight: .infinity)
        }
      }
      .clipped()
      .contentShape(Rectangle())
  }

  private func choose(_ next: String) {
    ChannelBrowserMiniatureChoice.write(model.session, next, user: api.userID)
    choice = next
  }
}
