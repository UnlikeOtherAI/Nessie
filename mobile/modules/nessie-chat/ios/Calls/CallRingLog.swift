import Foundation

/// A call ringing for this person. A realtime signal carries only a call, a channel and a revision;
/// everything shown here comes from the authorized read of the channel's call under their own session.
struct IncomingCall: Equatable {
  /// What the event stream says: a hint to read the call, and nothing more.
  struct Signal: Equatable {
    let callID: String
    let channelID: String
    let revision: Int

    init(callID: String, channelID: String, revision: Int) {
      self.callID = callID
      self.channelID = channelID
      self.revision = revision
    }

    init?(_ value: ChatValue) {
      guard value.isObject, isUUID(value["callId"].text), isUUID(value["channelId"].text) else { return nil }
      self.init(callID: value["callId"].text, channelID: value["channelId"].text, revision: value["revision"].count)
    }
  }

  let callID: String
  let channelID: String
  let channelName: String
  let callerID: String
  let callerName: String
  /// The call record's own `https` meeting address. Nothing else is ever opened.
  let meetingAddress: String
  let expiresAt: Date
  let revision: Int
  /// The session this call was read through, which also answers it.
  let source: String

  /// Nil unless the call is still ringing for `me`, as the record read now says.
  init?(record: ChatValue, signal: Signal?, me: String, now: Date, source: String) {
    let meeting = record["meetingUri"].text
    let expires = CallRingTime.date(record["ringExpiresAt"].text)
    let matchesSignal = signal.map {
      record.id == $0.callID && record["channelId"].text == $0.channelID
        && record["revision"].count >= $0.revision
    }
    guard isUUID(record.id), isUUID(record["channelId"].text), matchesSignal != false,
          ["ringing", "active"].contains(record["status"].text), meeting.hasPrefix("https://"),
          let expires, expires > now,
          record["invites"].items.contains(where: { $0["userId"].text == me && $0["state"].text == "ringing" })
    else { return nil }
    callID = record.id
    channelID = record["channelId"].text
    channelName = record["channelName"].text
    callerID = record["startedById"].text
    callerName = record["startedByDisplayName"].text
    meetingAddress = meeting
    expiresAt = expires
    revision = record["revision"].count
    self.source = source
  }
}

/// What the ring screen says once the person has answered.
enum CallRingPresentation: Equatable {
  case ringing, open, missed, retry, retryDecline

  static func failure(_ code: String?, declining: Bool) -> CallRingPresentation {
    switch code {
    case "CALL_ALREADY_ACCEPTED": return .open
    case "CALL_NO_LONGER_RINGING": return .missed
    default: return declining ? .retryDecline : .retry
    }
  }

  /// The server's own answer to an accept. No code, or a call already accepted, opens the meeting; a call
  /// that stopped ringing was missed; anything else asks the person to try again.
  static func answer(_ code: String) -> CallRingPresentation {
    switch code {
    case "", "CALL_ALREADY_ACCEPTED": return .open
    case "CALL_NO_LONGER_RINGING": return .missed
    default: return .retry
    }
  }
}

enum CallRingTime {
  /// A server timestamp, with or without its fraction of a second.
  static func date(_ text: String) -> Date? {
    if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text) { return date }
    return try? Date.ISO8601FormatStyle().parse(text)
  }

  /// The saved quiet-hour window (`pushQuietHours`), read in its own time zone. A window that cannot be
  /// read mutes nothing.
  static func withinQuietHours(_ hours: ChatValue, now: Date) -> Bool {
    guard hours.isObject, let zone = TimeZone(identifier: hours["timezone"].text) else { return false }
    let start = minutes(hours["start"].text)
    let end = minutes(hours["end"].text)
    guard start >= 0, end >= 0 else { return false }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let parts = calendar.dateComponents([.hour, .minute], from: now)
    let current = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
    // A window that ends before it starts runs overnight.
    return start <= end ? current >= start && current < end : current >= start || current < end
  }

  private static func minutes(_ value: String) -> Int {
    let parts = value.split(separator: ":")
    guard parts.count == 2, let hour = Int(parts[0]), let minute = Int(parts[1]) else { return -1 }
    return hour * 60 + minute
  }
}

/// The calls ringing for one person, as the event stream and the authorized reads leave them. Everything
/// is applied in order: a call that ended, at a revision, cannot be revived by a ring at that revision or
/// an older one.
struct CallRingLog: Equatable {
  private(set) var calls: [String: IncomingCall] = [:]
  /// A response can end an invitation while the meeting stays open.
  struct End: Equatable {
    let revision: Int
    let meetingRevision: Int?
  }
  private(set) var tombstones: [String: End] = [:]
  private var lastEventIDs: [String: UInt64] = [:]

  /// Whether a frame that is not a ring still has something to say. One older than a frame already
  /// applied to this stream does not. A ring whose read finished late is not held to that order: its own
  /// revision and tombstone are what guard it.
  mutating func admits(eventID: String, scope: String) -> Bool {
    guard let eventID = UInt64(eventID), eventID > (lastEventIDs[scope] ?? 0) else { return false }
    lastEventIDs[scope] = eventID
    return true
  }

  mutating func arrive(_ call: IncomingCall, now: Date) {
    guard call.expiresAt > now, call.revision >= (calls[call.callID]?.revision ?? 0),
          call.revision > (tombstones[call.callID]?.revision ?? -1) else { return }
    calls[call.callID] = call
  }

  /// The call ended for this person at `revision`: cancelled, or answered somewhere else.
  mutating func end(_ callID: String, revision: Int, meetingEnded: Bool = false) {
    let previous = tombstones[callID]
    guard revision >= (previous?.revision ?? -1), revision >= (calls[callID]?.revision ?? -1) else { return }
    tombstones[callID] = End(revision: revision, meetingRevision: meetingEnded ? revision : previous?.meetingRevision)
    calls.removeValue(forKey: callID)
  }

  func meetingHasEnded(_ call: IncomingCall) -> Bool {
    call.revision <= (tombstones[call.callID]?.meetingRevision ?? -1)
  }

  /// A notification or retry can outlive a ring, even without a stream frame.
  func isLive(_ call: IncomingCall, at now: Date) -> Bool {
    call.expiresAt > now && call.revision > (tombstones[call.callID]?.revision ?? -1)
  }

  /// The stream must have verified this invitation. Opening a notification alone stays silent.
  func canRing(_ shown: IncomingCall, at now: Date) -> Bool {
    guard let ring = calls[shown.callID], ring.source == shown.source, ring.channelID == shown.channelID
    else { return false }
    return isLive(ring, at: now)
  }

  /// What still rings, the one that stops first leading.
  func live(at now: Date) -> [IncomingCall] {
    calls.values.filter { isLive($0, at: now) }
      .sorted { ($0.expiresAt, $0.callID) < ($1.expiresAt, $1.callID) }
  }

  mutating func forget(source: String) {
    calls = calls.filter { $0.value.source != source }
  }
}

private func isUUID(_ text: String) -> Bool { UUID(uuidString: text) != nil }
