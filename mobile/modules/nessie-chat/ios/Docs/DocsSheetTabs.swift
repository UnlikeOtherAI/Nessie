import NessieUI
import SwiftUI

/// Every sheet of the workbook, the hidden ones too, and what can be done to each.
/// The same page lives in docs/DocsSheetTabs.kt.
struct DocsSheetTabs: View {
  @ObservedObject var session: DocsSheetSession
  let close: () -> Void

  @State private var renaming: DocsSheetTab?
  @State private var coloring: DocsSheetTab?
  @State private var deleting: DocsSheetTab?
  @State private var name = ""

  var body: some View {
    let tabs = session.layout?.tabs ?? []
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        ForEach(tabs) { tab in row(tab, tabs) }
      }
      if session.canWrite {
        NessieButton(sheetsText("tabs.add"), icon: .plus, fullWidth: true) {
          session.addSheet()
          close()
        }
        .nessiePageMargin()
      }
    }
    .disabled(session.isMoving)
    .nessieSheet(
      sheetsText("tabs.rename"), isPresented: shown($renaming), size: .medium,
      confirm: NessieSheetAction(sheetsText("tabs.renameConfirm"), disabled: trimmed.isEmpty) {
        if let tab = renaming { session.rename(tab, to: trimmed) }
        renaming = nil
      }
    ) {
      NessieFormField(sheetsText("tabs.name"), isRequired: true) {
        NessieTextField(sheetsText("tabs.name"), text: $name)
      }
      .nessiePageMargin()
    }
    .nessieSheet(sheetsText("tabs.color"), isPresented: shown($coloring), size: .large) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieButton(sheetsText("format.noColor"), fullWidth: true) {
          if let tab = coloring { session.color(tab, "") }
          coloring = nil
        }
        .nessiePageMargin()
        TicketColourSheet(title: sheetsText("tabs.color"), current: coloring?.color ?? "") { hex in
          if let tab = coloring { session.color(tab, hex) }
        }
      }
    }
    .nessieConfirm(
      sheetsText("tabs.deleteTitle", ["name": deleting?.name ?? ""]), isPresented: shown($deleting),
      message: sheetsText("tabs.deleteText"), confirmTitle: sheetsText("tabs.delete"),
      cancelTitle: sheetsText("cancel")
    ) { if let tab = deleting { session.delete(tab) } }
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func shown(_ tab: Binding<DocsSheetTab?>) -> Binding<Bool> {
    Binding(get: { tab.wrappedValue != nil }, set: { if !$0 { tab.wrappedValue = nil } })
  }

  private func row(_ tab: DocsSheetTab, _ tabs: [DocsSheetTab]) -> some View {
    HStack(spacing: NessieSpace.s0) {
      NessieListRow(
        tab.name, subtitle: tab.hidden ? sheetsText("tabs.hidden") : nil,
        leading: .icon(tab.hidden ? .eyeOff : .spreadsheet), accessory: tab.index == session.sheet ? .check : .none
      ) {
        session.go(to: tab.index)
        close()
      }
      if !tab.color.isEmpty { TicketColourDot(hex: tab.color) }
      if session.canWrite { NessieMoreButton(items: actions(tab, tabs)) }
    }
  }

  private func actions(_ tab: DocsSheetTab, _ tabs: [DocsSheetTab]) -> [NessieMenuItem] {
    let isLastShown = !tab.hidden && tabs.filter { !$0.hidden }.count == 1
    return [
      NessieMenuItem(sheetsText("tabs.rename"), icon: .pencil) {
        name = tab.name
        renaming = tab
      },
      NessieMenuItem(sheetsText("tabs.duplicate"), icon: .copy) { session.duplicate(tab) },
      NessieMenuItem(sheetsText("tabs.color"), icon: .appearance) { coloring = tab },
      NessieMenuItem(sheetsText("tabs.moveBefore"), disabled: tab.index == 0) { session.move(tab, by: -1) },
      NessieMenuItem(sheetsText("tabs.moveAfter"), disabled: tab.index >= tabs.count - 1) {
        session.move(tab, by: 1)
      },
      NessieMenuItem(
        sheetsText(tab.hidden ? "tabs.show" : "tabs.hide"), icon: tab.hidden ? .eye : .eyeOff, disabled: isLastShown
      ) { session.hide(tab, !tab.hidden) },
      NessieMenuItem(sheetsText("tabs.delete"), icon: .trash, destructive: true, disabled: tabs.count == 1) {
        deleting = tab
      }
    ]
  }
}

extension DocsSheetSession {
  /// Leaves whatever is being typed written, and opens another sheet.
  func go(to index: Int) {
    commit(moving: false)
    open(sheet: index)
  }
}
