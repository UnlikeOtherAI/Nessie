import Foundation

/// Clients section menu row builders matching `mobile/src/core/navigation/menus/clients.ts`.
extension ClientsMenuSource {
  public func draw(data raw: Any?, input: MenuBuildInput) -> MenuColumnModel {
    let data = (raw as? ClientsData) ?? ClientsData()
    var entries: [MenuEntryModel] = []
    entries += topRows(input)
    entries += calendarRows(data, input)
    entries += outboxRows(data, input)
    entries += inboxRows(data, input)
    entries += sendingRows(input)
    entries += contactRows(data, input)
    entries += placeRows(data, input)
    return MenuColumnModel(
      id: "clients", label: input.copy.nav("clients.title"),
      entries: MenuWire.markCurrent(entries, current: shownAs(input.current))
    )
  }

  private func topRows(_ input: MenuBuildInput) -> [MenuEntryModel] {
    var rows: [MenuEntryModel] = []
    if NavSections.sectionAllowed(input.me, section: "finance") {
      rows.append(MenuWire.row(
        id: "finance", title: input.copy.nav("clients.finance"), address: "/finance", icon: "credits"
      ))
    }
    rows.append(MenuWire.row(
      id: "dashboard", title: input.copy.nav("clients.dashboard"), address: "/comms/dashboard", icon: "dashboard"
    ))
    rows.append(MenuWire.row(
      id: "tasks", title: input.copy.nav("clients.tasks"), address: "/comms/tasks", icon: "checklist"
    ))
    return rows
  }

