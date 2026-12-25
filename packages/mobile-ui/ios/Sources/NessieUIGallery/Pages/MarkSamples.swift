import NessieUI
import SwiftUI

struct BrandMarkSample: View {
  var body: some View {
    Flow {
      ForEach(NessieMarkName.allCases, id: \.self) { name in NessieBrandMark(name, size: .xl, label: name.rawValue) }
      NessieAvatar(name: "Priya Novak", mark: .whatsapp)
    }
  }
}

struct StageMarkSample: View {
  private let stages = [
    NessieStage(face: .smile, color: "#88929e"), NessieStage(face: .meh, color: "#54a9ed"),
    NessieStage(face: .smilePlus, color: "#eb9742"), NessieStage(face: .laugh, color: "#54b87a"),
    NessieStage(face: .frown, color: "#d57578"), NessieStage(face: .annoyed, color: "#a48acc"),
    NessieStage(icon: .trophy, tone: .success), NessieStage(icon: .handshake, tone: .info), NessieStage()
  ]

  var body: some View {
    Flow {
      ForEach(stages.indices, id: \.self) { index in NessieStageMark(stages[index], size: .lg) }
    }
    Flow {
      NessiePill("Client", stage: stages[3])
      NessiePill("Trial", stage: stages[6])
    }
    Flow {
      ForEach(NessiePersonTone.allCases, id: \.self) { person in NessieDot(person: person, label: person.rawValue) }
    }
  }
}
