import NessieUI
import SwiftUI

/// Saves a form as it changes: a moment after typing rests, at once for a choice, one write at a time.
@MainActor
final class AdvancedAutosave: ObservableObject {
  private struct Write {
    let refused: @MainActor (Error) -> Void
    let work: @MainActor () async throws -> Void
  }

  @Published private(set) var state = NessieSaveState.idle
  @Published var refusal: String?
  private var waiting: Write?
  private var failed: Write?
  private var timer: Task<Void, Never>?
  private var writing = false

  func save(
    now: Bool, refused: @escaping @MainActor (Error) -> Void = { _ in },
    work: @escaping @MainActor () async throws -> Void
  ) {
    waiting = Write(refused: refused, work: work)
    refusal = nil
    timer?.cancel()
    if now { return flush() }
    timer = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { self?.flush() }
    }
  }

  /// Writes what waits. Called when the form closes, so nothing typed is lost.
  func flush() {
    timer?.cancel()
    timer = nil
    guard !writing, let write = waiting else { return }
    waiting = nil
    writing = true
    state = .saving
    Task {
      do {
        try await write.work()
        failed = nil
        state = .saved
      } catch {
        failed = write
        state = .failed
        if waiting == nil { write.refused(error) }
      }
      writing = false
      if waiting != nil, timer == nil { flush() }
    }
  }

  func retry() {
    guard waiting == nil, let failed else { return }
    waiting = failed
    refusal = nil
    flush()
  }

  /// Lets go of what waits, for a form that starts over.
  func forget() {
    timer?.cancel()
    timer = nil
    waiting = nil
    failed = nil
    refusal = nil
    state = .idle
  }
}

/// The one line under a form that saves itself, with the refusal in words.
struct AdvancedSaveLine: View {
  @ObservedObject var autosave: AdvancedAutosave

  var body: some View {
    if let refusal = autosave.refusal { AdvancedNotice(refusal, tone: .danger) }
    if autosave.state != .idle {
      NessieSaveStatus(autosave.state) { autosave.retry() }.nessiePageMargin()
    }
  }
}
