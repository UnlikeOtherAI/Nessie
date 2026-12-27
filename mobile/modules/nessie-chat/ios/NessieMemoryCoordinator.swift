import Darwin.malloc
import Foundation
import UIKit

/// Coordinates iOS memory reclamation across navigation stacks, in-memory caches,
/// background streams, the Hermes JS heap, and the system allocator so the app stays
/// far below Jetsam limits when backgrounded or multitasking on low-RAM devices.
@MainActor
final class NessieMemoryCoordinator {
  static let shared = NessieMemoryCoordinator()
  static let reclaimJSHeapNotification = Notification.Name("NessieReclaimJSHeap")

  private var started = false
  private var observers: [NSObjectProtocol] = []
  private var deferredReclaim: Task<Void, Never>?
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  private init() {}

  func start() {
    guard !started else { return }
    started = true
    // Cap URLCache memory usage so default Foundation HTTP caching never bloats phys_footprint.
    URLCache.shared.memoryCapacity = 4 * 1024 * 1024
    observers = [
      NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.reclaim(background: true) }
      },
      NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.reclaim(background: false) }
      },
      NotificationCenter.default.addObserver(
        forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.resumeForeground() }
      },
    ]
  }

  func reclaim(background: Bool) {
    PhoneStackHost.current?.trimForMemory(background: background)
    ChatSessions.shared.trimMemory()
    if background { CallRingCenter.shared.pauseForBackground() }
    purgeCaches()

    if !background {
      postJSHeapReclaim(reason: "memory_warning")
      malloc_zone_pressure_relief(nil, 0)
      return
    }

    // Hold a short background task so we tear down the top SwiftUI hosting graph and
    // run Hermes full GC only after iOS has captured the App Switcher snapshot.
    deferredReclaim?.cancel()
    endBackgroundTask()
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "NessieBackgroundReclaim") { [weak self] in
      Task { @MainActor in
        self?.deferredReclaim?.cancel()
        self?.deferredReclaim = nil
        self?.endBackgroundTask()
      }
    }

    deferredReclaim = Task { [weak self] in
      defer { self?.endBackgroundTask() }
      try? await Task.sleep(for: .milliseconds(450))
      guard let self, !Task.isCancelled, UIApplication.shared.applicationState == .background else { return }
      PhoneStackHost.current?.suspendTopForBackground()
      ChatSessions.shared.trimMemory()
      self.purgeCaches()
      self.postJSHeapReclaim(reason: "background")

      try? await Task.sleep(for: .milliseconds(350))
      guard !Task.isCancelled, UIApplication.shared.applicationState == .background else { return }
      URLCache.shared.removeAllCachedResponses()
      malloc_zone_pressure_relief(nil, 0)
    }
  }

  private func purgeCaches() {
    ChatReadCache.shared.clearMemory()
    DevSnapshots.shared.clearMemory()
    ChatSeeds.shared.clear()
    ChatAvatarImages.clearCache()
    ChatAvatarStore.shared.clear()
    ChatMarkdownParser.clearCache()
    DrawingPictures.clearCache()
    FamilyArt.clearCache()
    ClientsOfflineRenderer.releaseContext()
    DrawingOfflineRenderer.releaseContext()
    ChatVoiceProvisioner.clearRetry()
    ShakeReport.clear()
    URLCache.shared.removeAllCachedResponses()
  }

  private func postJSHeapReclaim(reason: String) {
    NotificationCenter.default.post(
      name: Self.reclaimJSHeapNotification, object: nil, userInfo: ["reason": reason]
    )
  }

  private func endBackgroundTask() {
    guard backgroundTask != .invalid else { return }
    let task = backgroundTask
    backgroundTask = .invalid
    UIApplication.shared.endBackgroundTask(task)
  }

  private func resumeForeground() {
    deferredReclaim?.cancel()
    deferredReclaim = nil
    endBackgroundTask()
    PhoneStackHost.current?.resumeFromBackground()
    CallRingCenter.shared.resumeFromBackground()
  }
}
