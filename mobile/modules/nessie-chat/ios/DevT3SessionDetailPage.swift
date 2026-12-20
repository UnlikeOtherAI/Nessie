import NessieUI
import SwiftUI

private extension ChatValue {
  var messageID: String { self["id"].text }
}

private enum T3DetailDrawer: Equatable {
  case terminal
  case branches
  case folder
}

/// Native iOS T3 mobile-parity session detail screen with glass header actions
/// (Terminal, Branches/PRs, Workspace), silent agent-steering banner, message
/// timeline with right-aligned user bubbles + Steer timestamps, and floating
/// bottom composer pill with available providers/models selector.
struct DevT3SessionDetailPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let executorID: String
  let threadID: String
  let navigate: (String) -> Void

  @State private var detail: ChatValue = .null
  @State private var loading = true
  @State private var loadError: String?
  @State private var drawer: T3DetailDrawer?
  @State private var draft = ""
  @State private var sending = false
  @State private var sendError: String?
  @State private var selectedProvider = ""
  @State private var changedModel = false
  @State private var loadID = UUID()
  @State private var selectedModel: String?
  @State private var localSteers: [(id: String, text: String, at: String, notified: String?)] = []
  @State private var olderMessages: [ChatValue] = []
  @State private var pagedCursor: String?
  @State private var pagedHasMore: Bool?
  @State private var loadingEarlier = false
  @State private var interrupting = false

  private var encodedExecutor: String {
    executorID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? executorID
  }

  private var encodedThread: String {
    threadID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? threadID
  }

  private var detailPath: String {
    "/api/v1/executors/\(encodedExecutor)/t3-sessions/\(encodedThread)"
  }

  private var session: ChatValue { detail["session"] }
  private var titleText: String {
    let raw = session["title"].text
    return raw.isEmpty ? "T3 Session" : raw
  }
  private var machineLabel: String {
    let raw = detail["machineLabel"].text
    return raw.isEmpty ? "Computer" : raw
  }
  private var projectTitle: String { session["projectTitle"].text }
  private var subtitleText: String {
    [projectTitle, machineLabel].filter { !$0.isEmpty }.joined(separator: " · ")
  }
  private var launchingAgentName: String? {
    let name = detail["launchingAgent"]["name"].text
    return name.isEmpty ? nil : name
  }
  private var canSend: Bool { detail["canSend"].yes && loadError == nil }
  private var activeRunID: String? {
    detail["runs"].items.reversed().first { run in
      ["preparing", "running", "starting", "waiting"].contains(run["status"].text)
    }?["id"].text
  }

  private var externalURL: URL? {
    let envID = detail["environmentId"].text
    guard !envID.isEmpty else { return nil }
    return DevT3SessionsModel.threadURL(environmentID: envID, threadID: threadID)
  }

  private var providerOptions: [(provider: String, models: [String])] {
    let list = detail["providers"].items.map { entry in
      (entry["provider"].text, entry["models"].items.map(\.text).filter { !$0.isEmpty })
    }.filter { !$0.0.isEmpty }
    return list
  }

  var body: some View {
    VStack(spacing: 0) {
      if let activeDrawer = drawer {
        drawerBar(activeDrawer)
      }
      if let agent = launchingAgentName {
        HStack {
          Text("Managed by \(agent) · Steering updates \(agent)’s context silently without triggering a reply.")
            .font(.caption)
            .foregroundStyle(palette.textMuted)
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.primary.opacity(0.06))
      }

      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          if loading && detail == .null {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 24)
          } else if let error = loadError {
            VStack(spacing: 8) {
              Text(error).font(.subheadline).foregroundStyle(palette.textMuted)
              Button("Retry") { Task { await load() } }.buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 24)
          } else {
            let serverMessages = detail["messages"].items
            let seenIDs = Set(serverMessages.map { $0["id"].text }.filter { !$0.isEmpty })
            let combinedMessages = olderMessages.filter { !seenIDs.contains($0["id"].text) } + serverMessages
            let currentCursor = pagedCursor ?? (detail["historyCursor"].text.isEmpty ? nil : detail["historyCursor"].text)
            let hasMore = pagedHasMore ?? detail["hasMoreHistory"].yes
            let serverUserTexts = Set(
              combinedMessages
                .filter { $0["kind"].text == "user" }
                .map { $0["text"].text.trimmingCharacters(in: .whitespacesAndNewlines) }
            )
            let pendingSteers = localSteers.filter {
              !serverUserTexts.contains($0.text.trimmingCharacters(in: .whitespacesAndNewlines))
            }
            if hasMore, currentCursor != nil {
              NessieLoadMore(loadingEarlier ? .loading : .more, title: L("Earlier messages")) {
                Task { await loadEarlier() }
              }
            }
            if combinedMessages.isEmpty && pendingSteers.isEmpty {
              Text(canSend
                ? "Connected to \(machineLabel). Type below to steer this session."
                : L("Loading…"))
                .font(.subheadline)
                .foregroundStyle(palette.textMuted)
                .padding(.top, 8)
            }
            ForEach(combinedMessages, id: \.messageID) { msg in
              messageBubble(
                kind: msg["kind"].text,
                text: msg["text"].text,
                at: msg["at"].text,
                steered: false,
                notified: nil
              )
            }
            ForEach(pendingSteers, id: \.id) { item in
              messageBubble(kind: "user", text: item.text, at: item.at, steered: true, notified: item.notified)
            }
          }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
      }

      if let error = sendError {
        Text(error)
          .font(.caption)
          .foregroundStyle(.red)
          .padding(.horizontal, 14)
          .padding(.bottom, 6)
      }

      composerBar
    }
    .navigationTitle(titleText)
    .toolbar {
      ToolbarItem(placement: .principal) {
        VStack(alignment: .leading, spacing: 1) {
          Text(titleText).font(.headline).lineLimit(1)
          if !subtitleText.isEmpty {
            Text(subtitleText).font(.caption2).foregroundStyle(palette.textMuted).lineLimit(1)
          }
        }
      }
      ToolbarItem(placement: .topBarTrailing) {
        HStack(spacing: 10) {
          Button { toggle(.terminal) } label: { Image(systemName: "terminal") }
            .accessibilityLabel("Terminal")
          Button { toggle(.branches) } label: { Image(systemName: "arrow.triangle.branch") }
            .accessibilityLabel("Branches & Pull Requests")
          Button { toggle(.folder) } label: { Image(systemName: "folder") }
            .accessibilityLabel("Workspace & Files")
        }
      }
    }
    .task(id: "\(executorID):\(threadID)") {
      draft = ""
      sendError = nil
      localSteers = []
      olderMessages = []
      pagedCursor = nil
      pagedHasMore = nil
      drawer = nil
      detail = .null
      changedModel = false
      while !Task.isCancelled {
        await load()
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
  }

  private func toggle(_ target: T3DetailDrawer) {
    drawer = (drawer == target) ? nil : target
  }

  @ViewBuilder private func drawerBar(_ kind: T3DetailDrawer) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(kind == .terminal ? "Terminal · \(machineLabel)"
          : kind == .branches ? "Branches & Pull Requests"
          : "Workspace · \(projectTitle.isEmpty ? "Session" : projectTitle)")
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.textMuted)
        Spacer()
        Button("Close") { drawer = nil }.font(.caption)
      }
      if kind == .terminal {
        HStack {
          Text("Session \(String(threadID.prefix(12)))").font(.caption.monospaced())
          Spacer()
          Button("Open computer") { navigate(DevRoute.machine(executorID)) }.font(.caption.weight(.medium))
          if let url = externalURL {
            Button("Open in T3") { openURL(url) }.font(.caption.weight(.medium))
          }
        }
      } else if kind == .branches {
        let branch = session["branch"].text
        let prCount = session["pullRequestCount"].count
        HStack {
          Text(branch.isEmpty ? "Default branch" : branch).font(.caption.monospaced())
          if prCount > 0 {
            Text("\(prCount) PR\(prCount == 1 ? "" : "s")").font(.caption.weight(.semibold)).foregroundStyle(.green)
          }
          Spacer()
          if let url = externalURL {
            Button("Inspect diff") { openURL(url) }.font(.caption.weight(.medium))
          }
        }
      } else {
        HStack {
          Text(projectTitle.isEmpty ? "Local T3 workspace" : projectTitle).font(.caption)
          Spacer()
          if let url = externalURL {
            Button("Open files in T3") { openURL(url) }.font(.caption.weight(.medium))
          }
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .background(Color.primary.opacity(0.08))
  }

  @ViewBuilder private func messageBubble(
    kind: String, text: String, at: String, steered: Bool, notified: String?
  ) -> some View {
    if kind == "user" {
      VStack(alignment: .trailing, spacing: 4) {
        Text(text)
          .font(.body)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .background(Color.primary.opacity(0.14))
          .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        HStack(spacing: 4) {
          if steered { Text("↪ Steer ·") }
          if !at.isEmpty { Text(DevT3SessionsModel.compactTime(at)) }
          if let agent = notified { Text("· \(agent) notified") }
        }
        .font(.caption2)
        .foregroundStyle(palette.textMuted)
      }
      .frame(maxWidth: .infinity, alignment: .trailing)
    } else {
      VStack(alignment: .leading, spacing: 4) {
        Text(text).font(.body)
        if !at.isEmpty {
          Text(DevT3SessionsModel.compactTime(at)).font(.caption2).foregroundStyle(palette.textMuted)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private var composerBar: some View {
    HStack(spacing: 8) {
      TextField(canSend ? "Ask anything" : L("Loading…"), text: $draft, axis: .vertical)
        .lineLimit(1...4)
        .disabled(!canSend)
        .textFieldStyle(.plain)
        .padding(.vertical, 8)
        .padding(.leading, 12)
      Menu {
        ForEach(Array(providerOptions.enumerated()), id: \.offset) { _, option in
          let models = option.models.isEmpty ? [nil as String?] : option.models.map { Optional($0) }
          ForEach(Array(models.enumerated()), id: \.offset) { _, model in
            Button {
              changedModel = true
              selectedProvider = option.provider
              selectedModel = model
            } label: {
              let label = model.map { "\(option.provider) · \($0)" } ?? option.provider
              if selectedProvider == option.provider && selectedModel == model {
                Label(label, systemImage: "checkmark")
              } else {
                Text(label)
              }
            }
          }
        }
      } label: {
        HStack(spacing: 3) {
          Image(systemName: "sparkles").font(.system(size: 13))
          Image(systemName: "chevron.down").font(.system(size: 10))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 6)
      }
      .accessibilityLabel("Choose provider")
      if canSend && activeRunID != nil && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        NessieButton(L("Stop"), size: .compact, destructive: true) { Task { await stopSession() } }
          .disabled(interrupting)
      } else {
        Button {
          Task { await sendMessage() }
        } label: {
          Image(systemName: "arrow.up.circle.fill")
            .font(.system(size: 28))
        }
        .disabled(!canSend || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
        .padding(.trailing, 6)
        .accessibilityLabel("Send")
      }
    }
    .background(Color.primary.opacity(0.08))
    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }

  private func load() async {
    let id = UUID()
    loadID = id
    loading = detail == .null
    do {
      let result = try await api.get(detailPath)
      guard id == loadID, !Task.isCancelled else { return }
      let current = detail["messages"].items
      let first = result["messages"].items.first?.messageID
      if result["hasMoreHistory"].yes, detail["environmentId"] == result["environmentId"],
         let index = current.firstIndex(where: { $0.messageID == first }) {
        olderMessages.append(contentsOf: current.prefix(index))
      } else {
        olderMessages = []
        pagedCursor = nil
        pagedHasMore = nil
      }
      detail = result
      loadError = nil
      if !changedModel {
        selectedProvider = result["session"]["provider"].text
        selectedModel = result["session"]["model"].text
      }
    } catch {
      guard id == loadID, !Task.isCancelled else { return }
      loadError = error.localizedDescription
    }
    loading = false
  }

  private func loadEarlier() async {
    let cursor = pagedCursor ?? (detail["historyCursor"].text.isEmpty ? nil : detail["historyCursor"].text)
    guard let cursor, !loadingEarlier, pagedHasMore != false else { return }
    loadingEarlier = true
    defer { loadingEarlier = false }
    let encodedCursor = cursor.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? cursor
    sendError = nil
    do {
      let page = try await api.get(detailPath + "/history?cursor=\(encodedCursor)")
      guard !Task.isCancelled, cursor == (pagedCursor ?? detail["historyCursor"].text) else { return }
      var seen = Set(olderMessages.map(\.messageID))
      olderMessages = page["messages"].items.filter { seen.insert($0.messageID).inserted } + olderMessages
      let next = page["nextCursor"].text
      pagedCursor = next.isEmpty ? nil : next
      pagedHasMore = page["hasMoreHistory"].yes
    } catch { sendError = L("Earlier messages could not be loaded.") }
  }

  private func stopSession() async {
    guard canSend, let runID = activeRunID, !interrupting else { return }
    interrupting = true
    defer { interrupting = false }
    let body: [String: Any] = ["runId": runID]
    do {
      _ = try await api.get(detailPath + "/interrupt", "POST", body)
      await load()
    } catch {
      sendError = error.localizedDescription
    }
  }

  private func sendMessage() async {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canSend, !text.isEmpty, !sending else { return }
    sending = true
    sendError = nil
    let actionID = UUID().uuidString
    var body: [String: Any] = [
      "message": text,
      "steer": activeRunID != nil,
      "clientActionId": actionID,
    ]
    if let runID = activeRunID { body["targetRunId"] = runID }
    if changedModel {
      body["provider"] = selectedProvider
      if let model = selectedModel { body["model"] = model }
    }
    do {
      let result = try await api.get(detailPath + "/send", "POST", body)
      if result["delivered"].yes {
        let notified = result["notifiedAgents"].count > 0 ? (launchingAgentName ?? "Agent") : nil
        localSteers.append((id: actionID, text: text, at: result["steeredAt"].text, notified: notified))
        draft = ""
        await load()
      } else {
        sendError = "Message could not be delivered. Your draft was kept."
      }
    } catch {
      sendError = error.localizedDescription
    }
    sending = false
  }
}
