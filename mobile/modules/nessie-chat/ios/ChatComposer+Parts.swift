import NessieUI
import SwiftUI

/// What the person is typing after an `@` or a `#`, which opens the matching list.
private enum ChatComposerTrigger {
  case person(String)
  case room(String)
}

private struct ChatComposerSuggestion: Identifiable {
  let id: String
  let title: String
  var identity: ChatIdentity? = nil
  /// Whether an agent is private or shared, as the web's picker marks it.
  var note: String? = nil
  /// The address of a person whose name another in the list has.
  var detail: String? = nil
  let pick: () -> Void
}

extension ChatComposerView {
  var remainingFiles: Int { ChatComposerLimits.files - draft.attachments.count }
  private var editable: Bool { !draft.locked && !model.busy }

  // MARK: Above the box

  @ViewBuilder var toggles: some View {
    if context.root != nil {
      Toggle(String(format: L("Also send to #%@"), context.channel.label), isOn: $draft.alsoSend)
        .font(.caption).foregroundStyle(palette.text).tint(palette.contentAccent)
        .fixedSize().disabled(draft.sending || draft.locked)
    } else if context.channel["adminOnlyPosting"].yes, context.channel["visibility"].text == "public" {
      Toggle(
        L("Requires confirmation"),
        isOn: Binding(get: { model.requiresConfirmation }, set: { model.requiresConfirmation = $0 })
      )
      .font(.caption).foregroundStyle(palette.text).tint(palette.contentAccent)
      .fixedSize().disabled(!editable)
    }
  }

  /// Agents the message named that are not in the room: they were not asked, and can be added from here.
  @ViewBuilder var agentInvites: some View {
    ForEach(model.pendingAgents) { agent in
      VStack(alignment: .leading, spacing: 6) {
        Text("@" + agent.name).fontWeight(.semibold).foregroundColor(palette.link)
          + Text(" " + String(format: L("isn’t in #%@ and won’t reply until added."), agent.channelLabel))
          .foregroundColor(palette.text)
        if agent.canBind {
          Button {
            Task { await model.invite(agent) }
          } label: {
            Text(model.invitingAgent == agent.id
              ? L("Inviting…") : String(format: L("Add to #%@ & reply"), agent.channelLabel))
              .font(.footnote.weight(.semibold)).foregroundStyle(palette.contentOnAccent)
              .padding(.horizontal, 12).frame(minHeight: 36)
              .background(palette.contentAccent, in: Capsule())
          }.disabled(model.invitingAgent != nil)
        } else {
          Text(String(format: L("Ask an organization admin to add %@ to #%@."), agent.name, agent.channelLabel))
            .font(.caption).foregroundStyle(palette.textMuted)
        }
        if let problem = model.inviteErrors[agent.id] {
          Text(problem).font(.caption).foregroundStyle(palette.danger)
        }
        Button(L("Dismiss")) { model.dismiss(agent) }.font(.footnote)
      }
      .padding(10).frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
    }
  }

  private var notice: String? { model.error ?? model.openingError ?? dictation.error ?? voice.error }

  @ViewBuilder var notices: some View {
    if let notice {
      HStack(alignment: .top) {
        Text(notice).font(.caption).foregroundStyle(palette.danger)
        Spacer(minLength: 8)
        if dictation.needsSettings, dictation.error != nil,
          let settings = URL(string: UIApplication.openSettingsURLString)
        {
          Button(L("Open Settings")) { UIApplication.shared.open(settings) }.font(.caption)
        }
        Button(L("Dismiss")) {
          model.error = nil
          model.openingError = nil
          dictation.error = nil
          dictation.needsSettings = false
          voice.error = nil
        }.font(.caption)
      }
    }
    if model.outcomeUnknown {
      Text(L("We could not confirm whether this message was sent. Retry the same message to check safely."))
        .font(.caption).foregroundStyle(palette.danger)
    }
    if model.directUnconfirmed {
      VStack(alignment: .leading, spacing: 4) {
        Text(L("Posted here. Direct delivery is unconfirmed. Retry to finish sending without duplicating the post."))
          .font(.caption).foregroundStyle(palette.danger)
        Button(L("Stop retrying direct messages")) { model.stopRetryingDirectCopies() }.font(.caption)
      }
    }
  }

  // MARK: Mentions

  private var trigger: ChatComposerTrigger? {
    guard !draft.locked, draft.text.last?.isWhitespace == false,
      let word = draft.text.split(whereSeparator: \.isWhitespace).last
    else { return nil }
    if word.hasPrefix("@") { return .person(String(word.dropFirst())) }
    // A plain box offers no `#` room mention.
    return word.hasPrefix("#") && !context.policy.plain ? .room(String(word.dropFirst())) : nil
  }

  private func replace(_ prefix: String, with token: String) {
    draft.text = String(draft.text.dropLast(prefix.count + 1)) + token + " "
  }

