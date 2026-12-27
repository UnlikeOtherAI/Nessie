package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal suspend fun PageSession.suggestReceipt(id: String, retry: Boolean) {
    post(booked("$FINANCE_API/cash/receipts/$id/category-suggestion"), JSONObject().put("retry", retry).put("allowImageProcessing", true))
}

private fun PageSession.category(key: String, vararg args: Pair<String, Any?>) = finance("cash.receiptCategory.$key", *args)

@Composable
internal fun ReceiptCategory(session: PageSession, row: JSONObject, current: () -> Boolean, refresh: () -> Unit) {
    val actions = rememberActions()
    FinanceRead(session, actions, {
        session.financeRead("cash/receipts/" + row.id + "/category").apply {
            val categories = getJSONArray("categories")
            require(getString("receiptId") == row.id && getInt("revision") == row.getInt("revision") &&
                categories.length() == categories.rows().size && categories.rows().all { financeId(it.id) })
        }
    }) { data, valid ->
        val allowed = { current() && valid() }
        val applied = data.obj("applied")
        val suggestion = data.obj("suggestion").takeIf { it.optBoolean("current") && applied.id.isEmpty() } ?: JSONObject()
        val categories = data.rows("categories")
        val editable = data.optBoolean("editable") && data.optBoolean("write")
        var choice by remember { mutableStateOf<String?>(null) }
        FinanceUnsaved(editable && choice != null && choice != if (applied.optBoolean("archived")) "" else applied.id)
        if (data.optBoolean("split") || editable || applied.id.isNotEmpty() || !suggestion.isNull("category")) {
            NessieSection(title = session.category("title")) {
                if (applied.id.isNotEmpty()) {
                    val suffix = if (applied.optBoolean("archived")) " · " + session.finance("cashLabels.archived") else ""
                    NessieValueRow(session.cashText("category"), applied.text("name") + suffix)
                    if (data.isNull("entryId") && editable) NessieNotice(session.category("carried"))
                }
                if (data.optBoolean("split")) {
                    NessieNotice(session.category("split"))
                } else {
                    if (applied.id.isEmpty()) {
                        ReceiptSuggestion(session, row, data, suggestion, allowed, actions) { choice = it }
                    }
                    if (editable && categories.isNotEmpty()) {
                        val original = if (applied.optBoolean("archived")) "" else applied.id
                        val blank = if (applied.id.isEmpty()) session.cashText("choose") else session.finance("cashLabels.uncategorized")
                        val options = categories.map { NessieOption(it.id, it.text("name")) }
                        NessieFormField(session.category("choose")) {
                            NessieSelect(blank, choice ?: original, { choice = it }, listOf(NessieOption("", blank)) + options)
                        }
                        val id = choice
                        val command = if (id != null && id != applied.id && (id.isEmpty() || categories.any { it.id == id })) {
                            CashReceiptAccess(row).command("categoriseReceipt")
                                .put("categoryId", if (id.isEmpty()) JSONObject.NULL else id)
                                .put("entryId", data.opt("entryId") ?: JSONObject.NULL)
                        } else null
                        CashSave(session, session.category("save"), command, allowed) { refresh() }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReceiptSuggestion(
    session: PageSession, row: JSONObject, data: JSONObject, suggestion: JSONObject, allowed: () -> Boolean,
    actions: PageActions, choose: (String) -> Unit,
) {
    val proposed = suggestion.obj("category")
    val state = suggestion.text("state")
    val block = data.text("blocked")
    val editable = data.optBoolean("editable") && data.optBoolean("write")
    val messages = mapOf("no_categories" to "noCategories", "manual_xml" to "manualXml", "no_model" to "noModel",
        "model_cannot_read_images" to "noPictures", "failed" to "failed", "no_match" to "noMatch",
        "unreadable" to "unreadable", "running" to "reading")
    messages[block.ifEmpty { state }]?.let { NessieNotice(session.category(it)) }
    if (block == "no_categories" && editable) {
        NessieListRow(session.category("addCategories"), accessory = NessieRowAccessory.Chevron, onClick = {
            if (allowed()) session.open("/admin/finance?section=labels")
        })
    }
    if (proposed.id.isNotEmpty()) {
        val name = "category" to proposed.text("name")
        NessieListRow(session.category("suggested", name), subtitle = suggestion.text("reason"))
        if (editable && data.rows("categories").any { it.id == proposed.id }) {
            NessieButton(session.category("use", name), { choose(proposed.id) })
        }
    }
    val facts = suggestion.obj("read")
    val read = facts.obj("money")
    val money = row.obj("money")
    if (!facts.isNull("money") && (read.text("currency") != money.text("currency") || read.text("amount") != money.text("amount"))) {
        NessieNotice(session.category("amountDiffers", "read" to financeAmount(read, session.copy.locale),
            "entered" to financeAmount(money, session.copy.locale)), tone = NessieTone.Warning)
    }
    if (!facts.isNull("date") && facts.text("date") != row.text("date")) {
        NessieNotice(session.category("dateDiffers", "read" to facts.text("date"), "entered" to row.text("date")),
            tone = NessieTone.Warning)
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (editable && block.isEmpty() && (state.isEmpty() || state == "failed")) {
        NessieNotice(session.category("readNotice"))
        NessieButton(session.category(if (state == "failed") "again" else "suggest"), {
            if (allowed()) actions.submit("suggest", session.category("failed")) {
                session.suggestReceipt(row.id, retry = state == "failed")
                if (allowed()) actions.refresh()
            }
        }, enabled = actions.busy == null)
    }
}
