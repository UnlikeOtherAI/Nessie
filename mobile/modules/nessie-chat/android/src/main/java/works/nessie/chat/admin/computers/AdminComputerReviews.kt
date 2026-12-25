package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

private const val PROMOTIONS = "/api/v1/executors/executor-workspace-promotions"

/**
 * The folder edits from the reader's runs that wait to be applied, and the confirmation of one.
 * A null `computerId` lists every computer's edits.
 */
@Composable
internal fun AdminComputerDrafts(session: AdminSession, computerId: String?) {
    val actions = rememberActions()
    var promotion by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    if (promotion.isNotEmpty()) {
        AdminComputerPromotionReview(session, promotion, token) {
            promotion = ""
            token = ""
            actions.refresh()
        }
        return
    }
    AdminComputerNote(session.adminText("executors.drafts.description"))
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    AdminComputerLoad(
        session, key = actions.version, failure = session.adminText("executors.drafts.loadFailed"),
        load = {
            val drafts = session.computerRows("/api/v1/executors/executor-workspace-reviews/mine")
            val catalogue = adminComputerOptional { session.computerRows("/api/v1/executors") }.orEmpty()
            drafts.filter { computerId == null || it.text("executorId") == computerId } to
                catalogue.associate { it.id to it.text("label") }
        },
    ) { (drafts, names) ->
        if (drafts.isEmpty()) {
            NessieEmptyState(
                if (computerId == null) session.adminText("executors.drafts.empty")
                else session.adminText("executors.drafts.emptyComputer"),
            )
        }
        drafts.forEach { draft ->
            val commandId = draft.text("commandId")
            key(commandId) {
                AdminComputerDraft(session, draft, names[draft.text("executorId")], actions.busy == commandId) {
                    actions.submit(commandId, session.adminText("executors.drafts.prepareFailed")) {
                        val reply = session.post(PROMOTIONS, JSONObject().put("reviewCommandId", commandId))
                        token = reply.text("confirmationToken")
                        promotion = reply.text("promotionId")
                    }
                }
            }
        }
    }
}

@Composable
private fun AdminComputerDraft(
    session: AdminSession, draft: JSONObject, computer: String?, busy: Boolean, apply: () -> Unit,
) {
    val count = draft.optJSONArray("changes")?.length() ?: 0
    val time = session.computerDate(draft.text("acknowledgedAt"))
    NessieSection {
        NessieListRow(
            devDetails(
                computer ?: session.adminText("executors.drafts.computer"),
                session.adminText("executors.drafts.change_${session.computerForm(count)}", "count" to count),
            ),
            subtitle = if (time.isEmpty()) session.adminText("executors.drafts.reviewed")
            else session.adminText("executors.drafts.reviewedAt", "time" to time),
        )
    }
    AdminComputerButton(
        if (busy) session.adminText("executors.drafts.preparing") else session.adminText("executors.drafts.apply"),
        NessieButtonVariant.Secondary, busy = busy, onClick = apply,
    )
}

/** Applying one reviewed edit to the real folder, confirmed with the current password. */
@Composable
internal fun AdminComputerPromotionReview(
    session: AdminSession,
    promotionId: String,
    token: String,
    done: () -> Unit,
) {
    val actions = rememberActions()
    var password by remember { mutableStateOf("") }
    val path = "$PROMOTIONS/${segment(promotionId)}"
    AdminComputerLoad(
        session, key = promotionId, failure = session.adminText("executors.review.promotionLoadFailed"),
        load = { session.get(path) },
    ) { promotion ->
        AdminComputerNote(session.adminText("executors.review.promotionDescription"))
        AdminComputerNote(
            session.adminText(
                "executors.review.promotionSummary", "count" to promotion.optInt("changeCount"),
                "expires" to session.computerDate(promotion.text("expiresAt")),
            ),
        )
        NessiePageMargin { NessieCodeBlock(promotion.text("manifestDigest")) }
        if (token.isEmpty()) {
            NessiePageMargin {
                NessieNotice(session.adminText("executors.review.missingPromotion"), tone = NessieTone.Danger)
            }
            return@AdminComputerLoad
        }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessiePageMargin {
            val label = session.adminText("executors.review.currentPassword")
            NessieFormField(label) { NessieTextField(password, { password = it }, label, isSecure = true) }
        }
        AdminComputerButton(
            session.adminText("executors.review.confirmPromotion"), busy = actions.busy == "confirm",
        ) {
            actions.submit("confirm", session.adminText("executors.review.promoteFailed")) {
                session.post(
                    "$path/confirm", JSONObject().put("confirmationToken", token).put("currentPassword", password),
                )
                password = ""
                done()
            }
        }
        AdminComputerButton(session.adminText("executors.review.reject"), NessieButtonVariant.Secondary) {
            actions.submit("reject", session.adminText("executors.review.rejectPromotionFailed")) {
                session.post("$path/reject", JSONObject().put("confirmationToken", token))
                done()
            }
        }
    }
}
