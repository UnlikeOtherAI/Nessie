import NessieUI
import SwiftUI

/// A text of single words, each in one style: enough of a document for the formatting buttons to work on.
struct FormattingSpecimen: View {
  private struct Word: Equatable {
    var text: Character
    var bold = false
    var italic = false
    var strike = false
  }

  @State private var letters = FormattingSpecimen.example
  @State private var selection = NSRange(location: 4, length: 9)

  private static let example: [Word] = Array("The final version goes to Ana").enumerated().map { index, letter in
    Word(text: letter, bold: (4..<9).contains(index), italic: (26..<29).contains(index))
  }

  private var chosen: Range<Int> {
    let start = min(selection.location, letters.count)
    return start..<min(max(start, NSMaxRange(selection)), letters.count)
  }

  private var runs: [NessieRichRun] {
    letters.map { NessieRichRun(String($0.text), bold: $0.bold, italic: $0.italic, strike: $0.strike) }
  }

  private func item(_ label: String, _ icon: NessieIconName, _ mark: WritableKeyPath<Word, Bool>) -> NessieFormatItem {
    let isOn = !chosen.isEmpty && letters[chosen].allSatisfy { $0[keyPath: mark] }
    return NessieFormatItem(label, icon: icon, isActive: isOn) {
      for index in chosen { letters[index][keyPath: mark] = !isOn }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      NessieFormatBar([
        item("Bold", .bold, \.bold), item("Italic", .italic, \.italic), item("Strikethrough", .strikethrough, \.strike),
        NessieFormatItem("Heading 2", title: "H2", action: noop)
      ])
      NessieStyledTextArea("Start writing…", runs: runs, selection: $selection) { range, text in
        let start = min(range.location, letters.count), end = min(NSMaxRange(range), letters.count)
        let like = start > 0 ? letters[start - 1] : Word(text: " ")
        let typed = text.map { Word(text: $0, bold: like.bold, italic: like.italic, strike: like.strike) }
        letters.replaceSubrange(start..<end, with: typed)
        selection = NSRange(location: start + typed.count, length: 0)
      }
    }
  }
}

struct TextDiffSpecimen: View {
  var body: some View {
    NessieTextDiff(
      [
        NessieTextChange(.same, NessieRichRun("Launch plan\n", bold: true)),
        NessieTextChange(.same, NessieRichRun("The final version goes to Ana on ")),
        NessieTextChange(.removed, NessieRichRun("Monday")), NessieTextChange(.added, NessieRichRun("Tuesday")),
        NessieTextChange(.same, NessieRichRun(", with the ")),
        NessieTextChange(.formatting, NessieRichRun("signed", italic: true)),
        NessieTextChange(.same, NessieRichRun(" contract.\n")),
        NessieTextChange(.added, NessieRichRun("Tomas books the room."))
      ],
      names: NessieTextDiffNames(removed: "Removed", added: "Added", formatting: "Formatting changed"))
  }
}

struct AnnotatedTextSpecimen: View {
  var body: some View {
    NessieAnnotatedText(
      [
        NessieRichRun("The rollout starts on Monday. Ana signs the contract, as "),
        NessieRichRun("the plan", target: URL(string: "https://example.com")), NessieRichRun(" says.")
      ],
      marks: [
        NessieTextMark(id: "open", range: NSRange(location: 12, length: 16), label: "View note"),
        NessieTextMark(id: "done", range: NSRange(location: 34, length: 18), label: "View note", isQuiet: true)
      ],
      selectionAction: NessieSelectionAction("Add note") { _ in }, onOpen: { _ in })
  }
}
