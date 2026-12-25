import Foundation

// Every change a person makes to a dashboard. Edits go as a delta against the revision on screen,
// so a change somebody else made in between is refused rather than overwritten.

extension ChatValue {
  /** The value as `JSONSerialization` writes it, so an edited widget sends back all of its spec. */
  var dashboardWire: Any {
    switch self {
    case .object(let object): return object.mapValues(\.dashboardWire)
    case .array(let items): return items.map(\.dashboardWire)
    case .string(let string): return string
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}

extension DashboardPageModel {
  /** An archived project's dashboards are read-only, as on the web. */
  func readProject() async {
    guard let projectID = detail?.projectID else { return }
    do {
      let projects = try await api.get("/api/v1/tasks/projects")
      let project = projects.items.first { $0.id == projectID }
      archived = project.map { $0["archivedAt"] != .null } ?? false
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The project was not read: %@", error.localizedDescription)
      toast = dashboardsText("projects.dashboardDetail.loadError")
    }
  }

  /** Runs one change and reads the dashboard again. False when the server did not take it. */
  func change(_ fallback: String, _ request: () async throws -> Void) async -> Bool {
    do {
      try await request()
      await load()
      changed = []
      return true
    } catch let failure as ChatFailure {
      NSLog("[NessieDashboards] A change was refused: %@", failure.message)
      if failure.code == "DASHBOARD_REVISION_CONFLICT" {
        toast = dashboardsText("common.autosave.conflict")
        await load()
      } else {
        toast = failure.refusedDefinitively ? failure.message : fallback
      }
      return false
    } catch {
      NSLog("[NessieDashboards] A change failed: %@", error.localizedDescription)
      toast = fallback
      return false
    }
  }

  private func apply(_ operation: [String: Any]) async throws {
    guard let revision = detail?.revision else { throw DashboardFailure() }
    _ = try await api.get(
      path + "/deltas", "POST",
      [
        "schemaVersion": 1, "mutationId": UUID().uuidString.lowercased(), "baseRevision": revision,
        "operations": [operation]
      ])
  }

  func rename(_ title: String) async -> Bool {
    await change(dashboardsText("rename.failed")) {
      try await apply(["type": "set_metadata", "title": title])
    }
  }

  func addWidget(_ definition: [String: Any]) async -> Bool {
    await change(dashboardsText("couldNotAdd")) {
      _ = try await api.get(path + "/widgets", "POST", definition)
    }
  }

  func updateWidget(_ widgetID: String, definition: [String: Any]) async -> Bool {
    await change(dashboardsText("common.autosave.failed")) {
      try await apply(["type": "update_widget", "widgetId": widgetID, "definition": definition])
    }
  }

  func removeWidget(_ widgetID: String) async -> Bool {
    await change(dashboardsText("common.autosave.failed")) {
      try await apply(["type": "remove_widget", "widgetId": widgetID])
    }
  }

  func delete() async -> Bool {
    do {
      _ = try await api.get(path, "DELETE")
      return true
    } catch {
      NSLog("[NessieDashboards] The dashboard was not deleted: %@", error.localizedDescription)
      toast = dashboardsText("delete.failed")
      return false
    }
  }

  /** Where the dashboard's shared conversation with Dashboard Designer is, made on first use. */
  func designerPath(replyID: String?) async -> String? {
    do {
      let conversation = try await api.get(path + "/conversation", "POST", [:])
      guard let channelID = conversation["channelId"].dashboardString,
        let threadID = conversation["threadId"].dashboardString
      else { throw DashboardFailure() }
      let thread = "/channels/" + ClientsLink.segment(channelID) + "/threads/" + ClientsLink.segment(threadID)
      guard let replyID else { return thread }
      return thread + "/replies/" + ClientsLink.segment(replyID)
    } catch {
      NSLog("[NessieDashboards] The designer was not opened: %@", error.localizedDescription)
      toast = dashboardsText("designer.error")
      return nil
    }
  }
}
