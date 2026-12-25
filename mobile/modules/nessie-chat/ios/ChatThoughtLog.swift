import NessieUI
import SwiftUI

func chatDate(_ text: String) -> Date? {
  if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text) { return date }
  return try? Date.ISO8601FormatStyle().parse(text)
}
struct ThoughtLog: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  @ObservedObject var live: ChatLiveState
  let thread: String
  let run: String
  /// Who a user id or an agent id is, as the transcript draws them.
  let identity: (_ userID: String, _ agentID: String) -> ChatIdentity
  /// Shows one chat message the run read.
  let jump: (String) -> Void
  /// Opens what started the run.
  let open: (String) -> Void
  @State private var record: ChatValue = .null
  @State private var loading = true
  @State private var withheld = false
  @State private var error: String?
  @State private var retrySerial = 0
  @Environment(\.dismiss) private var dismiss

  private var mergedBlocks: [ChatThoughtBlock] {
    guard record["run"] != .null else { return [] }
    let liveEntries = live.run(run)?.thoughts.map {
      ChatThoughtLogEntry(id: $0.id, kind: $0.kind, text: $0.text)
    } ?? []
    let server = record["entries"].items.map { item in
      let rawKind = item["kind"].text
      return ChatThoughtLogEntry(
        id: item["id"].text, kind: rawKind.isEmpty ? "reasoning" : rawKind, text: item["content"].text)
    }
    let merged = ChatThoughtLogMerger.merge(base: liveEntries, incoming: server)
    // A message keeps a person's own words; everything else is shown only as words a person can read.
    return ChatThoughtLogMerger.blocks(from: merged).compactMap { block in
      if block.kind == "message" { return block }
      let text = ChatThinking.words(kind: block.kind, text: block.text)
      let shows = !text.isEmpty || block.kind == "tool"
      return shows ? ChatThoughtBlock(id: block.id, kind: block.kind, text: text) : nil
    }
  }

  private var agentName: String { identity("", record["run"]["agentId"].text).name }

  /// One block of the record: a person's message where the run read it, a tool call with what it returned, or
  /// the agent's own words.
  @ViewBuilder private func row(_ block: ChatThoughtBlock) -> some View {
    let chunk = block.id.drop { $0 != "-" }.dropFirst()
    let entry = record["entries"].items.first { $0["id"].text == chunk } ?? .null
    if block.kind == "message" {
      let message = entry["messageId"].text
      ThoughtPersonRow(
        api: api, identity: identity(entry["authorUserId"].text, entry["authorAgentId"].text),
        content: block.text, jump: message.isEmpty ? nil : {
          dismiss()
          jump(message)
        })
    } else if block.kind == "tool" {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        Label(block.text, systemImage: "gearshape").font(.footnote).foregroundStyle(palette.textMuted)
        ForEach(entry["attachments"].items, id: \.self) { image in
          ChatFile(api: api, file: .object([
            "id": image["attachmentId"], "filename": image["filename"], "mime": image["mimeType"],
            "hasThumbnail": image["hasThumbnail"],
          ]))
        }
      }
    } else {
      Text(block.text).foregroundStyle(palette.text)
    }
  }

  var body: some View {
    let blocks = mergedBlocks
    let runStatus = record["run"]["status"].text
    let requester = record["steeringRequesterUserId"].text
    let isRunning = runStatus == "running"
    NavigationStack {
      List {
        if let error {
          VStack(alignment: .leading, spacing: 8) {
            Text(error).foregroundStyle(palette.danger)
            Button(L("Try again")) {
              retrySerial += 1
            }.tint(palette.link)
          }.listRowBackground(palette.surface)
        } else if withheld && blocks.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            Text(L("This thought process isn’t available to you.")).foregroundStyle(palette.textMuted)
            Button(L("Try again")) {
              retrySerial += 1
            }.tint(palette.link)
          }.listRowBackground(palette.surface)
        }
        if record != .null {
          if record["truncated"].yes {
            Text(L("child.thoughtProcess.truncated")).font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
          RunStartedByRow(api: api, run: run) { href in
            dismiss()
            open(href)
          }
        }
        ForEach(blocks) { block in row(block).listRowBackground(palette.surface) }
        if blocks.isEmpty && !withheld && error == nil {
          if loading {
            HStack {
              Spacer()
              ProgressView().tint(palette.link)
              Spacer()
            }.listRowBackground(palette.surface)
          } else {
            Text(L(["running", "queued"].contains(runStatus)
              ? "No thought process recorded yet."
              : "No thought process was recorded."))
              .foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
          }
        }
        ThoughtSteering(
          api: api, run: run, record: record, identity: identity,
          canSteer: requester == api.userID && isRunning)
        // Recorded when the run ends, so it joins the finished record only.
        if record != .null && !["running", "queued"].contains(runStatus) { RunTimingRows(api: api, run: run) }
      }
      .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
      .navigationTitle(L("Thought process")).toolbar { Button(L("Done")) { dismiss() } }
    }.task(id: [run, String(api.credentialRevision), String(retrySerial)]) {
      error = nil
      withheld = false
      record = .null
      loading = true
      var transientFailures = 0
      while !Task.isCancelled {
        let encodedThread = thread.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? thread
        let encodedRun = run.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? run
        do {
          let next = try await api.get(
            "/api/v1/messaging/threads/" + encodedThread + "/runs/" + encodedRun + "/thinking",
            forceNetwork: true)
          guard !Task.isCancelled else { return }
          record = next
          error = nil
          withheld = false
          loading = false
          transientFailures = 0
          if !["running", "queued"].contains(next["run"]["status"].text) { return }
          try await Task.sleep(nanoseconds: 1_500_000_000)
        } catch where Task.isCancelled {
          return
        } catch {
          let status = (error as? ChatFailure)?.status
          if status == 404 || status == 403 || status == 401 {
            record = .null
            if status != 404 || transientFailures >= 2 {
              loading = false
              withheld = true
              return
            }
          }
          transientFailures += 1
          if transientFailures < 3 {
            do { try await Task.sleep(nanoseconds: 1_500_000_000) } catch { return }
            continue
          }
          loading = false
          self.error = L("Could not load the thought process.")
          return
        }
      }
    }
  }
}
