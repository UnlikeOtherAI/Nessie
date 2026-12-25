import SwiftUI

/// The fields of a trigger another service calls (`TriggerWebhook.tsx`, `TriggerSentry.tsx`).
extension AutoTriggerModel {
  private func webhook(typed: Bool = false, _ edit: @escaping (inout AutoWebhookForm) -> Void) {
    change(typed: typed) { edit(&$0.webhook) }
  }

  private var secretField: Binding<String> {
    Binding(get: { self.secret }, set: { self.secret = String($0.prefix(2048)) })
  }

  private func endpoint(_ trigger: String?) -> String {
    var base = session.api.endpoint.absoluteString
    while base.hasSuffix("/") { base.removeLast() }
    return base + "/api/triggers/" + (trigger.map { Auto.segment($0) + "/" } ?? "") + "webhook"
  }

  var webhookItems: [AutoItem] {
    var items: [AutoItem] = []
    if convertsSigned {
      items.append(.secret(
        "replacement", adminText("triggers.visibility.webhookSigningSecret"), secretField,
        detail: adminText("triggers.visibility.webhookSigningSecretHelp"), error: secretError))
      items.append(.button("replace", adminText("common.save"), disabled: saver.state == .saving) { [weak self] in
        self?.replaceSignature()
      })
    }
    if let reconnect {
      items.append(.notice("reconnect", reconnect == "signed"
        ? adminText("triggers.visibility.webhookSignedReconnect")
        : adminText("triggers.visibility.webhookReconnect")))
    }
    if creating, !form.workflow {
      items.append(.select("source", adminText("triggers.sentry.source"), form.webhook.source, [
        ("repository", adminText("triggers.repository.name")), ("untrusted", adminText("triggers.intake.name")),
        ("generic", adminText("triggers.sentry.generic")), ("sentry", adminText("triggers.sentry.name"))
      ]) { [weak self] next in
        self?.formError = nil
        self?.secret = ""
        self?.webhook { $0.source = next }
      })
    }
    switch form.webhook.source {
    case "sentry": return items + sentryItems
    case "repository": return items + [.notice("connect", adminText("triggers.repository.connect"))]
    case "untrusted": return items + intakeItems + endpointItems
    default: return items + endpointItems
    }
  }

  private var endpointItems: [AutoItem] {
    if signed, let trigger {
      return [.code("url", adminText("triggers.facts.endpoint"), endpoint(trigger.id))]
    }
    return [
      .notice("intro", adminText("triggers.fields.webhookIntro")),
      .code("url", adminText("triggers.fields.sharedEndpoint"), endpoint(nil)),
      .row("header", adminText("triggers.fields.authHeader"), detail: "Authorization: Bearer <api-key>"),
      .row("alt", adminText("triggers.fields.alternateHeader"), detail: "X-Nessie-Trigger-Key: <api-key>"),
      .notice("info", adminText("triggers.fields.webhookSummary"))
    ]
  }

  // MARK: Requests from outside

  private var intakeItems: [AutoItem] {
    let now = form.webhook
    func field(
      _ id: String, _ label: String, _ path: WritableKeyPath<AutoWebhookForm, String>, _ limit: Int
    ) -> AutoItem {
      .field(id, label, AutoField(
        value: now[keyPath: path], required: true, disabled: !creating, limit: limit, verbatim: true,
        change: { [weak self] text in self?.webhook(typed: true) { $0[keyPath: path] = text } }))
    }
    var items: [AutoItem] = [
      .notice("scope", adminText("triggers.intake.scope")),
      field("categories", adminText("triggers.intake.categories"), \.categories, 400),
      .toggle("crm", adminText("triggers.intake.create"), now.crm, run: !creating ? nil : { [weak self] in
        self?.webhook { $0.crm.toggle() }
      })
    ]
    guard now.crm else { return items }
    items.append(.notice("automation", adminText("triggers.intake.automation")))
    items.append(field("objectType", adminText("triggers.intake.objectType"), \.objectType, 63))
    items.append(field("titleField", adminText("triggers.intake.titleField"), \.titleField, 63))
    items.append(field("categoryField", adminText("triggers.intake.categoryField"), \.categoryField, 63))
    return items
  }

  // MARK: Sentry

  private func sentry(typed: Bool = false, _ key: String, _ value: ChatValue) {
    webhook(typed: typed) { $0.sentry = Auto.setting($0.sentry, key, value) }
  }

  private func setRoute(typed: Bool = false, _ index: Int, _ key: String, _ value: String) {
    var routes = form.webhook.sentry["routes"].items
    guard routes.indices.contains(index) else { return }
    routes[index] = Auto.setting(routes[index], key, .string(value))
    sentry(typed: typed, "routes", .array(routes))
  }

