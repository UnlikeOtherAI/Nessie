import NessieUI
import SwiftUI

/// Which of the three tracks run, and what Decepticon is given when it is one of them.
struct ReviewTrackPicker: View {
  @Binding var scope: ReviewScope

  var body: some View {
    NessieSection(deepText("tracks.pickerTitle"), footer: deepText("tracks.pickerHelp")) {
      ForEach(reviewTrackKinds, id: \.self) { track in
        NessieChoiceRow(
          reviewTrackName(track), detail: deepText("tracks." + track + ".description"), kind: .multiple,
          isSelected: scope.tracks.contains(track)
        ) {
          if scope.tracks.remove(track) == nil { scope.tracks.insert(track) }
        }
      }
    }
    if scope.tracks.isEmpty {
      Text(deepText("tracks.atLeastOne")).nessieText(.footnote, .dangerText).nessiePageMargin()
    }
    if scope.tracks.contains("decepticon") {
      NessieSectionHeader(deepText("tracks.decepticon.configTitle"))
      Text(deepText("tracks.decepticon.configHelp")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      field("target", "https://staging.example.com", $scope.target)
      field("workspace", "/workspaces/engagement", $scope.workspace)
      field("instruction", deepText("tracks.decepticon.instructionPlaceholder"), $scope.instruction)
      field("approveRoe", "", $scope.approvedRules)
    }
  }

  private func field(_ key: String, _ placeholder: String, _ text: Binding<String>) -> some View {
    NessieFormField(deepText("tracks.decepticon." + key)) {
      NessieTextField(placeholder, text: text)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    .nessiePageMargin()
  }
}

/// Whether a review reads all of the code or only what changed since a commit or branch.
struct ReviewScopePicker: View {
  @Binding var scope: ReviewScope

  var body: some View {
    NessieSection(deepText("tracks.scopeMode")) {
      NessieChoiceRow(deepText("tracks.scopeFull"), isSelected: !scope.partial) { scope.partial = false }
      NessieChoiceRow(deepText("tracks.scopePartial"), isSelected: scope.partial) { scope.partial = true }
    }
    if scope.partial {
      NessieFormField(deepText("tracks.changedSince"), isRequired: true) {
        NessieTextField(deepText("tracks.changedSince"), text: $scope.changedSince)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
    }
  }
}
