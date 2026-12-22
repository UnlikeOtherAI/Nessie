package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID

internal fun PageSession.draftText(key: String, vararg args: Pair<String, Any?>) = finance("drafts." + key, *args)
internal const val DRAFT_ROOT = "/finance/live/drafts"
private val draftFilter = setOf("authorityBindingId", "nativeObjectId", "nativeRecordId")

@Composable
internal fun FinanceDrafts(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    val uri = session.uri
    val id = uri.pathSegments.getOrNull(3)?.lowercase()
    val invoices = uri.getQueryParameter("tab") == "drafts"
    val title = if (id == null) session.draftText("title") else session.draftText("editorTitle")
    var choosing by remember { mutableStateOf(false) }
    FinanceScreen(session, title, actions) {
        if (id != null) InvoiceDraftEditor(session, sessionId, id, actions)
        else FinanceRead(session, actions, { session.financeBooks() }) { books, current ->
            when {
                books.drafts == null -> {
                    val state = if (books.failed) "unavailable" else "denied"
                    NessieErrorState(session.draftText("states." + state), onRetry = actions::refresh)
                }
                choosing -> {
                    NessiePageMargin { NessieButton(session.draftText("cancel"), { choosing = false }) }
                    CustomerDirectory(session, rememberActions()) { row ->
                        if (current()) session.open(books.entities.path(row.link.drafts))
                    }
                }
                else -> DraftInventory(session, sessionId, books, invoices, current) { choosing = true }
            }
        }
    }
}

@Composable
private fun DraftInventory(
    session: PageSession, sessionId: String, books: FinanceBooks, invoices: Boolean,
    current: () -> Boolean, choose: () -> Unit,
) {
    val uri = session.uri
    val params = uri.queryParameterNames.associateWith { uri.getQueryParameter(it).orEmpty() }
    val filter = if (params.containsKey("authorityBindingId")) CustomerLink(params.filterKeys { it in draftFilter } +
        mapOf("provider" to "deepcrm", "teamId" to session.route.team, "organizationId" to session.route.organization)) else null
    val create = books.drafts?.obj("actions")?.optBoolean("create") == true
    if (invoices && books.allows("invoice")) InvoiceStages(session, books.entities, "drafts", current)
    if (create) NewFinanceDraft(session, sessionId, books, current, filter,
        if (invoices) session.finance("headerActions.newInvoice") else session.draftText("new"))
    var showing by remember { mutableStateOf(false) }
    NessieSection {
        if (filter != null) {
            DraftCustomer(session, filter) { row, _ ->
                NessieNotice(session.draftText("clientFilterNamed", "name" to row.name))
            }
        }
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }) {
            NessieNotice(session.draftText("inventoryIntro"))
            if (filter != null) {
                NessieNotice(session.draftText("savedNamesHint"))
                NessieButton(session.draftText("all"), { if (current()) session.open(books.entities.path(DRAFT_ROOT)) })
            }
            NessieButton(session.customer("chooseAgain"), { if (current()) choose() })
        }
    }
    key(books.entities.id) {
        FinanceRead(session, rememberActions(), {
            val limit = params["limit"]?.toInt() ?: 25
            val query = params.filterKeys { it !in setOf("trail", "entityId", "tab") } + ("limit" to limit.toString())
            val page = session.draftInventory(books.entities.path(clientsQuery("drafts", query)), limit)
            if (filter != null) require(page.rows("drafts").all {
                it.obj("billTo").obj("reference").financeSame(JSONObject(filter.reference))
            })
            page
        }) { page, valid ->
            val rows = page.rows("drafts")
            if (rows.isEmpty()) {
                val key = if (filter != null) "emptyFiltered" else if (create) "empty" else "emptyReadOnly"
                NessieEmptyState(session.draftText(key))
            } else NessieSection(title = session.draftText("title")) {
                for (row in rows) {
                    val name = row.draftAt("billTo.commercial.legalName").text("value").ifEmpty { session.draftText("unnamed") }
                    val date = financeDay(row.text("savedAt").take(10), session.copy.locale)
                    NessieListRow(name, subtitle = session.draftText("intent") + " · " + date,
                        accessory = NessieRowAccessory.Chevron, onClick = {
                            if (current() && valid()) session.open(books.entities.path(DRAFT_ROOT + "/" + row.id))
                        })
                }
            }
            val next = page.text("nextAfterId")
            val trail = params["trail"]?.split(',') ?: listOfNotNull(params["afterId"])
            fun go(stack: List<String>) {
                val query = params + mapOf("afterId" to stack.lastOrNull(), "trail" to stack.joinToString(","))
                if (current() && valid()) session.open(clientsQuery(requireNotNull(uri.path), query))
            }
            if (next.isNotEmpty() || trail.isNotEmpty()) NessiePageMargin {
                NessiePager(trail.size + 1, next.isNotEmpty(), { go(trail.dropLast(1)) }, { go(trail + next) })
            }
        }
    }
}

