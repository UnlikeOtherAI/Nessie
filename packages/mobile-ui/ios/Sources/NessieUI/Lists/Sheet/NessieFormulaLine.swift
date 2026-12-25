import SwiftUI

/// The line above a sheet: the name of the cell and what is in it. While it is being edited it also has the
/// buttons that confirm and cancel.
public struct NessieFormulaLine: View {
  @Environment(\.nessiePalette) private var palette
  @FocusState private var focused: Bool
  @Binding private var text: String
  @Binding private var isEditing: Bool
  @State private var isLong = false
  private let cell: String
  private let labels: NessieSheetLabels
  private let canEdit: Bool
  private let error: String?
  private let onConfirm: () -> Void
  private let onCancel: () -> Void

  /// `isEditing` puts the keyboard up and takes it down. Without `canEdit` the content can be read and
  /// copied. `error` says under the line why the last content was refused.
  public init(
    cell: String, text: Binding<String>, isEditing: Binding<Bool>, labels: NessieSheetLabels,
    canEdit: Bool = true, error: String? = nil,
    onConfirm: @escaping () -> Void, onCancel: @escaping () -> Void
  ) {
    self.cell = cell
    self._text = text
    self._isEditing = isEditing
    self.labels = labels
    self.canEdit = canEdit
    self.error = error
    self.onConfirm = onConfirm
    self.onCancel = onCancel
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      HStack(alignment: .center, spacing: NessieSpace.s8) {
        Text(verbatim: cell)
          .nessieText(.captionStrong, .inkMuted)
          .lineLimit(1)
          .frame(minWidth: NessieSize.sheetRowHeader, alignment: .leading)
          .accessibilityAddTraits(.updatesFrequently)
        Rectangle().fill(palette.divider).frame(width: NessieSize.borderWidth, height: NessieSpace.s24)
        content
        if isEditing {
          NessieIconButton(.close, label: labels.cancel, size: .compact, action: onCancel)
          NessieIconButton(.check, label: labels.confirm, variant: .filled, size: .compact, action: onConfirm)
        }
      }
      .padding(.leading, NessieSpace.s12)
      .padding(.trailing, isEditing ? NessieSpace.s4 : NessieSpace.s12)
      .frame(minHeight: NessieSize.touchTarget)
      if let error, !error.isEmpty {
        Text(error)
          .nessieText(.footnote, .dangerText)
          .padding(.horizontal, NessieSpace.s12)
          .padding(.bottom, NessieSpace.s8)
      }
    }
    .background(palette.surface)
    .overlay(alignment: .bottom) { Rectangle().fill(palette.divider).frame(height: NessieSize.borderWidth) }
    .onChange(of: isEditing, initial: true) { _, editing in
      // A cell of several lines keeps them: there the return key adds one, and the button confirms.
      if editing { isLong = text.contains("\n") }
      focused = editing
    }
    .onChange(of: focused) { _, now in if now && !isEditing { isEditing = true } }
  }

  @ViewBuilder private var content: some View {
    if canEdit {
      TextField(labels.content, text: $text, axis: isLong ? .vertical : .horizontal)
        .lineLimit(isLong ? 1...5 : 1...1)
        .focused($focused)
        .nessieText(.mono, .ink)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .submitLabel(.done)
        .onSubmit(onConfirm)
        .frame(minHeight: NessieSize.touchTarget)
        .accessibilityLabel(labels.content + " " + cell)
    } else {
      Text(verbatim: text)
        .nessieText(.mono, .ink)
        .lineLimit(1)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityLabel(labels.content + " " + cell)
        .accessibilityValue(text)
    }
  }
}
