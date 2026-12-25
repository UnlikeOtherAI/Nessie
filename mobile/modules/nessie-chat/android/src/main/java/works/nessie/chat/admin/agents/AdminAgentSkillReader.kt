package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val START = "SKILL.md"
private const val PART = "20000"

private class AdminAgentSkillText(val document: JSONObject, val words: String)

/** The words of one skill, and the files it refers to. */
@Composable
internal fun AdminAgentSkillReader(session: AdminSession, base: String, skill: String) {
    var file by remember(skill) { mutableStateOf(START) }
    var text by remember(skill, file) { mutableStateOf<AdminAgentSkillText?>(null) }
    var failed by remember(skill, file) { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(skill, file, attempt) {
        failed = false
        try {
            text = readSkill(session, base + "/catalogue/" + segment(skill), file)
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            failed = true
        }
    }
    if (file != START) NessieSection {
        NessieListRow(
            session.adminText("platformSkills.back"), subtitle = file,
            leading = NessieRowLeading.Icon(NessieIconName.Back), onClick = { file = START },
        )
    }
    val read = text
    when {
        read != null -> {
            adminAgentSkillClass(session, read.document.text("classification"))?.let { known ->
                NessiePageMargin { NessiePill(known) }
            }
            AdminAgentMarkdown(session, read.words)
            val references = read.document.agentTexts("references")
            if (references.isNotEmpty()) NessieSection(title = session.adminText("platformSkills.references")) {
                for (path in references) key(path) {
                    NessieListRow(
                        path, leading = NessieRowLeading.Icon(NessieIconName.File),
                        accessory = NessieRowAccessory.Chevron, onClick = { file = path },
                    )
                }
            }
            read.document.optJSONObject("source")?.let { SkillSource(session, it) }
            if (session.viewer.superAdmin) {
                AdminAgentButton(session.adminText("platformSkills.editInSkills"), icon = NessieIconName.Pencil) {
                    session.open("/admin/advanced/skills/" + segment(skill))
                }
            }
        }
        failed -> NessieErrorState(
            session.adminText("platformSkills.loadError"), layout = NessieStateLayout.Inline,
            onRetry = { attempt++ },
        )
        else -> NessieSkeleton(variant = NessieSkeletonVariant.Detail, count = 4)
    }
}

/** Where a skill came from, who wrote it, and the terms it is used under. */
@Composable
private fun SkillSource(session: AdminSession, source: JSONObject) {
    val repository = source.text("repository")
    val authors = agentJoined(source.agentTexts("authors").joinToString(", "), source.text("license"))
    NessieSection(title = session.adminText("platformSkills.sourceTitle")) {
        NessieListRow(
            repository,
            subtitle = agentJoined(
                authors, session.adminText("platformSkills.sourceCommit", "commit" to source.text("commit")),
                source.text("changes"), separator = "\n",
            ),
            leading = NessieRowLeading.Icon(NessieIconName.ExternalLink), subtitleLines = 8,
            onClick = { session.openExternal(repository) },
        )
        source.optJSONObject("distribution")?.let { distribution ->
            val place = distribution.text("repository")
            val version = distribution.text("commit")
            NessieListRow(
                session.adminText("platformSkills.distribution"), subtitle = agentJoined(place, version),
                leading = NessieRowLeading.Icon(NessieIconName.ExternalLink),
                onClick = { session.openExternal("$place/tree/$version") },
            )
        }
    }
    val notices = source.agentTexts("notices")
    if (notices.isNotEmpty()) {
        NessieSectionHeader(session.adminText("platformSkills.licenseNotices"))
        AdminAgentLine(notices.joinToString("\n"))
    }
    source.rows("licenseNotices").forEachIndexed { index, notice ->
        key(index) {
            NessieSectionHeader(notice.text("path"))
            NessiePageMargin { NessieCodeBlock(notice.text("body"), wraps = true) }
        }
    }
}

/** A long document comes in parts, all of them of the version the first part named. */
private suspend fun readSkill(session: AdminSession, path: String, file: String): AdminAgentSkillText {
    val first = session.get(AdminAgentPath.query(path, "path" to file, "limit" to PART))
    val words = StringBuilder(first.text("body"))
    var part = first
    while (part.agentHolds("nextOffset")) {
        part = session.get(
            AdminAgentPath.query(
                path, "path" to file, "limit" to PART, "offset" to part.agentWhole("nextOffset").toString(),
                "releaseId" to first.text("releaseId"), "versionId" to first.text("versionId"),
            ),
        )
        words.append(part.text("body"))
    }
    return AdminAgentSkillText(first, words.toString())
}