@Composable
internal fun InvoiceStages(session: PageSession, entities: FinanceEntities, selected: String, current: () -> Boolean) {
    NessieTabStrip(selected, { if (current()) session.open(entities.path("/finance/live/invoices?tab=" + it)) },
        listOf("issued", "drafts", "prepared").map { NessieTab(it, session.summaryText("stages." + it)) })
}

@Composable
internal fun DraftCustomer(
    session: PageSession, link: CustomerLink, expected: String? = null,
    content: @Composable (CustomerRow, () -> Boolean) -> Unit,
) {
    key(link.financePath) {
        val reader = CustomerRead(session, link, "business", "", null, null)
        val actions = rememberActions()
        FinanceRead(session, actions, reader::load, retireOnRenewal = true) { result, valid ->
            val row = result.rows.singleOrNull()
            if (row != null && row.link.reference == link.reference && (expected == null || expected == row.data.text("role"))) {
                content(row, valid)
            } else {
                NessieNotice(session.customer("states." + result.state.ifEmpty { "source_changed" }), tone = NessieTone.Warning)
                NessieNotice(session.draftText("retainedHint"))
                NessieButton(session.draftText("retry"), actions::refresh)
            }
        }
    }
}

@Composable
internal fun NewFinanceDraft(
    session: PageSession, sessionId: String, books: FinanceBooks, current: () -> Boolean, filter: CustomerLink? = null,
    title: String = session.finance("headerActions.newInvoice"),
) {
    val context = LocalContext.current
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    NessiePageMargin {
        NessieButton(title, {
            if (!busy && current()) {
                busy = true
                scope.launch {
                    try {
                        val id = UUID.randomUUID().toString()
                        val workspace = DraftWorkspace(context, session, sessionId, books, id)
                        val content = session.defaultDraft(books)
                        if (current()) {
                            workspace.persist(DraftBuffer(content, suggestion = filter?.let { JSONObject(it.reference) }))
                            if (current()) session.open(books.entities.path("$DRAFT_ROOT/$id"))
                        }
                    } catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { failed = true }
                    finally { busy = false }
                }
            }
        }, variant = NessieButtonVariant.Primary, enabled = !busy, fullWidth = true)
    }
    if (failed) NessieErrorState(session.draftText("states.storage"), layout = NessieStateLayout.Inline)
}

private suspend fun PageSession.defaultDraft(books: FinanceBooks): DraftContent {
    var currency = books.entities.rows.firstOrNull { it.id == books.entities.id }?.text("currency").orEmpty()
    var content = DraftContent()
    if (books.allows("issuer") && books.ledger != null) {
        val query = "$FINANCE_API/native/issuer?ledgerId=" + books.ledger
        val issuer = try { get(books.entities.path(query)) } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { null }
        val configuration = issuer?.obj("configuration")
        val ref = configuration?.obj("reference")
        if (issuer != null && configuration != null && ref?.text("teamId") == route.team &&
            ref.text("organizationId") == route.organization) {
            val code = configuration.text("defaultCurrencyCode")
            if (code in receiptCurrencies) currency = code
            val appearance = issuer.obj("appearance")
            if (!appearance.isNull("defaultDueDays")) {
                val today = LocalDate.now(ZoneOffset.UTC)
                content = content.field("issueDate", today.toString())
                    .field("dueDate", today.plusDays(appearance.getLong("defaultDueDays")).toString())
            }
            content = content.field("terms", appearance.text("defaultTerms").trim())
        }
    }
    return content.field("currency", currency)
}
