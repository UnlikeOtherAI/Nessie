package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonRow
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieChoiceRow
import works.nessie.ui.NessieConfirm
import works.nessie.ui.NessieDateField
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieProgressBar
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieSaveState
import works.nessie.ui.NessieSaveStatus
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionHeader
import works.nessie.ui.NessieSelect
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieStep
import works.nessie.ui.NessieStepList
import works.nessie.ui.NessieStepState
import works.nessie.ui.NessieSwitchRow
import works.nessie.ui.NessieTextArea
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieTopBar
import java.util.Date

private val priorityOptions = listOf(
    NessieOption("low", "Low"),
    NessieOption("normal", "Normal"),
    NessieOption("high", "High"),
)

/**
 * Making something new. Copy this for any create screen.
 *
 * Structure: a `NessieScreen`; each input in a `NessieFormField` that carries its label, help and
 * error; required fields first; one primary action in a `NessieBottomBar`, busy while it is sent.
 * An error is said under the field it belongs to, in a sentence. A form that edits something that
 * already exists saves as it changes instead: see `SettingsExample`.
 */
@Composable
internal fun FormExample(onBack: () -> Unit) {
    var title by remember { mutableStateOf("") }
    var details by remember { mutableStateOf("") }
    var priority by remember { mutableStateOf<String?>("normal") }
    var owner by remember { mutableStateOf<String?>(null) }
    var due by remember { mutableStateOf(Date(EXAMPLE_DATE_MILLIS)) }
    var hasDue by remember { mutableStateOf(false) }
    var attempted by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    val titleError = if (attempted && title.isEmpty()) "Give the ticket a title." else null
    val send = {
        attempted = true
        if (title.isNotEmpty()) sending = true
    }
    NessieScreen(
        topBar = { NessieTopBar("New ticket", leading = NessieBarLeading.Close(onBack)) },
        bottomBar = {
            NessieBottomBar {
                NessieButton(
                    "Create ticket",
                    send,
                    variant = NessieButtonVariant.Primary,
                    fullWidth = true,
                    isLoading = sending,
                )
            }
        },
    ) {
        NessiePageMargin {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
                NessieFormField("Title", isRequired = true, error = titleError) {
                    NessieTextField(title, { title = it }, "What needs doing?", hasError = titleError != null)
                }
                NessieFormField("Details", help = "Anything the owner needs to start.") {
                    NessieTextArea(details, { details = it }, "Add details")
                }
                NessieFormField("Priority") {
                    NessieSelect("Priority", priority, { priority = it }, priorityOptions)
                }
                NessieFormField("Owner", help = "Leave empty to decide later.") {
                    NessieSelect("Choose an owner", owner, { owner = it }, owners.map { NessieOption(it, it) })
                }
            }
        }
        NessieSection {
            NessieSwitchRow("Set a due date", hasDue, { hasDue = it })
            if (hasDue) {
                NessiePageMargin(Modifier.padding(vertical = NessieSpace.s8)) {
                    NessieDateField("Due", due, { due = it })
                }
            }
        }
    }
}

private const val SAVE_MILLIS = 500L

/**
 * Settings that already exist. Copy this for any screen that changes saved values.
 *
 * Structure: a grouped `NessieScreen`; `NessieSection`s with a title and a footer that says what the
 * group does; each change saves at once and `NessieSaveStatus` says so, so there is no Save button;
 * a control that cannot be changed says why; the destructive action sits alone in the last section
 * and asks first with `NessieConfirm`.
 */
