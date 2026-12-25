import Foundation
import WebKit

/// What the web page of an earlier build kept in this app: its session cookie, its storage and its saved releases.
/// They are in WebKit's default store. Kelpie never opens that one: it has a store of its own (`KelpieWebsiteData`).
@MainActor
enum EarlierPage {
    private static var store: WKWebsiteDataStore { .default() }

    /// The names something is kept under: a cookie's domain, and the registrable domain WebKit files storage under.
    static func sites() async -> [String] {
        let records = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes()).map(\.displayName)
        let cookies = await store.httpCookieStore.allCookies().map(\.domain)
        return Set(records + cookies + copies.map(\.domain)).sorted()
    }

    static func remove(_ sites: [String]) async {
        let gone = Set(sites)
        for cookie in await store.httpCookieStore.allCookies() where gone.contains(cookie.domain) {
            await store.httpCookieStore.deleteCookie(cookie)
        }
        for cookie in copies where gone.contains(cookie.domain) { HTTPCookieStorage.shared.deleteCookie(cookie) }
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        let records = await store.dataRecords(ofTypes: types).filter { gone.contains($0.displayName) }
        await store.removeData(ofTypes: types, for: records)
    }

    /// The page shared its cookies with the app's own requests, which left a second copy of each.
    private static var copies: [HTTPCookie] { HTTPCookieStorage.shared.cookies ?? [] }
}
