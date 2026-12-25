import NessieUI
import SwiftUI

/// How changes leave the device and how other people's arrive. The same rules live in docs/DocsSheetSending.kt.
extension DocsSheetSession {
  // MARK: Sending

  /// Sends what is waiting, in order, until nothing is. It outlives the screen, so a change made just before
  /// leaving still arrives.
  func send() {
    guard sender == nil else { return }
    sender = Task {
      await drain()
      sender = nil
      // A change taken back while offline leaves nothing to say that the connection returned.
      if isOffline { changed() }
    }
  }

  private func drain() async {
    var pause = 1.0
    while let write = queue.first, let api, api.isActive {
      queue.sending()
      do {
        let answer = try await api.get(path.base + write.address, "POST", body(of: write))
        pause = 1
        isOffline = false
        await landed(write, answer)
      } catch let error as ChatFailure where error.refusedDefinitively {
        isOffline = false
        refused(write, error)
      } catch {
        // Nobody knows whether it arrived. The same id is sent again, and the server applies it once.
        isOffline = true
        do { try await Task.sleep(for: .seconds(pause)) } catch { return }
        pause = min(30, pause * 2)
      }
    }
  }

  private func body(of write: DocsSheetWrite) -> [String: Any] {
    var body: [String: Any] = ["clientOpId": write.id]
    if write.sheet == sheet { body["view"] = view }
    switch write.kind {
    case .undo: body["direction"] = "undo"
    case .redo: body["direction"] = "redo"
    case .edit(let operations):
      body["baseSeq"] = write.base
      body["ownOpIds"] = write.own
      body["operations"] = operations
    }
    return body
  }

  /// The part of the screen the server is asked to answer with.
  private var view: [String: Any]? {
    guard let shown = visible.max(by: { $0.size < $1.size }), shown.size <= DocsSheetRules.cellLimit else { return nil }
    return ["sheet": sheet, "range": DocsSheetRules.json(shown)]
  }

  private func landed(_ write: DocsSheetWrite, _ answer: ChatValue) async {
    head = max(head, answer["headSeq"].count)
    var seq: Int?
    if case .number(let place) = answer["seq"] { seq = Int(place) }
    let isAlone = queue.land(write.id, seq: seq)
    undoable = (answer["canUndo"].yes, answer["canRedo"].yes)
    let version = answer["safetyNetVersionId"].text
    if !version.isEmpty { savedVersion = version }
    let window = DocsSheetWindow(answer["changed"], fontSize: layout?.fontSize ?? 0)
    if let window { merge(window, whole: false) }
    let isShown = window != nil || answer["noop"].yes
    let wasLayoutCurrent = layoutAt == epoch
    epoch += 1
    if write.moves || answer["layoutChanged"].yes || !isShown {
      // The change stays laid over the sheet, and a move keeps the sheet closed, until it has been read back.
      await readBack()
    } else {
      if wasLayoutCurrent { layoutAt = epoch }
      if !isAlone { refresh() }
    }
    queue.remove(write.id)
  }

  private func readBack() async {
    while needsReading, failure == nil, api?.isActive == true {
      await refresh().value
      guard needsReading, failure == nil else { return }
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
    }
  }

  private func refused(_ write: DocsSheetWrite, _ error: ChatFailure) {
    let reason = sheetsText(DocsSheetRules.refusal(code: error.code, status: error.status))
    if case .typed(let typed) = write.preview, typed.count == 1, let only = typed.first {
      refusal = sheetsText("refused.cell", ["cell": only.key.name, "text": only.value, "reason": reason])
    } else {
      refusal = reason
    }
    queue.remove(write.id)
    opening = nil
    if DocsAPI.withdrawn(error) || error.status == 401 { queue.clear() }
    changed()
  }

  // MARK: The live lane

  func run(api: ChatAPI) async {
    self.api = api
    presence.place = { [weak self] in
      self?.place ?? DocsPresencePlace(surface: "spreadsheet", anchor: nil, detail: nil)
    }
    // Whatever was said while nobody listened is in the state that is read now.
    presence.connected = { [weak self] in self?.changed() }
    presence.heard = { [weak self] name, data in self?.heard(name, data) }
    refresh()
    send()
    await presence.run(api: api, pageID: pageID) {}
  }

  private func heard(_ name: String, _ data: ChatValue) {
    switch name {
    case "sheet.ops":
      let seq = data["seq"].count
      if queue.made.contains(data["clientOpId"].text) || (seq > 0 && seq <= head) { return }
      later()
    case "sheet.snapshot", "sheet.closed": later()
    default: return
    }
  }

  /// The changes of somebody typing quickly are read together.
  private func later() {
    guard soon == nil else { return }
    soon = Task {
      do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
      soon = nil
      changed()
    }
  }

  private var place: DocsPresencePlace {
    let first = selection.first
    var detail: [String: Any]?
    if draft.isEditing, canWrite {
      let typed: [String: Any] = [
        "r": draft.cell.row, "c": draft.cell.column, "text": String(draft.text.prefix(256))
      ]
      detail = ["surface": "spreadsheet", "draft": typed]
    }
    return DocsPresencePlace(
      surface: "spreadsheet",
      anchor: [
        "kind": "cells", "sheet": sheet, "selection": DocsSheetRules.json(selection),
        "cursor": ["r": first.row, "c": first.column]
      ],
      detail: detail)
  }

  /// The others who are in this sheet, for the grid.
  var people: [NessieSheetPerson] {
    presence.peers.compactMap { peer in
      guard let place = peer.cells, place.sheet == sheet else { return nil }
      return NessieSheetPerson(
        id: peer.id, name: peer.name, color: DocsSheetInk(hex: peer.color)?.color ?? .accentColor,
        range: place.range, draft: place.draft)
    }
  }
}

extension DocsSheetWrite {
  fileprivate var address: String {
    if case .edit = kind { return "edits" }
    return "undo"
  }
}
