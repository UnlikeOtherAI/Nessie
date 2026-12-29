package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The item whose text is open in a sheet. */
internal data class StoreItemTarget(val id: String, val title: String)

/** `/admin/agent-store/:slug`: one listing, what it carries, and adding it to the team. */
@Composable
internal fun StoreListingScreen(session: AdminSession, slug: String) {
    var tab by remember { mutableStateOf(session.query["tab"] ?: "about") }
    var group by remember { mutableStateOf(session.query["group"].orEmpty()) }
    var item by remember { mutableStateOf<StoreItemTarget?>(null) }
    var installing by remember {
        mutableStateOf(session.query["install"] == slug || session.query["add"] == "true")
    }
    var listing by remember { mutableStateOf<JSONObject?>(null) }
    var missing by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    val path = "$STORE_LISTINGS_API/" + segment(slug)

    LaunchedEffect(revision, LocalGrantRevision.current) {
        try {
            listing = session.get(path)
            failure = null
            missing = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (refused: Exception) {
            val page = refused as? PageFailure
            if (page?.code == "HTTP_404" || page?.detail?.text("code") == "AGENT_STORE_LISTING_NOT_FOUND") {
                missing = true
            } else {
                failure = session.adminText("agentStore.listing.loadError")
            }
        }
    }

    val answer = listing
    val name = answer?.text("name").orEmpty()
    AdminScreen(session.page, name.ifEmpty { session.adminText("agentStore.listing.fallbackTitle") }) {
        val problem = failure
        when {
            missing -> NessieEmptyState(session.adminText("agentStore.listing.notFound"))
            answer != null -> {
                if (problem != null) StoreBlock { NessieNotice(problem, tone = NessieTone.Danger) }
                StoreListingHeader(session, answer)
                StoreListingByline(session, answer)
                StoreListingAdding(session, answer) { installing = true }
                val tabs = buildList {
                    add(NessieTab("about", session.adminText("agentStore.listing.tabAbout")))
                    add(NessieTab("inside", session.adminText("agentStore.listing.tabInside")))
                    add(NessieTab("checks", session.adminText("agentStore.listing.tabChecks")))
                    add(NessieTab("versions", session.adminText("agentStore.listing.tabVersions")))
                    if (answer.optJSONObject("manage") != null) {
                        add(NessieTab("manage", session.adminText("agentStore.listing.tabManage")))
                    }
                }
                val shown = if (tabs.any { it.value == tab }) tab else "about"
                NessieTabStrip(shown, {
                    tab = it
                    group = ""
                }, tabs)

                fun openGroup(chosen: String) {
                    group = chosen
                    tab = "inside"
                }

                when (shown) {
                    "inside" -> StoreLoad(
                        "items", { session.get("$path/items") },
                        { session.adminText("agentStore.listing.insideLoadError") },
                    ) { data ->
                        StoreInsideSection(session, data.rows("items"), group) { entry ->
                            item = StoreItemTarget(entry.id, entry.text("title"))
                        }
                    }
                    "checks" -> StoreChecksSection(
                        session, answer,
                        showItem = { id, title -> item = StoreItemTarget(id, title) },
                        showInstructions = { openGroup("instructions") },
                    )
                    "versions" -> StoreListingVersions(session, answer)
                    "manage" -> StoreListingManage(session, answer) { revision++ }
                    else -> StoreAboutSection(session, answer) { openGroup(it) }
                }
            }
            problem != null -> NessieErrorState(problem, onRetry = { revision++ })
            else -> NessieSpinner()
        }
    }

    val open = item
    NessieSheet(
        open?.title.orEmpty(), isPresented = open != null, onClose = { item = null },
        size = NessieSheetSize.Large,
    ) {
        if (open != null) StoreItemText(session, path, open.id)
    }
    NessieSheet(
        StoreInstallTarget(slug, name).title(session), isPresented = installing, onClose = { installing = false },
        size = NessieSheetSize.Large,
    ) {
        when {
            answer == null -> NessieSpinner()
            answer.text("status") == "listed" && answer.obj("viewer").opt("canInstall") == true ->
                StoreInstallForm(session, slug) { installing = false }
            else -> StoreBlock {
                NessieNotice(session.adminText("agentStore.listing.cannotCreate"), tone = NessieTone.Warning)
            }
        }
    }
}

@Composable
private fun StoreListingByline(session: AdminSession, listing: JSONObject) {
    val publisher = listing.text("publisherName")
    val published = listing.text("publishedAt")
    if (published.isEmpty()) return
    val by = if (publisher.isEmpty()) ""
    else session.adminText("agentStore.listing.publishedBy", "name" to publisher)
    val line = if (listing.isNull("version")) ""
    else session.adminText(
        "agentStore.listing.versionLine",
        "date" to session.storeDate(published), "number" to listing.optInt("version"),
    )
    val text = storeJoined(listOf(by, line))
    if (text.isNotEmpty()) StoreNote(text)
}

@Composable
private fun StoreListingAdding(session: AdminSession, listing: JSONObject, add: () -> Unit) {
    val installs = listing.rows("installs")
    val canAdd = listing.obj("viewer").opt("canInstall") == true
    if (listing.text("status") != "listed") {
        StoreNote(session.adminText("agentStore.listing.notListedNotice"))
    } else {
        if (installs.isNotEmpty()) {
            NessieSection(title = session.adminText("agentStore.listing.inTeamAs")) {
                for (agent in installs) key(agent.text("agentId")) {
                    NessieListRow(
                        agent.text("agentName"), leading = NessieRowLeading.Icon(NessieIconName.Bot),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("/admin/agents/" + segment(agent.text("agentId"))) },
                    )
                }
            }
        }
        StoreBlock {
            val label = if (installs.isEmpty()) session.adminText("agentStore.listing.addToTeam")
            else session.adminText("agentStore.listing.addAnother")
            NessieButton(
                label, add,
                variant = if (installs.isEmpty()) NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
                fullWidth = true, enabled = canAdd,
            )
            if (!canAdd) {
                NessieNotice(session.adminText("agentStore.listing.cannotCreate"), tone = NessieTone.Neutral)
            }
        }
    }
    if (!listing.isNull("installCount")) {
        StoreNote(session.adminPlural("agentStore.card.addedBy", listing.optInt("installCount")))
    }
}

@Composable
private fun StoreListingVersions(session: AdminSession, listing: JSONObject) {
    NessieSection {
        for (version in listing.rows("versions").sortedByDescending { it.optInt("number") }) {
            key(version.optInt("number")) {
                val state = if (version.opt("current") == true) {
                    session.adminText("agentStore.listing.versionCurrent")
                } else {
                    session.adminText("agentStore.listing.versionReplaced")
                }
                NessieListRow(
                    session.adminText(
                        "agentStore.listing.versionRow",
                        "date" to session.storeDate(version.text("publishedAt")),
                        "number" to version.optInt("number"),
                    ),
                    subtitle = version.text("changeNote").ifEmpty { null }, meta = state, subtitleLines = 12,
                )
            }
        }
    }
}

/** The whole text of one item of a listing. */
@Composable
private fun StoreItemText(session: AdminSession, path: String, itemId: String) {
    StoreLoad(
        itemId, { session.get("$path/items/" + segment(itemId)) },
        { session.adminText("agentStore.listing.itemLoadError") },
    ) { data ->
        StoreCodeText(session, data.text("text"))
    }
}