  private var suggestions: [ChatComposerSuggestion] {
    switch trigger {
    case .person(let prefix):
      return context.mentions.suggestions(for: prefix).prefix(8).map { person in
        let record = context.mentions.entry(for: person)
        let hidden = person.principalUserID.map { !$0.isEmpty && $0 != model.api.userID } ?? false
        let identity: ChatIdentity = person.isAgent
          ? .agent(record, name: person.label, viewerID: model.api.userID, withoutPortrait: hidden)
          : ChatIdentity(
            name: person.label, userID: person.id, uoaSub: record["uoaSub"].text,
            attachment: record["avatarAttachmentId"].text,
            remote: record["avatarUrl"].text.hasPrefix("https://") ? record["avatarUrl"].text : "",
            guest: record["guest"].yes)
        let visibility = person.isAgent && person.principalUserID == nil ? record["visibility"].text : ""
        return ChatComposerSuggestion(
          id: person.id, title: "@" + person.label, identity: identity,
          note: visibility.isEmpty ? nil : L(visibility == "private" ? "Private" : "Shared"),
          detail: person.isAgent ? nil : person.detail
        ) {
          // An assistant is listed by its role and written with its owner's name; the pick keeps who it is.
          let before = String(draft.text.dropLast(prefix.count + 1))
          draft.people = draft.people.filter { before.localizedCaseInsensitiveContains("@" + $0.value) }
          draft.agents = draft.agents.filter { before.localizedCaseInsensitiveContains("@" + $0.value) }
          replace(prefix, with: "@" + person.inserted)
          if person.isAgent { draft.agents[person.id] = person.inserted } else { draft.people[person.id] = person.label }
        }
      }
    case .room(let prefix):
      let rooms = context.rooms.filter { room in
        room["type"].text != "dm" && room["systemChannelType"].text.isEmpty && !room.label.isEmpty
          && (prefix.isEmpty || room.label.localizedCaseInsensitiveContains(prefix))
      }
      return rooms.prefix(8).map { room in
        ChatComposerSuggestion(id: room.id, title: "#" + room.label) { replace(prefix, with: "#" + room.label) }
      }
    case nil:
      return []
    }
  }

