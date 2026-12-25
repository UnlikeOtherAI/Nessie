package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat
import java.time.LocalDate

@Composable
internal fun ComplianceRegisters(desk: ComplianceScope) {
    var editing by remember { mutableStateOf("") }
    val session = desk.session
    val monitors = desk.read.dashboard.rows("monitors")
    val changes = desk.read.dashboard.rows("recentChanges")
    NessieSection(title = session.compliance("registers.monitorsHeading")) {
        NessieNotice(session.compliance("registers.intro"))
        if (desk.rows.isNotEmpty()) NessieButton(session.compliance("actions.addMonitor"), { editing = "new" }, enabled = desk.enabled)
        if (monitors.isEmpty()) NessieEmptyState(session.compliance("registers.empty"))
    }
    if (editing == "new") {
        FinanceRead(session, rememberActions(), { ComplianceRead.catalogue(session) }, failureKey = ::complianceFailure) { rows, valid ->
            MonitorForm(desk, rows, valid) { editing = "" }
        }
    }
    val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, session.copy.locale)
    for (row in monitors) key(row.id) {
        val mode = row.text("monitorMode")
        val last = parseTime(row.text("lastCheckedAt"))?.let { format.format(it) } ?: session.compliance("registers.neverChecked")
        NessieSection(title = row.text("registerName")) {
            NessieValueRow(row.text("entityName"), row.text("externalCompanyId"))
            val status = session.compliance("monitorStatuses." + row.text("lastStatus"))
            NessieValueRow(session.compliance("monitorModes.$mode"), status)
            NessieNotice(session.compliance("registers.lastChecked", "when" to last))
            if (row.text("lastError").isNotEmpty()) NessieNotice(row.text("lastError"))
            CompliancePortal(session, row.text("portalUrl"), desk.current)
            if (mode == "auto_api") NessieButton(session.compliance("actions.checkNow"), {
                desk.send("registers/monitors/" + row.id + "/check", JSONObject().put("applyChanges", true), "check")
            }, enabled = desk.enabled)
            NessieButton(session.compliance("actions.recordCheck"), { editing = row.id }, enabled = desk.enabled)
        }
        if (editing == row.id) key(row.text("updatedAt")) { RegisterObservation(desk, row) { editing = "" } }
    }
    NessieSection(title = session.compliance("registers.changesHeading")) {
        if (changes.isEmpty()) NessieEmptyState(session.compliance("registers.noChanges"))
        for (row in changes) key(row.id) { RegisterEvent(desk, row, format) }
    }
}

@Composable
private fun RegisterEvent(desk: ComplianceScope, row: JSONObject, format: DateFormat) {
    val session = desk.session
    val reviewed = !row.isNull("acknowledgedAt")
    val state = session.compliance(if (reviewed) "registers.acknowledged" else "registers.needsReview")
    NessieValueRow(row.text("entityName") + " · " + row.text("registerCode"), state)
    val date = parseTime(row.text("detectedAt"))
    if (date == null) NessieNotice(row.text("summary")) else NessieValueRow(row.text("summary"), format.format(date))
    val published = row.text("publishedDate")
    if (published.isNotEmpty()) NessieNotice(financeDay(published, session.copy.locale))
    for (diff in row.rows("diffs")) {
        val transition = diff.text("before").ifEmpty { "—" } + " → " + diff.text("after").ifEmpty { "—" }
        NessieValueRow(diff.text("field"), transition)
    }
    if (!reviewed) NessieButton(session.compliance("actions.acknowledge"), {
        desk.send("registers/changes/" + row.id + "/acknowledge", JSONObject(), "changeAcknowledged")
    }, enabled = desk.enabled)
}

