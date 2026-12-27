import NessieUI

/// The words a review's tracks, states and groups go by.
func reviewTrackName(_ track: String) -> String {
  deepText("tracks." + track + ".label")
}

func reviewTrackTone(_ track: String) -> NessieTone {
  switch track {
  case "decepticon": return .danger
  case "architecture": return .success
  default: return .info
  }
}

/// A paused review keeps its engine state, so the flag decides what it is called.
func reviewStatePill(_ state: String, paused: Bool) -> (text: String, tone: NessieTone) {
  if paused { return (deepText("reviewState.paused"), .warning) }
  return (deepText("reviewState." + (state.isEmpty ? "none" : state)), deepReviewTone(state))
}

/// How sure DeepTest is. "Needs your review" says it by itself; the other two are said of something.
func reviewConfidence(_ confidence: String) -> String {
  let word = deepText("confidence." + confidence)
  return confidence == "unchecked" ? word : deepText("findings.confidenceValue", ["confidence": word])
}

/// What a group is called: its folder, its rule or its severity, with the track where several found things.
func reviewGroupName(_ group: ReviewGroup, withTracks: Bool) -> String {
  let name: String
  switch group.by {
  case .area: name = group.sample.area.isEmpty ? deepText("triage.noArea") : group.sample.area
  case .review: name = deepText("triage.by.review")
  case .rule: name = group.sample.ruleTitle.isEmpty ? deepText("triage.noRule") : group.sample.ruleTitle
  case .severity, .flat: name = deepText("severity." + group.sample.severity)
  }
  guard withTracks, !group.sample.track.isEmpty else { return name }
  return deepText("triage.trackGroup", ["track": reviewTrackName(group.sample.track), "group": name])
}

/// The epic an import makes for a group, as the board will name it.
func reviewEpicTitle(_ group: ReviewGroup) -> String {
  let track = group.sample.track.isEmpty ? deepText("title") : reviewTrackName(group.sample.track)
  let title = group.by == .review
    ? deepText("import.reviewEpic", ["track": track])
    : reviewGroupName(group, withTracks: true)
  return String(title.prefix(200))
}

/// What was decided about a finding: its ticket and where the fix stands, that it was put aside, or nothing yet.
func reviewDecisionText(_ finding: ReviewFinding) -> String {
  if !finding.ticketKey.isEmpty {
    return projectsDetails(finding.ticketKey, deepText("ticket." + finding.ticketProgress))
  }
  guard finding.decision == "ignored" else { return deepText("findings.ticketPending") }
  let date = deepDate(finding.ignoredAt)
  return finding.ignoredBy.isEmpty
    ? deepText("findings.ignoredOn", ["date": date])
    : deepText("findings.ignoredBy", ["name": finding.ignoredBy, "date": date])
}
