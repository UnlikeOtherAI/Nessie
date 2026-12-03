import SwiftUI

/// What a ticket's work thread says about writing in it, in the words the web uses
/// (`WorkThreadReadOnlyNotice`). It stands where the message box would when the viewer may not write there,
/// and above it when a message would wake nobody. Either way it points at the ticket, where a comment reaches
/// the agent.
struct ChatTicketWorkNotice: View {
  @EnvironmentObject private var palette: ChatPalette
  let gate: ChatTicketWorkGate
  let navigate: (String) -> Void

  private var sentence: String? {
    switch gate.notice {
    case .readOnly:
      L("Only people who can edit this ticket’s board can write in its work thread. Comment on the ticket to give the agent more information.")
    case .workEnded:
      L("This ticket’s work has ended, so a message here wakes nobody. Move the ticket into a start-work column to start it again.")
    case .notFollowed:
      L("This ticket’s trigger does not read messages in its work thread, so a message here wakes nobody. Comment on the ticket instead.")
    case .triggerDisabled:
      L("This ticket’s trigger is off, so a message here wakes nobody.")
    case .configInvalid:
      L("This ticket’s trigger no longer matches its board, so a message here wakes nobody.")
    case nil:
      nil
    }
  }

  var body: some View {
    if let sentence {
      VStack(alignment: .leading, spacing: 6) {
        Divider().overlay(palette.divider)
        Text(sentence).font(.footnote).foregroundStyle(palette.textMuted)
        if !gate.taskTitle.isEmpty {
          Button {
            navigate(gate.ticketPath)
          } label: {
            Text(String(format: L("Open %@"), gate.taskTitle)).font(.footnote.weight(.semibold))
              .foregroundStyle(palette.link).multilineTextAlignment(.leading)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 16).padding(.vertical, 12)
      .accessibilityElement(children: .contain)
    }
  }
}
