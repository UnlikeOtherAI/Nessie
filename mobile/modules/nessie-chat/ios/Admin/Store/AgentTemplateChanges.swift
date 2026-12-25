import Foundation

/// One changed thing between what teams are offered and the working copy.
struct TemplateChange: Identifiable {
  enum Kind {
    case added(String)
    case removed(String)
    case setting(field: String, before: String, after: String)
    case text(which: String, name: String, before: String, after: String)
  }

  let id: Int
  let agent: String
  let kind: Kind
}

private let templateAgentFields = [
  "name", "role", "level", "thinking", "settings", "toolCategories", "tools", "apps", "needs", "skill",
  "pageSkills", "skillPolicy", "portraitBackground"
]

/// A value as one line, as the changes list reads it.
private func templateValue(_ value: ChatValue) -> String {
  switch value {
  case .null: return ""
  case .string(let text): return text
  case .flag(let flag): return flag ? "true" : "false"
  case .number(let number):
    return number == number.rounded() ? String(Int(number)) : String(number)
  case .array(let items): return items.map(templateValue).joined(separator: ", ")
  case .object:
    let data = try? JSONSerialization.data(withJSONObject: value.foundation, options: [.sortedKeys])
    return data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
  }
}

private func templateChecklist(_ checklist: ChatValue) -> String {
  let steps = checklist["steps"].items.map { $0["title"].text + "\n" + $0["instructions"].text }
  return StoreText.trimmed(([checklist["description"].text] + steps).joined(separator: "\n\n"))
}

/// Everything that differs, texts last so the short changes are read first.
func templateChanges(live: ChatValue, draft: ChatValue) -> [TemplateChange] {
  var found: [(agent: String, kind: TemplateChange.Kind)] = []
  var texts: [(agent: String, kind: TemplateChange.Kind)] = []
  let drafted = draft["agents"].items
  if live == .null {
    return drafted.enumerated().map {
      TemplateChange(id: $0.offset, agent: "", kind: .added($0.element["name"].text))
    }
  }
  func setting(_ agent: String, _ field: String, _ before: String, _ after: String) {
    if before != after { found.append((agent, .setting(field: field, before: before, after: after))) }
  }
  for field in ["summary", "purpose", "interface", "offeredTo", "minimumAge", "setupSteps"] {
    setting("", field, templateValue(live[field]), templateValue(draft[field]))
  }
  for which in ["install", "afterImport"] where live[which].text != draft[which].text {
    texts.append(("", .text(which: which, name: "", before: live[which].text, after: draft[which].text)))
  }
  setting(
    "", "lead", TemplatePackage.name(live, live["lead"].text), TemplatePackage.name(draft, draft["lead"].text))
  let offered = live["agents"].items
  for agent in drafted {
    let name = agent["name"].text
    guard let before = offered.first(where: { $0.id == agent.id }) else {
      found.append(("", .added(name)))
      continue
    }
    for field in templateAgentFields {
      setting(name, field, templateValue(before[field]), templateValue(agent[field]))
    }
    setting(
      name, "documents", before["documents"].items.map { $0["title"].text }.joined(separator: ", "),
      agent["documents"].items.map { $0["title"].text }.joined(separator: ", "))
    setting(
      name, "checklists", before["checklists"].items.map { $0["name"].text }.joined(separator: ", "),
      agent["checklists"].items.map { $0["name"].text }.joined(separator: ", "))
    for document in agent["documents"].items {
      let earlier = before["documents"].items.first { $0["path"].text == document["path"].text }
      if let earlier, earlier["body"].text != document["body"].text {
        texts.append((name, .text(
          which: "document", name: document["title"].text, before: earlier["body"].text,
          after: document["body"].text)))
      }
    }
    for checklist in agent["checklists"].items {
      let earlier = before["checklists"].items.first { $0["name"].text == checklist["name"].text }
      if let earlier, templateChecklist(earlier) != templateChecklist(checklist) {
        texts.append((name, .text(
          which: "checklist", name: checklist["name"].text, before: templateChecklist(earlier),
          after: templateChecklist(checklist))))
      }
    }
    for which in ["instructions", "personality"] where before[which].text != agent[which].text {
      texts.append((name, .text(which: which, name: "", before: before[which].text, after: agent[which].text)))
    }
  }
  for agent in offered where !drafted.contains(where: { $0.id == agent.id }) {
    found.append(("", .removed(agent["name"].text)))
  }
  func links(_ package: ChatValue) -> String {
    package["team"].items
      .map { $0["from"].text + " > " + $0["to"].text + ": " + $0["purpose"].text }
      .sorted()
      .joined(separator: "\n")
  }
  setting("", "team", links(live), links(draft))
  return (found + texts).enumerated().map {
    TemplateChange(id: $0.offset, agent: $0.element.agent, kind: $0.element.kind)
  }
}

