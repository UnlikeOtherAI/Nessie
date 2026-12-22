package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

/** Offline receipts for phone and tablet checks. Every decision must use the displayed revision. */
internal class ExampleFinance(private val team: String, private val organization: String) {
    private val identifier = "47a557e7-e55f-40e8-9744-851f96676f1d"
    private val staff = ExamplePayrollPeople()
    private val cash = ExampleCash()
    private val connections = ExampleConnections()
    private val compliance = ExampleCompliance(identifier)
    private val setup = ExamplePayrollSetup(identifier)
    private val access = ExampleAccess(identifier)
    private val businesses = ExampleBusinesses(identifier)
    private val drafts by lazy { ExampleDrafts(team, organization) }
    private val payables = ExamplePayables()
    private val ledger = ExampleLedger()
    private var state = "sent"
    private var reason: String? = null
    private var revision = 1
    private var version = 1
    private val hours = JSONObject().put("date", "2026-11-19").put("termId", identifier)
        .put("changedAt", wireTime(Date())).put("state", "entered")
        .put("hours", JSONObject().put("normalHours", "7.5").put("extraHours", JSONArray()))
    private val until = wireTime(Date(System.currentTimeMillis() + 300_000))
    private var request: JSONObject? = null
    private val period get() = JSONObject().put("id", identifier).put("startOn", "2026-11-01")
        .put("endOn", "2026-11-30").put("payOn", "2026-11-30").put("adjustment", false)

    fun branding(options: Map<String, String>, cache: java.io.File): String {
        val uri = android.net.Uri.parse(options.getValue("path"))
        return drafts.commercial.business(uri).branding(uri, options, cache)
    }

    fun download(path: String, cache: java.io.File) = drafts.commercial.preparation.download(path, cache)

