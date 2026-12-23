package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** What a parent may read of a child's chats with helpers (`…/supervision/conversations`). */
internal object FamilySupervision {
    suspend fun conversations(session: PageSession, userId: String): JSONObject =
        session.projObj("/api/v1/identity/people/${segment(userId)}/supervision/conversations")

    fun newest(chats: List<JSONObject>): JSONObject? = chats.maxByOrNull { it.text("lastMessageAt") }

    /** Who a chat is with, as its row says it. */
    fun helpers(session: PageSession, chat: JSONObject): String =
        session.famList(chat.rows("agents").map { it.text("name") }.filter(String::isNotEmpty))

    /** "2 hours ago", "yesterday". */
    fun said(session: PageSession, instant: String): String =
        FamilyDay.instant(instant)?.let { familyAgo(it, Date(), session.copy.locale) }.orEmpty()
}

private class FamilyParentsChild(val member: FamilyMember, val line: String, val unchecked: Boolean)
private class FamilyParentsData(val people: FamilyPeople, val children: List<FamilyParentsChild>)

private suspend fun PageSession.familyParents(): FamilyParentsData = coroutineScope {
    val people = familyPeople()
    val children = people.children.map { member ->
        async {
            val chats = if (member.userId.isEmpty()) emptyList() else familyOptional {
                FamilySupervision.conversations(this@familyParents, member.userId).rows("items")
            }.orEmpty()
            val line = FamilySupervision.newest(chats)?.let {
                fam("parents.children.newest", "helpers" to FamilySupervision.helpers(this@familyParents, it),
                    "when" to FamilySupervision.said(this@familyParents, it.text("lastMessageAt")))
            } ?: fam("parents.children.noChats")
            FamilyParentsChild(member, line, chats.any { it.optBoolean("unchecked") })
        }
    }.awaitAll()
    FamilyParentsData(people, children)
}

/**
 * `/family/parents` — a parent's own corner: each child with how their chats with helpers stand,
 * and the ways to the family's people and its plan.
 */
@Composable
internal fun FamilyParentsPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyParents() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(session.fam("parents.title"), leading = familyLeading(session)) },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("parents.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            else -> {
                NessiePageMargin {
                    NessieText(session.fam("parents.subtitle"), role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                }
                NessieSection(
                    Modifier.testTag("family.parents.children"), title = session.fam("parents.children.title"),
                    footer = session.fam("parents.children.told"),
                ) {
                    if (data.children.isEmpty()) {
                        NessiePageMargin {
                            NessieText(session.fam("parents.children.empty"), color = NessieColorRole.InkMuted)
                        }
                    }
                    data.children.forEach { child ->
                        NessieListRow(
                            child.member.name, subtitle = child.line, meta = session.memberAge(child.member),
                            leading = NessieRowLeading.Avatar(child.member.name),
                            accessory = if (child.unchecked) {
                                NessieRowAccessory.Pill(session.fam("parents.children.unchecked"), NessieTone.Warning)
                            } else {
                                NessieRowAccessory.Chevron
                            },
                            onClick = { session.open(FamilyPaths.child(child.member.userId)) },
                        )
                    }
                }
                NessieSection {
                    NessieListRow(
                        session.fam("parents.links.people"),
                        subtitle = session.fam(
                            "parents.links.peopleHint",
                            "adults" to session.famCount("parents.links.adults", data.people.adults.size),
                            "children" to session.famCount("parents.links.children", data.people.children.size)),
                        leading = NessieRowLeading.Icon(NessieIconName.Users, NessieTone.Accent),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(FamilyPaths.PEOPLE) },
                    )
                    NessieListRow(
                        session.fam("parents.links.plan"), subtitle = session.fam("parents.links.planHint"),
                        leading = NessieRowLeading.Icon(NessieIconName.Credits, NessieTone.Accent),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(FamilyPaths.PLAN) },
                    )
                }
            }
        }
    }
}

/** The plan as it was read; `overview` is null when this parent is not the one who looks after payments. */
private class FamilyPlan(val overview: JSONObject?)

/**
 * `/family/parents/plan` — the family's plan as the billing authority states it: what is owed so
 * far and the credits left, each in the words and amounts that authority wrote. Nessie keeps no
 * commercial state and writes no price here, and nothing is bought inside the app.
 */
@Composable
internal fun FamilyPlanPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) {
        val billing = "/api/v1/billing-platform/billing/"
        val manages = session.projObj(billing + "capability").optBoolean("canManageBilling")
        FamilyPlan(if (manages) session.projObj(billing + "overview?locale=" + session.copy.locale.language) else null)
    }
    val plan = read.value
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(session.fam("parents.plan.title"), leading = familyLeading(session)) },
    ) {
        when {
            plan == null && read.failed ->
                NessieErrorState(session.fam("parents.plan.unavailable"), onRetry = actions::refresh)
            plan == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else -> {
                NessiePageMargin {
                    NessieText(
                        session.fam("parents.plan.subtitle"), role = NessieTextRole.Label,
                        color = NessieColorRole.InkMuted,
                    )
                }
                val overview = plan.overview
                if (overview == null) {
                    NessiePageMargin { NessieNotice(session.fam("parents.plan.managerOnly"), tone = NessieTone.Info) }
                } else {
                    val sections = overview.obj("sections")
                    FamilyPlanSection(session, sections.obj("accrued_bill"), session.fam("app.plan.bill")) { bill ->
                        bill.rows("totals").forEach { total ->
                            NessiePageMargin {
                                NessieText(total.obj("total_due").text("display"), role = NessieTextRole.Display)
                            }
                        }
                        bill.rows("lines").forEach { line ->
                            NessieValueRow(line.text("label"), line.obj("amount").text("display"))
                        }
                    }
                    FamilyPlanSection(session, sections.obj("credits"), session.fam("app.plan.credits")) { credits ->
                        NessiePageMargin {
                            NessieText(credits.obj("spendable_balance").text("display"), role = NessieTextRole.Display)
                        }
                    }
                    FamilyStack {
                        NessieNotice(session.fam("app.plan.elsewhere"), tone = NessieTone.Info)
                        NessieText(
                            session.fam("parents.plan.parentsOnly"), role = NessieTextRole.Footnote,
                            color = NessieColorRole.InkMuted,
                        )
                    }
                }
            }
        }
    }
}

/** One part of the overview: its figures when the authority confirmed them, its own message either way. */
@Composable
private fun FamilyPlanSection(
    session: PageSession, section: JSONObject, title: String, content: @Composable (JSONObject) -> Unit,
) {
    NessieSection(title = title, footer = section.text("message").ifEmpty { null }) {
        val figures = section.optJSONObject("data")
        if (figures == null) {
            NessiePageMargin { NessieText(session.fam("parents.plan.unavailable"), color = NessieColorRole.InkMuted) }
        } else {
            content(figures)
        }
    }
}
