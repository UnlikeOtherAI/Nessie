import NessieUI
import SwiftUI

/// Somebody else on the open document, and where. The same rules live in docs/DocsPresence.kt.
struct DocsPeer: Identifiable, Equatable {
  /// One row per person or agent, however many screens they have open.
  let id: String
  let name: String
  let isAgent: Bool
  let mode: String
  let heading: String
  /// Their colour on the web and here, for the marks they leave on the content.
  var color = ""
  /// In a spreadsheet: what they have selected, and what they are typing.
  var cells: DocsPeerCells?
  let seen: Date

  var writes: Bool { mode == "editing" || mode == "writing" }

  var location: String {
    guard mode != "idle" else { return docsText("presence.idle") }
    let known = ["viewing", "editing", "reading", "writing"].contains(mode) ? mode : "viewing"
    if heading.isEmpty { return docsText("presence." + known) }
    return docsText("presence." + known + "Section", ["heading": heading])
  }
}

struct DocsPeerCells: Equatable {
  let sheet: Int
  let range: NessieSheetRange
  let draft: String?
}

/// What an open page says about where its reader is, when that is more than "in the document".
struct DocsPresencePlace {
  let surface: String
  let anchor: [String: Any]?
  let detail: [String: Any]?
}

/// Holds one document's live lane: says where this person is, and keeps who else is there. Nothing is stored.
@MainActor final class DocsPresence: ObservableObject {
  @Published private(set) var peers: [DocsPeer] = []

  private let clientID = UUID().uuidString.lowercased()
  private var screens: [String: DocsPeer] = [:]
  private var pageID = ""
  private var api: ChatAPI?
  private var mode = "viewing"
  private var surface = "document"
  /// Called when somebody who was writing leaves or stops: what they saved can be read now.
  private var writerDone: () -> Void = {}
  /// A page that is not a text says where its reader is, and hears its own events on the same lane.
  var place: (() -> DocsPresencePlace)?
  var connected: () -> Void = {}
  var heard: (String, ChatValue) -> Void = { _, _ in }
  private var moving: Task<Void, Never>?
  /// Whether the lane was open before.
  private var hasOpened = false

  /// What was saved while the lane was closed was not said on it, so it can be read now as well.
  private func opened() {
    if hasOpened { writerDone() }
    hasOpened = true
    connected()
  }

  /// `surface` is what the page is to the others on it: a document or a wireframe.
  func run(api: ChatAPI, pageID: String, surface: String = "document", writerDone: @escaping () -> Void) async {
    self.api = api
    self.pageID = pageID
    self.surface = surface
    self.writerDone = writerDone
    await withTaskGroup(of: Void.self) { jobs in
      jobs.addTask { await self.listen() }
      jobs.addTask { await self.beat() }
      await jobs.waitForAll()
    }
    leave()
  }

  /// The person started or stopped editing.
  func became(editing: Bool) {
    mode = editing ? "editing" : "viewing"
    Task { await announce("move") }
  }

  /// The person went somewhere else in the page. Several moves in a quarter of a second are said once.
  func moved() {
    guard moving == nil else { return }
    moving = Task {
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
      moving = nil
      await announce("move")
    }
  }

  private func listen() async {
    guard let api else { return }
    var pause = Duration.seconds(1)
    while api.isActive, !Task.isCancelled {
      // Everybody announces themselves again to a lane that has just opened.
      screens = [:]
      publish()
      let began = Date()
      do {
        try await api.documentLane(pageID, clientID: clientID, connected: { [weak self] in
          self?.opened()
        }, receive: { [weak self] name, data in
          self?.receive(name, data)
        })
      } catch {
        if Task.isCancelled { return }
        if DocsAPI.withdrawn(error) { return }
        NSLog("Docs: the live lane dropped: %@", error.localizedDescription)
      }
      pause = Date().timeIntervalSince(began) > 10 ? .seconds(1) : min(pause * 2, .seconds(15))
      do { try await Task.sleep(for: pause) } catch { return }
    }
  }

