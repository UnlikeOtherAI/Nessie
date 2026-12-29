import Foundation

/// A classifier step: one typed question whose answer picks the path (`workflow-classifier.ts`, `classifier.ts`).
/// It reads a setting somebody is still typing, so it reads structure and never validity.
enum AutoClassifier {
  static let kinds = ["choice", "yes_no", "score"]
  private static let label = 64
  private static let description = 1000

  struct Outcome {
    let id: String
    let name: String
    /// It ends its path: the card draws no connector for it.
    let stops: Bool
  }

  /// A change to a step's settings. A nil value takes the setting away.
  typealias Patch = [String: ChatValue?]

  static func kind(_ config: ChatValue) -> String {
    kinds.contains(config["kind"].text) ? config["kind"].text : "choice"
  }

  private static func named(_ list: ChatValue) -> [(String, String)] {
    list.items.compactMap { entry in
      guard !entry.id.isEmpty else { return nil }
      return (entry.id, Auto.filled(entry["label"].text.trimmingCharacters(in: .whitespacesAndNewlines)) ?? entry.id)
    }
  }

  /// Every outcome in the order the card lists them, under the name it is shown by.
  static func outcomes(_ config: ChatValue) -> [Outcome] {
    let stops = Auto.strings(config["stopOutcomes"])
    let found: [(String, String)]
    switch config["kind"].text {
    case "yes_no":
      found = [("yes", adminText("workflows.classify.yes")), ("no", adminText("workflows.classify.no"))]
    case "score": found = named(config["bands"])
    case "choice":
      let sure = (Auto.number(config["minimumConfidence"]) ?? 0) <= 0
      found = named(config["options"]) + (sure ? [] : [("unsure", adminText("workflows.classify.unsure"))])
    default: found = []
    }
    return found.map { Outcome(id: $0.0, name: $0.1, stops: stops.contains($0.0)) }
  }

  static func ports(_ config: ChatValue) -> [Outcome] { outcomes(config).filter { !$0.stops } }

  // MARK: Starting points

  private static func numbered(_ key: String, _ index: Int) -> String {
    key == "band" ? adminText("workflows.classify.presetBand", ["index": String(index)])
      : adminText("workflows.classify.presetOption", ["index": String(index)])
  }

  private static func nextName(_ rows: [ChatValue], _ key: String) -> String {
    let names = Set(rows.map { $0["label"].text.trimmingCharacters(in: .whitespacesAndNewlines) })
    var index = rows.count + 1
    var name = numbered(key, index)
    while index <= rows.count + names.count, names.contains(name.trimmingCharacters(in: .whitespacesAndNewlines)) {
      index += 1
      name = numbered(key, index)
    }
    return name
  }

  private static func band(_ from: Int, _ id: String, _ name: String) -> ChatValue {
    .object(["from": .number(Double(from)), "id": .string(id), "label": .string(name)])
  }

  static func preset(_ kind: String) -> ChatValue {
    var fields: [String: ChatValue] = ["kind": .string(kind)]
    switch kind {
    case "yes_no": fields["stopOutcomes"] = .array([.string("no")])
    case "score":
      fields["bands"] = .array([
        band(0, "band-1", adminText("workflows.classify.presetBandLow")),
        band(50, "band-2", adminText("workflows.classify.presetBandHigh"))
      ])
      fields["levels"] = .array([
        .string(adminText("workflows.classify.presetLevelLow")),
        .string(adminText("workflows.classify.presetLevelHigh"))
      ])
    default:
      fields["options"] = .array([1, 2].map { index in
        .object(["id": .string("option-" + String(index)), "label": .string(numbered("option", index))])
      })
    }
    return .object(fields)
  }

  private static func switched(_ kind: String) -> Patch {
    var patch: Patch = [:]
    for key in [
      "bands", "levels", "minimumConfidence", "noMeans", "options", "stopOutcomes", "threshold", "yesMeans"
    ] { patch.updateValue(nil, forKey: key) }
    for (key, value) in Auto.fields(preset(kind)) { patch.updateValue(value, forKey: key) }
    return patch
  }

