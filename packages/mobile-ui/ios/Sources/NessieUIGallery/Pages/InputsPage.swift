import NessieUI
import SwiftUI

let richTextExampleLabels = NessieRichTextLabels(
  command: { command in
    switch command {
    case .bold: "Bold"
    case .italic: "Italic"
    case .heading2: "Heading 2"
    case .heading3: "Heading 3"
    case .bulletList: "Bullet list"
    case .numberedList: "Numbered list"
    case .quote: "Quote"
    case .inlineCode: "Inline code"
    case .codeBlock: "Code block"
    case .link: "Link"
    }
  },
  linkURL: "Link URL", save: "Save", format: "Formatting", attach: "Attach")

struct InputsPage: View {
  @StateObject private var letter = NessieRichTextState()
  @State private var recipient = "ana@example.com"
  @State private var name = "Quarterly review"
  @State private var email = "ana@"
  @State private var secret = "hunter2"
  @State private var empty = ""
  @State private var notes = "Customer asked for the invoice to be split across two cost centres."
  @State private var message = "## Follow-up\nThanks for the **review**.\n- Send the final invoice"
  @State private var query = "invoice"
  @State private var priority: String? = "normal"
  @State private var owner: String?
  @State private var view = "list"
  @State private var tab = "open"
  @State private var seats = 3
  @State private var colour = "#2563eb"
  @State private var due = Date(timeIntervalSince1970: 1_797_000_000)

  private let files = [NessieMenuItem("Document", icon: .file, action: noop)]
  private let priorities = [
    NessieOption("low", "Low"), NessieOption("normal", "Normal"), NessieOption("high", "High")
  ]

  var body: some View {
    Specimen("NessieColorPicker", "Swatches, any colour by channel or hex, and contrast.") {
      NessieColorPicker(
        "Accent", value: colour,
        swatches: [
          NessieSwatch("#2563eb", name: "Blue"), NessieSwatch("#54b87a", name: "Green"),
          NessieSwatch("#d57578", name: "Red")
        ],
        checks: [NessieContrastCheck("White text on it", against: "#ffffff")],
        onChange: { colour = $0 })
    }
    Specimen("NessieFormField", "Label above, help or error below. Wraps any input.") {
      NessieFormField("Title", isRequired: true, help: "Shown in the list and in notifications.") {
        NessieTextField("Add a title", text: $name)
      }
      NessieFormField("Email", error: "Enter a full email address.") {
        NessieTextField("name@company.com", text: $email, icon: .mail, hasError: true)
      }
    }
    Specimen("NessieTextField") {
      NessieTextField("Placeholder", text: $empty)
      NessieTextField("Search people", text: $empty, icon: .search)
      NessieTextField("API key", text: $secret, icon: .key, isSecure: true)
      NessieTextField("Disabled", text: $name).disabled(true)
    }
    Specimen("NessieTextArea", "Grows from its minimum to its maximum, then scrolls.") {
      NessieTextArea("Add a note", text: $notes)
    }
    Specimen("NessieStyledTextArea", "Words in their own styles, with a NessieFormatBar for the ones selected.") {
      FormattingSpecimen()
    }
    Specimen("NessieTextDiff", "Removed and added words carry a sign and a line, not only a colour.") {
      TextDiffSpecimen()
    }
    Specimen("NessieAnnotatedText", "A tap opens a marked passage. Selected words offer an action.") {
      AnnotatedTextSpecimen()
    }
    Specimen("NessieInlineField", "A line of a letter's heading, edited in place, with no box.", bleeds: true) {
      VStack(spacing: NessieSpace.s0) {
        NessieInlineField("To", text: $recipient)
        NessieInlineField("From") { Text(verbatim: "robin@example.com").nessieText(.body, .ink) }
      }
    }
    Specimen("NessieRichTextEditor", "As tall as what is written. A field formats itself.") {
      NessieRichTextEditor("Message", text: $message, labels: richTextExampleLabels)
    }
    Specimen("NessieRichTextEditor · page", "The body of a letter. The screen shows a NessieRichTextBar for it.") {
      NessieRichTextEditor("Message", text: $message, labels: richTextExampleLabels, style: .page, state: letter)
    }
    Specimen("NessieRichTextBar", "Above the keyboard while a page is edited: formatting and files.", bleeds: true) {
      NessieRichTextBar(letter, labels: richTextExampleLabels, attachments: files)
      NessieRichTextBar(letter, labels: richTextExampleLabels, attachments: files, showsCommands: true)
    }
    Specimen("NessieSearchField", "Filters the list under it as you type.") {
      NessieSearchField(text: $query, placeholder: "Search tickets")
      NessieSearchField(text: $empty, placeholder: "Search tickets")
    }
    Specimen("NessieSelect", "A short, fixed list. A long or searchable one: NessieSelectSheet.") {
      NessieSelect("Priority", selection: $priority, options: priorities)
      NessieSelect("Choose an owner", selection: $owner, options: [NessieOption("ana", "Ana Novak")])
      NessieSelect("Choose an owner", selection: $owner, options: [], hasError: true)
    }
    Specimen("NessieSegmentedControl", "Two to four views of the same thing.") {
      NessieSegmentedControl(
        "View", selection: $view,
        options: [NessieOption("list", "List"), NessieOption("board", "Board"), NessieOption("calendar", "Calendar")])
    }
    Specimen("NessieTabStrip", "More than four views, long titles, or counts.", bleeds: true) {
      NessieTabStrip(
        selection: $tab,
        tabs: [
          NessieTab("open", "Open", count: 12), NessieTab("waiting", "Waiting", count: 4),
          NessieTab("closed", "Closed"), NessieTab("activity", "Activity"), NessieTab("files", "Files")
        ])
    }
    Specimen("NessieStepper") {
      NessieStepper("Seats", value: $seats, in: 1...20)
    }
    Specimen("NessieDateField") {
      NessieDateField("Due", selection: $due)
      NessieDateField("Starts", selection: $due, mode: .dateTime)
    }
  }
}