/// A line diff by longest common subsequence; very large texts show whole, removed then added.
func templateLineDiff(_ before: String, _ after: String) -> [AdminDiffLine] {
  func lines(_ text: String) -> [String] {
    text.replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n")
      .components(separatedBy: "\n")
  }
  let left = lines(before)
  let right = lines(after)
  if left.count * right.count > 4_000_000 {
    return left.map { AdminDiffLine(kind: .removed, text: $0) }
      + right.map { AdminDiffLine(kind: .added, text: $0) }
  }
  let width = right.count + 1
  var lengths = [UInt32](repeating: 0, count: (left.count + 1) * width)
  for i in stride(from: left.count - 1, through: 0, by: -1) {
    for j in stride(from: right.count - 1, through: 0, by: -1) {
      lengths[i * width + j] = left[i] == right[j]
        ? lengths[(i + 1) * width + j + 1] + 1
        : max(lengths[(i + 1) * width + j], lengths[i * width + j + 1])
    }
  }
  var result: [AdminDiffLine] = []
  var i = 0
  var j = 0
  while i < left.count && j < right.count {
    if left[i] == right[j] {
      result.append(AdminDiffLine(kind: .same, text: left[i]))
      i += 1
      j += 1
    } else if lengths[(i + 1) * width + j] >= lengths[i * width + j + 1] {
      result.append(AdminDiffLine(kind: .removed, text: left[i]))
      i += 1
    } else {
      result.append(AdminDiffLine(kind: .added, text: right[j]))
      j += 1
    }
  }
  while i < left.count {
    result.append(AdminDiffLine(kind: .removed, text: left[i]))
    i += 1
  }
  while j < right.count {
    result.append(AdminDiffLine(kind: .added, text: right[j]))
    j += 1
  }
  return result
}

/// What a checked path is about: which agent, which part, and the document or checklist named.
struct TemplateCheckedPart {
  let kind: String
  var agent = ""
  var name = ""
}

func templateCheckedPart(_ path: String, _ package: ChatValue) -> TemplateCheckedPart? {
  if path == "INSTALL.md" { return TemplateCheckedPart(kind: "install") }
  if path == "IMPORT.md" { return TemplateCheckedPart(kind: "afterImport") }
  if path == "team" || path.hasPrefix("team/") { return TemplateCheckedPart(kind: "team") }
  let parts = path.split(separator: "/", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
  guard parts.count == 3, parts[0] == "agents", !parts[1].isEmpty else { return nil }
  let agent = parts[1]
  let rest = parts[2]
  switch rest {
  case "AGENTS.md": return TemplateCheckedPart(kind: "instructions", agent: agent)
  case "personality.md": return TemplateCheckedPart(kind: "personality", agent: agent)
  case "settings": return TemplateCheckedPart(kind: "settings", agent: agent)
  default: break
  }
  if rest.hasPrefix("texts-"), Int(rest.dropFirst("texts-".count)) != nil {
    return TemplateCheckedPart(kind: "texts", agent: agent)
  }
  if rest.hasPrefix("documents/") {
    let file = String(rest.dropFirst("documents/".count))
    let member = package["agents"].items.first { $0.id == agent }
    let title = member?["documents"].items.first { $0["path"].text == file }?["title"].text
    return TemplateCheckedPart(kind: "document", agent: agent, name: title ?? file)
  }
  guard rest.hasPrefix("checklists/") else { return nil }
  var file = String(rest.dropFirst("checklists/".count))
  if file.hasSuffix(".md") { file.removeLast(3) }
  return TemplateCheckedPart(kind: "checklist", agent: agent, name: file)
}

/// The paths a finding can be opened from: the texts a person can edit or read.
func templateCheckedTextPaths(_ package: ChatValue) -> Set<String> {
  var paths: Set<String> = []
  if !package["install"].text.isEmpty { paths.insert("INSTALL.md") }
  if !package["afterImport"].text.isEmpty { paths.insert("IMPORT.md") }
  for agent in package["agents"].items {
    let base = "agents/" + agent.id + "/"
    paths.insert(base + "AGENTS.md")
    paths.insert(base + "personality.md")
    for document in agent["documents"].items {
      paths.insert(base + "documents/" + document["path"].text)
    }
  }
  return paths
}
