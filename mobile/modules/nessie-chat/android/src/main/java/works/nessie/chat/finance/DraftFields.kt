package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DraftFields(
    session: PageSession, value: DraftBuffer, change: (DraftBuffer) -> Unit, tab: String, editable: Boolean,
    current: () -> Boolean, pick: (String) -> Unit, errors: Map<String, String>,
) {
    val draft = value.content
    val raw = draft.raw
    fun update(content: DraftContent) { if (editable && current()) change(value.copy(content = content)) }
    fun error(path: String) = errors[path]?.let { session.draftText("validation." + it) }
    @Composable fun field(path: String, key: String) {
        val name = session.draftText("fields." + key)
        val kind = raw.draftAt(path).obj("source").text("kind")
        val help = if (kind in setOf("entered", "crm", "file")) session.draftText("provenance." + kind) else null
        if (editable) NessieFormField(name, isRequired = path.startsWith("lines."), help = help, error = error(path)) {
            if (key == "terms") NessieTextArea(draft[path], { update(draft.field(path, it)) }, name)
            else NessieTextField(draft[path], { update(draft.field(path, it)) }, name)
        } else if (draft[path].isNotEmpty()) {
            NessieValueRow(name, draft[path])
            if (help != null) NessieNotice(help)
        }
    }
    @Composable fun address(owner: String) {
        for (key in DraftContent.address) {
            val label = when (key) { "lines.0" -> "line1"; "lines.1" -> "line2"; else -> key }
            field("$owner.address.$key", label)
        }
    }
    @Composable fun commercial(owner: String) {
        for (key in DraftContent.commercial) field("$owner.$key", key)
        address(owner)
    }
    when {
        tab == "parties" -> {
            if (value.suggestion != null && raw.isNull("billTo") && editable) {
                // A draft started from a client's list takes that client by itself once it is read, as the web's does.
                val link = value.suggestion.customerLink()
                NessieSection {
                    DraftCustomer(session, link) { row, valid ->
                        NessieSpinner()
                        LaunchedEffect(row.link.id) {
                            if (valid() && current()) change(value.copy(suggestion = null,
                                content = draft.select("billTo", row.data.text("role"), value.suggestion)))
                        }
                    }
                }
            }
            for (slot in DraftContent.slots) {
                if (slot != "billTo" && raw.isNull("billTo")) continue
                val item = raw.optJSONObject(slot)
                NessieSection(title = session.draftText(slot)) {
                    NessieNotice(session.draftText((if (editable) "partyHint." else "readOnlyPartyHint.") + slot))
                    if (editable) {
                        NessieButton(session.draftText("chooseParty"), { pick(slot) })
                        if (slot != "billTo" && item != null) {
                            NessieButton(session.draftText("clearParty"), { update(draft.select(slot, "", null)) })
                        }
                    }
                    if (item == null) NessieNotice(session.draftText("noParty"))
                    else {
                        val link = item.obj("reference").customerLink()
                        DraftCustomer(session, link, item.text("role")) { row, valid ->
                            NessieValueRow(session.draftText("currentClient"), row.name.ifEmpty { session.customer("unnamedClient") })
                            NessieButton(session.customer("openClient"), { if (current() && valid()) session.open(link.crm) })
                            if (editable) DraftSuggestions(session, row, slot, { current() && valid() }) { path, field ->
                                update(DraftContent(raw.draftSet(path, field)))
                            }
                        }
                        if (slot == "deliveryContact") {
                            for (key in listOf("name", "email", "phone")) field("$slot.$key", key)
                        } else commercial("$slot.commercial")
                    }
                }
            }
            if (!raw.isNull("billTo")) NessieSection(title = session.draftText("serviceLocation")) {
                NessieNotice(session.draftText("serviceHint"))
                address("serviceLocation")
            }
        }
        raw.isNull("billTo") -> NessieEmptyState(session.draftText("chooseFirst"))
        tab == "document" -> {
            NessieSection(title = session.draftText("document")) {
                NessieFormField(session.draftText("fields.currency"), error = error("currency")) {
                    NessieSelect(session.cashText("choose"), draft["currency"], { update(draft.field("currency", it)) },
                        listOf(NessieOption("", session.cashText("none"))) + receiptCurrencies.map { NessieOption(it, it) },
                        enabled = editable)
                }
                for (key in listOf("issueDate", "dueDate")) {
                    FinanceDayInput(session, session.draftText("fields." + key), draft[key],
                        { update(draft.field(key, it)) }, required = false, enabled = editable)
                }
                field("terms", "terms")
            }
            NessieSection(title = session.draftText("issuer")) { commercial("issuerIntent") }
        }
        tab == "lines" -> {
            val lines = raw.rows("lines")
            NessieSection(title = session.draftText("lines")) {
                NessieNotice(session.draftText(if (draft["currency"].isEmpty()) "currencyMissing" else "moneyHint"))
            }
            for ((index, line) in lines.withIndex()) key(line.text("lineId")) {
                NessieSection(title = session.draftText("line", "number" to index + 1)) {
                    for (key in DraftContent.lineFields) field("lines.$index.$key", key)
                    DraftTax(session, draft, index, editable, errors, ::update)
                    if (editable) NessieButton(session.draftText("removeLine"),
                        { update(draft.remove("lines", index)) }, destructive = true)
                }
            }
            if (editable && lines.size < 1000) NessiePageMargin {
                NessieButton(session.draftText("addLine"), { update(draft.addLine()) }, fullWidth = true)
            }
        }
    }
}