    fun answer(path: String, body: String?): String? {
        if (path.startsWith("/api/v1/tasks/")) {
            val ticket = JSONObject().put("organizationId", organization).put("id", identifier).put("title", "November travel")
            val attachment = JSONObject().put("id", identifier).put("taskId", identifier).put("filename", "rail.pdf")
            val pending = JSONObject(attachment.toString()).put("id", "77ebda0b-9989-4286-9efd-6673464f162f")
                .put("filename", "pending.pdf").put("external", JSONObject().put("status", "pending"))
            val result = when (path.substringBefore('?')) {
                "/api/v1/tasks/search" -> JSONArray().put(ticket)
                "/api/v1/tasks/$identifier" -> ticket
                "/api/v1/tasks/$identifier/attachments" -> JSONObject().put("attachments", JSONArray().put(pending).put(attachment))
                else -> return null
            }
            return JSONObject().put("data", result).toString()
        }
        val data = JSONObject().put("organizationId", organization).put("teamId", team)
        staff.answer(path, body, data)?.let { return it }
        if (!path.startsWith("$FINANCE_API/")) return null
        if (path.startsWith("$FINANCE_API/drafts") && !path.startsWith("$FINANCE_API/drafts/capabilities"))
            return drafts.answer(path, body)
        if (path == "$FINANCE_API/payroll/setup") return setup.answer(body, data)
        if (path.startsWith("$FINANCE_API/access")) return access.answer(path, body, data)
        if (path.startsWith("$FINANCE_API/compliance/") || path.startsWith("$FINANCE_API/registers/") ||
            path.endsWith("/obligations/seed")) return compliance.answer(path, body, data)
        if (path == "$FINANCE_API/entities" || path.startsWith("$FINANCE_API/entities/")) return businesses.answer(path, body, data)
        if (path.startsWith("$FINANCE_API/native/")) return drafts.commercial.answer(path, body, data)
        if (path.startsWith("$FINANCE_API/general-ledger")) return ledger.answer(path, body, data)
        when (path.substringBefore('?').removePrefix("$FINANCE_API/")) {
            "terms/status" -> {
                val digest = "a".repeat(64)
                val document = JSONObject().put("language", path.substringAfter("locale=")).put("version", "1")
                    .put("contentSha256", digest).put("effectiveDate", "2026-12-21").put("topSummary", "Sample")
                    .put("clauses", JSONArray().put(JSONObject().put("id", "one").put("heading", "One").put("body", "Sample")))
                data.put("accepted", true).put("acceptedVersion", "1").put("currentVersion", "1")
                    .put("termsContentSha256", digest).put("document", document)
            }
            "cash/operations/capability" -> data.put("available", true)
            "cash/operations/de4f0882-19c1-4738-b67b-85f41d8df721" -> {
                val target = JSONObject().put("kind", "account").put("id", "fe4f0882-19c1-4738-b67b-85f41d8df721")
                data.put("key", path.substringAfterLast('/')).put("committedAt", wireTime(Date()))
                    .put("effect", JSONObject().put("action", "account").put("target", target))
            }
            "cash/schedules/$SAMPLE_SCHEDULE/proposals",
            "cash/receipts/$SAMPLE_RECEIPT/proposals" -> return JSONObject().put("data", JSONArray()).toString()
            "cash/receipts/$SAMPLE_RECEIPT", "cash/receipts/$SAMPLE_RECEIPT/category",
            "cash/receipts/$SAMPLE_RECEIPT/category-suggestion",
            "cash/receipt-matches/receipt/$SAMPLE_RECEIPT" -> cash.book.read(path, data)
            "bank-connections", "bank-connections/directory", "bank-connections/$SAMPLE_BANK/finish",
            "bank-connections/$SAMPLE_BANK/refresh", "bank-connections/$SAMPLE_BANK/disconnect" -> connections.answer(path, data)
            "cash/statements/review" -> cash.bank.review(JSONObject(requireNotNull(body)), data)
            "cash/bank-lines/$SAMPLE_LINE/proposals", "cash/statement-import-proposals",
            "cash/statements/$SAMPLE_STATEMENT/proposals",
            "cash/payables/proposals" -> return JSONObject().put("data", JSONArray()).toString()
            "cash/payables", "cash/payables/unpaid", "cash/payables/payment-entries" -> payables.answer(path, body, data)
            "cash" -> cash.answer(path, body, data)
            "cash/effect-proposals" -> return JSONObject().put("data", JSONArray()).toString()
            "cash/labels", "cash/transactions/4917d146-eda0-43bd-96f7-83f57ef98d94/classification",
            "cash/receipt-matches/entry/4917d146-eda0-43bd-96f7-83f57ef98d94" -> cash.detail(path, body, data)
            "expense-review/count" -> data.put("pending", 1)
            "cash/preferences", "cash/preferences/conversion" -> cash.preferences(path, body, data)
            "cash/reports", "cash/reports/exports" -> cash.report(path, body, data)
            "cash/reports/home" -> data.put("started", true).put("awaitingEntry", 2).put("unmatchedLines", 1)
            "cash/reports/month-end/2026-11" -> data.put("month", "2026-11")
                .put("receipts", 2).put("unmatched", 1).put("canDownload", true)
            "cash/reports/month-end/2026-11/evidence" -> {
                val link = JSONObject(checkNotNull(body))
                check(link.getString("ticketId") == identifier && link.getString("attachmentId") == identifier)
                data.put("month", "2026-11").put("attachmentId", identifier)
            }
            "cash/reports/overview" -> data.put("through", "2026-12-20").put("balances", JSONArray()
                .put(JSONObject().put("currency", "GBP").put("amount", "1542.09"))
                .put(JSONObject().put("currency", "EUR").put("amount", "-15.50")))
            "clients", "clients/capabilities", "clients/resolve" -> exampleCustomers(path, data)
            "drafts/capabilities" -> data.put("contractVersion", 1).put("actions",
                JSONObject().put("create", true).put("edit", true).put("revoke", true))
            OWN_RECEIPTS, EXPENSE_REVIEW -> {
                val facts = JSONObject().put("label", "Rail to Leeds").put("date", "2026-12-19")
                    .put("merchant", "Station").put("paidBy", "employee")
                    .put("money", JSONObject().put("currency", "GBP").put("amount", "42.60"))
                val row = JSONObject().put("id", identifier).put("filename", "rail.pdf").put("facts", facts)
                    .put("state", state).put("revision", revision).put("reason", reason)
                data.put("rows", JSONArray().put(row)).put("more", false)
            }
            "$EXPENSE_REVIEW/$identifier" -> {
                val decision = JSONObject(checkNotNull(body))
                check(state == "sent" && decision.getInt("revision") == revision)
                reason = decision.opt("reason") as? String
                state = if (reason == null) "accepted" else "returned"
                revision++
            }
            "me/payslips" -> data.put("available", true).put("verifiedUntil", until)
                .put("rows", JSONArray().put(period))
            "me/payslips/$identifier/detail" -> {
                val line = JSONObject().put("kind", "deduction").put("label", "Pension").put("amount", "100.00")
                val view = period.put("currency", "GBP").put("basis", "staff_entered").put("employeeNumber", "32")
                    .put("jobTitle", "Designer").put("employer", "Maple Studio").put("gross", "3400.00")
                    .put("net", "3300.00").put("lines", JSONArray().put(line))
                data.put("verifiedUntil", until).put("view", view)
            }
            "me/details" -> {
                val term = JSONObject().put("effectiveOn", "2026-01-01").put("jobTitle", "Designer")
                    .put("basePay", "3400.00").put("currency", "GBP").put("frequency", "monthly").put("country", "GB")
                val rows = JSONArray()
                request?.let { rows.put(it) }
                val job = JSONObject().put("id", identifier).put("employeeNumber", "32").put("term", term)
                    .put("employer", "Maple Studio").put("tax", JSONArray()).put("requests", rows)
                data.put("available", true).put("verifiedUntil", until).put("employments", JSONArray().put(job))
            }
            "me/details/requests" -> {
                val correction = JSONObject(checkNotNull(body))
                check(correction.getString("employeeId") == identifier && financeId(correction.getString("key")))
                request = correction.put("id", identifier).put("requestedAt", wireTime(Date()))
            }
            "me/details/requests/$identifier/$identifier/withdraw" ->
                checkNotNull(request).put("decision", "withdrawn").put("resolvedAt", wireTime(Date()))
            "me/time", "payroll/time" -> {
                val own = path.startsWith("$FINANCE_API/me/")
                if (body != null) {
                    val request = JSONObject(body)
                    val command = request.getJSONObject("command")
                    check(command.getInt("version") == version && command.getString("employeeId") == identifier)
                    check(command.getString("periodId") == identifier && financeId(request.getString("key")))
                    when (val action = command.getString("action")) {
                        "hours", "day" -> {
                            check((action == "hours") == own)
                            hours.put("date", command.getString("date")).put("state", "entered")
                                .put("hours", command.getJSONObject("hours")).put("leave", command.opt("leave"))
                        }
                        "confirm" -> { check(own); hours.put("state", "confirmed") }
                        "prepare" -> { check(!own); hours.put("state", "approved") }
                        else -> error("unexpected action")
                    }
                    version++
                    data.put("key", request.getString("key")).put("id", identifier)
                } else {
                    val chosen = period.put("currency", "GBP").put("version", version).put("locked", false)
                    val rates = JSONObject().put("normal", "20").put("extra",
                        JSONArray().put(JSONObject().put("kind", "Weekend").put("rate", "30")))
                    val term = JSONObject().put("id", identifier).put("rates", rates).put("effectiveOn", "2026-01-01")
                    val person = JSONObject().put("id", identifier).put("number", "32")
                        .put("terms", JSONArray().put(term)).put("days", JSONArray().put(hours))
                    data.put("own", own).put("manager", !own).put("periods", JSONArray().put(period))
                        .put("period", chosen).put("people", JSONArray().put(person))
                }
            }
            else -> throw PageFailure("HTTP_404")
        }
        return JSONObject().put("data", data).toString()
    }
}
