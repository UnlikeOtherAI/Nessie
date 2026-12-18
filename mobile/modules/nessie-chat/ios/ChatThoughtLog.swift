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
  @State private var record: ChatValue = .null
  @State private var loading = true
  @State private var withheld = false
  @State private var error: String?
  @State private var retrySerial = 0
  @State private var steer = ""
  @State private var sending = false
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
    return ChatThoughtLogMerger.blocks(from: ChatThoughtLogMerger.merge(base: liveEntries, incoming: server))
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
        ForEach(blocks) { block in
          Text(block.kind == "message" && block.text.isEmpty ? L("Reading new messages…") : block.text)
            .foregroundStyle(palette.text).listRowBackground(palette.surface)
        }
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
        if requester == api.userID && isRunning {
          TextField(L("Add a thought"), text: $steer, prompt: Text(L("Add a thought")).foregroundColor(palette.textMuted))
            .foregroundStyle(palette.text).listRowBackground(palette.controlSurface)
          Button(L("Send")) {
            Task {
              sending = true
              defer { sending = false }
              let encodedRun = run.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? run
              do {
                try await api.get(
                  "/api/v1/agents/runs/" + encodedRun + "/steer", "POST",
                  ["content": steer, "id": UUID().uuidString])
                steer = ""
              } catch { self.error = error.localizedDescription }
            }
          }.disabled(steer.isEmpty || sending).listRowBackground(palette.surface)
        }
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
          let next = try await api.get("/api/v1/messaging/threads/" + encodedThread + "/runs/" + encodedRun + "/thinking")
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