  @ViewBuilder var suggestionStrip: some View {
    let items = suggestions
    if !items.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 10) {
          ForEach(items) { item in
            Button(action: item.pick) {
              HStack(spacing: 6) {
                if let identity = item.identity {
                  ChatAuthorAvatar(api: model.api, identity: identity, size: 20)
                }
                VStack(alignment: .leading, spacing: 1) {
                  Text(item.title)
                  if let detail = item.detail { Text(detail).font(.caption).lineLimit(1) }
                }
                if item.identity?.guest == true { ChatBadge(text: L("guest")) }
                if let note = item.note { ChatBadge(text: note) }
              }
            }.tint(palette.link).disabled(model.busy)
          }
        }
      }
    }
  }

  func insertTrigger(_ mark: String) {
    if let last = draft.text.last, !last.isWhitespace { draft.text += " " }
    draft.text += mark
    composing = true
  }

  // MARK: Files

  @ViewBuilder var fileRows: some View {
    ForEach(draft.attachments) { file in
      ChatFile(
        api: model.api,
        file: .object(["id": .string(file.id), "filename": .string(file.filename)]),
        detail: chatFileSize(file.sizeBytes),
        onRemove: draft.locked || model.busy || draft.attachmentBusy ? nil : { Task { await model.remove(file) } },
        pill: true)
    }
    ForEach(model.uploads) { upload in
      NessieAttachmentPill(
        name: upload.name, detail: chatFileSize(upload.bytes), progress: upload.progress,
        onRemove: { model.cancel(upload) })
    }
    if draft.attachmentBusy && model.uploads.isEmpty {
      ProgressView().tint(palette.link)
    }
  }

  // MARK: The box

  private var textBinding: Binding<String> {
    draft.locked ? .constant(draft.attempt?.content ?? "") : $draft.text
  }

  var inputBar: some View {
    HStack(alignment: .bottom, spacing: 4) {
      Button {
        sheet = .actions
      } label: {
        Image(systemName: "plus.circle").font(.title2).foregroundStyle(palette.text).frame(width: 44, height: 44)
      }
      .accessibilityLabel(L("Add to message")).disabled(model.busy || draft.sending)
      VStack(alignment: .leading, spacing: 2) {
        if let browser = model.browser { browserChip(browser) }
        TextField(
          placeholder, text: textBinding,
          prompt: Text(placeholder).foregroundColor(palette.textMuted), axis: .vertical
        )
        .foregroundStyle(palette.text).tint(palette.link)
        .focused($composing).lineLimit(1...6).padding(.vertical, 6)
        .frame(minHeight: 44).contentShape(Rectangle())
        .background(ChatPasteCatcher { files in
          if context.design == nil { Task { await model.attach(files) } }
        })
        .disabled(draft.locked || model.busy)
      }
      trailing
    }
    .padding(.horizontal, 6).padding(.vertical, 4)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
  }

  private func browserChip(_ browser: ChatComposerModel.BrowserChoice) -> some View {
    Button {
      model.browser = nil
    } label: {
      Label(browser.label, systemImage: "globe").font(.caption).foregroundStyle(palette.text)
        .padding(.horizontal, 8).frame(minHeight: 28).background(palette.controlPressed, in: Capsule())
    }.accessibilityLabel(L("Browser") + " " + browser.label)
  }

  @ViewBuilder private var trailing: some View {
    if dictation.active {
      iconButton("xmark.circle", L("Cancel voice recording"), tint: palette.text, action: dictation.cancel)
    }
    if model.busy || draft.attachmentBusy || dictation.state == .transcribing || dictation.state == .starting {
      ProgressView().tint(palette.link).frame(width: 44, height: 44)
    } else {
      if voice.recording {
        iconButton("stop.circle.fill", L("Stop recording"), tint: palette.danger, action: stopVoiceNote)
      } else if dictation.state == .recording {
        Button(action: dictate) {
          HStack(spacing: 4) {
            Image(systemName: "stop.circle.fill")
            Text(Duration.seconds(dictation.seconds).formatted(.time(pattern: .minuteSecond)))
              .font(.caption.monospacedDigit())
          }.foregroundStyle(palette.danger).frame(minWidth: 44, minHeight: 44)
        }.accessibilityLabel(L("Stop dictation"))
      } else if !draft.locked {
        iconButton("mic", L("Dictate"), tint: palette.text, action: dictate)
      }
      sendButton
    }
  }

  private func iconButton(_ symbol: String, _ label: String, tint: Color, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol).font(.title2).foregroundStyle(tint).frame(width: 44, height: 44)
    }.accessibilityLabel(label)
  }

  @ViewBuilder private var sendButton: some View {
    if draft.locked {
      Button { send() } label: {
        Text(L("Retry")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.contentOnAccent)
          .padding(.horizontal, 14).frame(minHeight: 36).background(palette.contentAccent, in: Capsule())
          .frame(minHeight: 44).contentShape(Rectangle())
      }.accessibilityLabel(L("Retry sending this message"))
    } else {
      Button { send() } label: {
        Image(systemName: "arrow.up").font(.headline).foregroundStyle(palette.contentOnAccent)
          .frame(width: 36, height: 36)
          .background(palette.contentAccent.opacity(canSend ? 1 : 0.35), in: Circle())
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.disabled(!canSend).accessibilityLabel(L("Send message"))
    }
  }

  // MARK: The + sheet

  private func presentAfterSheet(_ show: @escaping () -> Void) {
    sheet = nil
    Task {
      try? await Task.sleep(for: .milliseconds(400))
      show()
    }
  }

  var actionRows: [ChatComposerAction] {
    // What the designer is asked has to stand in the message itself, so there it takes no files.
    let room = remainingFiles > 0 && context.design == nil
    let top = context.root == nil
    var rows = [
      ChatComposerAction(
        id: "photos", symbol: "photo.on.rectangle", title: L("Photos and videos"), enabled: editable && room
      ) { presentAfterSheet { showPhotos = true } },
      ChatComposerAction(id: "files", symbol: "doc", title: L("Choose files"), enabled: editable && room) {
        presentAfterSheet { showFiles = true }
      },
      ChatComposerAction(id: "emoji", symbol: "face.smiling", title: L("Emoji"), enabled: !draft.locked) {
        sheet = .emoji
      },
      ChatComposerAction(
        id: "voice", symbol: "waveform", title: L("Record voice message"),
        enabled: editable && room && !dictation.active
      ) {
        sheet = nil
        Task { await voice.start() }
      },
      ChatComposerAction(id: "person", symbol: "at", title: L("Mention person or agent"), enabled: editable) {
        sheet = nil
        insertTrigger("@")
      },
    ]
    // Mention, emoji, files and voice are all a plain box offers.
    guard !context.policy.plain else { return rows }
    rows.append(
      ChatComposerAction(id: "room", symbol: "number", title: L("Mention channel"), enabled: editable) {
        sheet = nil
        insertTrigger("#")
      })
    if top && context.conversationHasAgent {
      let written = !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      rows.append(
        ChatComposerAction(
          id: "goal", symbol: "scope", title: L("Set goal"),
          detail: written ? nil : L("Write the goal in the message box first."), enabled: editable && written
        ) {
          sheet = nil
          send(goal: true)
        })
    }
    guard context.policy.workTools else { return rows }
    if !context.thread.isEmpty {
      rows.append(
        ChatComposerAction(
          id: "research", symbol: "magnifyingglass.circle", title: L("Research with DeepWater"), enabled: editable
        ) { sheet = .research })
    }
    if top && !context.thread.isEmpty {
      if !context.boundAgents.isEmpty {
        rows.append(
          ChatComposerAction(id: "computer", symbol: "terminal", title: L("Run on a computer"), enabled: editable) {
            sheet = .computer
          })
      }
      rows.append(
        ChatComposerAction(id: "browser", symbol: "globe", title: L("Browser"), enabled: editable) { sheet = .browser })
    }
    return rows
  }
}