  private func calendarRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    var rows = [
      MenuWire.row(id: "calendar-mine", title: input.copy.nav("clients.calendarMine"), address: "/calendar"),
      MenuWire.row(id: "calendar-team", title: input.copy.nav("clients.calendarTeam"), address: "/calendar?tab=team"),
      MenuWire.row(
        id: "calendar-shifts", title: input.copy.nav("clients.calendarShifts"), address: "/calendar?tab=shifts"
      ),
    ]
    for acc in data.calendars.accounts {
      let enc = ScreenBarRoutes.encodePathSegment(acc.id)
      rows.append(MenuWire.row(
        id: "calendar-account-\(acc.id)", title: acc.name,
        address: "/calendar?tab=team&account=\(enc)&view=week&people=\(input.me.userID)"
      ))
    }
    for cal in data.calendars.kept {
      let title = cal.name.isEmpty ? input.copy.nav("clients.calendarOwn") : cal.name
      let enc = ScreenBarRoutes.encodePathSegment(cal.id)
      rows.append(MenuWire.row(
        id: "calendar-\(cal.id)", title: title, address: "/calendar?tab=team&calendar=\(enc)&view=week"
      ))
    }
    return group("calendars", title: input.copy.nav("clients.calendars"), rows: rows, input: input, startsOpen: false)
  }

  private func outboxRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    func view(_ id: String, icon: String, waits: Bool) -> MenuEntryModel {
      let count = data.outboxCounts[id] ?? 0
      let addr = id == "to_review" ? "/comms/outbox" : "/comms/outbox?view=\(id)"
      return MenuWire.row(
        id: "outbox:\(id)", title: input.copy.nav("clients.outboxViews.\(id)"), address: addr, icon: icon,
        count: waits ? (count, input.copy.navCount("clients.counts.outboxCount", count: count)) : nil
      )
    }
    let unsent = (data.outboxCounts["to_review"] ?? 0) + (data.outboxCounts["scheduled"] ?? 0)
      + (data.outboxCounts["with_agent"] ?? 0)
    var lifeRows: [MenuEntryModel] = []
    if unsent > 0 {
      lifeRows.append(MenuWire.row(
        id: "outbox:unsent", title: input.copy.nav("clients.unsent"), address: "/comms/outbox?unsent=true",
        depth: 1, icon: "clock", count: (unsent, input.copy.navCount("clients.counts.outboxCount", count: unsent))
      ))
    }
    lifeRows += stageRows(id: "outbox:stage", stages: data.outboxStages, countForm: "outboxCount", input: input) {
      "/comms/outbox?lifecycle=\(ScreenBarRoutes.encodePathSegment($0.key))"
    }
    let lifeFold = lifeRows.isEmpty ? [] : group(
      "outbox-lifecycle", title: input.copy.nav("clients.lifecycle"), rows: lifeRows, input: input, kind: "fold"
    )
    let rows = [
      view("to_review", icon: "eye", waits: true), view("scheduled", icon: "clock", waits: true),
      view("with_agent", icon: "bot", waits: true), view("sent", icon: "check", waits: false),
      view("skipped", icon: "x", waits: false),
    ] + lifeFold
    return group("outbox", title: input.copy.nav("clients.outbox"), rows: rows, input: input)
  }

  private func inboxRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    func view(_ id: String, titleKey: String, icon: String, value: Int) -> MenuEntryModel {
      MenuWire.row(
        id: "view:\(id)", title: input.copy.nav("clients.\(titleKey)"), address: "/comms/inbox?view=\(id)",
        icon: icon, count: (value, input.copy.navCount("clients.counts.openCount", count: value))
      )
    }
    var rows: [MenuEntryModel] = [
      view("all", titleKey: "viewAll", icon: "conversations", value: data.counts.all),
      view("mine", titleKey: "viewMine", icon: "person", value: data.counts.mine),
      view("unassigned", titleKey: "viewUnassigned", icon: "unassigned", value: data.counts.unassigned),
    ]
    if data.teams.count > 1 {
      rows.append(MenuWire.heading(id: "teams", title: input.copy.nav("clients.teams")))
      for team in data.teams.sorted(by: { $0.name.localizedStandardCompare($1.name) == .orderedAscending }) {
        let count = data.teamCounts[team.id] ?? 0
        let enc = ScreenBarRoutes.encodePathSegment(team.id)
        rows.append(MenuWire.row(
          id: "team:\(team.id)", title: team.name, address: "/comms/inbox?view=all&team=\(enc)",
          icon: "team", count: (count, input.copy.navCount("clients.counts.openCount", count: count))
        ))
      }
    }
    let accRows = accountRows(data, input)
    if !accRows.isEmpty {
      rows += group(
        "inbox-accounts", title: input.copy.nav("clients.accounts"), rows: accRows, input: input, kind: "fold"
      )
    }
    let lifeRows = stageRows(id: "inbox-stage", stages: data.inboxStages, countForm: "openCount", input: input) {
      "/comms/inbox?view=all&lifecycle=\(ScreenBarRoutes.encodePathSegment($0.key))"
    }
    if !lifeRows.isEmpty {
      rows += group(
        "inbox-lifecycle", title: input.copy.nav("clients.lifecycle"), rows: lifeRows, input: input, kind: "fold"
      )
    }
    let addCmd = MenuCommandModel(
      id: MenuWire.openCommand("/compose/clients-channel"), label: input.copy.nav("clients.addChannel"),
      role: "action", icon: "plus", disabled: false
    )
    return group("inbox", title: input.copy.nav("clients.inbox"), rows: rows, input: input, extraCommands: [addCmd])
  }

  private func accountRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    let onlyYou = [MenuAccessoryModel(icon: "lock", label: input.copy.nav("clients.onlyYou"))]
    let boxPairs = data.accounts.filter { !$0.mailbox.isEmpty }.map { ($0.mailbox, $0) }
    let heldByBox = Dictionary(uniqueKeysWithValues: boxPairs)
    var listed: Set<String> = []
    let orderedBoxes = orderMailboxes(data.mailboxes, savedOrder: input.mailboxOrder)
    let rawBoxRows = orderedBoxes.map { box in
      buildMailboxRow(box, data: data, input: input, onlyYou: onlyYou, heldByBox: heldByBox, listed: &listed)
    }
    let boxRows = addMailboxReorder(rawBoxRows, input: input)
    let otherAccounts: [MenuEntryModel] = data.accounts
      .filter { !listed.contains($0.id) }
      .sorted { $0.label.localizedStandardCompare($1.label) == .orderedAscending }
      .map { acc in
        let attn = data.attention[acc.id] ?? 0
        let enc = ScreenBarRoutes.encodePathSegment(acc.id)
        return MenuWire.row(
          id: "account:\(acc.id)", title: acc.label, address: "/comms/inbox?view=all&endpoint=\(enc)",
          depth: 1, mark: Self.providerMarks[acc.provider] ?? "webChat",
          badge: (attn, input.copy.nav("clients.attentionCount", ["count": String(attn)])),
          accessories: acc.personal ? onlyYou : nil
        )
      }
    let smsRows = data.numbers.map { num in
      let enc = ScreenBarRoutes.encodePathSegment(num.endpointID)
      return MenuWire.row(
        id: "sms:\(num.endpointID)", title: num.address, address: "/comms/accounts/\(enc)",
        depth: 1, mark: "sms", accessories: onlyYou
      )
    }
    return otherAccounts + boxRows + smsRows
  }

  private func buildMailboxRow(
    _ box: Mailbox, data: ClientsData, input: MenuBuildInput,
    onlyYou: [MenuAccessoryModel], heldByBox: [String: Account], listed: inout Set<String>
  ) -> MenuEntryModel {
    let id = "mailbox:\(box.source):\(box.id)"
    let encID = ScreenBarRoutes.encodePathSegment(box.id)
    let settingsPath = box.shared
      ? "/admin/connections/\(encID)"
      : "/settings/\(box.source == "mailbox" ? "accounts" : "google")/\(encID)"
    let settingsAction = MenuActionModel(
      id: MenuWire.openCommand(settingsPath), label: input.copy.nav("clients.mailboxSettings"),
      icon: "settings", disabled: false
    )
    let settingsCmd = MenuCommandModel(
      id: "mailbox-menu:\(box.source):\(box.id)", label: input.copy.nav("clients.mailboxSettings"),
      role: "menu", disabled: false, items: [settingsAction]
    )
    if box.shared, box.source == "mailbox", let acc = heldByBox[box.id] {
      listed.insert(acc.id)
      let attn = data.attention[acc.id] ?? 0
      let encAcc = ScreenBarRoutes.encodePathSegment(acc.id)
      return MenuWire.row(
        id: id, title: acc.label, address: "/comms/inbox?view=all&endpoint=\(encAcc)",
        depth: 1, mark: Self.providerMarks[acc.provider] ?? "webChat",
        badge: (attn, input.copy.nav("clients.attentionCount", ["count": String(attn)])),
        accessories: acc.personal ? onlyYou : nil, extraCommands: [settingsCmd]
      )
    }
    let accs: [MenuAccessoryModel]?
    if let problem = box.problem {
      let key = problem == "reconnect" ? "mailboxReconnect" : (problem == "off" ? "mailboxOff" : "mailboxNoAccess")
      accs = [MenuAccessoryModel(icon: "circleAlert", label: input.copy.nav("clients.\(key)"), warning: true)]
    } else {
      accs = box.shared ? nil : onlyYou
    }
    let encSource = ScreenBarRoutes.encodePathSegment(box.source)
    return MenuWire.row(
      id: id, title: box.label, address: "/mail/\(encSource)/\(encID)",
      depth: 1, mark: mailboxMark(box), accessories: accs, extraCommands: [settingsCmd]
    )
  }

  private func addMailboxReorder(_ rows: [MenuEntryModel], input: MenuBuildInput) -> [MenuEntryModel] {
    guard rows.count >= 2 else { return rows }
    return rows.enumerated().map { idx, row in
      var copyRow = row
      var moves: [MenuMoveModel] = []
      if idx > 0 { moves.append(MenuMoveModel(label: input.copy.nav("clients.moveUp"), target: MenuWire.moveUp)) }
      if idx < rows.count - 1 {
        moves.append(MenuMoveModel(label: input.copy.nav("clients.moveDown"), target: MenuWire.moveDown))
      }
      copyRow.reorder = MenuReorderModel(
        label: input.copy.nav("clients.reorderMailbox", ["label": row.title]),
        position: input.copy.nav("clients.reorderPosition", [
          "label": row.title, "position": String(idx + 1), "total": String(rows.count),
        ]),
        actions: moves
      )
      return copyRow
    }
  }

  private func sendingRows(_ input: MenuBuildInput) -> [MenuEntryModel] {
    let newsletter = group("newsletter", title: input.copy.nav("clients.newsletter"), rows: [
      MenuWire.row(
        id: "newsletter:campaigns", title: input.copy.nav("clients.campaigns"),
        address: "/comms/newsletter", icon: "newsletter"
      ),
      MenuWire.row(
        id: "newsletter:performance", title: input.copy.nav("clients.performance"),
        address: "/comms/newsletter?tab=performance", icon: "trendingUp"
      ),
      MenuWire.row(
        id: "newsletter:forms", title: input.copy.nav("clients.signupForms"),
        address: "/comms/newsletter?tab=forms", icon: "checklist"
      ),
      MenuWire.row(
        id: "newsletter:settings", title: input.copy.nav("clients.settings"),
        address: "/comms/newsletter?tab=settings", icon: "settings"
      ),
    ], input: input)
    let outreach = group("outreach", title: input.copy.nav("clients.outreach"), rows: [
      MenuWire.row(
        id: "outreach:batches", title: input.copy.nav("clients.batches"),
        address: "/comms/outreach", icon: "announcements"
      ),
      MenuWire.row(
        id: "outreach:templates", title: input.copy.nav("clients.templates"),
        address: "/comms/outreach?tab=templates", icon: "list"
      ),
    ], input: input)
    return newsletter + outreach
  }

  private func contactRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    let peopleOpen = input.isExpanded("records", false)
    var peopleRow = MenuWire.row(
      id: "contacts:people", title: input.copy.nav("clients.people"), address: "/comms/customers?view=people",
      icon: "users",
      extraCommands: [MenuCommandModel(
        id: MenuWire.foldCommand("records"),
        label: input.copy.nav(peopleOpen ? "clients.collapsePeople" : "clients.expandPeople"),
        role: "disclosure", disabled: false
      )]
    )
    peopleRow.expanded = peopleOpen
    var rows = [peopleRow]
    if peopleOpen, let people = data.people {
      let encTeam = ScreenBarRoutes.encodePathSegment(people.teamID)
      for stage in people.stages {
        let encStage = ScreenBarRoutes.encodePathSegment(stage.key)
        rows.append(stageRow(
          id: "stage:\(stage.key)", stage: stage,
          address: "/comms/customers?view=people&stage=\(encStage)&team=\(encTeam)",
          countForm: "stageCount", input: input
        ))
      }
    }
    if data.hasCrm && data.contacts.unlinked > 0 {
      let unlinked = data.contacts.unlinked
      rows.append(MenuWire.row(
        id: "contacts:unlinked", title: input.copy.nav("clients.unlinked"), address: "/comms/customers?view=unlinked",
        icon: "link", count: (unlinked, input.copy.navCount("clients.counts.unlinkedCount", count: unlinked))
      ))
    }
    rows.append(MenuWire.row(
      id: "contacts:forms", title: input.copy.nav("clients.contactForms"),
      address: "/comms/contact-forms", icon: "message"
    ))
    rows += contactListRows(data, input)
    if data.contacts.suggestions > 0 {
      let sug = data.contacts.suggestions
      rows.append(MenuWire.row(
        id: "contacts:suggestions", title: input.copy.nav("clients.mergeSuggestions"),
        address: "/comms/customers?view=suggestions", icon: "merge",
        count: (sug, input.copy.navCount("clients.counts.suggestionCount", count: sug))
      ))
    }
    let addMenu = contactsAddMenu(input)
    return group(
      "contacts", title: input.copy.nav("clients.contacts"), rows: rows, input: input, extraCommands: [addMenu]
    )
  }

  private func contactsAddMenu(_ input: MenuBuildInput) -> MenuCommandModel {
    MenuCommandModel(
      id: "contacts-add", label: input.copy.nav("clients.contactsMenu"), role: "menu", icon: "plus", disabled: false,
      items: [
        MenuActionModel(
          id: MenuWire.openCommand("/compose/clients-contacts"),
          label: input.copy.nav("clients.addContacts"), icon: "users", disabled: false
        ),
        MenuActionModel(
          id: MenuWire.openCommand("/compose/clients-list"),
          label: input.copy.nav("clients.newList"), icon: "list", disabled: false
        ),
      ]
    )
  }

  private func contactListRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    guard !data.lists.isEmpty else { return [] }
    var rows = [MenuWire.heading(id: "lists", title: input.copy.nav("clients.lists"))]
    for item in data.lists {
      let enc = ScreenBarRoutes.encodePathSegment(item.id)
      let menuCmd = MenuCommandModel(
        id: "list-menu:\(item.id)", label: input.copy.nav("clients.listMenu", ["name": item.name]),
        role: "menu", disabled: false,
        items: [MenuActionModel(
          id: MenuWire.openCommand("/compose/clients-list?delete=\(enc)"),
          label: input.copy.nav("clients.deleteList"), icon: "trash", danger: true, disabled: false
        )]
      )
      rows.append(MenuWire.row(
        id: "list:\(item.id)", title: item.name, address: "/comms/customers?view=people&list=\(enc)",
        icon: "list", count: (item.count, input.copy.navCount("clients.counts.listCount", count: item.count)),
        extraCommands: [menuCmd]
      ))
    }
    return rows
  }

  private func placeRows(_ data: ClientsData, _ input: MenuBuildInput) -> [MenuEntryModel] {
    var rows = group("businesses", title: input.copy.nav("clients.businesses"), rows: [
      MenuWire.row(
        id: "businesses", title: input.copy.nav("clients.businessesAll"),
        address: "/comms/businesses", icon: "organisation"
      ),
      MenuWire.row(
        id: "locations", title: input.copy.nav("clients.locations"),
        address: "/comms/locations", icon: "organisation"
      ),
    ], input: input)
    if !data.mailboxes.isEmpty {
      rows += group("mailboxes", title: input.copy.nav("clients.mailboxes"), rows: [
        MenuWire.row(
          id: "mailboxes:all", title: input.copy.nav("clients.mailboxesAll"),
          address: "/mail", icon: "mailboxes"
        ),
      ], input: input)
    }
    return rows
  }

  private func group(
    _ id: String, title: String, rows: [MenuEntryModel], input: MenuBuildInput,
    startsOpen: Bool = true, kind: String = "group", extraCommands: [MenuCommandModel] = []
  ) -> [MenuEntryModel] {
    MenuWire.fold(
      id: id, title: title, rows: rows, expanded: input.isExpanded(id, startsOpen),
      expandLabel: input.copy.nav("clients.expand", ["name": title]),
      collapseLabel: input.copy.nav("clients.collapse", ["name": title]),
      kind: kind, extraCommands: extraCommands
    )
  }

  private func stageRows(
    id: String, stages: [Stage], countForm: String, input: MenuBuildInput, address: (Stage) -> String
  ) -> [MenuEntryModel] {
    stages.filter { $0.count > 0 }.map {
      stageRow(id: "\(id):\($0.key)", stage: $0, address: address($0), countForm: countForm, input: input)
    }
  }

  private func stageRow(
    id: String, stage: Stage, address: String, countForm: String, input: MenuBuildInput
  ) -> MenuEntryModel {
    let title = (Self.shippedStages[stage.key] == stage.label)
      ? input.copy.nav("clients.stages.\(stage.key)") : stage.label
    let face = stage.mark.flatMap { Self.stageFaces[$0] }
    let icon = stage.icon.flatMap { Self.stageMarks[$0] } ?? "lifecycleStage"
    let tone = stage.key == "client" ? "success"
      : (["rejected", "cancelled"].contains(stage.key) ? "danger" : "neutral")
    return MenuWire.row(
      id: id, title: title, address: address, depth: 1, icon: icon,
      count: (stage.count, input.copy.navCount("clients.counts.\(countForm)", count: stage.count)),
      face: face, tone: tone, color: stage.color
    )
  }

  private func mailboxMark(_ box: Mailbox) -> String {
    if box.source == "gmail" { return "gmail" }
    let lower = box.address.lowercased()
    if lower.hasSuffix("@gmail.com") || lower.hasSuffix("@googlemail.com") { return "gmail" }
    if lower.contains("@outlook.") || lower.contains("@hotmail.") || lower.contains("@live.") { return "outlook" }
    if lower.contains("@yahoo.") { return "yahooMail" }
    if lower.hasSuffix("@icloud.com") || lower.hasSuffix("@me.com") { return "icloud" }
    return "envelope"
  }

  private func orderMailboxes(_ boxes: [Mailbox], savedOrder: [String]) -> [Mailbox] {
    let orderIndex = Dictionary(uniqueKeysWithValues: savedOrder.enumerated().map { ($1, $0) })
    return boxes.sorted { lhs, rhs in
      let li = orderIndex["mailbox:\(lhs.source):\(lhs.id)"] ?? Int.max
      let ri = orderIndex["mailbox:\(rhs.source):\(rhs.id)"] ?? Int.max
      if li != ri { return li < ri }
      return lhs.label.localizedStandardCompare(rhs.label) == .orderedAscending
    }
  }

  private func shownAs(_ address: String?) -> String? {
    guard let address else { return nil }
    let path = ScreenBarRoutes.normalizePathname(address)
    var items = ScreenBarRoutes.queryItems(ScreenBarRoutes.queryOf(address))
    if path == "/comms/customers" || path == "/comms/inbox" || path.hasPrefix("/comms/conversations") {
      if !items.contains(where: { $0.name == "view" }) {
        items.insert(URLQueryItem(name: "view", value: path == "/comms/customers" ? "people" : "all"), at: 0)
      }
    }
    let shown = path.hasPrefix("/comms/conversations/") ? "/comms/inbox" : path
    return ScreenBarRoutes.withQuery(shown, items)
  }
}
