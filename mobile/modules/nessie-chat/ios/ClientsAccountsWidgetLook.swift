import NessieUI
import SwiftUI

let accountsWidgetMarks = ["chat", "help", "message", "sparkle", "headset", "wave"]

/// The widget's own drawing of each mark (`WEBSITE_CHAT_MARK_PATHS`).
func accountsWidgetMark(_ name: String) -> NessieMarkName {
  switch name {
  case "help": .bubbleHelp
  case "message": .bubbleMessage
  case "sparkle": .bubbleSparkle
  case "headset": .bubbleHeadset
  case "wave": .bubbleWave
  default: .bubbleChat
  }
}

/// What stands on the accent: white on a dark one, near-black on a light one (`textOnAccent`).
func accountsWidgetInk(_ accent: String) -> Color {
  let luminance = NessieColorMath.contrast(accent, "#000000") * 0.05 - 0.05
  return luminance > 0.55 ? accountsWidgetColour("#0b172a") : .white
}

func accountsWidgetColour(_ hex: String) -> Color {
  let value = UInt32(hex.dropFirst(), radix: 16) ?? 0x0266FA
  return Color(red: Double(value >> 16 & 255) / 255, green: Double(value >> 8 & 255) / 255,
    blue: Double(value & 255) / 255)
}

/// Step 1: what the bubble and the panel look like.
struct AccountsWidgetLook: View {
  let context: AccountsWidgetContext
  let navigate: (String) -> Void

  private var widget: ChatValue { context.widget }
  private var look: ChatValue { widget["appearance"] }

  private func pick(_ key: String, _ field: String, _ choices: [String], _ prefix: String) -> some View {
    Picker(accountsText(key), selection: Binding(get: { look[field].text },
      set: { context.appearance(field, $0) })) {
      ForEach(choices, id: \.self) { Text(accountsText(prefix + $0)).tag($0) }
    }
  }

  private func text(_ key: String, _ field: String, limit: Int, help: String = "", required: Bool = true) -> some View {
    AccountsSetting(title: accountsText(key), value: look[field].text, help: help, limit: limit,
      rule: accountsText("web.look.required"),
      valid: { !required || !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty },
      save: { context.appearance(field, $0.trimmingCharacters(in: .whitespacesAndNewlines)) })
  }

  var body: some View {
    Section(accountsText("web.look.title")) {
      AccountsSetting(title: accountsText("web.page.rename"), value: widget.label, limit: 80,
        rule: accountsText("web.look.required"),
        valid: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty },
        save: { context.change(["label": $0.trimmingCharacters(in: .whitespacesAndNewlines)]) })
      devices
      colour
      marks
      pick("web.look.corner", "position", ["bottom-left", "bottom-right"], "web.look.corners.")
      pick("web.look.shape", "shape", ["circle", "rounded", "pill"], "web.look.shapes.")
      if look["shape"].text == "pill" { text("web.look.label", "label", limit: 40) }
      pick("web.look.size", "size", ["small", "medium", "large"], "web.look.sizes.")
      text("web.look.panelTitle", "title", limit: 60, help: accountsText("web.look.panelTitleHelp"))
      text("web.look.welcome", "welcome", limit: 300, help: accountsText("web.look.welcomeHelp"), required: false)
      if look["localization"] == .null {
        Button(accountsText("web.look.translationSettings")) { navigate("/comms/translation-settings") }
      }
      DisclosureGroup(accountsText("web.look.more")) { more }
    }
  }

  @ViewBuilder private var devices: some View {
    let chosen = look["devices"].items.map(\.text)
    let all = ["mobile", "tablet", "desktop"]
    VStack(alignment: .leading) {
      Text(accountsText("web.look.devices")).font(.caption).foregroundStyle(.secondary)
      AccountsHint(text: accountsText("web.look.devicesHelp"))
    }
    ForEach(all, id: \.self) { device in
      ClientsOptimisticToggle(title: accountsText("web.look.device." + device), value: chosen.contains(device),
        refused: context.refused, change: { enabled in
          context.appearance("devices", all.filter { $0 == device ? enabled : chosen.contains($0) })
        })
    }
    if chosen.isEmpty { AccountsHint(text: accountsText("web.look.devicesHidden")) }
  }

  private var colour: some View {
    VStack(alignment: .leading) {
      NessieColorPicker(accountsText("web.look.colour"), value: look["accent"].text,
        onChange: { context.appearance("accent", $0) })
      AccountsHint(text: accountsText("web.look.colourHelp"))
    }
  }

  @ViewBuilder private var marks: some View {
    let icon = look["icon"]
    let accent = accountsWidgetColour(look["accent"].text)
    VStack(alignment: .leading) {
      Text(accountsText("web.look.mark")).font(.caption).foregroundStyle(.secondary)
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 52))], alignment: .leading) {
        ForEach(accountsWidgetMarks, id: \.self) { name in
          let selected = icon["kind"].text == "mark" && icon["name"].text == name
          Button {
            context.appearance("icon", ["kind": "mark", "name": name])
          } label: {
            NessieBrandMark(accountsWidgetMark(name), size: .lg, tint: accountsWidgetInk(look["accent"].text))
              .frame(width: 44, height: 44).background(accent, in: Circle())
              .overlay(Circle().stroke(Color.primary, lineWidth: selected ? 3 : 0))
          }
          .buttonStyle(.borderless)
          .accessibilityLabel(accountsText("web.look.marks." + name))
          .accessibilityAddTraits(selected ? .isSelected : [])
        }
      }
    }
    AccountsSetting(title: accountsText("web.look.emoji"), value: icon["emoji"].text,
      help: accountsText("web.look.emojiHint"), limit: 8, save: { emoji in
        context.appearance("icon", emoji.isEmpty ? ["kind": "mark", "name": "chat"] : ["kind": "emoji", "emoji": emoji])
      })
    if icon["kind"].text == "emoji" {
      Button(accountsText("web.look.emojiRemove")) { context.appearance("icon", ["kind": "mark", "name": "chat"]) }
    }
  }

  @ViewBuilder private var more: some View {
    pick("web.look.theme", "theme", ["auto", "light", "dark"], "web.look.themes.")
    AccountsSetting(title: accountsText("web.look.offset") + " (" + accountsText("web.look.offsetUnit") + ")",
      value: String(look["offset"].count), limit: 2, rule: accountsText("web.look.offsetRule"),
      keyboard: .numberPad, valid: { (8...64).contains(Int($0) ?? 0) },
      save: { context.appearance("offset", Int($0) ?? 16) })
    ClientsOptimisticToggle(title: accountsText("web.look.poweredBy"), value: look["poweredBy"].yes,
      refused: context.refused, change: { context.appearance("poweredBy", $0) })
  }
}