@Composable
private fun MonitorForm(desk: ComplianceScope, countries: List<JSONObject>, valid: () -> Boolean, cancel: () -> Unit) {
    val session = desk.session
    var entity by remember { mutableStateOf(desk.initial) }
    val fields = remember { mutableStateMapOf<String, String>() }
    var mode by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    FinanceUnsaved(!fields["externalCompanyId"].isNullOrEmpty() || mode.isNotEmpty())
    val code = desk.rows.firstOrNull { it.id == entity }?.text("countryCode")
    val country = countries.firstOrNull { it.text("countryCode") == code }
    val automatic = country?.rows("registers")?.any { it.optBoolean("supportsAutoApi") } == true
    val effective = if (!automatic && (mode.isEmpty() || mode == "auto_api")) "manual_portal" else mode
    val modes = (if (automatic) listOf("", "auto_api") else emptyList()) + listOf("manual_portal", "agent_check")
    val label = session.compliance("fields.monitorMode")
    NessieSection(title = session.compliance("registers.addTitle")) {
        ComplianceEntityPicker(desk, entity) { entity = it }
        ComplianceField(desk, "externalCompanyId", fields, required = true)
        NessieFormField(label) {
            NessieSelect(label, effective, { mode = it }, modes.map {
                NessieOption(it, session.compliance(if (it.isEmpty()) "registers.autoDetectMode" else "monitorModes.$it"))
            }, enabled = desk.enabled)
        }
        if (!automatic) NessieNotice(session.compliance("registers.manualOnlyHint"))
        if (invalid) NessieNotice(session.compliance("validation.requiredRegisterFields"))
        NessieButton(session.compliance("actions.saveMonitor"), {
            val company = fields["externalCompanyId"].orEmpty().trim()
            if (desk.rows.none { it.id == entity } || company.length !in 1..80) invalid = true
            else if (valid()) {
                val input = JSONObject().put("entityId", entity).put("externalCompanyId", company)
                    .put("enabled", true).put("pollIntervalHours", 6)
                if (effective.isNotEmpty()) input.put("monitorMode", effective)
                desk.send("registers/monitors", input, "monitorSaved")
            }
        }, variant = NessieButtonVariant.Primary, enabled = desk.enabled)
        NessieButton(session.finance("cancel"), cancel, enabled = desk.enabled)
    }
}

@Composable
private fun RegisterObservation(desk: ComplianceScope, row: JSONObject, cancel: () -> Unit) {
    val session = desk.session
    val names = listOf("legalName", "companyStatus", "vatStatus")
    val dates = listOf("accountsNextDue", "confirmationNextDue", "publishedDate")
    val fields = remember {
        mutableStateMapOf<String, String>().apply {
            for (name in names + dates) put(name, row.obj("lastSnapshot").text(name))
            put("publishedDate", desk.read.dashboard.text("asOfDate"))
        }
    }
    val start = remember { fields.toMap() }
    FinanceUnsaved(fields.toMap() != start)
    var invalid by remember { mutableStateOf(false) }
    fun save() {
        val snapshot = JSONObject()
        for (name in names + dates) {
            val text = fields[name].orEmpty().trim()
            if (name in dates && text.isNotEmpty() && runCatching { LocalDate.parse(text) }.isFailure) { invalid = true; return }
            snapshot.put(name, text.ifEmpty { null } ?: JSONObject.NULL)
        }
        val body = JSONObject().put("manualSnapshot", snapshot).put("recordedBy", "manual").put("applyChanges", true)
        desk.send("registers/monitors/" + row.id + "/check", body, "check")
    }
    NessieSection(title = session.compliance("actions.recordCheck")) {
        for (name in names) ComplianceField(desk, name, fields)
        for (name in dates) FinanceDayInput(session, session.compliance("fields.$name"), fields[name].orEmpty(),
            { fields[name] = it }, required = false, enabled = desk.enabled)
        if (invalid) NessieNotice(session.compliance("validation.invalidDate"))
        NessieButton(session.compliance("actions.saveCheck"), ::save, variant = NessieButtonVariant.Primary, enabled = desk.enabled)
        NessieButton(session.finance("cancel"), cancel, enabled = desk.enabled)
    }
}
