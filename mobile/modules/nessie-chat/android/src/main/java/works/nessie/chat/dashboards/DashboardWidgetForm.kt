package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import works.nessie.ui.*

private fun PageSession.dashboardKindWords(kind: String): Pair<String, String> = when (kind) {
    "stat" -> dashboards("numberCard") to dashboards("question_number")
    "timeseries" -> dashboards("trend") to dashboards("question_trend")
    "bar" -> dashboards("breakdown") to dashboards("question_breakdown")
    "donut" -> dashboards("composition") to dashboards("question_composition")
    "gauge" -> dashboards("target") to dashboards("question_target")
    "scatter" -> dashboards("correlation") to dashboards("question_correlation")
    "table" -> dashboards("table") to dashboards("question_table")
    else -> dashboards("status") to dashboards("question_status")
}

/** The add and edit sheet's content: pick a kind, then its title, source and columns.
 * `openDesigner` is null when the project is archived. */
@Composable
internal fun DashboardWidgetForm(
    session: PageSession, draft: DashboardWidgetDraft, openDesigner: (() -> Unit)?, openApps: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    LaunchedEffect(draft) { draft.readSources() }
    val sources = draft.sources
    NessiePageMargin {
        when {
            sources == null && draft.sourcesFailed -> {
                NessieNotice(session.dashboards("couldNotAdd"), tone = NessieTone.Danger)
                NessieButton(session.dashboards("retry"), onClick = { scope.launch { draft.readSources() } })
            }
            sources == null -> NessieSpinner(label = session.dashboards("loading"))
            sources.isEmpty() -> {
                NessieText(session.dashboards("noSourcesTitle"), role = NessieTextRole.LabelStrong)
                DashboardNote(session.dashboards("noSourcesBody"))
                if (openDesigner != null) {
                    NessieButton(
                        session.dashboards("openDesigner"), onClick = openDesigner,
                        variant = NessieButtonVariant.Primary,
                    )
                }
                NessieButton(session.dashboards("openAppsAndConnections"), onClick = openApps)
            }
            draft.kind == null -> DASHBOARD_KINDS.forEach { kind ->
                val words = session.dashboardKindWords(kind)
                NessieListRow(
                    words.first, subtitle = words.second, accessory = NessieRowAccessory.Chevron,
                    onClick = { draft.kind = kind },
                )
            }
            else -> DashboardWidgetFields(session, draft, sources)
        }
    }
}

@Composable
private fun DashboardWidgetFields(
    session: PageSession, draft: DashboardWidgetDraft, sources: List<DashboardSource>,
) {
    if (draft.widget == null) {
        NessieLink(session.dashboards("chooseKind"), onClick = { draft.kind = null })
    }
    NessieFormField(session.dashboards("title"), isRequired = true) {
        NessieTextField(draft.title, { draft.title = it }, session.dashboards("requestsPerDay"))
    }
    NessieFormField(session.dashboards("dataSource"), isRequired = true) {
        NessieSelect(
            session.dashboards("chooseSource"), draft.sourceId, { draft.choose(it) },
            sources.map { NessieOption(it.id, it.name) },
        )
    }
    if (draft.sourceId != null) {
        draft.primarySlot?.let {
            DashboardColumnField(session, draft, it, draft.primary) { key -> draft.primary = key }
        }
        draft.secondarySlot?.let {
            DashboardColumnField(session, draft, it, draft.secondary) { key -> draft.secondary = key }
        }
    }
    if (draft.kind == "stat") {
        NessieFormField(session.dashboards("cardIcon")) {
            NessieSelect(
                session.dashboards("noIcon"), draft.icon, { draft.icon = it },
                listOf(NessieOption("", session.dashboards("noIcon"))) +
                    DASHBOARD_ICONS.map { NessieOption(it, session.dashboards("icon_$it")) },
            )
        }
    }
    NessieFormField(session.dashboards("tone")) {
        NessieSelect(
            session.dashboards("tone"), draft.tone, { draft.tone = it },
            DASHBOARD_TONES.map { NessieOption(it, session.dashboards("tone_$it")) },
        )
    }
}

@Composable
private fun DashboardColumnField(
    session: PageSession, draft: DashboardWidgetDraft, slot: DashboardSlot, value: String?, pick: (String) -> Unit,
) {
    NessieFormField(slot.label, isRequired = true) {
        NessieSelect(
            session.dashboards("chooseColumn"), value, pick,
            draft.columns.filter { it.type in slot.types }.map { NessieOption(it.key, it.label) },
        )
    }
}
