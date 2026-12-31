import ActivityKit
import SwiftUI
import WidgetKit

@main
struct NessieLiveProgressWidgets: WidgetBundle {
  var body: some Widget {
    LiveProgressWidget()
    // Nessie Family shows its own things and has no team to read.
    #if !NESSIE_FAMILY
    HomeWidget()
    #endif
  }
}

/// A piece of an agent's work on the Lock Screen and in the Dynamic Island (docs/standards/live-progress.md). iOS
/// draws it from the last state the server sent, whether or not the app runs.
struct LiveProgressWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: NessieLiveProgressAttributes.self) { context in
      LiveProgressCard(progress: LiveProgress(context.attributes, context.state))
    } dynamicIsland: { context in
      island(LiveProgress(context.attributes, context.state))
    }
  }

  private func island(_ progress: LiveProgress) -> DynamicIsland {
    DynamicIsland {
      DynamicIslandExpandedRegion(.leading) { OnIsland(isOpen: true) { LiveProgressStanding(progress: progress) } }
      DynamicIslandExpandedRegion(.trailing) { OnIsland(isOpen: true) { LiveProgressCount(progress: progress) } }
      DynamicIslandExpandedRegion(.bottom) {
        OnIsland(isOpen: true) { LiveProgressWork(progress: progress, namesAgent: true) }
      }
    } compactLeading: {
      OnIsland { LiveProgressMark(progress: progress) }
    } compactTrailing: {
      OnIsland {
        if progress.count == nil { LiveProgressRing(progress: progress) } else { LiveProgressCount(progress: progress) }
      }
    } minimal: {
      OnIsland { LiveProgressRing(progress: progress) }
    }
    .widgetURL(progress.address)
  }
}

/// The Dynamic Island is black in either appearance. Open, its round corners cut what stands at its edges.
private struct OnIsland<Content: View>: View {
  var isOpen = false
  @ViewBuilder let content: Content

  var body: some View {
    content
      .padding(.horizontal, isOpen ? NessieSpace.s8 : NessieSpace.s0)
      .environment(\.nessiePalette, NessieTheme.dark.content)
  }
}
