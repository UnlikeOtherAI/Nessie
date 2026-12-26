import NessieUI
import SwiftUI

/// One block of an agent card, drawn from the closed block vocabulary
/// (`text`, `fields`, `chips`, `details`, `image`, `link`, `diagram`, `input`, `choice`, `secret`, `portrait`).
struct NativeCardBlockView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let model: NativeAgentCardModel
  /// The agent that asked, named where a field says who never sees what is typed.
  let agent: String
  let field: ChatValue
  @Binding var form: NativeCardForm
  let issues: [String: String]
  let disabled: Bool
  /// A single choice on a card whose only field it is answers the card at once, with the new answer.
  let answerQuickly: (NativeCardForm) -> Void
  /// Where a link into Nessie opens.
  let navigate: (String) -> Void

  private static let dayFormat: DateFormatter = {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter
  }()

  private var key: String { field["key"].text }
  private var label: String { field["label"].text }
  private var open: Bool { model.isOpen }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      content
      if let issue = issues[key] {
        Text(issue == "required" ? L("Required") : L("Check this field."))
          .font(.caption).foregroundStyle(palette.danger)
      }
    }
  }

  @ViewBuilder private var content: some View {
    switch field["type"].text {
    case "text": ChatMarkdown(text: field["markdown"].text)
    case "fields":
      VStack(alignment: .leading, spacing: 2) {
        ForEach(Array(field["items"].items.enumerated()), id: \.offset) { _, item in
          LabeledContent(item.label, value: item["value"].text)
        }
      }
    case "chips":
      VStack(alignment: .leading, spacing: 2) {
        if !label.isEmpty { Text(label).bold() }
        Text(field["items"].items.map(\.text).joined(separator: " · "))
      }
    case "details":
      DisclosureGroup(field["summary"].text) {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(Array(field["blocks"].items.enumerated()), id: \.offset) { _, nested in
            NativeCardBlockView(
              api: api, model: model, agent: agent, field: nested, form: $form, issues: issues,
              disabled: disabled, answerQuickly: answerQuickly, navigate: navigate)
          }
        }
      }
    case "image": image
    case "link":
      if let url = NativeCardLinks.external(field["href"].text) {
        Link(label, destination: url)
      } else if let path = NativeCardLinks.appPath(field["href"].text) {
        ChatCardLink(title: label) { navigate(path) }
      } else {
        Text(label)
      }
    case "diagram": diagram
    case "secret": secret
    case "choice": choice
    case "input": input
    case "portrait": NativePortraitPicker(model: model, field: field, form: $form, disabled: disabled)
    default: EmptyView()
    }
  }

  private var image: some View {
    VStack(alignment: .leading) {
      ChatFile(
        api: api,
        file: .object(["id": field["attachmentId"], "filename": field["alt"], "hasThumbnail": .flag(true)]))
      if !field["caption"].text.isEmpty { Text(field["caption"].text).font(.caption) }
    }
  }

  private var diagram: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(L("Proposed operating plan")).font(.subheadline.weight(.semibold))
      Text(L("A proposal, not a live connection. Arrows name delegation, data flow or activation; "
        + "readiness shows what still needs checking or setup."))
        .font(.caption).foregroundStyle(palette.textMuted)
      NativeCardDiagram.plan(field)
    }
  }

  /// Where a typed secret goes, and that the agent never sees it: the same lines the web card shows.
  private var secretHelp: String {
    let destination = field["destinationLabel"].text
    if field["delivery"].text == "page" {
      return String(
        format: L("Goes straight into the password field on %1$@. %2$@ never sees it and it is not kept in this chat."),
        destination, agent)
    }
    if !field["help"].text.isEmpty { return field["help"].text }
    return String(
      format: L("Stored securely in %1$@. %2$@ never sees it and it is not kept in this chat."), destination, agent)
  }

  private var secret: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Image(systemName: "lock.fill").font(.caption)
        Text(label).bold()
        // A page delivery names the site before anything is typed for it.
        if field["delivery"].text == "page" {
          Text(field["destinationLabel"].text).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      if open {
        NessieTextField(
          label, text: Binding(get: { form.secrets[key] ?? "" }, set: { form.secrets[key] = $0 }), isSecure: true
        )
          .secretOnScreen(form.secrets[key]?.isEmpty == false)
          .disabled(disabled)
          .autocorrectionDisabled().textInputAutocapitalization(.never)
        Text(secretHelp).font(.caption).foregroundStyle(palette.textMuted).fixedSize(horizontal: false, vertical: true)
      } else {
        Text(model.card["resolution"]["secrets"][key].text == "provided" ? L("Provided") : L("Not provided"))
          .font(.caption).foregroundStyle(.secondary)
      }
    }
  }

  private var choice: some View {
    let picked = model.chosen(field, form)
    let multiple = field["mode"].text == "multiple"
    return VStack(alignment: .leading, spacing: 6) {
      Text(label).bold()
      ForEach(Array(field["options"].items.enumerated()), id: \.offset) { _, option in
        let value = option["value"].text
        let selected = picked.contains(value)
        if !open {
          if selected { Label(option.label, systemImage: "checkmark.circle.fill") }
        } else {
          // What choosing it means is part of the question, so it is read before the answer is given.
          NessieChoiceRow(
            option.label, detail: option["description"].text, kind: multiple ? .multiple : .single,
            isSelected: selected
          ) {
            let next = model.choose(field, option: value, form)
            form = next
            if !multiple { answerQuickly(next) }
          }
          .disabled(disabled)
        }
      }
      ownAnswer
    }
  }

  @ViewBuilder private var ownAnswer: some View {
    let words = model.ownAnswer(field, form)
    if !open {
      if !words.isEmpty { Text(words) }
    } else if field["allowOwnAnswer"] != .flag(false) {
      NessieTextField(
        L("Your own answer"),
        text: Binding(get: { words }, set: { form = model.typed(field, text: String($0.prefix(500)), form) })
      ).disabled(disabled)
      if model.quickAction != nil, field["mode"].text == "single",
        !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Button(L("Send")) { answerQuickly(form) }.disabled(disabled)
      }
    }
  }

  @ViewBuilder private var input: some View {
    let kind = field["input"].text
    let current = model.value(field, form)
    let binding = Binding<String>(
      get: { current.text }, set: { form.values[key] = .string($0) })
    if kind == "checkbox" {
      Toggle(label, isOn: Binding(get: { current.yes }, set: { form.values[key] = .flag($0) }))
        .disabled(disabled || !open)
    } else if kind == "select" {
      Picker(label, selection: binding) {
        Text(L("Select")).tag("")
        ForEach(Array(field["options"].items.enumerated()), id: \.offset) { _, option in
          Text(option.label).tag(option["value"].text)
        }
      }.disabled(disabled || !open)
    } else if kind == "date" {
      DatePicker(
        label,
        selection: Binding(
          get: { Self.dayFormat.date(from: current.text) ?? Date() },
          set: { form.values[key] = .string(Self.dayFormat.string(from: $0)) }),
        displayedComponents: .date
      ).disabled(disabled || !open)
    } else {
      NessieFormField(label) {
        Group {
          if kind == "textarea" {
            NessieTextArea(field["placeholder"].text, text: binding)
          } else {
            NessieTextField(field["placeholder"].text, text: binding)
              .keyboardType(kind == "number" ? .decimalPad : .default)
          }
        }.disabled(disabled || !open)
      }
    }
  }
}

