import Foundation

func L(_ key: String) -> String { key }

let meeting = URL(string: "https://meet.example/call")
for (code, title, path) in [
  ("GOOGLE_ACCOUNT_AMBIGUOUS", "Connected accounts", "/settings/accounts"),
  ("MICROSOFT_ACCOUNT_AMBIGUOUS", "Manage Microsoft 365", "/admin/apps/integrations/microsoft-365"),
  ("GOOGLE_NOT_CONNECTED", "Connect Google", "/settings/accounts"),
  ("MICROSOFT_NOT_CONNECTED", "Connect Microsoft", "/admin/apps/integrations/microsoft-365")
] {
  let refusal = CallStartFailure(code: code, running: meeting)
  precondition(refusal.running == nil)
  precondition(refusal.connection?.title == title && refusal.connection?.path == path)
}
precondition(CallStartFailure(code: "ACTIVE_CALL_EXISTS", running: meeting).running == meeting)
precondition(CallStartFailure(code: "CALL_START_FAILED").connection == nil)

// The decisions behind a ringing phone, without UIKit: what the event stream may say, when a call record
// is still ringing for this person, and which ring survives which frame.

let me = "9E2F5B7A-1111-4C6E-8E9A-000000000001"
let other = "9E2F5B7A-2222-4C6E-8E9A-000000000002"
let call = "3C1B7E2D-3333-4A0F-9C55-B1D2E3F40516"
let later = "5B8E1A6F-7777-4B2D-8C31-6F0E9A2B7C48"
let room = "7A4D2C9E-4444-4E1B-8F02-0A1B2C3D4E5F"
let now = Date(timeIntervalSince1970: 1_800_000_000)
func at(_ seconds: TimeInterval) -> Date { now.addingTimeInterval(seconds) }
let stampStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
func stamp(_ date: Date) -> String { stampStyle.format(date) }

func json(_ text: String) -> ChatValue {
  guard let value = try? JSONDecoder().decode(ChatValue.self, from: Data(text.utf8)) else {
    preconditionFailure("test JSON does not decode: \(text)")
  }
  return value
}

func record(id: String = call, status: String = "ringing", invite: String = "ringing", invitee: String = me,
            revision: Int = 2, expires: Date? = at(30), meeting: String? = "https://meet.example/x",
            channel: String = room) -> ChatValue {
  let expiry = expires.map { "\"\(stamp($0))\"" } ?? "null"
  let address = meeting.map { "\"\($0)\"" } ?? "null"
  return json("""
    {"id":"\(id)","channelId":"\(channel)","channelName":"Design","status":"\(status)",
     "startedById":"\(other)","startedByDisplayName":"Ada","revision":\(revision),"meetingUri":\(address),
     "ringExpiresAt":\(expiry),"invites":[{"userId":"\(invitee)","state":"\(invite)"}]}
    """)
}

func signal(call: String = call, room: String = room, revision: Int = 2) -> ChatValue {
  json("{\"callId\":\"\(call)\",\"channelId\":\"\(room)\",\"revision\":\(revision)}")
}

/// The record as it would be read for `me` from session `a`, with no signal to match.
func read(_ record: ChatValue) -> IncomingCall? {
  IncomingCall(record: record, signal: nil, me: me, now: now, source: "a")
}

/// The record as a ring for `me`, or the test fails: only call it for records that must ring. The signal
/// that led to it names this call and room, at `revision`.
func ring(_ record: ChatValue, revision: Int = 2, source: String = "a") -> IncomingCall {
  let lead = IncomingCall.Signal(callID: record.id, channelID: record["channelId"].text, revision: revision)
  guard let ringing = IncomingCall(record: record, signal: lead, me: me, now: now, source: source) else {
    preconditionFailure("the record does not ring: \(record)")
  }
  return ringing
}

// A signal is only a call, a channel and a revision, and all three have to be well formed.
precondition(IncomingCall.Signal(signal()) == IncomingCall.Signal(callID: call, channelID: room, revision: 2))
precondition(IncomingCall.Signal(signal(call: "not-a-call")) == nil)
precondition(IncomingCall.Signal(signal(room: "")) == nil)
precondition(IncomingCall.Signal(json("{\"callId\":\"\(call)\"}")) == nil)

// A record rings for this person only while their own invite is still ringing and has not expired.
let ringing = IncomingCall(record: record(), signal: IncomingCall.Signal(signal()), me: me, now: now, source: "a")
precondition(ringing?.callID == call && ringing?.channelName == "Design" && ringing?.callerName == "Ada")
precondition(ringing?.callerID == other && ringing?.meetingAddress == "https://meet.example/x")
precondition(ringing?.revision == 2 && ringing?.source == "a" && ringing?.expiresAt == at(30))
precondition(read(record(status: "active")) != nil)
precondition(read(record(invitee: other)) == nil)
for ended in ["accepted", "declined", "missed", "cancelled"] {
  precondition(read(record(invite: ended)) == nil)
}
for over in ["ended", "missed", "declined", "cancelled"] {
  precondition(read(record(status: over)) == nil)
}
precondition(read(record(expires: now)) == nil)
precondition(read(record(expires: nil)) == nil)
precondition(read(record(meeting: "http://meet.example/x")) == nil)
precondition(read(record(meeting: nil)) == nil)
precondition(read(record(meeting: "javascript:alert(1)")) == nil)
// A signal for another call, another room or a newer revision than the record says is not answered.
func matched(_ signal: ChatValue) -> IncomingCall? {
  IncomingCall(record: record(), signal: IncomingCall.Signal(signal), me: me, now: now, source: "a")
}
precondition(matched(signal(call: later)) == nil)
precondition(matched(signal(room: later)) == nil)
precondition(matched(signal(revision: 3)) == nil)
precondition(ring(record(revision: 4), revision: 2).revision == 4)

