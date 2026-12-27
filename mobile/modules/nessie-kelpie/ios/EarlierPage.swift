import Foundation

/// What the web page of an earlier build kept in this app: its session cookie, its storage and its saved releases.
///
/// The page used WebKit's default store, whose files have two folders of their own, and shared its cookies with the
/// app's own requests. Kelpie's store is kept apart from it (`KelpieWebsiteData`), in `WebsiteDataStore`. The files go
/// without asking WebKit, which waits on the main thread for the system's Screen Time service, for as long as that
/// takes to answer.
public enum EarlierPage {
    private static var cookies: [HTTPCookie] { HTTPCookieStorage.shared.cookies ?? [] }

    /// The domains a cookie is kept for.
    public static func sites() -> [String] { Set(cookies.map(\.domain)).sorted() }

    public static func remove(_ sites: [String]) {
        for cookie in cookies where sites.contains(cookie.domain) { HTTPCookieStorage.shared.deleteCookie(cookie) }
    }

    public static func removeFolders() throws {
        let files = FileManager.default
        let library = try files.url(for: .libraryDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
        let app = Bundle.main.bundleIdentifier ?? ""
        // WebKit names the app in the path on some systems and leaves it out on others.
        let folders = ["WebKit/WebsiteData", "WebKit/\(app)/WebsiteData", "Caches/WebKit", "Caches/\(app)/WebKit"]
        for folder in folders.map(library.appendingPathComponent) where files.fileExists(atPath: folder.path) {
            try files.removeItem(at: folder)
        }
    }
}
