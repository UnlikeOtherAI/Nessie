/// Does the newest of what was asked, one at a time: a drawing that takes long is finished before the next begins,
/// and whatever was asked for in between is passed over. A page that is being written is drawn as often as it can be.
@MainActor final class DocsNewest<Request> {
  private var next: Request?
  private var isBusy = false

  func ask(_ request: Request, _ work: @escaping @MainActor (Request) async -> Void) {
    next = request
    guard !isBusy else { return }
    isBusy = true
    Task {
      while let request = next {
        next = nil
        await work(request)
      }
      isBusy = false
    }
  }
}
