import SwiftUI
import WidgetKit

/// The Lock Screen, the banner of an iPhone without a Dynamic Island, and StandBy.
struct LiveProgressCard: View {
  @Environment(\.colorScheme) private var colorScheme
  let progress: LiveProgress

  var body: some View {
    let palette = NessieTheme.builtIn(colorScheme).content
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      HStack(spacing: NessieSpace.s8) {
        LiveProgressAgent(progress: progress)
        Spacer(minLength: NessieSpace.s0)
        LiveProgressCount(progress: progress)
      }
      LiveProgressWork(progress: progress)
    }
    .padding(NessieSpace.s16)
    .environment(\.nessiePalette, palette)
    .activityBackgroundTint(palette.surface)
    .activitySystemActionForegroundColor(palette.ink)
    .widgetURL(progress.address)
  }
}

/// Who works on it, and how that stands.
struct LiveProgressAgent: View {
  let progress: LiveProgress

  var body: some View {
    HStack(spacing: NessieSpace.s6) {
      LiveProgressMark(progress: progress)
      Text(verbatim: "\(progress.agentName) · \(progress.stateWord)").nessieText(.caption, .inkMuted).lineLimit(1)
    }
    .accessibilityElement(children: .combine)
  }
}

struct LiveProgressMark: View {
  let progress: LiveProgress

  var body: some View {
    NessieIcon(progress.state.icon, size: .sm, role: progress.state.role, label: progress.stateWord)
  }
}

/// How it stands, in the narrow place beside the camera: the agent's name would not fit there.
struct LiveProgressStanding: View {
  let progress: LiveProgress

  var body: some View {
    HStack(spacing: NessieSpace.s6) {
      LiveProgressMark(progress: progress)
      Text(verbatim: progress.stateWord).nessieText(.caption, .inkMuted).lineLimit(1)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(progress.stateWord)
  }
}

/// The parts that are done: `3/7`.
struct LiveProgressCount: View {
  let progress: LiveProgress

  var body: some View {
    if let count = progress.count {
      Text(verbatim: count).nessieText(.label, .ink).monospacedDigit()
        .accessibilityLabel(progress.countWords ?? count)
    }
  }
}

/// How full it is where there is no room for a bar.
struct LiveProgressRing: View {
  @Environment(\.nessiePalette) private var palette
  let progress: LiveProgress

  var body: some View {
    ProgressView(value: progress.fraction)
      .progressViewStyle(.circular)
      .tint(progress.state.tone.fill(palette))
      .frame(width: NessieSize.iconMd, height: NessieSize.iconMd)
      .accessibilityLabel(progress.headline)
  }
}

/// The work itself: what it is, where it is now, how far, and when that last changed.
struct LiveProgressWork: View {
  let progress: LiveProgress
  /// Where nothing above it says whose work it is.
  var namesAgent = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      Text(verbatim: progress.headline).nessieText(.bodyStrong, .ink).lineLimit(2)
      if let detail = progress.detail {
        Text(verbatim: detail).nessieText(.caption, .inkMuted).lineLimit(1)
      }
      NessieProgressBar(value: progress.fraction, label: progress.headline, tone: progress.state.tone)
      lastChange.nessieText(.caption, .inkSubtle).lineLimit(1)
    }
  }

  /// Work that stalls shows as a time that grows, with nothing sent for it.
  private var lastChange: Text {
    let when = Text(progress.changedAt, style: progress.state.isOver ? .time : .relative).monospacedDigit()
    let since = Text("\(Text(progress.state.isOver ? "ended" : "changed")) \(when)")
    return namesAgent ? Text("\(Text(verbatim: progress.agentName)) · \(since)") : since
  }
}
