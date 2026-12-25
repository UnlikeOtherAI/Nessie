package works.nessie.chat

import android.content.ClipData
import android.content.Intent
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private enum class AgentTemplateConfirm { Publish, Withdraw, Discard }

/** `/admin/advanced/agent-templates/:key`: the working copy, its check, and publishing it. */
@Composable
internal fun AgentTemplateScreen(session: AdminSession, templateKey: String) {
    var tab by remember { mutableStateOf(session.query["tab"] ?: "team") }
    var detail by remember { mutableStateOf<JSONObject?>(null) }
    var missing by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf("") }
    var actionError by remember { mutableStateOf<String?>(null) }
    var published by remember { mutableStateOf(false) }
    var savedRevision by remember { mutableStateOf<Int?>(null) }
    var confirm by remember { mutableStateOf<AgentTemplateConfirm?>(null) }
    var more by remember { mutableStateOf(false) }
    var uploading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val path = "$AGENT_TEMPLATES_API/" + segment(templateKey)

    suspend fun read() {
        try {
            detail = session.get(path)
            failure = null
            missing = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (refused: Exception) {
            if ((refused as? PageFailure)?.code == "HTTP_404") missing = true
            else failure = session.adminText("agentStore.templates.loadError")
        }
    }

    val answer = detail
    val checking = answer?.obj("check")?.text("state") in listOf("pending", "checking")
    LaunchedEffect(attempt, LocalGrantRevision.current) { read() }
    LaunchedEffect(checking) {
        while (checking) {
            delay(2_000)
            read()
        }
    }

    fun act(name: String, work: suspend () -> Unit) {
        if (busy.isNotEmpty()) return
        busy = name
        actionError = null
        published = false
        scope.launch {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                actionError = agentTemplateProblems(refused, session.adminText("agentStore.templates.actionFailed"))
            } finally {
                busy = ""
            }
        }
    }

    fun confirmed(chosen: AgentTemplateConfirm) {
        val revision = JSONObject().put("revision", answer?.optInt("revision") ?: 0)
        when (chosen) {
            AgentTemplateConfirm.Publish -> act("publish") {
                session.post("$path/publish", revision)
                published = true
                read()
            }
            AgentTemplateConfirm.Withdraw -> act("more") {
                session.post("$path/withdraw")
                read()
            }
            AgentTemplateConfirm.Discard -> act("more") {
                if (session.delete(path).opt("remains") == true) read()
                else session.open("/admin/advanced/agent-templates")
            }
        }
    }

    fun download() {
        act("more") {
            val name = "$templateKey.nessie-agent.zip"
            val file = pageCacheFile(session.page.download("$path/package", name), context.cacheDir)
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", file)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "application/zip"
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri(name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            if (session.page.active()) context.openSystemChooser(intent, name)
        }
    }

    val draft = answer?.obj("draft")
    val title = draft?.let { agentTemplateName(it, it.text("lead")) }
        ?: session.adminText("agentStore.templates.title")
    val withdraw = if (answer?.opt("hasBuiltIn") == true) {
        session.adminText("agentStore.templates.backToShipped")
    } else {
        session.adminText("agentStore.templates.stopOffering")
    }

    AdminScreen(session.page, title) {
        val problem = failure
        when {
            missing -> NessieEmptyState(session.adminText("agentStore.templates.notFound"))
            answer != null && draft != null -> {
                if (problem != null) StoreBlock { NessieNotice(problem, tone = NessieTone.Danger) }
                val state = agentTemplateState(
                    answer.text("live"), answer.opt("hasUnpublishedChanges") == true,
                )
                NessieSection {
                    NessieListRow(
                        session.adminText("agentStore.templates.state." + state),
                        subtitle = session.agentTemplateTeamsGet(answer), titleLines = 4, subtitleLines = 6,
                    )
                }
                if (draft.text("summary").isNotEmpty()) StoreNote(draft.text("summary"))

                val block = agentTemplatePublishBlock(answer)
                val revision = answer.optInt("revision")
                val failed = block !in
                    listOf(null, "not_checked", "checking", "check_could_not_finish", "nothing_to_publish")
                val canRun = revision > 0 && block != "checking" &&
                    (tab == "check" || block == "not_checked" || block == "check_could_not_finish")
                StoreBlock {
                    if (block == null) {
                        NessieNotice(
                            session.adminText("agentStore.templates.block.ready"), tone = NessieTone.Success,
                        )
                        val publish = if (busy == "publish") {
                            session.adminText("agentStore.templates.publishing")
                        } else {
                            session.adminText("agentStore.templates.publish")
                        }
                        NessieButton(
                            publish, { confirm = AgentTemplateConfirm.Publish },
                            variant = NessieButtonVariant.Primary, fullWidth = true,
                            isLoading = busy == "publish", enabled = busy.isEmpty(),
                        )
                    } else if (block != "nothing_to_publish") {
                        NessieNotice(
                            session.adminText("agentStore.templates.block." + block),
                            tone = if (failed) NessieTone.Danger else NessieTone.Info,
                        )
                        if (failed && tab != "check") {
                            NessieButton(
                                session.adminText("agentStore.templates.check.see"), { tab = "check" },
                                fullWidth = true,
                            )
                        }
                    }
                    if (canRun) {
                        val checkLabel = if (answer.optJSONObject("check") == null) {
                            session.adminText("agentStore.templates.check.run")
                        } else {
                            session.adminText("agentStore.templates.check.again")
                        }
                        NessieButton(
                            checkLabel,
                            {
                                act("check") {
                                    session.post("$path/check", JSONObject().put("revision", revision))
                                    read()
                                }
                            },
                            variant = if (block == null) NessieButtonVariant.Secondary
                            else NessieButtonVariant.Primary,
                            fullWidth = true, isLoading = busy == "check", enabled = busy.isEmpty(),
                        )
                    }
                    actionError?.let { NessieNotice(it, tone = NessieTone.Danger) }
                    if (published) {
                        NessieNotice(
                            session.adminText("agentStore.templates.published", "name" to title),
                            tone = NessieTone.Success,
                        )
                    }
                    NessieButton(
                        session.adminText("agentStore.templates.uploadVersion"), { uploading = true },
                        icon = NessieIconName.Upload, fullWidth = true, enabled = busy.isEmpty(),
                    )
                    NessieButton(
                        session.adminText("agentStore.templates.more"), { more = true },
                        variant = NessieButtonVariant.Plain, fullWidth = true, isLoading = busy == "more",
                        enabled = busy.isEmpty(),
                    )
                }

                NessieTabStrip(
                    tab,
                    {
                        tab = it
                        savedRevision = null
                    },
                    listOf(
                        NessieTab("team", session.adminText("agentStore.templates.tabs.team")),
                        NessieTab("listing", session.adminText("agentStore.templates.tabs.listing")),
                        NessieTab("after", session.adminText("agentStore.templates.tabs.after")),
                        NessieTab("check", session.adminText("agentStore.templates.tabs.check")),
                        NessieTab("changes", session.adminText("agentStore.templates.tabs.changes")),
                    ),
                )
                when (tab) {
                    "listing", "after" -> key(tab, revision) {
                        AgentTemplateOfferForm(session, answer, tab, savedRevision == revision) { saved ->
                            detail = saved
                            savedRevision = saved.optInt("revision")
                        }
                    }
                    "check" -> AgentTemplateCheck(session, answer) { tab = "after" }
                    "changes" -> AgentTemplateChangesList(session, answer)
                    else -> AgentTemplateTeam(session, answer)
                }
            }
            problem != null -> NessieErrorState(problem, onRetry = { attempt++ })
            else -> NessieSpinner()
        }
    }

    NessieActions(
        session.adminText("agentStore.templates.more"), isPresented = more, onClose = { more = false },
        items = buildList {
            add(
                NessieMenuItem(session.adminText("agentStore.templates.download")) {
                    more = false
                    download()
                },
            )
            if (answer?.text("live") == "published") {
                add(
                    NessieMenuItem(withdraw, destructive = true) {
                        more = false
                        confirm = AgentTemplateConfirm.Withdraw
                    },
                )
            } else if ((answer?.optInt("revision") ?: 0) > 0) {
                add(
                    NessieMenuItem(session.adminText("agentStore.templates.discard"), destructive = true) {
                        more = false
                        confirm = AgentTemplateConfirm.Discard
                    },
                )
            }
        },
    )
    val chosen = confirm
    val builtIn = answer?.opt("hasBuiltIn") == true
    val (confirmTitle, confirmLabel) = when (chosen) {
        AgentTemplateConfirm.Publish -> session.adminText("agentStore.templates.confirm.publishTitle") to
            session.adminText("agentStore.templates.publish")
        AgentTemplateConfirm.Discard -> session.adminText("agentStore.templates.discard").let { it to it }
        else -> withdraw to withdraw
    }
    val subject = "name" to title
    val message = when {
        chosen == AgentTemplateConfirm.Publish -> session.adminText("agentStore.templates.confirm.publish", subject)
        chosen == AgentTemplateConfirm.Discard && builtIn ->
            session.adminText("agentStore.templates.confirm.discardBuiltIn", subject)
        chosen == AgentTemplateConfirm.Discard -> session.adminText("agentStore.templates.confirm.discard", subject)
        builtIn -> session.adminText("agentStore.templates.confirm.backToShipped", subject)
        else -> session.adminText("agentStore.templates.confirm.stopOffering", subject)
    }
    NessieConfirm(
        isPresented = chosen != null, title = confirmTitle, confirmTitle = confirmLabel,
        cancelTitle = session.adminText("agentStore.templates.cancel"),
        onConfirm = {
            confirm = null
            chosen?.let { confirmed(it) }
        },
        onDismiss = { confirm = null },
        message = message, destructive = chosen != AgentTemplateConfirm.Publish,
    )
    NessieSheet(
        session.adminText("agentStore.templates.uploadDialog.title"), isPresented = uploading,
        onClose = { uploading = false }, size = NessieSheetSize.Large,
    ) {
        AgentTemplateUploadSheet(session, title) { key ->
            uploading = false
            if (key == templateKey) {
                tab = "check"
                attempt++
            } else {
                session.open(agentTemplatePath(key) + "?tab=check")
            }
        }
    }
}

private fun AdminSession.agentTemplateTeamsGet(detail: JSONObject): String {
    val draft = detail.obj("draft")
    return when {
        detail.text("live") == "published" -> adminText(
            "agentStore.templates.teamsGet.published",
            "date" to storeDate(detail.text("publishedAt")), "number" to detail.optInt("publishedNumber"),
        )
        detail.text("live") == "shipped" -> adminText("agentStore.templates.teamsGet.shipped")
        draft.text("placement") == "sub_agent" -> adminText("agentStore.templates.teamsGet.noneSubAgent")
        draft.text("interface") == "family" -> adminText("agentStore.templates.teamsGet.noneStoreFamily")
        else -> adminText("agentStore.templates.teamsGet.noneStoreWork")
    }
}
