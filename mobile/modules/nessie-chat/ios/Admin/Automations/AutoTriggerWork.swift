import Foundation

/// The fields of a trigger that works a board's tickets (`TriggerTicket.tsx`).
extension AutoTriggerModel {
  private func ticket(typed: Bool = false, _ edit: @escaping (inout AutoTicketForm) -> Void) {
    change(typed: typed) { edit(&$0.ticket) }
  }

  /// Records as a select offers them, after the line that chooses none.
  func choices(_ rows: [ChatValue], none: String? = nil, unnamed: String = "") -> [(String, String)] {
    let first = none.map { [("", $0)] } ?? []
    return first + rows.map { ($0.id, Auto.filled($0["name"].text) ?? unnamed) }
  }

  private var columns: [ChatValue] {
    boardRows.first { $0.id == form.ticket.boardID }?["columns"].items ?? []
  }

  var ticketItems: [AutoItem] {
    let anyStart = form.ticket.admission.isEmpty
    var items: [AutoItem] = []
    if privateTicket {
      items.append(.select(
        "project", adminText("triggers.ticket.workProject"), form.ticket.projectID,
        choices(registry.projects, none: adminText("triggers.ticket.chooseWorkProject"))
      ) { [weak self] id in
        self?.ticket {
          $0.projectID = id
          $0.boardID = ""
          $0.research = .null
          $0.types = []
          $0.endColumns = []
          $0.pickup = []
        }
      })
      items.append(.notice("private", adminText("triggers.ticket.privateAssignmentHint")))
    }
    if let boardsPath, boards.failure != nil, boardRows.isEmpty {
      items += boards.state(session, prefix: "boards-" + boardsPath) ?? []
    }
    items.append(.select(
      "board", adminText("triggers.ticket.board"), form.ticket.boardID,
      boardRows.map { ($0.id, projectsBoardName($0)) }, empty: adminText("triggers.ticket.noBoard")
    ) { [weak self] id in
      guard let self, let board = boardRows.first(where: { $0.id == id }) else { return }
      chooseBoard(board)
      change { _ in }
    })
    items += refused("boardId")
    if !privateTicket, research == nil { items.append(admission) }
    items += refused("admission") + ticketTypes(anyStart)
    if anyStart {
      items.append(.toggle(
        "assigned", adminText("triggers.ticket.onAssignment"), form.ticket.onAssignment,
        run: privateTicket ? nil : { [weak self] in self?.ticket { $0.onAssignment.toggle() } }))
    }
    items += refused("onAssignment")
    if !privateTicket, form.ticket.admission != "manual" { items += starts(anyStart) }
    if anyStart, !privateTicket { items += researchItems }
    items += wakes
    items += ends
    items.append(.field("instructions", adminText("triggers.ticket.instructions.title"), AutoField(
      value: form.ticket.instructions, area: true, detail: adminText("triggers.ticket.instructions.hint"),
      error: errors["instructions"],
      change: { [weak self] text in self?.ticket(typed: true) { $0.instructions = text } })))
    return items
  }

  private var admission: AutoItem {
    .select(
      "admission", adminText("triggers.ticket.facts.startsWork"), form.ticket.admission, [
        ("", adminText("triggers.ticket.either")), ("manual", adminText("triggers.ticket.manual")),
        ("assignment_and_column", adminText("triggers.ticket.both"))
      ]
    ) { [weak self] next in
      guard let self else { return }
      let epics = Set(typeRows.filter { $0["role"].text == "epic" }.map(\.id))
      ticket {
        $0.admission = next
        if !next.isEmpty { $0.types.removeAll(where: epics.contains) }
        $0.assignOnPickup = false
        $0.onAssignment = next != "manual"
        if next == "manual" { $0.pickup = [] }
      }
    }
  }

  private func ticketTypes(_ anyStart: Bool) -> [AutoItem] {
    var items: [AutoItem] = []
    if !typeRows.isEmpty {
      items.append(.heading(
        "types", adminText("triggers.ticket.typesTitle"),
        detail: anyStart ? adminText("triggers.ticket.typesHint") : adminText("triggers.ticket.noEpics")))
    }
    items += typeRows.filter { anyStart || $0["role"].text != "epic" }.map { type -> AutoItem in
      let on = form.ticket.types.contains(type.id)
      return .toggle("type-" + type.id, type["name"].text, on) { [weak self] in
        self?.ticket { $0.types = Auto.toggled($0.types, type.id, !on) }
      }
    }
    return items + refused("typeIds")
  }

