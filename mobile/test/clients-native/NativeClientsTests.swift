import XCTest

// On the fixture host, serve the matching admin bundle (built with VITE_API_BASE_URL unset):
// CLIENTS_NATIVE_FIXTURE=1 TABLET_NATIVE_ADMIN_DIST=/path/to/admin/dist node mobile/test/tablet-native/server.mjs
// If the simulator runs on another machine, forward its loopback port from the fixture host:
// ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:6517:127.0.0.1:6517 dictator@dictator.local
// Set EXPO_PUBLIC_ADMIN_URL and EXPO_PUBLIC_CHAT_API_ORIGIN to http://127.0.0.1:6517 for both JS bundles.
// For the base preview menu set EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1 in a debug build. Use a fresh Metro cache.
// Generate the runner for the installed com.unlikeotherai.nessie:
// node mobile/test/tablet-native/create-ios-project.mjs /tmp/clients-ui mobile/test/clients-native/NativeClientsTests.swift
// Run on the same portrait iPhone, replacing UDID and RESULT with the device id and a fresh .xcresult path:
// xcodebuild test -project /tmp/clients-ui/NativeTabletTests.xcodeproj -scheme NativeTabletTests \
//   -destination "platform=iOS Simulator,id=UDID" -parallel-testing-enabled NO -resultBundlePath RESULT ...
// For the base, append -only-testing:NativeTabletTests/NativeClientsTests/testBeforeDashboard
// and -only-testing:NativeTabletTests/NativeClientsTests/testBeforeInbox. For the candidate use the same
// selectors with -skip-testing: instead. Each screenshot is an attachment in that revision's result bundle.
final class NativeClientsTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")
    private let pageID = "nessie.clients.page"
    private var page: XCUIElement { app.descendants(matching: .any)[pageID].firstMatch }
    private var menu: XCUIElement { app.descendants(matching: .any).matching(
        NSPredicate(format: "identifier BEGINSWITH %@", "nessie.interface.menu.")
    ).firstMatch }

    private struct FixtureState: Decodable {
        let marker: String
        let replies: Int
        let denied: Bool
        let markedRead: Bool
        let previews: Int
        let staleWrites: Int
        let outboxBody: String
    }

    private func fixture(_ action: String? = nil) throws -> FixtureState {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:6517/__clients-fixture")!)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let action {
            request.httpMethod = "POST"
            request.setValue(action, forHTTPHeaderField: "X-Clients-Fixture")
        }
        let done = expectation(description: "loopback Clients fixture")
        var result: Result<FixtureState, Error>?
        URLSession.shared.dataTask(with: request) { data, response, error in
            result = Result {
                if let error { throw error }
                guard (response as? HTTPURLResponse)?.statusCode == 200, let data else {
                    throw NSError(domain: "NativeClientsFixture", code: 1)
                }
                return try JSONDecoder().decode(FixtureState.self, from: data)
            }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        return try XCTUnwrap(result).get()
    }

    override func setUpWithError() throws {
        continueAfterFailure = false
        app.terminate()
        _ = try fixture("reset")
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"]
        app.launch()
    }

    private func named(_ label: String, in root: XCUIElement) -> XCUIElement {
        root.descendants(matching: .any).matching(NSPredicate(
            format: "label ==[c] %@ OR label BEGINSWITH[c] %@ OR label BEGINSWITH[c] %@",
            label, label + ",", label + " "
        )).firstMatch
    }

    private func reveal(_ element: XCUIElement, in root: XCUIElement) {
        for _ in 0..<14 {
            if element.exists && element.isHittable { return }
            root.swipeUp()
        }
        XCTAssertTrue(element.exists && element.isHittable, app.debugDescription)
    }

    private func open(_ row: String, expand: String? = nil) {
        let dashboard = named("Dashboard", in: app)
        XCTAssertTrue(dashboard.waitForExistence(timeout: 90), app.debugDescription)
        let root = menu.exists ? menu : app.webViews.firstMatch
        if let expand {
            let group = named(expand, in: root)
            reveal(group, in: root)
            if !named(row, in: root).exists { group.tap() }
        }
        let item = named(row, in: root)
        reveal(item, in: root)
        item.tap()
    }

    private func nativePage() -> XCUIElement {
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(app.webViews.descendants(matching: .any)[pageID].exists)
        return page
    }

    private func content(_ words: String, in root: XCUIElement) -> XCUIElement {
        let element = root.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS[c] %@ OR value CONTAINS[c] %@", words, words
        )).firstMatch
        // SwiftUI List materializes accessibility nodes as its rows enter the viewport.
        if !element.waitForExistence(timeout: 5) {
            for _ in 0..<16 {
                root.swipeUp()
                if element.exists { break }
            }
        }
        XCTAssertTrue(element.exists, app.debugDescription)
        return element
    }

    private func capture(_ name: String) {
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }

    func testBeforeDashboard() {
        open("Dashboard")
        _ = content("Casey Morgan", in: app.webViews.firstMatch)
        XCTAssertFalse(page.exists)
        capture("clients-dashboard-before")
    }

    func testDashboard() {
        open("Dashboard")
        _ = content("Casey Morgan", in: nativePage())
        capture("clients-dashboard-after")
    }

    func testBeforeInbox() {
        open("All")
        _ = content("Casey Morgan", in: app.webViews.firstMatch)
        XCTAssertFalse(page.exists)
        capture("clients-inbox-before")
    }

    func testInboxReaderAndReply() throws {
        let state = try fixture()
        open("All")
        let row = content("Casey Morgan", in: nativePage())
        capture("clients-inbox-after")
        row.tap()
        // Bind the mutation to the exact running fixture visible in this app.
        _ = content("Fixture receipt " + state.marker, in: nativePage())
        let reply = "Fixture reply " + state.marker
        if !page.textViews.firstMatch.exists && !page.textFields.firstMatch.exists {
            let compose = named("Reply", in: page)
            reveal(compose, in: page)
            compose.tap()
        }
        let input = page.textViews.firstMatch.exists ? page.textViews.firstMatch : page.textFields.firstMatch
        reveal(input, in: page)
        input.tap()
        input.typeText(reply)
        let send = page.buttons.matching(NSPredicate(format: "label ==[c] 'Send' OR label ==[c] 'Send reply'")).firstMatch
        reveal(send, in: page)
        send.tap()
        let cleared = NSPredicate { _, _ in !(input.value as? String ?? "").contains(reply) }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: cleared, evaluatedWith: input)], timeout: 15), .completed)
        _ = content(reply, in: nativePage())
        XCTAssertEqual(try fixture().replies, 1)
    }

    func testContacts() {
        open("People")
        _ = content("Casey Morgan", in: nativePage())
    }

    func testContactForms() {
        open("Contact forms")
        _ = content("Studio enquiries", in: nativePage())
    }

    func testCalendar() {
        open("Overview", expand: "Calendars")
        _ = content("Sofia Rossi", in: nativePage())
    }

    func testConnectedMailbox() {
        open("Alex work")
        _ = content("Launch checklist", in: nativePage())
    }

    func testMailboxFolderAttachmentAndReply() throws {
        open("Operations inbox")
        let folder = nativePage().buttons["Inbox"].firstMatch
        XCTAssertTrue(folder.waitForExistence(timeout: 10))
        folder.tap()
        let reviews = app.buttons["Studio reviews"].firstMatch
        XCTAssertTrue(reviews.waitForExistence(timeout: 10))
        reviews.tap()
        content("November colour proof", in: nativePage()).tap()
        _ = content("Please review the proof.", in: nativePage())
        let file = page.buttons["studio-proof.txt"].firstMatch
        reveal(file, in: page)
        file.tap()
        let done = app.buttons.matching(NSPredicate(format: "label == 'Done' OR label == 'Close'")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertGreaterThan(try fixture().previews, 0)
        done.tap()
        let reply = nativePage().buttons["Reply"].firstMatch
        reveal(reply, in: page)
        reply.tap()
        _ = content("proofs@example.test", in: nativePage())
        _ = content("Re: November colour proof", in: page)
        XCTAssertTrue(try fixture().markedRead)
        let body = page.textViews.firstMatch
        reveal(body, in: page)
        body.tap()
        body.typeText("Please adjust the blue.")
        let attach = page.buttons["Add attachment"].firstMatch
        reveal(attach, in: page)
        attach.tap()
        let cancel = app.buttons.matching(NSPredicate(format: "label == 'Cancel' OR label == 'Close'")).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 15), app.debugDescription)
        cancel.tap()
        _ = content("Please adjust the blue.", in: nativePage())
    }

    func testNewMailboxCompose() {
        open("Operations inbox")
        _ = content("Launch checklist", in: nativePage())
        let compose = app.buttons["New email"].firstMatch
        XCTAssertTrue(compose.waitForExistence(timeout: 10), app.debugDescription)
        compose.tap()
        let subject = nativePage().textFields["Subject"].firstMatch
        XCTAssertTrue(subject.waitForExistence(timeout: 10))
        subject.tap()
        subject.typeText("Studio draft")
        let send = page.buttons["Send email"].firstMatch
        reveal(send, in: page)
        XCTAssertFalse(send.isEnabled, "An empty recipient and message must keep Send disabled.")
    }

    private func back() {
        let back = app.buttons.matching(NSPredicate(format:
            "identifier == 'BackButton' OR label ==[c] 'Back' OR label BEGINSWITH[c] 'Back to '"
        )).firstMatch
        if back.waitForExistence(timeout: 3) { back.tap() }
        else {
            let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.45))
            edge.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.45)))
        }
    }

    func testLocationSearchPageAndRelatedContactBack() {
        open("Locations")
        let search = nativePage().textFields["Search records"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("Q")
        let next = page.buttons["Next"].firstMatch
        reveal(next, in: page)
        next.tap()
        let location = content("Quay studio 26", in: nativePage())
        location.tap()
        let contact = nativePage().buttons["casey@acme.example"].firstMatch
        reveal(contact, in: page)
        contact.tap()
        _ = content("Launch checklist", in: nativePage())
        back()
        reveal(nativePage().buttons["casey@acme.example"].firstMatch, in: page)
        back()
        _ = content("Quay studio 26", in: nativePage())
        XCTAssertEqual(search.value as? String, "Q", app.debugDescription)
        XCTAssertFalse(named("Quay studio 01", in: page).exists)
        let lastPage = page.buttons["Next"].firstMatch
        XCTAssertTrue(lastPage.exists)
        XCTAssertFalse(lastPage.isEnabled)
    }

    func testOutboxReapplyAfterConflictingEdit() throws {
        open("To review")
        content("Studio proofreader", in: nativePage()).tap()
        _ = content("Check the proof.", in: nativePage())
        let field = page.textViews.firstMatch.exists ? page.textViews.firstMatch : page.textFields.firstMatch
        XCTAssertEqual(field.value as? String, "Check the proof.")
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        field.typeText(" Follow up.")
        XCTAssertEqual(field.value as? String, "Check the proof. Follow up.")
        _ = try fixture("advance-outbox")
        let save = page.buttons["Save"].firstMatch
        reveal(save, in: page)
        save.tap()
        _ = content("The artwork changed.", in: nativePage())
        let reapply = page.buttons["Reapply my changes"].firstMatch
        reveal(reapply, in: page)
        reapply.tap()
        _ = content("Check the proof. Follow up.", in: nativePage())
        reveal(save, in: page)
        save.tap()
        let saved = NSPredicate { _, _ in !save.exists }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: saved, evaluatedWith: app)], timeout: 10), .completed)
        let state = try fixture()
        XCTAssertEqual(state.staleWrites, 1)
        XCTAssertEqual(state.outboxBody, "Check the proof. Follow up.")
    }

    func testNewsletterSettings() {
        open("Settings")
        _ = content("Studio House", in: nativePage())
    }

    func testSalesLifecycleSettings() {
        open("Dashboard")
        let edit = named("Edit lifecycle stages", in: nativePage())
        reveal(edit, in: page)
        edit.tap()
        _ = content("Waiting for a reply", in: nativePage())
    }

    func testDeniedContactFormsAndRecovery() throws {
        _ = try fixture("deny-forms")
        open("Contact forms")
        _ = content("Access to contact forms was denied", in: nativePage())
        XCTAssertFalse(named("Studio enquiries", in: page).exists)
        let retry = page.buttons.matching(NSPredicate(format: "label ==[c] 'Retry' OR label ==[c] 'Try again'")).firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 15), app.debugDescription)
        _ = try fixture("allow-forms")
        retry.tap()
        _ = content("Studio enquiries", in: nativePage())
    }
}
