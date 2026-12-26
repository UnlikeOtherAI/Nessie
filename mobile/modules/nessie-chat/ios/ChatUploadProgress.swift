import Foundation

/// Thread-safe active marker shared with pooled URLSession task delegates without retaining `ChatAPI`.
final class ChatTaskActiveFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var active = true
  var isActive: Bool { lock.withLock { active } }
  func deactivate() { lock.withLock { active = false } }
}

/// Tags every pooled URLSessionTask (data, stream, download, upload) with its owning ChatAPI instance
/// upon creation so `retire()` and `deinit` cancel only that instance's tasks, cancelling immediately
/// if the instance retired before `didCreateTask` ran. Also forwards upload progress when provided.
final class ChatTaskTagDelegate: NSObject, URLSessionTaskDelegate {
  private let tag: String
  private let activeFlag: ChatTaskActiveFlag
  private let report: (@Sendable (Double) -> Void)?

  init(tag: String, activeFlag: ChatTaskActiveFlag, report: (@Sendable (Double) -> Void)? = nil) {
    self.tag = tag
    self.activeFlag = activeFlag
    self.report = report
  }

  func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) {
    task.taskDescription = tag
    if !activeFlag.isActive { task.cancel() }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64, totalBytesExpectedToSend: Int64
  ) {
    guard let report, totalBytesExpectedToSend > 0 else { return }
    report(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
  }
}

/// Reports how much of one upload has left the device.
final class ChatUploadProgress: NSObject, URLSessionTaskDelegate {
  private let report: @Sendable (Double) -> Void
  init(_ report: @escaping @Sendable (Double) -> Void) { self.report = report }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64, totalBytesExpectedToSend: Int64
  ) {
    guard totalBytesExpectedToSend > 0 else { return }
    report(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
  }
}