  /// The first id not taken: an outcome keeps its id through renames.
  private static func next(_ taken: [String], _ prefix: String) -> String {
    var index = 1
    while taken.contains(prefix + "-" + String(index)) { index += 1 }
    return prefix + "-" + String(index)
  }

  private static func stopping(_ config: ChatValue, _ id: String, _ stops: Bool) -> ChatValue? {
    let list = Auto.strings(config["stopOutcomes"]).filter { $0 != id } + (stops ? [id] : [])
    return list.isEmpty ? nil : .array(list.map { .string($0) })
  }

  // MARK: What would be refused

  static func problems(_ config: ChatValue) -> [String] {
    func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    let kind = Self.kind(config)
    var problems: [String] = []
    if trimmed(config["instructions"].text).isEmpty { problems.append("instructions") }
    let bands = config["bands"].items
    let named = kind == "choice" ? config["options"].items : kind == "score" ? bands : []
    let labels = named.map { trimmed($0["label"].text) }
    if labels.contains("") { problems.append("outcomeNames") }
    let filled = labels.filter { !$0.isEmpty }
    if kind == "choice", Set(filled).count != filled.count { problems.append("duplicateNames") }
    if kind == "score" {
      if config["levels"].items.contains(where: { trimmed($0.text).isEmpty }) { problems.append("levels") }
      let starts = bands.map { whole($0["from"], 0) }
      let ascends = starts.first.map { $0 == 0 } ?? true
      if !ascends || zip(starts, starts.dropFirst()).contains(where: { $0 >= $1 }) { problems.append("bandOrder") }
    }
    if ports(config).isEmpty, !outcomes(config).isEmpty { problems.append("pathOut") }
    return problems
  }

  static func problem(_ name: String) -> String {
    Auto.word(Auto.adminKey("workflows.classify.problem." + name), or: name)
  }

  private static func whole(_ value: ChatValue, _ fallback: Int) -> Int {
    Auto.number(value).map { Int($0.rounded()) } ?? fallback
  }

  // MARK: Its settings

  /// `projected`: a step of a version 2 workflow, which names what it reads elsewhere.
  static func items(
    _ config: ChatValue, projected: Bool = false, patch: @escaping (Patch) -> Void
  ) -> [AutoItem] {
    let kind = Self.kind(config)
    var items: [AutoItem] = [
      .field("instructions", adminText("workflows.classify.question"), AutoField(
        value: config["instructions"].text, area: true,
        placeholder: adminText("workflows.classify.questionPlaceholder"),
        change: { patch(["instructions": .string($0)]) })),
      .select("answer-type", adminText("workflows.classify.answerType"), kind, kinds.map { ($0, kindWord($0)) }) {
        if $0 != kind { patch(switched($0)) }
      },
      .notice("kind-help", Auto.word(Auto.adminKey("workflows.classify.kindHelp." + kind), or: kind))
    ]
    if !projected {
      items.append(.field("source", adminText("workflows.classify.source"), AutoField(
        value: config["source"].text, detail: adminText("workflows.classify.sourceHelp"), verbatim: true,
        change: { patch(["source": .string($0)]) })))
    }
    switch kind {
    case "yes_no": items += yesNo(config, patch)
    case "score": items += score(config, patch)
    default: items += choice(config, patch)
    }
    let all = outcomes(config)
    let open = all.filter { !$0.stops }.count
    items.append(.row(
      "paths", Auto.adminCount("workflows.classify.pathsSummary", open),
      detail: open < all.count ? Auto.adminCount("workflows.classify.stopsSummary", all.count - open) : nil))
    items += problems(config).map { .notice("problem-" + $0, problem($0), .warning) }
    return items
  }

  static func kindWord(_ kind: String) -> String {
    Auto.word(Auto.adminKey("workflows.classify.kind." + kind), or: kind)
  }

