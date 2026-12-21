import NessieUI
import SwiftUI

extension ChatConversation {
  @ViewBuilder private func transcriptStack<Content: View>(
    @ViewBuilder _ content: () -> Content
  ) -> some View {
    if inline {
      VStack(alignment: .leading, spacing: 0) { content() }
    } else {
      LazyVStack(alignment: .leading, spacing: 0) { content() }
    }
  }

  private var transcript: some View {
    let runs = liveRuns
    let items = ChatTranscript.items(displayRows, unreadAnchor: unreadAnchor, visible: isVisible, runs: runs)
    let isEmpty = items.isEmpty && runs.isEmpty && live.documents.isEmpty
    return transcriptStack {
      if let error {
        HStack {
          Text(error).font(.caption).foregroundStyle(palette.danger)
          Spacer()
          Button(L("Dismiss")) { self.error = nil }
        }.padding(.horizontal, 12)
      }
      if store.phase != .ready || isEmpty {
        ChatTranscriptPlaceholder(phase: store.phase, isEmpty: isEmpty) { store.retry() }
      }
      if cursor != nil {
        if store.loadingOlder {
          HStack(spacing: 8) {
            ProgressView().tint(palette.link)
            Text(L("Loading earlier messages…")).font(.footnote).foregroundStyle(palette.textMuted)
          }.frame(maxWidth: .infinity).padding()
        } else if store.olderFailed {
          VStack(spacing: 4) {
            Text(L("Earlier messages could not be loaded.")).font(.footnote).foregroundStyle(palette.danger)
            Button(L("Try again")) { work { try await refresh(older: true) } }
          }.frame(maxWidth: .infinity).padding()
        } else {
          Button(L("Earlier messages")) { work { try await refresh(older: true) } }
            .frame(maxWidth: .infinity, minHeight: 44).padding(.vertical, 4)
        }
      }
      ForEach(items) { item in
        switch item {
        case .day(_, let label): NessieTranscriptDivider(label)
        case .unread: NessieTranscriptDivider(L("New messages"), mark: .unread)
        case .tombstone: ChatTombstone()
        case .message(let m): transcriptRow(m)
        case .stream(let run):
          ChatStreamingRow(api: api, run: run, identity: runIdentity(run), mentions: scopedMentions)
        }
      }
      ChatPendingSendRow(api: api, channel: channel.id, thread: thread, root: root, transcript: rows)
      ForEach(runs) { run in
        ChatThinkingBubble(
          api: api, run: run, identity: runIdentity(run), open: {
            thought = NamedSheet(id: run.id)
          },
          pause: activityOnly ? nil : { pause(run) }, stop: activityOnly ? nil : { stop(run) })
      }
      if showsLiveness { ChatLivenessRow() }
      ForEach(live.documents) { ChatDocumentRow(title: $0.title) }
      Color.clear.frame(height: 1).id("end")
        .onAppear { atEnd = true }
        .onDisappear { if !isPresentingSheet { atEnd = false } }
    }
  }
  private var transcriptScroller: some View {
    ScrollViewReader { scroll in
      ScrollView {
        transcript
          .background(
            ChatTranscriptScrollStabilizer(
              isSheetPresented: isPresentingSheet,
              atEnd: atEnd,
              itemCount: rows.count + live.runs.count
            )
          )
      }
      .defaultScrollAnchor(targetMessage == nil ? .bottom : .top)
      .task(id: [store.fresh, unreadResolved]) {
        guard !positioned, store.fresh, unreadResolved else { return }
        positioned = true
        await place(scroll)
      }
      .task(id: rows.last?.id) { await follow(scroll) }
      .task(id: jumpRequest) {
        if let request = jumpRequest { await performJump(request, scroll) }
      }
      .task(id: targetMessage) {
        guard positioned, let target = targetMessage, handledTarget != target else { return }
        handledTarget = target
        startJump(target)
      }
      .onChange(of: live.runs.map { $0.text.count + $0.thoughts.count }) { _, _ in
        if atEnd { scroll.scrollTo("end", anchor: .bottom) }
      }
      .task(id: pendingSendID) {
        guard pendingSendID != nil else { return }
        await Task.yield()
        if !Task.isCancelled { scroll.scrollTo("end", anchor: .bottom) }
      }
    }
  }

  var body: some View {
    checkedTranscript
      .nessieTheme(palette.conversationTheme)
      .environment(\.nessieStrings, palette.conversationStrings)
  }

  @ViewBuilder private var checkedTranscript: some View {
    if activityOnly && channel["viewerCanPost"] == .flag(false) {
      // Account Activity verified the exact thread through its endpoint.
      verifiedTranscript(gate: nil)
    } else {
      ChatThreadAccess(api: api, channel: channel, thread: thread) { gate in
        verifiedTranscript(gate: gate)
      }
    }
  }

