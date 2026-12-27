import CoreGraphics
import Foundation

enum ChatConversationLogicTests {
  static func run() {
    testChunkIDComparison()
    testThoughtMergingAndBlocks()
    testScrollMath()
    testTranscriptRead()
    let request = JumpRequest(id: "earlier", serial: 1)
    precondition(request.isCurrent(request))
    precondition(!request.isCurrent(nil))
    precondition(!request.isCurrent(JumpRequest(id: "later", serial: 2)))
    precondition(!request.isCurrent(JumpRequest(id: "earlier", serial: 3)))
    let steer = ChatValue.object(["role": .string("user"), "createdAt": .string("03")])
    let reply = ChatValue.object([
      "role": .string("assistant"), "createdAt": .string("04"), "metadata": .object(["replyStartedAt": .string("02")])
    ])
    precondition(reply.transcriptTime < steer.transcriptTime)
    precondition(reply["createdAt"].text > steer["createdAt"].text)
    print("ChatConversationLogic tests passed")
  }

  private static func testTranscriptRead() {
    let parent = ChatValue.object(["id": .string("root"), "deletedAt": .string("yesterday")])
    let reply = ChatValue.object(["id": .string("seen")])
    let hidden = ChatValue.object(["id": .string("hidden"), "restricted": .flag(true)])
    let deleted = ChatValue.object(["id": .string("gone"), "deletedAt": .string("today")])
    let rows = [reply, hidden, deleted]
    precondition(ChatMessageChange.allowed("seen", in: rows, readOnly: false))
    precondition(!ChatMessageChange.allowed("seen", in: rows, readOnly: true))
    for id in ["hidden", "gone", "other"] {
      precondition(!ChatMessageChange.allowed(id, in: rows, readOnly: false))
    }
    precondition(ChatTranscriptRead.latest([reply, hidden, deleted], parent: parent, root: "root") == "seen")
    precondition(ChatTranscriptRead.latest([deleted], parent: parent, root: "root") == nil)
    precondition(ChatTranscriptRead.latest([reply], parent: hidden, root: "hidden") == nil)
    let nested = ChatValue.object(["id": .string("child"), "rootMessageId": .string("root")])
    precondition(ChatTranscriptRead.isRoot("root", parent: parent))
    precondition(!ChatTranscriptRead.isRoot("child", parent: nested))
    precondition(ChatTranscriptRead.latest([reply], parent: nested, root: "child") == nil)
    precondition(ChatTranscriptRead.body(root: nil, latest: "first", continuing: false).isEmpty)
    let read = ChatTranscriptRead.body(root: "root", latest: "second", continuing: true)
    precondition(read["rootMessageId"] as? String == "root")
    precondition(read["lastReadMessageId"] as? String == "second")
    precondition(read["preserveUnreadMarks"] as? Bool == true)
  }

  private static func testChunkIDComparison() {
    precondition(
      ChatThoughtLogMerger.compareChunkIDs("9", "10") == .orderedAscending,
      "numeric chunk IDs must sort numerically")
    precondition(
      ChatThoughtLogMerger.compareChunkIDs("9007199254740993001", "9007199254740993002") == .orderedAscending,
      "64-bit+ BigInt chunk IDs must compare numerically")
    precondition(
      ChatThoughtLogMerger.compareChunkIDs("0042", "42") == .orderedSame,
      "leading zeroes normalize before comparison")
  }

  private static func testThoughtMergingAndBlocks() {
    let seeded = [
      ChatThoughtLogEntry(id: "2", kind: "reasoning", text: "Second "),
      ChatThoughtLogEntry(id: "1", kind: "reasoning", text: "First "),
      ChatThoughtLogEntry(id: "3", kind: "tool", text: "Searching catalog…"),
    ]
    let server = [
      ChatThoughtLogEntry(id: "3", kind: "tool", text: "Searching catalog (done)"),
      ChatThoughtLogEntry(id: "4", kind: "message", text: ""),
      ChatThoughtLogEntry(id: "5", kind: "status", text: "Drafting reply"),
      ChatThoughtLogEntry(id: "6", kind: "reasoning", text: "Checking tone"),
    ]
    let merged = ChatThoughtLogMerger.merge(base: seeded, incoming: server)
    precondition(merged.map(\.id) == ["1", "2", "3", "4", "5", "6"], "merged entries sort by numeric ID")
    precondition(merged[2].text == "Searching catalog (done)", "tool entry updates in place with server text")

    let blocks = ChatThoughtLogMerger.blocks(from: merged)
    precondition(blocks.count == 5, "expected 5 blocks, got \(blocks.count)")
    precondition(blocks[0] == ChatThoughtBlock(id: "reasoning-1", kind: "reasoning", text: "First Second"))
    precondition(blocks[1] == ChatThoughtBlock(id: "tool-3", kind: "tool", text: "Searching catalog (done)"))
    precondition(blocks[2] == ChatThoughtBlock(id: "message-4", kind: "message", text: ""))
    precondition(blocks[3] == ChatThoughtBlock(id: "status-5", kind: "status", text: "Drafting reply"))
    precondition(blocks[4] == ChatThoughtBlock(id: "reasoning-6", kind: "reasoning", text: "Checking tone"))
  }

  private static func testScrollMath() {
    let clampedLow = ChatTranscriptScrollMath.clampedOffsetY(
      offsetY: -120, contentHeight: 900, viewportHeight: 500, topInset: 44, bottomInset: 20)
    precondition(clampedLow == -44, "should clamp above top inset")

    let clampedHigh = ChatTranscriptScrollMath.clampedOffsetY(
      offsetY: 800, contentHeight: 900, viewportHeight: 500, topInset: 44, bottomInset: 20)
    precondition(clampedHigh == 420, "should clamp at contentHeight - viewportHeight + bottomInset")

    precondition(
      ChatTranscriptScrollMath.isNearBottom(
        offsetY: 360, contentHeight: 900, viewportHeight: 500, topInset: 0, bottomInset: 20) == true)
    precondition(
      ChatTranscriptScrollMath.isNearBottom(
        offsetY: 200, contentHeight: 900, viewportHeight: 500, topInset: 0, bottomInset: 20) == false)

    let pinnedAfterDismiss = ChatTranscriptScrollMath.restoredOffsetY(
      wasPinnedToBottom: true, savedOffsetY: 380, contentHeight: 1000, viewportHeight: 600,
      topInset: 0, bottomInset: 16)
    precondition(pinnedAfterDismiss == 416, "pinned transcript follows new bottom after sheet dismissal")

    let midScrollAfterKeyboard = ChatTranscriptScrollMath.restoredOffsetY(
      wasPinnedToBottom: false, savedOffsetY: 240, contentHeight: 1000, viewportHeight: 700,
      topInset: 0, bottomInset: 0)
    precondition(midScrollAfterKeyboard == 240, "mid-transcript offset stays preserved when clamped within bounds")
  }
}

ChatConversationLogicTests.run()