  private static func percent(
    _ id: String, _ label: String, _ value: Int, _ range: ClosedRange<Int>, _ change: @escaping (Int) -> Void
  ) -> AutoItem {
    .select(id, label, String(value), range.map { (String($0), String($0) + "%") }) { change(Int($0) ?? value) }
  }

  /// What follows an outcome: a path of its own, or nothing.
  private static func then(
    _ config: ChatValue, _ id: String, _ name: String, _ patch: @escaping (Patch) -> Void
  ) -> AutoItem {
    let stops = Auto.strings(config["stopOutcomes"]).contains(id)
    return .select(
      "then-" + id, adminText("workflows.classify.thenFor", ["outcome": name]), stops ? "stop" : "continue", [
        ("continue", adminText("workflows.classify.thenContinue")), ("stop", adminText("workflows.classify.thenStop"))
      ]) { patch(["stopOutcomes": stopping(config, id, $0 == "stop")]) }
  }

  private static func edited(_ list: [ChatValue], _ index: Int, _ key: String, _ value: ChatValue) -> ChatValue {
    .array(list.enumerated().map { $0.offset == index ? Auto.setting($0.element, key, value) : $0.element })
  }

  private static func without(_ list: [ChatValue], _ index: Int) -> [ChatValue] {
    list.enumerated().filter { $0.offset != index }.map(\.element)
  }

  private static func choice(_ config: ChatValue, _ patch: @escaping (Patch) -> Void) -> [AutoItem] {
    let options = config["options"].items
    var items: [AutoItem] = []
    for (index, option) in options.enumerated() {
      let id = option.id
      let name = Auto.filled(option["label"].text) ?? String(index + 1)
      items.append(.field(
        "option-" + id, adminText("workflows.classify.outcomeName", ["index": String(index + 1)]), AutoField(
          value: option["label"].text, limit: label,
          change: { patch(["options": edited(options, index, "label", .string($0))]) })))
      items.append(.field(
        "when-" + id, adminText("workflows.classify.outcomeWhen", ["outcome": name]), AutoField(
          value: option["description"].text, placeholder: adminText("workflows.classify.outcomeWhenPlaceholder"),
          limit: description, change: { patch(["options": edited(options, index, "description", .string($0))]) })))
      items.append(then(config, id, name, patch))
      items.append(.button(
        "delete-" + id, adminText("workflows.classify.removeOutcome", ["outcome": name]), danger: true,
        disabled: options.count <= 2
      ) {
        patch(["options": .array(without(options, index)), "stopOutcomes": stopping(config, id, false)])
      })
    }
    items.append(.button("add-choice", adminText("workflows.classify.addOutcome"), disabled: options.count >= 16) {
      let fresh = ChatValue.object([
        "description": .string(""), "id": .string(next(options.map(\.id), "option")),
        "label": .string(nextName(options, "option"))
      ])
      patch(["options": .array(options + [fresh])])
    })
    let sure = whole(config["minimumConfidence"], 0)
    items.append(percent("confidence", adminText("workflows.classify.minimumConfidence"), sure, 0...100) { value in
      var change: Patch = ["minimumConfidence": .number(Double(value))]
      if value == 0 { change.updateValue(stopping(config, "unsure", false), forKey: "stopOutcomes") }
      patch(change)
    })
    items.append(.notice("confidence-help", adminText("workflows.classify.minimumConfidenceHelp")))
    if sure > 0 { items.append(then(config, "unsure", adminText("workflows.classify.unsure"), patch)) }
    return items
  }

  private static func yesNo(_ config: ChatValue, _ patch: @escaping (Patch) -> Void) -> [AutoItem] {
    [
      percent(
        "threshold", adminText("workflows.classify.threshold"), whole(config["threshold"], 50), 1...99
      ) { patch(["threshold": .number(Double($0))]) },
      .notice("threshold-help", adminText("workflows.classify.thresholdHelp")),
      .field("yesMeans", adminText("workflows.classify.yesMeans"), AutoField(
        value: config["yesMeans"].text, placeholder: adminText("workflows.classify.yesMeansPlaceholder"),
        limit: description, change: { patch(["yesMeans": .string($0)]) })),
      .field("noMeans", adminText("workflows.classify.noMeans"), AutoField(
        value: config["noMeans"].text, placeholder: adminText("workflows.classify.noMeansPlaceholder"),
        limit: description, change: { patch(["noMeans": .string($0)]) })),
      then(config, "yes", adminText("workflows.classify.yes"), patch),
      then(config, "no", adminText("workflows.classify.no"), patch)
    ]
  }

