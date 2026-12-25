package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ProjectInsightsPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val read = readPage(projectId, actions.version) {
        session.projObj("/api/v1/tasks/projects/$seg/insights")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("navigation.tileLabels.insights"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Insights)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("insights.loadError"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                ProjectVelocityCard(session, data.rows("velocity"))
                ProjectBurndownCard(session, data.optJSONObject("burndown"))
            }
        }
    }
}

/** Points delivered by each completed sprint: `velocity:[{iterationId,name,points}]`. */
@Composable
private fun ProjectVelocityCard(session: PageSession, velocity: List<JSONObject>) {
    NessiePageMargin {
        NessieCard {
            NessieCardHeader(
                session.proj("insights.velocity"),
                eyebrow = session.proj("insights.velocityDescription"),
            )
            if (velocity.isEmpty()) {
                NessieEmptyState(session.proj("insights.noCompletedSprints"), icon = NessieIconName.BarChart)
                return@NessieCard
            }
            NessieSeriesChart(
                label = session.proj("insights.velocity"),
                categories = velocity.map { it.text("name") },
                series = listOf(
                    NessieChartSeries(
                        session.proj("insights.velocity"),
                        NessieChartTone.Status(NessieTone.Accent),
                        velocity.map { it.optDouble("points", 0.0) },
                    ),
                ),
            )
            velocity.forEach { NessieValueRow(it.text("name"), it.optInt("points").toString()) }
        }
    }
}

/** The active sprint's `{ name, days:[{date,remaining,ideal}] }`; the server sends null without one. */
@Composable
private fun ProjectBurndownCard(session: PageSession, burndown: JSONObject?) {
    val days = burndown?.rows("days").orEmpty()
    NessiePageMargin {
        NessieCard {
            NessieCardHeader(session.proj("insights.burndownTitle"), eyebrow = burndown?.text("name"))
            val latest = days.lastOrNull()
            if (latest == null) {
                NessieEmptyState(session.proj("insights.startSprint"), icon = NessieIconName.BarChart)
                return@NessieCard
            }
            NessieSeriesChart(
                label = session.proj("insights.burndownTitle"),
                categories = days.map { it.text("date") },
                series = listOf(
                    NessieChartSeries(
                        session.proj("insights.remaining"),
                        NessieChartTone.Status(NessieTone.Accent),
                        days.map { it.optDouble("remaining") },
                    ),
                    NessieChartSeries(
                        session.proj("insights.ideal"),
                        NessieChartTone.Status(NessieTone.Neutral),
                        days.map { it.optDouble("ideal") },
                    ),
                ),
            )
            NessieValueRow(
                session.proj("insights.remaining"),
                Math.round(latest.optDouble("remaining", 0.0)).toString(),
            )
            NessieValueRow(session.proj("insights.ideal"), Math.round(latest.optDouble("ideal", 0.0)).toString())
        }
    }
}