// The server's own answer to an accept decides what the screen says next.
precondition(CallRingPresentation.answer("") == .open)
precondition(CallRingPresentation.answer("CALL_ALREADY_ACCEPTED") == .open)
precondition(CallRingPresentation.answer("CALL_NO_LONGER_RINGING") == .missed)
precondition(CallRingPresentation.answer("CALL_NOT_INVITEE") == .retry)
precondition(CallRingPresentation.answer("HTTP_503") == .retry)

// Rings apply in order. One that ended, at a revision, cannot be revived at that revision or below.
var log = CallRingLog()
precondition(!log.canRing(ring(record()), at: now), "A notification alone stays silent")
log.arrive(ring(record()), now: now)
precondition(log.live(at: now).map(\.callID) == [call])
// A frame already applied, or older, says nothing new. A ring is not held to the frames' order, and
// each stream is ordered by itself.
precondition(log.admits(eventID: "10", scope: "a"))
precondition(!log.admits(eventID: "10", scope: "a"))
precondition(!log.admits(eventID: "9", scope: "a"))
precondition(!log.admits(eventID: "x", scope: "a"))
precondition(log.admits(eventID: "2", scope: "b"))
log.end(call, revision: 3)
precondition(log.live(at: now).isEmpty && log.tombstones[call]?.revision == 3)
// A replayed ring at the revision the call ended at stays ended, however late its read finished.
log.arrive(ring(record(revision: 3), revision: 3), now: now)
precondition(log.live(at: now).isEmpty)
// Ending again at an older revision does not move the tombstone back.
log.end(call, revision: 1)
precondition(log.tombstones[call]?.revision == 3)
log.arrive(ring(record(revision: 4), revision: 1), now: now)
precondition(log.live(at: now).map(\.revision) == [4])
// An older ring never replaces a newer one, and one that has expired is not live.
log.arrive(ring(record()), now: now)
precondition(log.live(at: now).map(\.revision) == [4])
precondition(log.live(at: at(31)).isEmpty)
// A ring that has expired is not taken, and the call that stops ringing first leads.
let expired = IncomingCall(
  record: record(id: later, revision: 1, expires: at(-1)), signal: nil, me: me, now: now, source: "b")
precondition(expired == nil)
log.arrive(ring(record(id: later, revision: 1, expires: at(10)), revision: 1, source: "b"), now: now)
precondition(log.live(at: now).map(\.callID) == [later, call])
let firstRing = ring(record(revision: 4))
var answered = log
answered.end(call, revision: 5)
precondition(!answered.isLive(firstRing, at: now) && !answered.meetingHasEnded(firstRing))
answered.end(call, revision: 6, meetingEnded: true)
answered.end(call, revision: 6)
precondition(answered.meetingHasEnded(firstRing))
precondition(!answered.meetingHasEnded(ring(record(revision: 7))))
precondition(!answered.meetingHasEnded(ring(record(id: later, revision: 1), revision: 1)))
log.end(call, revision: 3)
precondition(log.canRing(firstRing, at: now), "Another ring or an older cancellation cannot silence this call")
precondition(!log.canRing(ring(record(revision: 4), source: "b"), at: now))
log.forget(source: "b")
precondition(log.canRing(firstRing, at: now))
precondition(!log.canRing(firstRing, at: at(31)))
precondition(log.live(at: now).map(\.callID) == [call])
precondition(log.live(at: at(31)).isEmpty && log.tombstones[call]?.revision == 3)

// Quiet hours are read in their own time zone. A window that cannot be read mutes nothing.
func hours(_ start: String, _ end: String, _ zone: String) -> ChatValue {
  json("{\"start\":\"\(start)\",\"end\":\"\(end)\",\"timezone\":\"\(zone)\"}")
}
guard let noon = CallRingTime.date("2027-03-03T12:00:00.000Z"),
      let smallHours = CallRingTime.date("2027-03-03T23:30:00Z") else { preconditionFailure("timestamps parse") }
precondition(CallRingTime.date("2027-03-03T12:00:00Z") == noon)
precondition(CallRingTime.date("yesterday") == nil && CallRingTime.date("") == nil)
precondition(!CallRingTime.withinQuietHours(hours("13:00", "14:00", "UTC"), now: noon))
precondition(CallRingTime.withinQuietHours(hours("12:00", "13:00", "UTC"), now: noon))
// The window ends at its end, not a moment later.
precondition(!CallRingTime.withinQuietHours(hours("11:00", "12:00", "UTC"), now: noon))
// The same moment is one in the afternoon in Prague.
precondition(CallRingTime.withinQuietHours(hours("13:00", "14:00", "Europe/Prague"), now: noon))
// A window that ends before it starts runs overnight.
precondition(!CallRingTime.withinQuietHours(hours("22:00", "07:00", "UTC"), now: noon))
precondition(CallRingTime.withinQuietHours(hours("22:00", "07:00", "UTC"), now: smallHours))
precondition(!CallRingTime.withinQuietHours(.null, now: noon))
precondition(!CallRingTime.withinQuietHours(hours("9:00", "17:00", "Nowhere/Land"), now: noon))
precondition(!CallRingTime.withinQuietHours(hours("9", "17:00", "UTC"), now: noon))
// An hour written without its minutes, or a window with no end, is not a window.
precondition(!CallRingTime.withinQuietHours(hours("09:00", "late", "UTC"), now: noon))
precondition(!CallRingTime.withinQuietHours(json("{\"start\":\"09:00\"}"), now: noon))
print("calls-native: ok")
