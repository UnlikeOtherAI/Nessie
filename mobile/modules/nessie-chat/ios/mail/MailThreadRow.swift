import NessieUI
import SwiftUI

/// One conversation of a mail list.
struct MailThreadRow: View {
  let model: MailThreadRowModel
  let showsMailbox: Bool
  /// Nil outside a selection.
  let picked: Bool?
  let open: () -> Void

  private var details: String {
    model.subject.isEmpty ? mailText("mail.noSubject") : model.subject
  }

  var body: some View {
    Button(action: open) {
      HStack(alignment: .top, spacing: NessieSpace.s8) {
        if let picked { NessieSelectionMark(.multiple, isOn: picked) }
        marks
        NessieAvatar(name: model.senderName, size: .sm)
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s6) {
            Text(model.senderName).nessieText(model.unread ? .labelStrong : .label, .ink).lineLimit(1)
            if model.messageCount > 1 {
              Text("(\(model.messageCount))").nessieText(.captionStrong, .inkMuted).monospacedDigit()
            }
            Spacer(minLength: NessieSpace.s6)
            Text(MailDateFormatting.tabular(model.receivedAt)).nessieText(.caption, .inkMuted).monospacedDigit()
          }
          HStack(spacing: NessieSpace.s6) {
            Text(details).nessieText(model.unread ? .captionStrong : .footnote, .ink).lineLimit(1)
            Spacer(minLength: NessieSpace.s4)
            if model.hasAttachments {
              NessieIcon(.paperclip, size: .sm, role: .inkMuted, label: mailText("mail.hasAttachments"))
            }
            if showsMailbox, let label = model.accountLabel, !label.isEmpty {
              NessiePill(label, icon: model.accountScope == "personal" ? .lock : nil)
                .lineLimit(1)
                .frame(maxWidth: 130, alignment: .trailing)
            }
          }
          if !model.snippet.isEmpty {
            Text(model.snippet).nessieText(.caption, .inkMuted).lineLimit(2)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
      }
      .padding(.vertical, NessieSpace.s4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(picked == true ? .isSelected : [])
    .accessibilityIdentifier("nessie.native.mail.thread-row")
  }

  private var marks: some View {
    VStack(spacing: NessieSpace.s4) {
      NessieDot(.accent, label: mailText("mail.unread")).nessieHidden(!model.unread)
      if model.flagged {
        NessieIcon(.flag, size: .sm, role: .warning, label: L("Flagged"))
      } else if model.replied {
        NessieIcon(.reply, size: .sm, role: .inkMuted)
      } else if model.forwarded {
        NessieIcon(.forwardMail, size: .sm, role: .inkMuted)
      }
    }
    .frame(width: 14)
    .padding(.top, NessieSpace.s6)
  }
}
