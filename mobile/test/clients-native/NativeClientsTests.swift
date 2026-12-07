import UIKit
import XCTest

final class NativeClientsTests: ClientsFixtureCase {
    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "Requires iPhone")
        try launchFixture(.portrait)
    }

    private func named(_ label: String, in root: XCUIElement, type: XCUIElement.ElementType = .any) -> XCUIElement {
        root.descendants(matching: type).matching(NSPredicate(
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
        if !dashboard.waitForExistence(timeout: 5) {
            let tab = app.buttons["Clients"].firstMatch
            if !tab.exists {
                let more = app.buttons["More"].firstMatch
                XCTAssertTrue(more.waitForExistence(timeout: 30), app.debugDescription)
                more.tap()
            }
            XCTAssertTrue(tab.waitForExistence(timeout: 15), app.debugDescription)
            tab.tap()
        }
        XCTAssertTrue(dashboard.waitForExistence(timeout: 30), app.debugDescription)
        let root = clientsMenu.exists ? clientsMenu : app.webViews.firstMatch
        if let expand {
            let group = named(expand, in: root)
            reveal(group, in: root)
            let state = (group.value as? String ?? "").lowercased()
            if state.contains("collapsed") || (!state.contains("expanded") && !named(row, in: root).exists) { group.tap() }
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

    func testBeforeDashboard() {
        open("Dashboard")
        _ = content("Casey Morgan", in: app.webViews.firstMatch)
        XCTAssertFalse(page.exists)
        capture("clients-dashboard-before")
    }

    func testDashboard() throws {
        open("Dashboard")
        _ = content("Casey Morgan", in: nativePage())
        XCTAssertTrue(try fixture().grants.contains("/comms/dashboard"))
        capture("clients-dashboard-after")
    }

    func testDashboardQueueRetrySettles() throws {
        let initial = try fixture("fail-next-dashboard-queue").dashboardQueueReads
        open("Dashboard")
        _ = content("Conversations could not be loaded.", in: nativePage())
        try assertDashboardQueueSettles(at: initial + 1)
        page.buttons["Retry"].firstMatch.tap()
        _ = content("Casey Morgan", in: nativePage())
        try assertDashboardQueueSettles(at: initial + 2)
    }

    func testRegularBuildReturnsFromClientsToWebChannels() throws {
        open("Dashboard")
        _ = content("Casey Morgan", in: nativePage())
        let first = try fixture().dashboardQueueReads
        let channels = app.tabBars.buttons["Channels"].firstMatch
        XCTAssertTrue(channels.waitForExistence(timeout: 10), app.debugDescription)
        channels.tap()
        XCTAssertTrue(page.waitForNonExistence(timeout: 15), app.debugDescription)
        let web = app.webViews.firstMatch
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: NSPredicate { _, _ in web.isHittable },
            evaluatedWith: web)], timeout: 15), .completed, app.debugDescription)
        XCTAssertFalse(try fixture().grants.contains("/channels-home"))
        open("Dashboard")
        _ = content("Casey Morgan", in: nativePage())
        try assertDashboardQueueSettles(at: first + 1)
    }

    func testBeforeInbox() {
        open("All")
        _ = content("Casey Morgan", in: app.webViews.firstMatch)
        XCTAssertFalse(page.exists)
        capture("clients-inbox-before")
    }

    func testInboxStateFilterKeepsUnsubmittedSearch() {
        open("All")
        let inbox = nativePage()
        let search = inbox.textFields["Search conversations"].firstMatch
        reveal(search, in: inbox)
        search.tap()
        search.typeText("Casey")

        let openState = inbox.buttons["Open"].firstMatch
        reveal(openState, in: inbox)
        openState.tap()
        let allStates = app.buttons["All states"].firstMatch
        XCTAssertTrue(allStates.waitForExistence(timeout: 10), app.debugDescription)
        allStates.tap()

        XCTAssertTrue(inbox.buttons["All states"].firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(search.value as? String, "Casey")
        _ = content("Casey Morgan", in: inbox)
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

    func testFirstEmailUnknownAfterSenderRevocation() throws {
        let marker = try fixture().marker
        _ = try fixture("arm-first-email-" + marker)
        open("All")
        let newMessage = nativePage().buttons["New message"].firstMatch
        XCTAssertTrue(newMessage.waitForExistence(timeout: 15))
        newMessage.tap()
        XCTAssertTrue(app.navigationBars["New message"].waitForExistence(timeout: 10))
        // Only the armed loopback server can display this sender for the current reset.
        _ = content("proof-" + marker + "@example.invalid", in: app)
        let to = app.textFields["Email address"].firstMatch
        let subject = app.textFields["Subject"].firstMatch
        let body = app.textViews["Message"].firstMatch
        for (field, text) in [(to, "proof@recipient.invalid"), (subject, "Studio proof"), (body, "Fixture first email " + marker)] {
            reveal(field, in: app)
            field.tap()
            field.typeText(text)
            XCTAssertEqual(field.value as? String, text)
        }
        let send = app.buttons["Send"].firstMatch
        reveal(send, in: app)
        XCTAssertTrue(send.isEnabled)
        send.tap()
        let check = app.buttons["Check delivery"].firstMatch
        func waitForCheck() {
            reveal(check, in: app)
            let ready = NSPredicate { _, _ in check.exists && check.isEnabled && check.isHittable }
            XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: ready, evaluatedWith: app)], timeout: 15), .completed)
        }
        func assertLocked() {
            for _ in 0..<8 {
                if to.exists && to.isHittable { break }
                app.swipeDown()
            }
            XCTAssertTrue(to.exists && subject.exists)
            XCTAssertEqual(to.value as? String, "proof@recipient.invalid")
            XCTAssertEqual(subject.value as? String, "Studio proof")
            XCTAssertFalse(to.isEnabled)
            XCTAssertFalse(subject.isEnabled)
            XCTAssertFalse(send.exists)
        }
        waitForCheck()
        let lost = try fixture().firstEmail
        let key = try XCTUnwrap(lost.originalKey)
        XCTAssertEqual(lost.attempts, 1)
        assertLocked()
        reveal(check, in: app)
        check.tap()
        _ = content("Delivery is unconfirmed", in: app)
        waitForCheck()
        let revoked = try fixture().firstEmail
        XCTAssertEqual(revoked.attempts, 2)
        XCTAssertEqual(revoked.refused, 1)
        XCTAssertEqual(revoked.originalKey, key)
        assertLocked()

        // Reopen from the real Inbox so the final check must read the saved receipt.
        _ = try fixture("restore-first-email-" + marker)
        app.terminate()
        launchApp()
        if !newMessage.waitForExistence(timeout: 5) { open("All") }
        XCTAssertTrue(newMessage.waitForExistence(timeout: 15))
        newMessage.tap()
        _ = content("proof-" + marker + "@example.invalid", in: app)
        waitForCheck()
        assertLocked()
        reveal(check, in: app)
        check.tap()
        _ = content("Fixture receipt " + marker, in: nativePage())
        let recovered = try fixture().firstEmail
        XCTAssertEqual(recovered.attempts, 3)
        XCTAssertEqual(recovered.originalKey, key)
        XCTAssertEqual(recovered.mismatches, 0)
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

    private func mailRow(_ subject: String) -> XCUIElement {
        app.buttons.matching(identifier: "nessie.native.mail.thread-row")
            .matching(NSPredicate(format: "label CONTAINS %@", subject)).firstMatch
    }

    func testConnectedMailbox() throws {
        open("Alex work")
        XCTAssertTrue(mailRow("Launch checklist").waitForExistence(timeout: 15), app.debugDescription)
        try assertMailGrant("/channels/inbox/mail/gmail/10000000-0000-4000-8000-000000000001")
    }

    func testMailboxFolderAttachmentAndReply() throws {
        open("Operations inbox")
        app.buttons["nessie.native.mail.folders"].firstMatch.waitAndTap()
        app.buttons["Studio reviews"].firstMatch.waitAndTap()
        mailRow("November colour proof").waitAndTap()
        let message = app.textViews.matching(NSPredicate(format: "value CONTAINS %@", "Please review the proof.")).firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 15), app.debugDescription)
        let file = app.buttons["nessie.native.mail.attachment.0"].firstMatch
        reveal(file, in: app)
        file.tap()
        app.buttons["Done"].firstMatch.waitAndTap()
        app.buttons["nessie.native.mail.reply"].firstMatch.waitAndTap()
        let subject = app.textFields["nessie.native.mail.compose.subject"].firstMatch
        XCTAssertTrue(subject.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertEqual(subject.value as? String, "Re: November colour proof")
        _ = content("proofs@example.test", in: app)
        let body = app.textViews.firstMatch
        reveal(body, in: app)
        body.tap()
        body.typeText("Please adjust the blue.")
        let attach = app.buttons["Attach"].firstMatch
        reveal(attach, in: app)
        attach.tap()
        app.buttons["Choose File"].firstMatch.waitAndTap()
        app.buttons["Cancel"].firstMatch.waitAndTap()
        _ = content("Please adjust the blue.", in: app)
        let state = try fixture()
        XCTAssertEqual(state.previews, 1)
        XCTAssertTrue(state.markedRead)
        let base = "/channels/inbox/mail/mailbox/10000000-0000-4000-8000-000000000002"
        XCTAssertTrue(state.grants.contains(base + "?folder=Studio%20reviews"))
        XCTAssertTrue(state.grants.contains(base + "/threads/studio-proof?folder=Studio%20reviews"))
        XCTAssertTrue(state.grants.contains { $0.hasPrefix(base + "/compose?") && $0.contains("reply=studio-message") })
    }

    func testNewMailboxCompose() {
        open("Operations inbox")
        XCTAssertTrue(mailRow("Launch checklist").waitForExistence(timeout: 15), app.debugDescription)
        app.buttons["New email"].firstMatch.waitAndTap()
        let subject = app.textFields["nessie.native.mail.compose.subject"].firstMatch
        subject.waitAndTap()
        subject.typeText("Studio draft")
        XCTAssertEqual(subject.value as? String, "Studio draft")
        app.buttons["Send"].firstMatch.waitAndTap()
        _ = content("Add at least one recipient.", in: app)
        app.buttons["Cancel"].firstMatch.waitAndTap()
        XCTAssertTrue(mailRow("Launch checklist").waitForExistence(timeout: 15), app.debugDescription)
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

    func testReadOnlyAccountActivityAndReply() {
        open("Studio archive", expand: "Accounts")
        let settings = nativePage().buttons["Channel settings"].firstMatch
        reveal(settings, in: page)
        settings.tap()
        _ = content("archive@example.invalid", in: nativePage())
        _ = content("Read only", in: page)
        let activity = page.buttons["Open agent activity"].firstMatch
        reveal(activity, in: page)
        XCTAssertFalse(page.buttons["Activate sending"].exists)
        XCTAssertFalse(page.buttons["Disconnect channel"].exists)
        XCTAssertFalse(page.buttons["Sync now"].exists)
        activity.tap()
        content("November print review", in: nativePage()).tap()
        _ = content("The proof was checked.", in: nativePage())
        let replies = page.buttons["1 reply"].firstMatch
        reveal(replies, in: page)
        replies.tap()
        _ = content("The printed colours matched.", in: nativePage())
        XCTAssertFalse(page.textViews.firstMatch.exists)
        XCTAssertFalse(page.textFields.firstMatch.exists)
    }

    func testCreateAndRescheduleRecordTask() {
        open("Locations")
        content("Inland studio", in: nativePage()).tap()
        let sections = named("Record sections", in: nativePage(), type: .button)
        reveal(sections, in: page)
        sections.tap()
        app.buttons["Next steps"].firstMatch.tap()
        let add = page.buttons["Add next step"].firstMatch
        reveal(add, in: page)
        add.tap()
        let title = nativePage().textFields["Next step"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("Approve the colours")
        reveal(add, in: page)
        add.tap()
        _ = content("Approve the colours", in: nativePage())
        let reschedule = page.buttons["Choose a new date"].firstMatch
        reveal(reschedule, in: page)
        reschedule.tap()
        let reminder = page.switches["Set a reminder"].firstMatch
        reveal(reminder, in: page)
        XCTAssertEqual(reminder.value as? String, "1")
        reminder.coordinate(withNormalizedOffset: CGVector(dx: 0.90, dy: 0.5)).tap()
        XCTAssertEqual(reminder.value as? String, "0")
        let reason = page.textFields["Reason (optional)"].firstMatch
        reveal(reason, in: page)
        reason.tap()
        reason.typeText("Printed proof received")
        let save = page.buttons["Save date"].firstMatch
        reveal(save, in: page)
        save.tap()
        _ = content("Printed proof received", in: nativePage())
        _ = content("Date changed", in: page)
        let record = page.buttons["Inland studio"].firstMatch
        for _ in 0..<8 {
            if record.exists && record.isHittable { break }
            page.swipeDown()
        }
        record.tap()
        _ = content("Inland studio", in: nativePage())
        named("Record sections", in: page, type: .button).tap()
        app.buttons["Next steps"].firstMatch.tap()
        _ = content("Approve the colours", in: nativePage())
    }

    func testNewsletterDraftHeadingPersistsAndRenders() {
        open("Campaigns", expand: "Newsletter")
        content("Studio print notes", in: nativePage()).tap()
        let edit = page.buttons["Edit the email"].firstMatch
        reveal(edit, in: nativePage())
        edit.tap()
        let heading = page.buttons["Heading"].firstMatch
        reveal(heading, in: nativePage())
        heading.tap()
        let field = page.descendants(matching: .any).matching(NSPredicate(format: "value == %@", "Studio proofs")).firstMatch
        reveal(field, in: page)
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        field.typeText(" approved")
        let done = page.buttons["Done"].firstMatch
        reveal(done, in: page)
        done.tap()
        reveal(edit, in: nativePage())
        edit.tap()
        let preview = nativePage().buttons["Preview"].firstMatch
        reveal(preview, in: page)
        preview.tap()
        XCTAssertTrue(app.navigationBars["Preview"].waitForExistence(timeout: 20), app.debugDescription)
        let headingText = NSPredicate(format: "value CONTAINS %@ OR label CONTAINS %@", "Studio proofs approved", "Studio proofs approved")
        let rendered = app.textViews.matching(headingText).firstMatch
        XCTAssertTrue(rendered.waitForExistence(timeout: 15) && rendered.isHittable, app.debugDescription)
        XCTAssertTrue(app.buttons["Phone"].firstMatch.exists && app.buttons["Desktop"].firstMatch.exists)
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
