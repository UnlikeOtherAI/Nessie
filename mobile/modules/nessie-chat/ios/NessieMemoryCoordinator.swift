import Darwin.malloc
import Foundation
import NessieUI
import UIKit

/// Coordinates iOS memory reclamation across navigation stacks, in-memory caches,
/// background streams, and the system allocator so the app stays far below Jetsam limits
/// when backgrounded or multitasking on low-RAM devices.
@MainActor
final class NessieMemoryCoordinator {
  static let shared = NessieMemoryCoordinator()

  private var started = false
  private var observers: [NSObjectProtocol] = []
  private var deferredRelief: Task<Void, Never>?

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

    // Purge all discardable RAM caches while preserving disk caches for instant resume.
    ChatReadCache.shared.clearMemory()
    DevSnapshots.shared.clearMemory()
    ChatSeeds.shared.clear()
    ChatAvatarImages.clearCache()
    ChatAvatarStore.shared.clear()
    ChatMarkdownParser.clearCache()
    NessieEmailThumbnail.clearCache()
    DrawingPictures.clearCache()
    FamilyArt.clearCache()
    ClientsOfflineRenderer.releaseContext()
    ChatVoiceProvisioner.clearRetry()
    ShakeReport.clear()
    URLCache.shared.removeAllCachedResponses()

    // Immediately return empty malloc pages to the OS kernel.
    malloc_zone_pressure_relief(nil, 0)

    // Schedule a second pass after async Swift/JS deallocations settle on background entry.
    deferredRelief?.cancel()
    guard background else { return }
    deferredRelief = Task {
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      URLCache.shared.removeAllCachedResponses()
      malloc_zone_pressure_relief(nil, 0)
    }
  }

  private func resumeForeground() {
    deferredRelief?.cancel()
    deferredRelief = nil
    PhoneStackHost.current?.resumeFromBackground()
    CallRingCenter.shared.resumeFromBackground()
  }
}
