import SwiftUI

struct NessiePickedDocument: Identifiable, Hashable {
  let id: String
  let spaceID: String
  let title: String
  let kind: String
}

struct NessieDocumentPickerSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let onAttachCopy: (NessiePickedDocument) -> Void
  let onInsertLink: (NessiePickedDocument) -> Void

  @State private var spaces: [ChatValue] = []
  @State private var selectedSpaceID = ""
  @State private var pages: [ChatValue] = []
  @State private var searchResults: [NessiePickedDocument] = []
  @State private var query = ""
  @State private var loadingSpaces = true
  @State private var loadingPages = false
  @State private var pendingDocument: NessiePickedDocument?
  @State private var error: String?
  @State private var searchTask: Task<Void, Never>?

  private var visibleDocuments: [NessiePickedDocument] {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty {
      return searchResults
    }
    return pages.compactMap { page in
      let id = page.id
      let title = page["title"].text
      guard !id.isEmpty else { return nil }
      return NessiePickedDocument(
        id: id,
        spaceID: page["spaceId"].text.isEmpty ? selectedSpaceID : page["spaceId"].text,
        title: title.isEmpty ? L("Untitled document") : title,
        kind: page["kind"].text
      )
    }
  }

  var body: some View {
    NavigationStack {
      List {
        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !spaces.isEmpty {
          Section(L("Space")) {
            Picker(L("Space"), selection: $selectedSpaceID) {
              ForEach(spaces, id: \.id) { space in
                Text(space["name"].text.isEmpty ? space.label : space["name"].text)
                  .tag(space.id)
              }
            }
            .listRowBackground(palette.surface)
          }
        }

        if let error {
          Text(error)
            .font(.caption)
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }

        Section(L("Documents")) {
          if loadingSpaces || loadingPages {
            ProgressView().listRowBackground(palette.surface)
          } else if visibleDocuments.isEmpty {
            Text(L(query.isEmpty ? "No documents in this space" : "No matching documents"))
              .foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            ForEach(visibleDocuments) { doc in
              Button {
                pendingDocument = doc
              } label: {
                HStack(spacing: 10) {
                  Image(systemName: doc.kind == "file" ? "doc.fill" : "doc.text")
                    .foregroundStyle(palette.link)
                  Text(doc.title)
                    .foregroundStyle(palette.text)
                    .lineLimit(2)
                  Spacer()
                  Image(systemName: "plus.circle")
                    .foregroundStyle(palette.link)
                }
              }
              .listRowBackground(palette.surface)
            }
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .searchable(text: $query, prompt: L("Search documents"))
      .navigationTitle(L("Attach from Nessie Documents"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
      }
      .task { await loadSpaces() }
      .onChange(of: selectedSpaceID) { _, nextID in
        guard !nextID.isEmpty else { pages = []; return }
        Task { await loadPages(spaceID: nextID) }
      }
      .onChange(of: query) { _, nextQuery in
        searchTask?.cancel()
        let trimmed = nextQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { searchResults = []; return }
        searchTask = Task {
          try? await Task.sleep(for: .milliseconds(250))
          guard !Task.isCancelled else { return }
          await runSearch(trimmed)
        }
      }
      .confirmationDialog(
        pendingDocument?.title ?? "",
        isPresented: Binding(get: { pendingDocument != nil }, set: { if !$0 { pendingDocument = nil } }),
        presenting: pendingDocument
      ) { doc in
        Button(L("Attach file copy")) {
          onAttachCopy(doc)
          dismiss()
        }
        Button(L("Insert live Document link")) {
          onInsertLink(doc)
          dismiss()
        }
        Button(L("Cancel"), role: .cancel) {}
      } message: { _ in
        Text(L("Live Document links require recipient access unless shared publicly."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadSpaces() async {
    loadingSpaces = true
    defer { loadingSpaces = false }
    do {
      spaces = try await api.get("/api/knowledge-base/spaces?includePersonal=true").items
      if selectedSpaceID.isEmpty, let first = spaces.first {
        selectedSpaceID = first.id
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func loadPages(spaceID: String) async {
    loadingPages = true
    defer { loadingPages = false }
    do {
      pages = try await api.get("/api/knowledge-base/spaces/\(spaceID)/page-summaries").items
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func runSearch(_ trimmed: String) async {
    loadingPages = true
    defer { loadingPages = false }
    do {
      let hits = try await api.get("/api/knowledge-base/search", "POST", ["query": trimmed, "limit": 40]).items
      searchResults = hits.compactMap { hit in
        let page = hit["page"] != .null ? hit["page"] : hit
        let id = page.id
        let space = page["spaceId"].text
        guard !id.isEmpty, !space.isEmpty else { return nil }
        return NessiePickedDocument(
          id: id,
          spaceID: space,
          title: page["title"].text.isEmpty ? L("Untitled document") : page["title"].text,
          kind: page["kind"].text
        )
      }
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }
}