internal fun JSONObject.customerLink() = CustomerLink(keys().asSequence().associateWith { text(it) })

@Composable
private fun DraftSuggestions(
    session: PageSession, row: CustomerRow, slot: String, valid: () -> Boolean, update: (String, JSONObject) -> Unit,
) {
    fun copy(key: String, value: String, path: String) {
        if (!valid()) return
        val source = JSONObject().put("kind", "crm").put("reference", row.data.obj("reference")).put("fieldKey", key)
            .put("recordVersion", row.data.opt("recordVersion") ?: JSONObject.NULL)
            .put("authorityVersion", row.origin.text("authorityVersion")).put("schemaVersion", row.data.text("schemaVersion"))
            .put("observedAt", row.origin.text("observedAt"))
        update(path, JSONObject().put("source", source).put("value", value))
    }
    if (row.name.isNotEmpty()) NessieButton(session.draftText("copyName"), {
        copy("displayName", row.name, if (slot == "deliveryContact") "$slot.name" else "$slot.commercial.legalName")
    })
    if (slot != "deliveryContact") return
    val redacted = row.data.getJSONArray("redactedKeys")
    val hidden = (0 until redacted.length()).map { redacted.getString(it) }.toSet()
    for (field in row.data.rows("contactFields")) {
        val type = field.text("type")
        if (type !in listOf("email", "phone") || field.text("key") in hidden) continue
        val list = field.optJSONArray("value")
        val values = if (list != null) (0 until list.length()).map { list.optString(it) } else listOf(field.text("value"))
        for (text in values.filter(String::isNotEmpty)) {
            NessieButton(session.draftText("copyContact", "value" to text), { copy(field.text("key"), text, "$slot.$type") })
        }
    }
}

@Composable
private fun DraftTax(
    session: PageSession, draft: DraftContent, index: Int, editable: Boolean, errors: Map<String, String>,
    update: (DraftContent) -> Unit,
) {
    val path = "lines.$index.tax"
    val value = draft.raw.draftAt(path).obj("value")
    val mode = value.text("mode")
    val rows = value.rows("components")
    val choices = listOf("none", "exclusive", "inclusive")
    fun error(key: String) = errors[key]?.let { session.draftText("validation." + it) }
    NessieFormField(session.draftText("fields.tax"), isRequired = true, error = error(path)) {
        NessieSelect(session.draftText("tax.choose"), mode, {
            val rates = if (it != "none" && rows.isEmpty()) listOf(DraftContent.rate()) else rows
            update(draft.tax(index, it, rates))
        }, choices.map { NessieOption(it, session.draftText("tax." + it)) }, enabled = editable)
    }
    for ((i, rate) in rows.withIndex()) {
        val label = session.draftText("fields.rate", "number" to i + 1)
        NessieFormField(label, isRequired = true, error = error("$path.$i")) {
            NessieTextField(rate.text("ratePercent"), { text ->
                val changed = rows.toMutableList()
                changed[i] = rate.draftSet("ratePercent", text)
                update(draft.tax(index, mode, changed))
            }, label, enabled = editable)
        }
        if (editable) NessieButton(session.draftText("removeTax"), {
            update(draft.tax(index, mode, rows.filterIndexed { n, _ -> n != i }))
        })
    }
    if (editable && mode in choices.drop(1) && rows.size < (if (mode == "inclusive") 1 else 10)) {
        NessieButton(session.draftText("addTax"), { update(draft.tax(index, mode, rows + DraftContent.rate())) })
    }
}
