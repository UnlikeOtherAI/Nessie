import Foundation

/// How long to wait before starting a connection that stopped without being
/// asked to: from five seconds, doubling to five minutes, and back to five
/// seconds once a connection has stayed up for the longest wait. The same waits
/// the Windows service and tray use for their own connections.
public enum RestartBackoff {
    public static let initial: TimeInterval = 5
    public static let maximum: TimeInterval = 300

    /// The wait before this restart, and the wait to use after it.
    public static func waits(previous: TimeInterval?, ran: TimeInterval) -> (wait: TimeInterval, next: TimeInterval) {
        let wait = ran >= maximum ? initial : (previous ?? initial)
        return (wait, min(wait * 2, maximum))
    }
}
