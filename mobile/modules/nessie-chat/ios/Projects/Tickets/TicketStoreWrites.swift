import Foundation

extension ChatValue {
  /// The value as a request body holds it.
  var ticketsAny: Any { devJSON }
}

/// Every change to a ticket's own fields. A ticket being made keeps each change in its draft; an open
/// ticket sends only what differs from what it holds, so a colleague's change is never written over.
extension TicketStore {
  /// One write while the sheet shows it busy. A refusal is said on the sheet's line, and the fields
  /// go on showing what the ticket holds. False when it was refused or another write is still running.
  @discardableResult
  func write(_ fallback: String, _ work: () async throws -> Void) async -> Bool {
    guard !writing else { return false }
    writing = true
    refusal = nil
    defer { writing = false }
    do {
      try await work()
      guard api.isActive, !Task.isCancelled else { return false }
      revision += 1
      return true
    } catch {
      guard api.isActive, !(error is CancellationError) else { return false }
      refusal = TicketRefusal.message(error, fallback: fallback)
      return false
    }
  }

  /// An update and the ticket read back as it stands, so a refused choice is seen to go back.
  /// `fields` are the custom fields' values the body carries: no longer only typed once the server has them,
  /// nor once it refused them, so a field it will not take cannot hold the sheet open.
  @discardableResult
  private func patch(_ body: [String: Any], fallback: String, fields: [String: ChatValue] = [:]) async -> Bool {
    let saved = await write(fallback) {
      do {
        _ = try await api.get(taskPath, "PATCH", body)
        settle(fields)
      } catch let failure as ChatFailure where failure.refusedDefinitively {
        settle(fields)
        throw failure
      }
    }
    if saved { await reread() }
    return saved
  }

  private func settle(_ fields: [String: ChatValue]) {
    for (id, value) in fields where typedFields[id] == value { typedFields[id] = nil }
  }

  /// Words typed into a custom field: `.null` when they clear it, nil when they are no value. A new ticket's draft
  /// takes them as they are typed; an open ticket's wait for the field to be left, for Save or for the sheet to close.
  func type(_ value: ChatValue?, into fieldID: String) {
    if isCreate {
      putDraftField(fieldID, value)
    } else {
      typedFields[fieldID] = value == held["fieldValues"][fieldID] ? nil : value
    }
  }

  private func putDraftField(_ fieldID: String, _ value: ChatValue?) {
    var held: [String: ChatValue] = [:]
    if case .object(let kept) = draft["fieldValues"] { held = kept }
    held[fieldID] = value ?? .null
    setDraft("fieldValues", .object(held))
  }

