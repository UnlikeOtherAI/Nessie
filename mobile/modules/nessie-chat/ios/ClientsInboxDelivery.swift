import Foundation
import Observation

/// A submission belongs to the admitted session. Reopening the conversation replays the exact request.
@MainActor @Observable final class InboxDelivery {
  private static let sessions = NSMapTable<ChatDrafts, NSMutableDictionary>.weakToStrongObjects()
  static func forConversation(_ id: String, in drafts: ChatDrafts) -> InboxDelivery {
    let session = sessions.object(forKey: drafts) ?? NSMutableDictionary()
    if let existing = session[id] as? InboxDelivery { return existing }
    let delivery = InboxDelivery()
    session[id] = delivery
    sessions.setObject(session, forKey: drafts)
    return delivery
  }
  var body: [String: Any]?
  var preparingOutbox = false
  var retryKey: UUID?
  var templateFields: Set<String> = []
  var sending = false
  var messageID = ""
  var needsEdit = false
}
