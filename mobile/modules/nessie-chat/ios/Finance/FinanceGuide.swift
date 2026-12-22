import NessieUI
import SwiftUI

/// The page selects written instructions only. No record values appear in the guide or its link.
struct FinanceGuide: ViewModifier {
  let route: FinanceRoute
  @State private var visible = false
  @Environment(\.openURL) private var openURL

  func body(content: Content) -> some View {
    let label = financeCopy("common.helpRail.title")
    content.toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        NessieIconButton(.circleHelp, label: label) { visible = true }
      }
    }.nessieSheet(label, isPresented: $visible, size: .large) {
      if let topic = financeGuideTopics[route.guidePage] {
        NessieSection(financeCopy(topic.title)) { NessieNotice(financeCopy(topic.summary)) }
        ForEach(topic.groups, id: \.self) { index in
          let group = financeGuideGroups[index]
          NessieSection(financeCopy(group.title)) {
            ForEach(group.facts.indices, id: \.self) { item in
              let fact = group.facts[item]
              NessieListRow(financeCopy(fact.0), subtitle: financeCopy(fact.1),
                            titleLines: .max, subtitleLines: .max)
            }
          }
        }
      }
      NessieButton(financeCopy("common.helpRail.guide")) {
        if let url = URL(string: "https://nessie.works/docs/clients#team-finance") { openURL(url) }
      }.nessiePageMargin()
    }
  }
}
