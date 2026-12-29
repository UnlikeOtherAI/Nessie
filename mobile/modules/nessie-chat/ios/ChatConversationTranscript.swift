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

  private func transcript(readOnly: Bool) -> some View {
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
      if store.phase == .ready, isEmpty, root == nil, let empty = surfaceCopy.emptyConversation {
        empty
      } else if store.phase == .ready, isEmpty, root == nil,
        channel["systemChannelType"].text == "external_agent" {
        ChatExternalAgentIntro(api: api, channel: channel) { prompt in
          // Sent by the composer, the one way a message leaves this conversation.
          let draft = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
          guard draft.attempt == nil else { return }
          draft.text = prompt
          draft.retryRequested += 1
        }
      } else if store.phase == .ready, isEmpty, root == nil, channel["type"].text == "standard",
        thread == channel["defaultThreadId"].text, channel["unreadCount"].count > 0 {
        NessieEmptyState(L("message.unreadInConversations")) {
          NessieButton(L("inbox.unreadMessages"), size: .compact) {
            navigate("/unread-messages?channelId=" + channel.id)
          }
        }
      } else if store.phase != .ready || isEmpty {
        ChatTranscriptPlaceholder(phase: store.phase, isEmpty: isEmpty) { store.retry() }
      }
      if cursor != nil, surfaceCopy.excerpt == nil {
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
      ForEach(ChatTranscript.folding(items, days: foldedDays)) { item in
        switch item {
        case .day(let id, let label):
          Button { foldedDays.formSymmetricDifference([id]) } label: {
            NessieTranscriptDivider(label + (foldedDays.contains(id) ? " ▸" : " ▾"))
          }
          .buttonStyle(.plain)
        case .unread: NessieTranscriptDivider(L("New messages"), mark: .unread)
        case .tombstone: ChatTombstone()
        case .message(let m):
          transcriptRow(m, readOnly: readOnly)
          if m.id == parent?.id, let earlier = surfaceCopy.excerpt?.earlier { earlier }
          if let line = steeringLine(under: m) {
            Text(line).font(.caption).foregroundStyle(palette.textMuted)
              .frame(maxWidth: .infinity, alignment: .trailing).padding(.horizontal, 14)
          }
        case .stream(let run):
          ChatStreamingRow(api: api, run: run, identity: runIdentity(run), mentions: scopedMentions)
        }
      }
      if surfaceCopy.agentFeed == nil {
        ChatPendingSendRow(api: api, channel: channel.id, thread: thread, root: root, transcript: rows)
      }
      ForEach(runs) { run in
        ChatThinkingBubble(
          api: api, run: run, identity: runIdentity(run), open: {
            thought = NamedSheet(id: run.id)
          },
          pause: activityOnly ? nil : { pause(run) }, stop: activityOnly ? nil : { stop(run) })
      }
      if showsLiveness { ChatLivenessRow() }
      ForEach(surfaceCopy.agentFeed == nil ? live.documents : []) { document in
        ChatDocumentRow(document: document) { written = NamedSheet(id: document.id) }
      }
      Color.clear.frame(height: 1).id("end")
        .onAppear { end.isShown = true }
        .onDisappear { if !isPresentingSheet { end.isShown = false } }
    }
  }
  /// The conversation's live browser, over the messages and never over the composer.
  @ViewBuilder private var browserMiniature: some View {
    if let found = ChannelBrowserTool.doorway(
      api: api, channel: channel, agents: agents, mapped: agents.first { $0.id == directAgentID }) {
      ChannelBrowserMiniatureSlot(
        api: api, channel: channel.id, thread: found.thread, agent: found.agent, navigate: navigate)
    }
  }

  private func transcriptScroller(readOnly: Bool) -> some View {
    ScrollViewReader { scroll in
      ScrollView {
        transcript(readOnly: readOnly)
          .background(
            ChatTranscriptScrollStabilizer(
              isSheetPresented: isPresentingSheet,
              end: end,
              itemCount: rows.count + live.runs.count
            )
          )
      }
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { visibleRegion = $0 }
      .defaultScrollAnchor(targetMessage == nil ? .bottom : .top)
      .offset(y: revealed || reduceMotion ? 0 : -NessieSpace.s16)
      .opacity(revealed || reduceMotion ? 1 : 0)
      .clipped()
      .onAppear {
        guard !revealed else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { revealed = true }
      }
      .task(id: [store.fresh, unreadResolved]) {
        guard !positioned, store.fresh, unreadResolved else { return }
        positioned = true
        await place(scroll)
      }
      .task(id: rows.last?.id) {
        guard let id = rows.last?.id, lastFollowedID != id else { return }
        lastFollowedID = id
        await follow(scroll)
      }
      .task(id: jumpRequest) {
        if let request = jumpRequest { await performJump(request, scroll) }
      }
      .task(id: targetMessage) {
        guard positioned, handledTarget != targetMessage else { return }
        handledTarget = targetMessage
        if let targetMessage {
          startJump(targetMessage)
        } else {
          jumpRequest = nil
          highlight = nil
        }
      }
      .onChange(of: live.runs.map { $0.text.count + $0.thoughts.count }) { _, _ in
        if end.isShown { scroll.scrollTo("end", anchor: .bottom) }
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
      .environment(\.chatVisibleRegion, visibleRegion)
      .nessieTheme(palette.conversationTheme)
      .environment(\.nessieStrings, palette.conversationStrings)
  }

  @ViewBuilder private var checkedTranscript: some View {
    if activityOnly && channel["viewerCanPost"] == .flag(false) {
      // Account Activity verified the exact thread through its endpoint.
      verifiedTranscript(gate: nil)
    } else {
      ChatThreadAccess(api: api, channel: channel, thread: thread) {
        if !inline, store.phase == .ready,
          ChatSeeds.shared.transcript(api.generation, thread: thread, root: root) != nil {
          ScrollView { transcript(readOnly: true) }
            .defaultScrollAnchor(targetMessage == nil ? .bottom : .top)
            .padding(.bottom, ChatSeeds.shared.composerHeight(api.generation, thread: thread, root: root))
        } else {
          NessieSpinner(L("Loading…"))
        }
      } content: { gate in
        verifiedTranscript(gate: gate)
      }
    }
  }

  private func composer(_ gate: ChatTicketWorkGate?) -> some View {
    VStack(spacing: NessieSpace.s0) {
      if !inline && channel["viewerIsMember"] != .flag(false) {
        ChatWaitingBanner(
          api: api, channel: channel.id, thread: thread, root: root,
          revision: String(waitingRevision), jump: jump(to:), navigate: navigate)
      }
      steeringThreadRow
      ChatComposerSlot(
        api: api, channel: channel, thread: thread, root: root, parent: parent, agents: agents,
        mentions: mentions, navigate: navigate, refresh: { attempt in
          if let attempt, hasRespondingAgent || !attempt.agentIds.isEmpty { livenessBaseline = liveness(rows) }
          try await refresh()
        }, gate: gate, steeringPlaceholder: steeringPlaceholder)
    }
  }

  private func verifiedTranscript(gate: ChatTicketWorkGate?) -> some View {
    let readOnly = gate?.viewerCanPost == false
      || ChatPostRefusal.reason(channel: channel, root: root, parent: parent) != nil
    func canChange(_ id: String) -> Bool {
      ChatMessageChange.allowed(id, in: displayRows, readOnly: readOnly)
    }
    let ready = store.phase == .ready
    return VStack(spacing: 0) {
      ForEach(ConversationStackSlot.allCases, id: \.self) { slot in
        switch slot {
        case .tabs:
          // The section strip and its panels wrap the whole conversation (`ConversationChrome`).
          EmptyView()
        case .transcript:
          if inline {
            transcript(readOnly: readOnly)
          } else if store.phase == .loading {
            NessieSpinner(L("Loading messages…"))
              .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
          } else {
            transcriptScroller(readOnly: readOnly).overlay { browserMiniature }
          }
        case .composer:
          if surfaceCopy.agentFeed == nil {
            composer(gate)
              .onGeometryChange(for: CGFloat.self) { proxy in
                ready ? proxy.size.height : 0
              } action: { height in
                guard !inline, api.isActive, height > 0 else { return }
                ChatSeeds.shared.rememberComposerHeight(height, generation: api.generation, thread: thread, root: root)
              }
          }
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .environment(\.chatCardRevisions, cardRevisions)
    .onChange(of: ObjectIdentifier(api), initial: true) { _, _ in store.bind(api) }
    .task(id: [api.owner, thread, root ?? "", String(api.credentialRevision),
               scenePhase == .active ? "active" : "inactive",
               surfaceCopy.excerpt?.revision ?? ""]) {
      guard scenePhase == .active else { return }
      if inline && surfaceCopy.agentFeed == nil {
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
    // Statuses are the person's own words; a failed read leaves the names bare.
    .task(id: [api.owner, rows.last?.id ?? ""]) {
      guard let list = try? await api.get("/api/v1/identity/presence") else { return }
      statuses = Dictionary(list["users"].items.compactMap { user in
        user["statusEmoji"].text.isEmpty ? nil : (user["userId"].text, user["statusEmoji"].text)
      }, uniquingKeysWith: { first, _ in first })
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
        api: api, identity: identity, channel: channel, thread: thread, canPost: !readOnly,
        agents: agents, mentions: mentions,
        message: { openMention(identity.userID) }, openAgent: { openAgentConversation($0) },
        openRoom: { navigate("/channels/" + $0) }, navigate: navigate)
        .id([thread, identity.id])
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
    .onDisappear { store.stop() }
    .onChange(of: readOnly) { _, locked in
      guard locked else { return }
      // Keep the person's unsaved text available to copy, but retire pending actions.
      emoji = nil
      deleting = nil
      confirmTicket = false
    }
    .sheet(item: $emoji) { target in
      ChatEmojiSheet { glyph in
        if canChange(target.id) { react(target.id, glyph) }
        emoji = nil
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        .environment(\.colorScheme, palette.contentScheme)
    }
    .sheet(item: $reactorsOf) { target in
      ChatReactorsSheet(entries: reactors(of: target.id)).presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible).environment(\.colorScheme, palette.contentScheme)
    }
    .sheet(item: $thought) { target in
      ThoughtLog(
        api: api, live: live, thread: thread, run: target.id, identity: thoughtIdentity,
        jump: { startJump($0) }, open: { navigate($0) })
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
    .sheet(item: $written) { target in documentSheet(target.id) }
    .onChange(of: live.announced) { session in
      guard let session, !inline, !activityOnly, !isPresentingSheet else { return }
      written = NamedSheet(id: session)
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
            guard !editingMessage, canChange(item.id) else { return }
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
          }.disabled(editingMessage || !canChange(item.id) || edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .environment(\.colorScheme, palette.contentScheme)
      .presentationBackground(palette.surface)
    }
    .nessieConfirm(
      L("Delete message?"), isPresented: $confirmTicket,
      message: L("Deleting this card stops news about this ticket in your chat with this agent; "
                 + "the agent keeps working on it. This cannot be undone."),
      confirmTitle: L("Delete message"), cancelTitle: L("Cancel")
    ) {
      guard canChange(ticketMessageID), let item = displayRows.first(where: { $0.id == ticketMessageID }),
        ConversationRules.deleteTicketCard(item, room: channel, agentID: directAgentID) else { return }
      deleteMessage(item.id)
    }
    .confirmationDialog(
      L("Delete message?"),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      presenting: deleting
    ) { item in
      Button(L("Delete message"), role: .destructive) {
        if canChange(item.id) { deleteMessage(item.id) }
      }.disabled(!canChange(item.id))
    } message: { item in
      Text(L(displayRows.first { $0.id == item.id }?["requiresConfirmation"].yes == true
        ? "Deleting this announcement cancels outstanding acknowledgements and reminders. This cannot be undone."
        : "This cannot be undone."))
    }
    .preference(key: ChatAnnouncementRoot.self, value: parent?["requiresConfirmation"].yes == true)
  }
}
