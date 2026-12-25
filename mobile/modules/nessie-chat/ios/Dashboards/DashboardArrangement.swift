import NessieUI
import SwiftUI

/// The three arrangements by breakpoint name, as the server holds them.
typealias DashboardLayoutRects = [String: [DashboardRect]]

/// Edit mode's arrangement, saved at the end of each drag, resize or menu step as the web saves it: one
/// request at a time with the revision last read as `If-Match`, and one version per sitting, sealed on Done.
@MainActor final class DashboardArrangement: ObservableObject {
  /// The layout being arranged; nil outside edit mode, when the dashboard's own is shown.
  @Published private(set) var edited: DashboardLayoutRects?
  @Published private(set) var state: NessieSaveState = .idle
  /// Somebody else's change arrived first: the dashboard was read again.
  @Published private(set) var conflict = false

  private var revision: Int?
  private var pending: DashboardLayoutRects?
  private var sending: Task<Void, Never>?
  private var unsealed = false

  var editing: Bool { edited != nil }

  func begin(_ detail: DashboardDetail) {
    revision = detail.revision
    pending = nil
    conflict = false
    state = .idle
    edited = detail.completeLayout
  }

  /// While nothing of this editor's is unsent, a dashboard that moved on is taken as it arrives.
  func adopt(_ detail: DashboardDetail) {
    guard editing, sending == nil, pending == nil, detail.revision > (revision ?? 0) else { return }
    revision = detail.revision
    edited = detail.completeLayout
  }

  func commit(_ layout: DashboardLayoutRects, model: DashboardPageModel) {
    guard layout != edited else { return }
    edited = layout
    pending = layout
    unsealed = true
    conflict = false
    send(model)
  }

  func retry(_ model: DashboardPageModel) {
    if pending != nil { send(model) }
  }

  /// Leaving edit mode, or the page: the arrangement its saves wrote becomes a version.
  func finish(_ model: DashboardPageModel) {
    edited = nil
    seal(model)
  }

  func seal(_ model: DashboardPageModel) {
    guard unsealed else { return }
    unsealed = false
    if pending != nil { send(model) }
    let last = sending
    Task {
      await last?.value
      if pending != nil {
        pending = nil
        model.toast = dashboardsText("common.autosave.failed")
        return
      }
      do {
        _ = try await model.api.get(model.path + "/versions", "POST", [:])
      } catch {
        NSLog("[NessieDashboards] The arrangement was not sealed: %@", error.localizedDescription)
        model.toast = dashboardsText("common.autosave.failed")
      }
    }
  }

  private func send(_ model: DashboardPageModel) {
    guard sending == nil else { return }
    sending = Task {
      while let layout = pending {
        pending = nil
        state = .saving
        do {
          let fence = revision.map { ["If-Match": "\"\($0)\""] } ?? [:]
          let body: [String: Any] = layout.mapValues { $0.map(\.wire) }
          let saved = try await model.api.get(model.path + "/layout", "PUT", body, headers: fence)
          revision = max(revision ?? 0, Int(saved["revision"].dashboardNumber ?? 0))
          await model.readArranged()
          if pending == nil { state = .saved }
        } catch let failure as ChatFailure where failure.code == "DASHBOARD_REVISION_CONFLICT" {
          NSLog("[NessieDashboards] The arrangement was behind: %@", failure.message)
          conflict = true
          state = .failed
          pending = nil
          await model.readArranged()
          revision = model.detail?.revision
          if editing { edited = model.detail?.completeLayout }
        } catch {
          NSLog("[NessieDashboards] The arrangement was not saved: %@", error.localizedDescription)
          state = .failed
          pending = pending ?? layout
          break
        }
      }
      sending = nil
    }
  }
}

extension DashboardDetail {
  /// Every widget has a place in each arrangement, and nothing else does.
  var completeLayout: DashboardLayoutRects {
    let grids = [("lg", 12, 6), ("md", 8, 4), ("sm", 4, 4)]
    return Dictionary(uniqueKeysWithValues: grids.map { name, columns, width in
      let known = Set(widgets.map(\.id))
      let rects = (layout[name] ?? []).filter { known.contains($0.widgetID) }
      let placed = Set(rects.map(\.widgetID))
      let missing = widgets.filter { !placed.contains($0.id) }
      let below = rects.map { $0.row + $0.height }.max() ?? 0
      let added = zip(missing, dashboardNewPlaces(count: missing.count, below: below, columns: columns, width: width))
      return (name, rects + added.map { DashboardRect(widgetID: $0.id, cells: $1) })
    })
  }
}