  private static func score(_ config: ChatValue, _ patch: @escaping (Patch) -> Void) -> [AutoItem] {
    let levels = config["levels"].items
    var items: [AutoItem] = [.notice("levels", adminText("workflows.classify.levelsHelp"))]
    for (index, level) in levels.enumerated() {
      let number = ["index": String(index + 1)]
      items.append(.field(
        "level-" + String(levels.count) + "-" + String(index), adminText("workflows.classify.levelName", number),
        AutoField(value: level.text, change: { text in
          patch(["levels": .array(levels.enumerated().map { $0.offset == index ? .string(text) : $0.element })])
        })))
      items.append(.button(
        "delete-level-" + String(index), adminText("workflows.classify.removeLevel", number), danger: true,
        disabled: levels.count <= 2) { patch(["levels": .array(without(levels, index))]) })
    }
    items.append(.button("add-level", adminText("workflows.classify.addLevel"), disabled: levels.count >= 10) {
      patch(["levels": .array(levels + [.string("")])])
    })
    items.append(.notice("bands", adminText("workflows.classify.bandsHelp")))
    return items + bands(config, patch)
  }

  /// Split the last range with room for a new integer start. Existing paths keep their boundaries.
  static func bandInsertion(_ starts: [Int]) -> (at: Int, from: Int) {
    var end = 100
    for index in starts.indices.reversed() {
      let start = starts[index]
      if end - start > 1 { return (index + 1, (start + end + 1) / 2) }
      end = start
    }
    return (0, 0)
  }

  private static func bands(_ config: ChatValue, _ patch: @escaping (Patch) -> Void) -> [AutoItem] {
    let bands = config["bands"].items
    var items: [AutoItem] = []
    for (index, band) in bands.enumerated() {
      let id = band.id
      let from = whole(band["from"], 0)
      let name = Auto.filled(band["label"].text) ?? String(index + 1)
      items.append(.field(
        "band-" + id, adminText("workflows.classify.bandName", ["index": String(index + 1)]), AutoField(
          value: band["label"].text, limit: label,
          change: { patch(["bands": edited(bands, index, "label", .string($0))]) })))
      if index > 0 {
        items.append(percent(
          "from-" + id, adminText("workflows.classify.bandFromFor", ["outcome": name]), from, 0...99
        ) { patch(["bands": edited(bands, index, "from", .number(Double($0)))]) })
      }
      let until = index + 1 < bands.count ? whole(bands[index + 1]["from"], 0) : 100
      items.append(.row(
        "until-" + id, adminText("workflows.classify.bandFrom") + " " + String(from),
        detail: adminText("workflows.classify.bandUpTo", ["value": String(until)])))
      items.append(then(config, id, name, patch))
      items.append(.button(
        "delete-" + id, adminText("workflows.classify.removeOutcome", ["outcome": name]), danger: true,
        disabled: bands.count <= 1
      ) {
        // The scale starts at 0, whichever range is first.
        let rest = without(bands, index).enumerated().map {
          $0.offset == 0 ? Auto.setting($0.element, "from", .number(0)) : $0.element
        }
        patch(["bands": .array(rest), "stopOutcomes": stopping(config, id, false)])
      })
    }
    items.append(.button("add-band", adminText("workflows.classify.addBand"), disabled: bands.count >= 8) {
      let slot = bandInsertion(bands.map { whole($0["from"], 0) })
      let fresh = band(slot.from, next(bands.map(\.id), "band"), nextName(bands, "band"))
      var updated = bands
      updated.insert(fresh, at: slot.at)
      patch(["bands": .array(updated)])
    })
    return items
  }
}