  private func starts(_ anyStart: Bool) -> [AutoItem] {
    let now = form.ticket
    var items: [AutoItem] = [.heading(
      "start", adminText("triggers.ticket.startWorkTitle"),
      detail: anyStart ? adminText("triggers.ticket.startWorkHint") : adminText("triggers.ticket.bothHint"))]
    for column in columns {
      let on = now.pickup.contains(column.id)
      let ends = now.ends(column)
      let category = column["category"].text
      items.append(.toggle(
        "start-" + column.id, projectsColumnName(column), on,
        detail: ends ? adminText("triggers.ticket.endsWorkCannotStart")
          : Auto.word(Auto.adminKey("triggers.ticket.categories." + category), or: category),
        run: ends && !on ? nil : { [weak self] in
          self?.ticket { $0.pickup = Auto.toggled($0.pickup, column.id, !on) }
        }))
    }
    if anyStart, !now.onAssignment, now.pickup.isEmpty {
      items.append(.notice("no-start", adminText("triggers.ticket.noStartColumn")))
    }
    if anyStart {
      items.append(.toggle(
        "pickup", adminText("triggers.ticket.assignSwitch"), now.assignOnPickup,
        detail: adminText("triggers.ticket.assignDescription")
      ) { [weak self] in self?.ticket { $0.assignOnPickup.toggle() } })
    }
    return items + refused("pickup")
  }

  private var wakes: [AutoItem] {
    var items: [AutoItem] = [.heading(
      "wake", adminText("triggers.ticket.wakeTitle"), detail: adminText("triggers.ticket.wakeHint"))]
    items += AutoTicketForm.allKinds.map { kind -> AutoItem in
      let on = form.ticket.kinds.contains(kind)
      return .toggle("wake-" + kind, Auto.word(Auto.adminKey("triggers.ticket.followKinds." + kind), or: kind), on) {
        [weak self] in self?.ticket { $0.kinds = Auto.toggled($0.kinds, kind, !on) }
      }
    }
    items.append(.toggle(
      "source-events", adminText("triggers.ticket.sourceEvents"), form.ticket.sourceEvents,
      detail: adminText("triggers.ticket.sourceEventsDescription")
    ) { [weak self] in self?.ticket { $0.sourceEvents.toggle() } })
    let names = ["jira": "Jira", "linear": "Linear", "trello": "Trello", "github": "GitHub"]
    let mirrored = sources.rows(sourcesPath).map { names[$0["provider"].text] ?? $0["provider"].text }
    if !mirrored.isEmpty {
      items.append(.notice("mirrors", adminText(
        "triggers.ticket.mirroredBoards", ["providers": mirrored.joined(separator: ", ")])))
    }
    return items
  }

  private var ends: [AutoItem] {
    let now = form.ticket
    var items: [AutoItem] = [
      .heading("end", adminText("triggers.ticket.endWorkTitle"), detail: adminText("triggers.ticket.endWorkHint")),
      .toggle("todo", adminText("triggers.ticket.anyTodoColumn"), now.endOnTodo) { [weak self] in
        self?.ticket { $0.endOnTodo.toggle() }
      },
      .toggle("done", adminText("triggers.ticket.anyDoneColumn"), now.endOnDone) { [weak self] in
        self?.ticket { $0.endOnDone.toggle() }
      }
    ]
    for column in columns where ["in_progress", "review"].contains(column["category"].text) {
      let on = now.endColumns.contains(column.id)
      items.append(.toggle(
        "end-" + column.id, projectsColumnName(column), on,
        run: now.pickup.contains(column.id) ? nil : { [weak self] in
          self?.ticket { $0.endColumns = Auto.toggled($0.endColumns, column.id, !on) }
        }))
    }
    return items + refused("boardResearch") + refused("follow") + refused("endOn")
  }

  // MARK: Research kept with the board

  private func setResearch(_ values: [String: ChatValue]) {
    guard let research else { return }
    ticket { $0.research = values.reduce(research) { Auto.setting($0, $1.key, $1.value) } }
  }