  /// Waits for the change being sent, so what is saved next is not turned away.
  func settled() async {
    while writing, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(50)) }
  }

  func setDraft(_ key: String, _ value: ChatValue) {
    guard case .object(var fields) = draft else { return }
    fields[key] = value
    draft = .object(fields)
  }

  /// The words of the ticket: its title, its description, its size in points and its custom fields. Sent together,
  /// each only when it was changed (an empty points field clears it); the id of the ticket made.
  func saveText(title: String, detail: String, points: Int?) async -> String? {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let description = detail.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let fallback = projectsText("common.forms.actionFailed")
    if isCreate {
      var body: [String: Any] = ["title": trimmed, "projectId": projectID, "priority": held["priority"].text]
      if !description.isEmpty { body["detail"] = description }
      if let points { body["storyPoints"] = points }
      mergeDraft(into: &body)
      if !boardID.isEmpty { body["boardId"] = boardID }
      var created: String?
      let saved = await write(fallback) {
        let record = try await api.get("/api/v1/tasks", "POST", body)
        created = record.id
      }
      return saved ? created : nil
    }
    var body: [String: Any] = [:]
    if trimmed != task["title"].text { body["title"] = trimmed }
    if description != task["detail"].text { body["detail"] = description }
    let heldPoints = ticketsNumber(task["storyPoints"]).flatMap { Int(exactly: $0) }
    if points != heldPoints { body["storyPoints"] = points.map { $0 as Any } ?? NSNull() }
    let typed = typedFields
    if !typed.isEmpty { body["fieldValues"] = typed.mapValues(\.ticketsAny) }
    guard !body.isEmpty else { return taskID }
    return await patch(body, fallback: fallback, fields: typed) ? taskID : nil
  }

  /// What the sheet's choices put on a new ticket.
  private func mergeDraft(into body: inout [String: Any]) {
    let value = held
    let column = value["columnId"].text
    if !column.isEmpty { body["columnId"] = column }
    for key in ["purpose", "typeId", "parentTaskId", "iterationId"] where !value[key].text.isEmpty {
      body[key] = value[key].text
    }
    let files = value["attachmentIds"].items.map(\.text)
    if !files.isEmpty { body["attachmentIds"] = files }
    let labelIDs = value["labelIds"].items.map(\.text)
    if !labelIDs.isEmpty { body["labelIds"] = labelIDs }
    switch TicketAssignee(value) {
    case .nobody: break
    case .user(let id): body["assigneeUserId"] = id
    case .agent(let id): body["assigneeAgentId"] = id
    }
    if !value["dueDate"].text.isEmpty { body["dueDate"] = value["dueDate"].text }
    let custom = fieldValues(of: value["fieldValues"])
    if !custom.isEmpty { body["fieldValues"] = custom }
  }

  /// A custom field's values without the ones that are empty, keyed as the server keeps them.
  private func fieldValues(of value: ChatValue) -> [String: Any] {
    guard case .object(let held) = value else { return [:] }
    var kept: [String: Any] = [:]
    for (key, field) in held where field != .null && !(field == .string("") || field == .array([])) {
      kept[key] = field.ticketsAny
    }
    return kept
  }

  func setType(_ id: String?) async {
    let chosen = types.first { $0.id == id }
    if isCreate {
      setDraft("typeId", .string(id ?? ""))
      // An epic is in no epic and no sprint (H3, H8).
      if chosen?["role"].text == "epic" {
        for key in ["parentTaskId", "iterationId"] { setDraft(key, .string("")) }
        setDraft("parent", .null)
      }
      return
    }
    var body: [String: Any] = ["typeId": nullable(id)]
    // An epic is in no epic (H3): a ticket that becomes one leaves its own.
    if chosen?["role"].text == "epic", !task["parentTaskId"].text.isEmpty { body["parentTaskId"] = NSNull() }
    await patch(body, fallback: ticketsText("taskDialog.unknownError"))
    await readBoardVocabulary()
  }

  func setEpic(_ id: String?, epic: ChatValue = .null) async {
    if isCreate {
      setDraft("parentTaskId", .string(id ?? ""))
      setDraft("parent", epic)
      return
    }
    await patch(["parentTaskId": nullable(id)], fallback: ticketsText("taskDialog.unknownError"))
  }

  /// Puts another ticket of the board into an epic, or takes it out of one.
  @discardableResult
  func group(_ childID: String, under epicID: String?) async -> Bool {
    await write(ticketsText("taskDialog.epicChildrenError")) {
      _ = try await api.get("/api/v1/tasks/" + ClientsLink.segment(childID), "PATCH",
                            ["parentTaskId": nullable(epicID)])
    }
  }

  func setPriority(_ priority: String) async {
    if isCreate { setDraft("priority", .string(priority)); return }
    guard priority != task["priority"].text else { return }
    await patch(["priority": priority], fallback: ticketsText("taskDialog.unknownError"))
  }

  /// `day` is "2026-12-24"; nil clears the deadline.
  func setDeadline(_ day: String?) async {
    // Held as the instant the wire takes, so the field shows the day that was chosen.
    if isCreate { setDraft("dueDate", .string(TicketDay.instant(of: day ?? "") ?? "")); return }
    guard TicketDay.key(task["dueDate"].text) != (day ?? "") else { return }
    await patch(["dueDate": nullable(TicketDay.instant(of: day ?? ""))],
                fallback: ticketsText("taskDialog.unknownError"))
  }

  /// A control's change, sent without waiting for it: its result is the ticket as it stands.
  func deadlineChanged(_ day: String?) {
    Task { await setDeadline(day) }
  }

  /// A new label on the ticket's board, in the palette's first colour; its id once it exists.
  func createLabel(_ name: String) async -> String? {
    var created: String?
    let saved = await write(ticketsText("taskLabels.createError")) {
      created = try await api.get(
        projectPath + "/boards/" + ClientsLink.segment(boardID) + "/labels", "POST", ["name": name]).id
    }
    guard saved, let created else { return nil }
    await readBoardVocabulary()
    return created
  }

  /// A custom field's day, as a control reports it.
  func dateChanged(_ fieldID: String, _ day: String?) {
    Task { await setField(fieldID, to: day.flatMap { $0.isEmpty ? nil : .string($0) }) }
  }

  /// A ticket's labels are replaced as a whole set; sent only when the members differ.
  func setLabels(_ ids: [String]) async {
    if isCreate { setDraft("labelIds", .array(ids.map { .string($0) })); return }
    let held = task["labels"].items.map(\.id).sorted()
    guard held != ids.sorted() else { return }
    await patch(["labelIds": ids], fallback: ticketsText("taskDialog.unknownError"))
    await readBoardVocabulary()
  }

  /// `nil` clears the field.
  func setField(_ fieldID: String, to value: ChatValue?) async {
    if isCreate { putDraftField(fieldID, value); return }
    if task["fieldValues"][fieldID] == (value ?? .null) { return }
    await patch(["fieldValues": [fieldID: value?.ticketsAny ?? NSNull()]],
                fallback: ticketsText("taskDialog.unknownError"), fields: [fieldID: value ?? .null])
  }

  /// A value or JSON's null, which clears a field.
  private func nullable(_ value: String?) -> Any { value.map { $0 as Any } ?? NSNull() }

  /// Assignment goes through its own door, which decides it against the connected board.
  func assign(_ assignee: TicketAssignee) async {
    if isCreate {
      setDraft("assigneeUserId", .string(assignee.isAgent ? "" : assignee.id))
      setDraft("assigneeAgentId", .string(assignee.isAgent ? assignee.id : ""))
      return
    }
    await patch(
      ["assigneeUserId": nullable(assignee.isAgent ? nil : assignee.id),
       "assigneeAgentId": nullable(assignee.isAgent ? assignee.id : nil)],
      fallback: ticketsText("taskDialog.unknownError"))
  }

  func setSprint(_ id: String?) async {
    if isCreate { setDraft("iterationId", .string(id ?? "")); return }
    guard (id ?? "") != task["iterationId"].text else { return }
    let saved = await write(ticketsText("taskDialog.unknownError")) {
      _ = try await api.get(taskPath + "/iteration", "POST", ["iterationId": nullable(id)])
    }
    if saved || refusal != nil { await reread() }
  }

  /// A column on the ticket's board. `position` is the place in that column; nil puts it last.
  func move(to columnID: String, position: Int? = nil) async {
    if isCreate { setDraft("columnId", .string(columnID)); return }
    let placed = task["boardPlacement"]["columnId"].text
    let current = placed.isEmpty ? task["columnId"].text : placed
    guard columnID != current || position != nil else { return }
    var body: [String: Any] = ["columnId": columnID]
    if let position { body["position"] = position }
    let saved = await write(projectsText("boardView.refreshFailed")) {
      _ = try await api.get(taskPath + "/move", "POST", body)
    }
    if saved {
      await reread()
      followWorkAfterMove()
    }
  }

  /// A move may start or park work a moment after it lands: the work is read again twice.
  private func followWorkAfterMove() {
    Task {
      for delay in [3, 7] {
        do { try await Task.sleep(for: .seconds(delay)) } catch { return }
        guard api.isActive else { return }
        await readWork()
      }
    }
  }

  /// Archive takes a finished ticket off the board; it stays under Archived.
  func setArchived(_ archived: Bool) async {
    let fallback = projectsText("common.forms.actionFailed")
    if archived {
      await patch(["archivedAt": DevTime.stamp(Date())], fallback: fallback)
    } else {
      await patch(["archivedAt": NSNull()], fallback: ticketsText("taskDialog.unarchiveError"))
    }
  }

  /// A cancelled ticket leaves the board and is found under Archived.
  func setStatus(_ status: String) async {
    let saved = await write(ticketsText("taskDialog.updateStatusError")) {
      _ = try await api.get(taskPath + "/transition", "POST", ["status": status])
    }
    if saved { await reread() }
  }
}

