//! The questions Nessie Desktop asks in the system's own windows before it
//! changes what this computer lets agents do.
//!
//! The words are in `native_i18n`, in the language the admin says the person
//! reads. An admin older than that parameter sends none and gets British English.
use std::path::PathBuf;

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use crate::native_i18n::text;

pub(super) fn reader_language(language: Option<String>) -> String {
    language.unwrap_or_else(|| "en-GB".to_owned())
}

/// Asks once and answers `Err` with the cancellation in the person's words, so
/// no caller can carry on past a refusal. `question` names the four entries
/// that share it: `<question>Title`, `Message`, `Action` and `Cancelled`.
pub(super) async fn confirm(
    app: AppHandle, language: &str, question: &str, values: &[(&str, &str)],
) -> Result<(), String> {
    let words = |part: &str| text(language, &format!("{question}{part}"));
    let message = values.iter().fold(words("Message"), |message, (name, value)| {
        message.replace(&format!("{{{name}}}"), value)
    });
    let (title, action, cancel) = (words("Title"), words("Action"), text(language, "cancel"));
    let confirmed = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(title)
            .buttons(MessageDialogButtons::OkCancelCustom(action, cancel))
            .blocking_show()
    })
    .await
    .map_err(|_| "Nessie Desktop could not show its native confirmation dialog.".to_owned())?;
    if confirmed { Ok(()) } else { Err(words("Cancelled")) }
}

pub(super) async fn choose_workspace(app: AppHandle, language: &str) -> Result<PathBuf, String> {
    let title = text(language, "computerFolderTitle");
    let selection = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(title)
            .blocking_pick_folder()
            .map(|path| path.into_path())
    })
    .await
    .map_err(|_| "Nessie Desktop could not open its native folder picker.".to_owned())?;
    selection
        .transpose()
        .map_err(|_| "Nessie Desktop could not open the chosen folder.".to_owned())?
        .ok_or_else(|| text(language, "computerFolderCancelled"))
}

#[cfg(test)]
mod tests {
    use crate::native_i18n::text;

    /// A missing entry would show its own key as the title of a system window.
    #[test]
    fn every_question_has_all_its_words() {
        for language in ["en-GB", "en-US"] {
            for question in ["computerPair", "computerStart", "computerStop", "computerForget"] {
                for part in ["Title", "Message", "Action", "Cancelled"] {
                    let key = format!("{question}{part}");
                    let words = text(language, &key);
                    assert_ne!(words, key, "{language}");
                    assert!(!words.to_lowercase().contains("executor"), "{language}: {key}");
                }
            }
            for key in ["computerFolderTitle", "computerFolderCancelled"] {
                assert_ne!(text(language, key), key, "{language}");
            }
        }
        let pairing = text("en-GB", "computerPairMessage");
        assert!(pairing.contains("{name}") && pairing.contains("{address}"));
    }
}