/// The portrait offer: a style, then what that style asks for. Nothing is generated until the action is pressed.
struct NativePortraitPicker: View {
  let model: NativeAgentCardModel
  let field: ChatValue
  @Binding var form: NativeCardForm
  let disabled: Bool

  private static let genders = ["woman", "man", "nonBinary"]
  private static let hair = [
    "black", "darkBrown", "lightBrown", "blond", "auburn", "red", "grey", "white", "noHair", "other"
  ]
  private static let skin = ["veryLight", "light", "lightMedium", "medium", "mediumDark", "dark", "deep"]

  private var style: String { form.values["portraitStyle"]?.text ?? "" }

  /// The pictures the web shows beside each style (admin/public/portrait-styles).
  private static let samples = [
    "photo": ["photo"], "illustrated": ["illustrated"], "character": ["nessie", "robot"], "abstract": ["abstract"]
  ]

  @ViewBuilder private func sample(_ name: String) -> some View {
    if let path = nativeStrings.path(forResource: "portrait-" + name, ofType: "webp"),
      let picture = UIImage(contentsOfFile: path) {
      Image(uiImage: picture).resizable().scaledToFill().frame(width: 44, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 6)).accessibilityHidden(true)
    }
  }

  private static let optionLabels = [
    "photo": "Real person",
    "illustrated": "Illustrated person",
    "character": "Character",
    "abstract": "Abstract",
    "house": "House style",
    "woman": "Woman",
    "man": "Man",
    "nonBinary": "Non-binary",
    "black": "Black",
    "darkBrown": "Dark brown",
    "lightBrown": "Light brown",
    "blond": "Blond",
    "auburn": "Auburn",
    "red": "Red",
    "grey": "Grey",
    "white": "White",
    "noHair": "No hair",
    "other": "Another colour",
    "veryLight": "Very light",
    "light": "Light",
    "lightMedium": "Light-medium",
    "medium": "Medium",
    "mediumDark": "Medium-dark",
    "dark": "Dark",
    "deep": "Deep"
  ]

  private static func name(_ key: String) -> String {
    optionLabels[key].map { L($0) } ?? key
  }

  var body: some View {
    if model.isOpen {
      VStack(alignment: .leading, spacing: 10) {
        if field["locked"].yes { Text(L("Your organisation or team sets this portrait style.")).font(.caption) }
        Text(L("Choose a style")).bold()
        ForEach(field["styles"].items.map(\.text), id: \.self) { option in
          Button {
            form.values["portraitStyle"] = .string(option)
          } label: {
            HStack(spacing: 8) {
              Image(systemName: style == option ? "checkmark.circle.fill" : "circle")
              ForEach(Self.samples[option] ?? [], id: \.self) { sample($0) }
              Text(Self.name(option))
            }
          }.disabled(disabled).accessibilityAddTraits(style == option ? .isSelected : [])
        }
        if style == "photo" || style == "illustrated" {
          menu("gender", L("Gender"), Self.genders)
          menu("hairColour", L("Hair colour"), Self.hair)
          menu("skinColour", L("Skin colour"), Self.skin)
          NessieFormField(L("Anything specific? (optional)")) {
            NessieTextArea(
              L("For example, round glasses or a green jumper"),
              text: Binding(
                get: { form.values["details"]?.text ?? "" },
                set: { form.values["details"] = .string(String($0.prefix(300))) }),
              minLines: 1
            ).disabled(disabled)
          }
        }
        if style == "character" {
          NessieFormField(L("Character")) {
            NessieTextField(
              L("For example, a little loch monster"),
              text: Binding(
                get: { form.values["character"]?.text ?? "" },
                set: { form.values["character"] = .string(String($0.prefix(120))) })
            ).disabled(disabled)
          }
        }
      }
    }
  }

  private func menu(_ key: String, _ label: String, _ options: [String]) -> some View {
    Picker(
      label,
      selection: Binding(get: { form.values[key]?.text ?? "" }, set: { form.values[key] = .string($0) })
    ) {
      Text(L("No preference")).tag("")
      ForEach(options, id: \.self) { Text(Self.name($0)).tag($0) }
    }.disabled(disabled)
  }
}

/// The hand-off panel of a browser sign-in card: the pages, who sees what, and where the login is saved.
struct NativeSignInPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let login: ChatValue
  let agent: String
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !login["sites"].items.isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text(L("Pages to sign in on")).font(.caption.weight(.semibold))
          ForEach(Array(login["sites"].items.enumerated()), id: \.offset) { _, site in
            HStack {
              Text(site["label"].text)
              Spacer()
              Text(site["host"].text).foregroundStyle(palette.textMuted)
            }.font(.caption)
          }
        }
      }
      let privacy = L("You sign in yourself. %@ can’t see the screen or what you type while you have the controls.")
      Label {
        VStack(alignment: .leading, spacing: 2) {
          Text(String(format: privacy, agent))
          Text(
            login["session"].text == "team"
              ? L("Saved in the team browser — every agent of this team can use this sign-in.")
              : L("Saved in your personal browser — only you and your own agents use it."))
        }.font(.caption)
      } icon: {
        Image(systemName: "lock.fill")
      }
    }
  }
}