  private func beat() async {
    await announce("join")
    while !Task.isCancelled {
      do { try await Task.sleep(for: .seconds(10)) } catch { return }
      let fresh = screens.filter { Date().timeIntervalSince($0.value.seen) < 30 }
      if fresh.count != screens.count {
        screens = fresh
        publish()
      }
      await announce("heartbeat")
    }
  }

  private func receive(_ name: String, _ data: ChatValue) {
    switch name {
    case "collab.presence":
      let who = data["participant"]
      let key = who["type"].text + ":" + who["id"].text
      let screen = data["clientId"].text
      guard screen != clientID, data["location"]["resourceId"].text == pageID, key != "user:" + (api?.userID ?? "")
      else { return }
      let shown = who["displayName"].text
      let peer = DocsPeer(
        id: key, name: shown.isEmpty ? docsText("activity.someone") : shown, isAgent: who["type"].text == "agent",
        mode: data["location"]["mode"].text, heading: data["location"]["anchor"]["headingText"].text,
        color: who["color"].text, cells: Self.cells(data), seen: Date())
      let stopped = screens[screen]?.writes == true && !peer.writes
      screens[screen] = peer
      publish()
      if stopped { writerDone() }
    case "collab.presence.leave":
      guard let gone = screens[data["clientId"].text], gone.id == data["participantKey"].text else { return }
      screens[data["clientId"].text] = nil
      publish()
      if gone.writes { writerDone() }
    // Saved by an agent or on another screen, without a writer who leaves.
    case "package.changed", "file.changed": writerDone()
    case "collab.presence.request":
      guard data["fromClientId"].text != clientID else { return }
      Task {
        // Spread out, so screens on one page do not all answer at once.
        do { try await Task.sleep(for: .milliseconds(Int.random(in: 0...500))) } catch { return }
        await announce("reannounce")
      }
    default: heard(name, data)
    }
  }

  private static func cells(_ data: ChatValue) -> DocsPeerCells? {
    let anchor = data["location"]["anchor"]
    guard anchor["kind"].text == "cells", let range = NessieSheetRange(anchor["selection"]) else { return nil }
    let draft = data["detail"]["draft"]["text"].text
    return DocsPeerCells(sheet: anchor["sheet"].count, range: range, draft: draft.isEmpty ? nil : draft)
  }

  private func publish() {
    var newest: [String: DocsPeer] = [:]
    for peer in screens.values where (newest[peer.id]?.seen ?? .distantPast) < peer.seen { newest[peer.id] = peer }
    let next = newest.values.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    if next != peers { peers = next }
  }

  private var path: String { "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/presence" }

  /// A lost frame is replaced by the next one, so a failure is only written down.
  private func announce(_ reason: String) async {
    guard let api, api.isActive else { return }
    let here = place?()
    var location: [String: Any] = [
      "surface": here?.surface ?? surface, "resourceId": pageID, "mode": mode, "anchor": NSNull()
    ]
    if let anchor = here?.anchor { location["anchor"] = anchor }
    var frame: [String: Any] = [
      "clientId": clientID, "reason": reason, "location": location, "ts": ISO8601DateFormatter().string(from: Date())
    ]
    frame["detail"] = here?.detail
    do {
      _ = try await api.get(path, "POST", ["frame": frame])
    } catch {
      NSLog("Docs: presence was not sent: %@", error.localizedDescription)
    }
  }

  private func leave() {
    moving?.cancel()
    moving = nil
    screens = [:]
    publish()
    guard let api, api.isActive else { return }
    let target = path + "?clientId=" + ClientsLink.segment(clientID)
    // A new task, because the one that ran the lane has been cancelled.
    Task {
      do {
        _ = try await api.get(target, "DELETE")
      } catch {
        NSLog("Docs: presence was not withdrawn: %@", error.localizedDescription)
      }
    }
  }
}

/// Who else is on the document. Nothing is shown while nobody is.
struct DocsPresenceSection: View {
  let peers: [DocsPeer]

  var body: some View {
    if !peers.isEmpty {
      NessieSection(docsText("presence.title")) {
        ForEach(peers) { peer in
          NessieListRow(
            peer.name, subtitle: peer.location,
            leading: .icon(peer.isAgent ? .bot : .person, tone: peer.writes ? .warning : .info))
        }
      }
    }
  }
}