private extension TicketAssignee {
  var isAgent: Bool {
    if case .agent = self { return true }
    return false
  }
}

/// The ticket's discussion: a comment is added, changed or removed by its author.
extension TicketStore {
  /// Posts a comment with the files chosen for it; the answer is the comment as it stands.
  func postComment(_ body: String, attachments: [String]) async -> Bool {
    var fields: [String: Any] = ["body": body]
    if !attachments.isEmpty { fields["attachmentIds"] = attachments }
    return await write(projectsText("comments.postError")) {
      takeComment(try await api.get(taskPath + "/comments", "POST", fields))
    }
  }

  func saveComment(_ id: String, body: String) async -> Bool {
    await write(ticketsText("comments.saveError")) {
      takeComment(try await api.get(taskPath + "/comments/" + ClientsLink.segment(id), "PATCH", ["body": body]))
    }
  }

  func deleteComment(_ id: String) async -> Bool {
    await write(ticketsText("comments.deleteError")) {
      _ = try await api.get(taskPath + "/comments/" + ClientsLink.segment(id), "DELETE")
      comments.removeAll { $0.id == id }
      await reread()
    }
  }

  /// Puts a changed or new comment where it belongs: its own place, or the end of the thread.
  private func takeComment(_ comment: ChatValue) {
    if let index = comments.firstIndex(where: { $0.id == comment.id }) {
      comments[index] = comment
    } else {
      comments.append(comment)
    }
    revision += 1
  }
}