@Composable
internal fun SettingsExample(onBack: () -> Unit) {
    var mentions by remember { mutableStateOf(true) }
    var digest by remember { mutableStateOf(false) }
    var quiet by remember { mutableStateOf("evenings") }
    var language by remember { mutableStateOf<String?>("en") }
    var save by remember { mutableStateOf(NessieSaveState.Saved) }
    var confirmingLeave by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    // Makes a change and saves it the moment it is made.
    val saving: (change: () -> Unit) -> Unit = { change ->
        change()
        save = NessieSaveState.Saving
        scope.launch {
            delay(SAVE_MILLIS)
            save = NessieSaveState.Saved
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar("Settings", leading = NessieBarLeading.Back(onBack)) },
    ) {
        NessiePageMargin { NessieSaveStatus(save) }
        NessieSection(
            title = "Notifications",
            footer = "Sent to this phone. Email follows your account settings.",
        ) {
            NessieSwitchRow(
                "Mentions",
                mentions,
                { on -> saving { mentions = on } },
                detail = "When someone mentions you.",
                icon = NessieIconName.Notifications,
            )
            NessieSwitchRow("Weekly digest", digest, { on -> saving { digest = on } }, icon = NessieIconName.Mail)
            NessieSwitchRow(
                "Security alerts",
                true,
                {},
                icon = NessieIconName.ShieldCheck,
                lockedReason = "Required by your organisation.",
            )
        }
        NessieSection(title = "Quiet hours") {
            NessieChoiceRow("Never", quiet == "never", { saving { quiet = "never" } })
            NessieChoiceRow(
                "Evenings",
                quiet == "evenings",
                { saving { quiet = "evenings" } },
                detail = "18:00 to 08:00",
            )
            NessieChoiceRow("Weekends too", quiet == "weekends", { saving { quiet = "weekends" } })
        }
        NessieSection(title = "Language") {
            Box(Modifier.padding(NessieSpace.s8)) {
                NessieSelect(
                    "Language",
                    language,
                    { chosen -> saving { language = chosen } },
                    listOf(NessieOption("en", "English"), NessieOption("cs", "Čeština"), NessieOption("de", "Deutsch")),
                )
            }
        }
        NessieSection(footer = "You lose access to this team’s channels and documents.") {
            NessieListRow(
                "Leave team",
                leading = NessieRowLeading.Icon(NessieIconName.SignOut, NessieTone.Danger),
                destructive = true,
                onClick = { confirmingLeave = true },
            )
        }
    }
    NessieConfirm(
        isPresented = confirmingLeave,
        title = "Leave Brightwater?",
        confirmTitle = "Leave team",
        cancelTitle = "Stay",
        onConfirm = noop,
        onDismiss = { confirmingLeave = false },
        message = "An owner has to invite you back.",
    )
}

/**
 * One step of a setup. Copy this for onboarding, connecting an account, pairing a device.
 *
 * Structure: a `NessieScreen` with one decision; a `NessieProgressBar` saying how far along;
 * the choice as `NessieChoiceRow`s; a `NessieStepList` only where the flow reports work it is
 * doing; Continue and Back in a `NessieBottomBar`. Leaving is always possible from the top bar.
 */
@Composable
internal fun SetupExample(onBack: () -> Unit) {
    var visibility by remember { mutableStateOf("team") }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar("Connect a mailbox", leading = NessieBarLeading.Close(onBack)) },
        bottomBar = {
            NessieBottomBar {
                NessieButtonRow {
                    NessieButton(
                        "Continue",
                        noop,
                        Modifier.weight(1f),
                        variant = NessieButtonVariant.Primary,
                        fullWidth = true,
                    )
                    NessieButton("Back", onBack, Modifier.weight(1f), fullWidth = true)
                }
            }
        },
    ) {
        NessiePageMargin { NessieProgressBar(0.5f, "Step 2 of 4") }
        NessiePageHeader("Who can see this mailbox?", subtitle = "You can change this later in Settings.")
        NessieSection {
            NessieChoiceRow(
                "Only me",
                visibility == "me",
                { visibility = "me" },
                detail = "Mail stays private to you.",
            )
            NessieChoiceRow(
                "My team",
                visibility == "team",
                { visibility = "team" },
                detail = "Everyone in Finance can read and reply.",
            )
            NessieChoiceRow(
                "Chosen people",
                visibility == "some",
                { visibility = "some" },
                detail = "Pick them on the next step.",
            )
        }
        NessieSectionHeader("Progress")
        NessiePageMargin {
            NessieStepList(
                listOf(
                    NessieStep("Connect the mailbox", NessieStepState.Done, "ana@brightwater.example"),
                    NessieStep("Choose who can see it", NessieStepState.Current),
                    NessieStep("Send a test message", NessieStepState.Pending),
                    NessieStep("Finish", NessieStepState.Pending),
                ),
            )
        }
    }
}