  private var sentryItems: [AutoItem] {
    let now = form.webhook.sentry
    let mode = now["mode"].text
    var items: [AutoItem] = [.select("mode", adminText("triggers.sentry.mode"), mode, [
      ("new_issues", adminText("triggers.sentry.newIssues")), ("every_event", adminText("triggers.sentry.everyEvent"))
    ]) { [weak self] next in self?.sentry("mode", .string(next)) }]
    items.append(.notice("cost", adminText("triggers.sentry.costHint")))
    if mode == "every_event" { items.append(.notice("business", adminText("triggers.sentry.businessHint"))) }
    items.append(.field("slug", adminText("triggers.sentry.organisation"), AutoField(
      value: now["organizationSlug"].text, verbatim: true,
      change: { [weak self] text in self?.sentry(typed: true, "organizationSlug", .string(text)) })))
    items.append(.select(
      "project", adminText("triggers.sentry.project"), now["projectId"].text,
      choices(registry.projects, none: adminText("triggers.sentry.chooseProject"))
    ) { [weak self] id in
      self?.webhook { $0.sentry = AutoTriggerModel.placed($0.sentry, ["projectId": id, "boardId": ""]) }
    })
    items.append(.select(
      "board", adminText("triggers.sentry.board"), now["boardId"].text,
      choices(
        boardRows.filter { $0["managedSourceId"].text.isEmpty }, none: adminText("triggers.sentry.chooseBoard"))
    ) { [weak self] id in
      self?.webhook { $0.sentry = AutoTriggerModel.placed($0.sentry, ["boardId": id]) }
    })
    items.append(.select(
      "bug", adminText("triggers.sentry.type"), now["bugTypeId"].text,
      choices(typeRows.filter { $0["role"].text == "standard" }, none: adminText("triggers.sentry.chooseType"))
    ) { [weak self] id in self?.sentry("bugTypeId", .string(id)) })
    return items + routeItems(now["routes"].items) + signatureItems
  }

  private func routeItems(_ routes: [ChatValue]) -> [AutoItem] {
    let grouped = typeRows.contains { $0["role"].text == "epic" }
    var items: [AutoItem] = [.heading("routes", adminText("triggers.sentry.routes"))]
    for (index, route) in routes.enumerated() {
      let id = "route-" + String(index)
      items.append(.field(id, adminText("triggers.sentry.projectSlug"), AutoField(
        value: route["projectSlug"].text, verbatim: true,
        change: { [weak self] text in self?.setRoute(typed: true, index, "projectSlug", text) })))
      if grouped {
        items.append(.row(
          id + "-epic", adminText("projects.taskDialog.epic"),
          detail: Auto.filled(route["epicId"].text) ?? adminText("projects.taskDialog.epicNone")
        ) { [weak self] in
          self?.epicText = ""
          self?.epicRoute = index
        })
      }
      items.append(.button(
        id + "-remove", adminText("triggers.sentry.removeRoute"), disabled: routes.count == 1
      ) { [weak self] in
        var left = routes
        left.remove(at: index)
        self?.sentry("routes", .array(left))
      })
    }
    items.append(.button("add-route", adminText("triggers.sentry.addRoute")) { [weak self] in
      self?.sentry("routes", .array(routes + [AutoWebhookForm.route]))
    })
    return items
  }

  private var signatureItems: [AutoItem] {
    var items: [AutoItem] = [.secret(
      "signature", adminText("triggers.sentry.secret"), secretField,
      detail: creating ? adminText("triggers.sentry.secretNeeded") : adminText("triggers.sentry.secretSaved"),
      error: secretError)]
    if let trigger {
      items.append(.button("save-secret", adminText("triggers.sentry.saveSecret"), disabled: work.busy) {
        [weak self] in self?.saveSentrySecret()
      })
      if let error = work.error { items.append(.notice("result", error, .danger)) }
      if let secretResult { items.append(.notice("result", secretResult, .success)) }
      items.append(.code("endpoint", adminText("triggers.sentry.endpoint"), endpoint(trigger.id)))
    } else {
      items.append(.row(
        "endpoint", adminText("triggers.sentry.endpoint"), detail: adminText("triggers.sentry.endpointAfterSave")))
    }
    items.append(.notice("setup", adminText("triggers.sentry.setup")))
    return items
  }

  /// The epic a Sentry project's bugs are filed under, found by its title.
  func epicPicker(_ index: Int, _ current: String) -> [AutoItem] {
    func name(_ task: ChatValue) -> String {
      Auto.filled(task["title"].text) ?? Auto.filled(task["purpose"].text) ?? adminText("projects.task.untitled")
    }
    let choose: (String) -> Void = { [weak self] id in
      self?.setRoute(index, "epicId", id)
      self?.epicRoute = nil
    }
    var items: [AutoItem] = [.field("search", adminText("projects.taskDialog.epic"), AutoField(
      value: epicText, change: { [weak self] text in self?.epicText = text }))]
    if let known = epic.value(epicPath), known.id == current { items.append(.row("current", name(known))) }
    if let pending = epics.state(session, prefix: "epics-") {
      items += pending
    } else {
      let rows = epics.data?.items ?? []
      if rows.isEmpty { items.append(.empty("none", adminText("projects.taskDialog.epicNoneFound"))) }
      items += rows.map { row -> AutoItem in
        let closed = !row["archivedAt"].text.isEmpty || ["failed", "cancelled"].contains(row["status"].text)
        return .row("epic-" + row.id, name(row), run: closed ? nil : { choose(row.id) })
      }
    }
    items.append(.button("clear", adminText("projects.taskDialog.epicNone")) { choose("") })
    items.append(.button("close", adminText("common.close")) { [weak self] in self?.epicRoute = nil })
    return items
  }
}