  private var researchItems: [AutoItem] {
    let review = columns.filter { $0["category"].text == "review" }
    var items: [AutoItem] = [.toggle(
      "research", adminText("triggers.ticket.research.enable"), research != nil,
      detail: adminText("triggers.ticket.research.hint")
    ) { [weak self] in
      guard let self else { return }
      let off = research != nil
      ticket {
        $0.research = off ? .null : .object([
          "coordinatorAgentId": .string(""), "readyTriggerId": .string(""),
          "readyColumnId": .string(review.first?.id ?? ""), "crmRegistryEntryIds": .array([]),
          "crmReadRegistryEntryIds": .array([]), "localOnly": .flag(true), "dossierIndexing": .string("none")
        ])
      }
    }]
    guard let research else { return items }
    let coordinators = registry.agents.filter {
      $0.id != form.agentID && $0["visibility"].text == "team" && !$0["systemManaged"].yes
        && !$0["ownerUserId"].text.isEmpty
    }
    items += [
      .notice("authority", adminText("triggers.ticket.research.authority")),
      .select(
        "coordinator", adminText("triggers.ticket.research.coordinator"), research["coordinatorAgentId"].text,
        choices(coordinators, none: adminText("triggers.ticket.research.chooseAgent"))
      ) { [weak self] id in
        self?.setResearch(["coordinatorAgentId": .string(id), "readyTriggerId": .string("")])
      },
      .select(
        "column", adminText("triggers.ticket.research.reviewColumn"), research["readyColumnId"].text,
        choices(review, none: adminText("triggers.ticket.research.chooseColumn"))
      ) { [weak self] id in
        self?.setResearch(["readyColumnId": .string(id), "readyTriggerId": .string("")])
      },
      .select(
        "rule", adminText("triggers.ticket.research.reviewRule"), research["readyTriggerId"].text,
        choices(
          readyRules(research), none: adminText("triggers.ticket.research.chooseRule"),
          unnamed: adminText("triggers.ticket.research.unnamedRule"))
      ) { [weak self] id in self?.setResearch(["readyTriggerId": .string(id)]) },
      .notice("tools", adminText("triggers.ticket.research.toolsHint"))
    ]
    items += customerTools(research)
    if tools.failure != nil || rules.failure != nil {
      items.append(.notice("research-error", adminText("triggers.ticket.research.loadFailed"), .danger))
    }
    return items + [
      .notice("indexing", adminText("triggers.ticket.research.indexing")),
      .notice("local", adminText("triggers.ticket.research.local"))
    ]
  }

  private func readyRules(_ research: ChatValue) -> [ChatValue] {
    rules.rows(rulesPath).filter { rule in
      rule["type"].text == "ticket_changed" && rule["agentId"] == research["coordinatorAgentId"]
        && rule["config"]["boardId"].text == form.ticket.boardID
        && Auto.strings(rule["config"]["pickup"]["columnIds"]).contains(research["readyColumnId"].text)
    }
  }

  private func customerTools(_ research: ChatValue) -> [AutoItem] {
    let team = tools.value(toolsPath)?["teams"].items.filter { $0["teamId"].text == session.viewer.teamID } ?? []
    let chosen = Auto.strings(research["crmRegistryEntryIds"])
    let reads = Auto.strings(research["crmReadRegistryEntryIds"])
    func list(_ ids: [String]) -> ChatValue { .array(ids.map { .string($0) }) }
    return team.flatMap { $0["groups"].items }.flatMap { $0["tools"].items }.flatMap { tool -> [AutoItem] in
      let id = tool["registryEntryId"].text
      let on = chosen.contains(id)
      let reading = reads.contains(id)
      let usable = tool["enabled"].yes && !tool["stale"].yes
      var items: [AutoItem] = [.toggle(
        "tool-" + id, Auto.filled(tool["description"].text) ?? tool["name"].text, on,
        run: !usable ? nil : { [weak self] in
          self?.setResearch([
            "crmRegistryEntryIds": list(Auto.toggled(chosen, id, !on)),
            "crmReadRegistryEntryIds": list(on ? Auto.toggled(reads, id, false) : reads)
          ])
        })]
      if on {
        items.append(.toggle(
          "read-" + id, adminText("triggers.ticket.research.readbackTool"), reading,
          run: !usable || !tool["readOnly"].yes ? nil : { [weak self] in
            self?.setResearch(["crmReadRegistryEntryIds": list(Auto.toggled(reads, id, !reading))])
          }))
      }
      return items
    }
  }
}