  private func verifiedTranscript(gate: ChatTicketWorkGate?) -> some View {
    VStack(spacing: 0) {
      ForEach(ConversationStackSlot.allCases, id: \.self) { slot in
        switch slot {
        case .tabs:
          // The section strip and its panels wrap the whole conversation (`ConversationChrome`).
          EmptyView()
        case .transcript:
          if inline {
            transcript
          } else {
            transcriptScroller
          }
        case .composer:
          if !inline && channel["viewerIsMember"] != .flag(false) {
            ChatWaitingBanner(
              api: api, channel: channel.id, thread: thread, root: root,
              revision: String(waitingRevision), jump: jump(to:), navigate: navigate)
          }
          ChatComposerSlot(
            api: api, channel: channel, thread: thread, root: root, parent: parent, agents: agents,
            mentions: mentions, navigate: navigate, refresh: { attempt in
              if let attempt, hasRespondingAgent || !attempt.agentIds.isEmpty { livenessBaseline = liveness(rows) }
              try await refresh()
            }, gate: gate)
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .environment(\.chatCardRevisions, cardRevisions)
    .onChange(of: ObjectIdentifier(api), initial: true) { _, _ in store.bind(api) }
    .task(id: [api.owner, thread, root ?? ""]) {
      if !store.fresh { store.requestRefresh() }
    }
    .task(id: [api.owner, thread, root ?? "", String(api.credentialRevision), scenePhase == .active ? "active" : "inactive"]) {
      guard scenePhase == .active else { return }
      if inline {
        do { try await refresh() } catch  where !Task.isCancelled {
          self.error = error.localizedDescription
        } catch {}
      } else {
        await observe()
      }
    }
    .task(id: [api.owner, thread, root ?? "", directAgentID ?? "", String(api.credentialRevision),
      scenePhase == .active ? "active" : "inactive"]) {
      guard !inline, scenePhase == .active else { return }
      await observeChannelEvents()
    }
    .task(id: store.fresh) {
      // Before the conversation is marked read: which message was the first one unread.
      if !inline, store.fresh { await resolveUnreadAnchor() }
    }
    .task(id: [rows.last?.id ?? "", unreadResolved ? "resolved" : "pending", scenePhase == .active ? "on" : "off"]) {
      guard !inline, scenePhase == .active else { return }
      do { try await acknowledgeTranscript() } catch where !Task.isCancelled && api.isActive {
        self.error = error.localizedDescription
      } catch {}
    }
    .task(id: livenessBaseline) {
      guard let baseline = livenessBaseline else { return }
      // Silence is a valid answer: the hint goes away unless an agent said it is working.
      do { try await Task.sleep(nanoseconds: 60_000_000_000) } catch { return }
      if liveness(rows).working <= baseline.working { livenessBaseline = nil }
    }
    .onChange(of: showsLiveness) { _, visible in
      if !visible { livenessBaseline = nil }
    }
    .sheet(item: $author) { identity in
      ChatAuthorSheet(
        api: api, identity: identity, message: { openMention(identity.userID) },
        openAgent: { openAgentConversation($0) }, openRoom: { navigate("/channels/" + $0) })
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
    .onDisappear { store.stop() }
    .sheet(item: $emoji) { target in
      ChatEmojiSheet { glyph in
        react(target.id, glyph)
        emoji = nil
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        .environment(\.colorScheme, palette.contentScheme)
    }
    .sheet(item: $thought) { target in
      ThoughtLog(api: api, live: live, thread: thread, run: target.id)
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
    .sheet(item: $edit) { item in
      NavigationStack {
        Form {
          TextEditor(text: $edited).frame(minHeight: 100).disabled(editingMessage)
            .foregroundStyle(palette.text).scrollContentBackground(.hidden)
            .listRowBackground(palette.controlSurface)
          if let editError {
            Text(editError).font(.caption).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
        }
        .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
        .interactiveDismissDisabled(editingMessage)
        .navigationTitle(L("Edit message")).toolbar {
          Button(L("Cancel")) { edit = nil }.disabled(editingMessage)
          Button(L("Save")) {
            guard !editingMessage else { return }
            editingMessage = true
            editError = nil
            Task {
              defer { editingMessage = false }
              do {
                try await api.get(base + "/messages/" + item.id, "PATCH", ["content": edited])
              } catch {
                editError = error.localizedDescription
                return
              }
              edit = nil
              work { try await refresh() }
            }
          }.disabled(editingMessage || edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .environment(\.colorScheme, palette.contentScheme)
      .presentationBackground(palette.surface)
    }
    .nessieConfirm(
      L("Delete message?"), isPresented: $confirmTicket,
      message: L("Deleting this card stops news about this ticket in your chat with this agent; the agent keeps working on it. This cannot be undone."),
      confirmTitle: L("Delete message"), cancelTitle: L("Cancel")
    ) {
      guard let item = displayRows.first(where: { $0.id == ticketMessageID }),
        ConversationRules.deleteTicketCard(item, room: channel, agentID: directAgentID) else { return }
      deleteMessage(item.id)
    }
    .confirmationDialog(
      L("Delete message?"),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      presenting: deleting
    ) { item in
      Button(L("Delete message"), role: .destructive) { deleteMessage(item.id) }
    }
  }
}
