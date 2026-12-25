import SwiftUI

/// The ticket's documents and the links to them, drawn by the Documents stream's section.
struct ProjectTicketDocuments: View {
  let api: ChatAPI
  let projectID: String
  let taskID: String
  let canEdit: Bool
  var navigate: ((String) -> Void)?

  var body: some View {
    // A ticket outside every project has nowhere to keep documents.
    if !projectID.isEmpty, !taskID.isEmpty {
      DocumentsOnTicket(api: api, taskID: taskID, canEdit: canEdit, navigate: navigate)
    }
  }
}
