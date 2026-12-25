import Foundation

/// Which models do a step's work, and what they must agree on (`WorkflowModels.ts`).
struct AutoPlanScenarios {
  let plan: ChatValue
  /// Earlier steps whose model family this one can be kept away from.
  let upstream: [ChatValue]
  let save: (ChatValue) -> Void

  private static let efforts = ["inherit", "minimal", "low", "medium", "high", "xhigh", "max"]

  private static func word(_ name: String) -> String { AutoPlanStarters.kindWord(name) }

  private var scenarios: [ChatValue] { plan["scenarios"].items }

  private func write(_ scenarios: [ChatValue]) { save(Auto.setting(plan, "scenarios", .array(scenarios))) }

  private func edit(_ index: Int, _ key: String, _ value: ChatValue) {
    var next = scenarios
    guard next.indices.contains(index) else { return }
    next[index] = Auto.setting(next[index], key, value)
    write(next)
  }

  private func guardRail(_ key: String, _ value: ChatValue) {
    save(Auto.setting(plan, "guardRails", Auto.setting(plan["guardRails"], key, value)))
  }

  var items: [AutoItem] {
    let title = adminText("workflows.v2.scenarios")
    if plan == .null {
      return [.button("create-models", title) { save(AutoPlanStarters.scenarios()) }]
    }
    var items: [AutoItem] = [.heading("models", title)]
    for (index, scenario) in scenarios.enumerated() { items += lines(scenario, index) }
    items.append(.button("add-scenario", "+ " + adminText("workflows.v2.scenario")) {
      let fresh = AutoPlanStarters.value([
        "id": UUID().uuidString.lowercased(), "name": adminText("workflows.v2.scenario"), "match": "",
        "participants": [AutoPlanStarters.participant("inherit")]
      ] as [String: Any])
      // The last one stays last: it is what happens when no other matches.
      var next = scenarios
      next.insert(fresh, at: max(0, next.count - 1))
      write(next)
    })
    return items + policy
  }

  private func lines(_ scenario: ChatValue, _ index: Int) -> [AutoItem] {
    let prefix = "scenario-" + scenario.id
    let name = scenario["name"].text
    var items: [AutoItem] = [
      .field(prefix, String(index + 1) + " · " + adminText("workflows.stepName"), AutoField(
        value: name, change: { edit(index, "name", .string($0)) }))
    ]
    if !scenario["isDefault"].yes {
      items.append(.field(prefix + "-match", adminText("workflows.editorV2.jmes"), AutoField(
        value: scenario["match"].text, verbatim: true, change: { edit(index, "match", .string($0)) })))
      items.append(.button(prefix + "-up", "↑ " + adminText("workflows.v2.priority"), disabled: index == 0) {
        var next = scenarios
        next.swapAt(index, index - 1)
        write(next)
      })
      items.append(.button(prefix + "-remove", Self.word("remove") + " · " + name, danger: true) {
        var next = scenarios
        next.remove(at: index)
        write(next)
      })
    }
    let participants = scenario["participants"].items
    for (place, participant) in participants.enumerated() {
      items += lines(participant, prefix + "-" + String(place), last: participants.count == 1) { change in
        var next = participants
        if let change { next[place] = change } else { next.remove(at: place) }
        edit(index, "participants", .array(next))
      }
    }
    items.append(.button(prefix + "-add", "+ " + adminText("workflows.v2.model")) {
      edit(index, "participants", .array(participants + [AutoPlanStarters.value(AutoPlanStarters.participant(""))]))
    })
    return items
  }

  /// One participant: its model, and those to try when that one cannot answer. Nil takes it away.
  private func lines(
    _ participant: ChatValue, _ id: String, last: Bool, change: @escaping (ChatValue?) -> Void
  ) -> [AutoItem] {
    let fallbacks = participant["fallbacks"].items
    let model = adminText("workflows.v2.model")
    let fallback = adminText("workflows.v2.fallback")
    var items = lines(participant, id + "-0", model) { change($0) }
    for (index, entry) in fallbacks.enumerated() {
      let key = id + "-" + String(index + 1)
      items += lines(entry, key, fallback) { next in
        change(Auto.setting(participant, "fallbacks", .array(fallbacks.enumerated().map {
          $0.offset == index ? next : $0.element
        })))
      }
      items.append(.button(key + "-remove", Self.word("remove") + " · " + fallback, danger: true) {
        var next = fallbacks
        next.remove(at: index)
        change(Auto.setting(participant, "fallbacks", .array(next)))
      })
    }
    items.append(.button(id + "-fallback", "+ " + fallback) {
      let fresh = ChatValue.object(["model": .string(""), "effort": .string("inherit")])
      change(Auto.setting(participant, "fallbacks", .array(fallbacks + [fresh])))
    })
    if !last {
      items.append(.button(id + "-remove", Self.word("remove") + " · " + model, danger: true) { change(nil) })
    }
    return items
  }

  private func lines(
    _ entry: ChatValue, _ id: String, _ label: String, change: @escaping (ChatValue) -> Void
  ) -> [AutoItem] {
    [
      .field(id, label, AutoField(
        value: entry["model"].text, verbatim: true, change: { change(Auto.setting(entry, "model", .string($0))) })),
      .select(
        id + "-effort", adminText("workflows.v2.effort"), entry["effort"].text,
        Self.efforts.map { ($0, Self.word($0)) }
      ) { change(Auto.setting(entry, "effort", .string($0))) }
    ]
  }

  private var policy: [AutoItem] {
    let rails = plan["guardRails"]
    let distinct = rails["requireDistinctModels"].yes
    let family = adminText("workflows.v2.family")
    let away = Auto.strings(rails["crossFamilyAgainstStepIds"])
    var items: [AutoItem] = [
      AutoPlanInspector.number("model-quorum", adminText("workflows.v2.quorum"), plan["quorum"]) {
        save(Auto.setting(plan, "quorum", $0 ?? .number(0)))
      },
      AutoPlanInspector.number("model-min", adminText("workflows.v2.minimum"), rails["minParticipants"]) {
        guardRail("minParticipants", $0 ?? .number(0))
      },
      .toggle("model-distinct", adminText("workflows.v2.distinct"), distinct) {
        guardRail("requireDistinctModels", .flag(!distinct))
      }
    ]
    for step in upstream {
      let on = away.contains(step.id)
      items.append(.toggle("family-" + step.id, step["title"].text, on, detail: family) {
        let next = Auto.toggled(away, step.id, !on).map { ChatValue.string($0) }
        guardRail("crossFamilyAgainstStepIds", .array(next))
      })
    }
    items.append(.select("model-policy", family, rails["mode"].text, [
      ("warn", adminText("workflows.v2.warn")), ("block", adminText("workflows.v2.block"))
    ]) { guardRail("mode", .string($0)) })
    return items
  }
}
