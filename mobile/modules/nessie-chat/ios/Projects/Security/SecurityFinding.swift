import Foundation
import NessieUI
import SwiftUI

/// One finding in the order somebody fixing it needs: what is wrong, the code that proves it, how it would be
/// used, what it would cost, how to fix it and how to know the fix worked.
struct SecurityFinding: View {
  let finding: ChatValue
  /// The commit the review read, which the evidence was compared with.
  let commit: String
  /// A vulnerability with a date to fix it by, or a weakness in how the code is built.
  let security: Bool
  /// DeepTest does not score a finding yet: a real one's numbers only restate its severity.
  var scored = false

  var body: some View {
    let severity = finding["severity"].text
    let title = finding["title"].text
    let statement = finding["statement"].text
    // The title is often the whole statement, and is not said twice.
    let stop = CharacterSet(charactersIn: ".")
    let repeats = statement.trimmingCharacters(in: stop) == title.trimmingCharacters(in: stop)
    NessiePageHeader(title)
    // Under the title, not beside it: a finding's title is a sentence and needs the whole width.
    HStack(spacing: NessieSpace.s8) {
      NessiePill(deepText("severity." + severity), tone: deepSeverityTone(severity))
      NessiePill(deepText("confidence." + finding["confidence"].text), outlined: true)
    }
    .nessiePageMargin()
    if !repeats { Text(statement).nessieText(.body, .ink).nessiePageMargin() }
    if finding["confidence"].text == "unchecked" {
      let key = finding["ticket"]["key"].text
      NessieNotice(
        key.isEmpty ? deepText("finding.needsYou") : deepText("finding.needsYouTicket", ["key": key]),
        tone: .warning)
        .nessiePageMargin()
    }
    facts(severity)
    prose("finding.found", finding["found"])
    if !finding["evidence"].items.isEmpty {
      NessieSectionHeader(deepText("finding.evidence"))
      Text(deepText("finding.evidenceText")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      ForEach(Array(finding["evidence"].items.enumerated()), id: \.offset) { _, excerpt in
        CodeExcerpt(excerpt: excerpt, commit: commit)
      }
    }
    if !finding["path"].items.isEmpty {
      NessieSection(deepText("finding.path")) {
        ForEach(Array(finding["path"].items.enumerated()), id: \.offset) { index, step in
          NessieListRow(String(index + 1) + ". " + step.text)
        }
      }
    }
    prose("finding.impact", finding["impact"])
    prose("finding.fix", finding["fix"])
    if finding["fixExample"] != .null { CodeExcerpt(excerpt: finding["fixExample"], commit: "") }
    checklist
    secondOpinion
  }

  private func facts(_ severity: String) -> some View {
    let summary = ReviewFinding(finding)
    return NessieSection {
      if !finding["where"].text.isEmpty {
        NessieListRow(deepText("finding.facts.where"), subtitle: finding["where"].text)
      }
      // Only a vulnerability has a time to be fixed in.
      if security {
        NessieListRow(
          deepText("finding.facts.fixBy"),
          subtitle: deepText("finding.facts.fixByValue", [
            "date": deepDate(finding["fixBy"].text), "target": deepText("finding.target." + severity)
          ]))
      }
      NessieListRow(deepText("finding.facts.found"), subtitle: deepDate(finding["foundAt"].text))
      NessieListRow(
        deepText(summary.decision == "ignored" ? "findings.decision" : "finding.facts.ticket"),
        subtitle: reviewDecisionText(summary))
      if !summary.ruleTitle.isEmpty {
        NessieListRow(deepText("finding.facts.rule"), subtitle: summary.ruleTitle)
      }
      if scored { scores }
    }
  }

  private var scores: some View {
    let scoring = finding["scoring"]
    let score = { (key: String) in deepText("finding.outOfFive", ["value": String(scoring[key].count)]) }
    return NessieListRow(
      deepText("finding.facts.scores"),
      subtitle: deepText("finding.facts.scoresValue", [
        "exploitability": score("exploitability"), "exposure": score("exposure"), "impact": score("impact")
      ]))
  }

  @ViewBuilder private func prose(_ title: String, _ paragraphs: ChatValue) -> some View {
    if !paragraphs.items.isEmpty {
      NessieCard {
        NessieCardHeader(deepText(title))
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          ForEach(Array(paragraphs.items.enumerated()), id: \.offset) { _, paragraph in
            // The code names it quotes stay words here: the marks around them are only noise.
            Text(verbatim: paragraph.text.replacingOccurrences(of: "`", with: "")).nessieText(.body, .ink)
          }
        }
      }
      .nessiePageMargin()
    }
  }

  @ViewBuilder private var checklist: some View {
    if !finding["checklist"].items.isEmpty {
      NessieSection(deepText("finding.checklist"), footer: deepText("finding.checklistText")) {
        ForEach(Array(finding["checklist"].items.enumerated()), id: \.offset) { _, item in
          let state = item["passed"] == .null ? "open" : item["passed"].yes ? "passed" : "failed"
          NessieListRow(
            item["text"].text,
            accessory: .pill(
              deepText("finding.check." + state),
              tone: state == "passed" ? .success : state == "failed" ? .danger : .neutral))
        }
      }
    }
  }

  /// Said unless there is none for a finding serious enough to get one.
  @ViewBuilder private var secondOpinion: some View {
    let state = finding["secondOpinion"]["state"].text
    if state == "agreed" || state == "lowered" || !["critical", "high"].contains(finding["severity"].text) {
      opinion
    }
  }

  private var opinion: some View {
    let opinion = finding["secondOpinion"]
    let text: String
    switch opinion["state"].text {
    case "agreed": text = deepText("finding.secondOpinion.agreed") + " " + opinion["text"].text
    case "lowered":
      text = deepText("finding.secondOpinion.lowered", [
        "from": deepText("severity." + opinion["from"].text),
        "to": deepText("severity." + finding["severity"].text)
      ]) + " " + opinion["text"].text
    default: text = deepText("finding.secondOpinion.none")
    }
    return NessieCard {
      NessieCardHeader(deepText("finding.secondOpinion.title"))
      Text(text).nessieText(.body, .ink)
    }
    .nessiePageMargin()
  }
}

/// A few lines of the reviewed code, numbered as in the file, with the lines the finding is about marked.
private struct CodeExcerpt: View {
  let excerpt: ChatValue
  let commit: String

  var body: some View {
    let start = excerpt["startLine"].count
    let lines = excerpt["lines"].items.map(\.text)
    let marked = excerpt["highlight"].items.map(\.count)
    let numbered = lines.enumerated().map { offset, line in
      let number = start + offset
      let inside = marked.count == 2 && number >= marked[0] && number <= marked[1]
      return String(number) + (inside ? " ▸ " : "   ") + line
    }
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(excerpt["path"].text + " · " + deepText("finding.lines", [
        "from": String(start), "to": String(start + max(lines.count - 1, 0))
      ])).nessieText(.caption, .inkMuted)
      NessieCodeBlock(numbered.joined(separator: "\n"), wraps: false)
      if !commit.isEmpty {
        Text(deepText(
          excerpt["verified"].yes ? "finding.evidenceVerified" : "finding.evidenceUnverified", ["commit": commit]))
          .nessieText(.caption, .inkSubtle)
      }
    }
    .nessiePageMargin()
  }
}
