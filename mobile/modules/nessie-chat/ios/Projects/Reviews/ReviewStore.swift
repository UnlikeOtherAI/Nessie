import NessieUI
import OSLog
import SwiftUI

/// What a review page read: the project's reviews, or for a security project that this person cannot open
/// yet, only why.
struct ReviewRead {
  let access: ChatValue?
  let detail: ChatValue?
}

/// A project's reviews as read from Nessie, read again while one runs, and what is changed from the page.
@MainActor
final class ReviewStore: ObservableObject {
  let api: ChatAPI
  let projectID: String
  let security: Bool

  @Published private(set) var phase: NessieLoadPhase<ReviewRead> = .loading
  @Published private(set) var busy = false
  /// Raised by every change, so the page reads again.
  @Published private(set) var revision = 0
  @Published var toast: NessieToast?
  private var readReview = ""

  init(api: ChatAPI, projectID: String, security: Bool) {
    self.api = api
    self.projectID = projectID
    self.security = security
  }

  nonisolated var path: String { deepTestRoot + "/projects/" + ClientsLink.segment(projectID) }

  var detail: ChatValue? {
    if case .loaded(let read) = phase { return read.detail }
    return nil
  }

  private var running: Bool {
    ["running", "preparing"].contains(detail?["project"]["review"]["state"].text ?? "")
  }

  func watch(reviewID: String) async {
    await read(reviewID: reviewID)
    while !Task.isCancelled, running {
      do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
      await read(reviewID: reviewID)
    }
  }

  func read(reviewID: String) async {
    if reviewID != readReview {
      readReview = reviewID
      phase = .loading
    }
    do {
      var closed: ChatValue?
      if security {
        let access = try await api.get(deepTestRoot + "/access", forceNetwork: true)["access"]
        if access["identity"]["state"].text != "verified" { closed = access }
      }
      var detail: ChatValue?
      if closed == nil {
        let query = reviewID.isEmpty ? "" : "?reviewId=" + ClientsLink.segment(reviewID)
        detail = try await api.get(path + query, forceNetwork: true)
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(ReviewRead(access: closed, detail: detail))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("A project's reviews were not read: \(error.localizedDescription, privacy: .public)")
      // What was already read stays through a passing failure, never past a lost access.
      if case .loaded = phase, !projectsAccessLost(error) { return }
      phase = .failed(projectsText("common.forms.actionFailed"))
    }
  }

  func changed() {
    revision += 1
  }

  /// Puts findings aside, or takes that back, 2,000 at a time as the server takes them.
  func setIgnored(_ ids: [String], _ ignored: Bool, undoable: Bool = true) async {
    guard !busy, !ids.isEmpty else { return }
    busy = true
    defer { busy = false }
    do {
      var count = 0
      for start in stride(from: 0, to: ids.count, by: 2000) {
        let chunk = Array(ids[start..<min(start + 2000, ids.count)])
        let answer = try await api.get(
          path + "/findings/ignore", "POST", ["findingIds": chunk, "ignored": ignored])
        count += answer["changed"].count
      }
      let said = projectsCount("deepTest.triage." + (ignored ? "ignored" : "restored"), count)
      var note = NessieToast(said)
      if undoable {
        note.actionTitle = deepText("triage.undo")
        note.action = { [weak self] in Task { await self?.setIgnored(ids, !ignored, undoable: false) } }
      }
      toast = note
    } catch {
      say(error)
    }
    changed()
  }

  /// Pauses, resumes, retries or cancels the running review, or one track of it.
  func control(_ action: String, track: String) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      var body: [String: Any] = ["action": action]
      if !track.isEmpty { body["track"] = track }
      _ = try await api.get(path + "/reviews/control", "POST", body)
    } catch {
      say(error)
    }
    changed()
  }

  /// The server's own words for a refusal; they say what has to change.
  private func say(_ error: Error) {
    ProjectWriter.log.notice("A review change failed: \(error.localizedDescription, privacy: .public)")
    let refused = error as? ChatFailure
    toast = NessieToast(refused?.message ?? projectsText("common.forms.actionFailed"))
  }
}
