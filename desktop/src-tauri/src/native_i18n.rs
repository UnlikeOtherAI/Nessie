//! Localized copy for native desktop wrapper controls and confirmations.
//!
//! Language is read from the admin's persisted preference at the command
//! boundary. Unknown or absent locales fall back to British English.

use std::sync::RwLock;

const LANGUAGES: [&str; 7] = ["en-GB", "en-US", "cs", "de", "fr", "it", "es"];

/// The language the admin last said the person reads, for a refusal raised far
/// below any command that was told it. British English until the admin has said.
static READER: RwLock<String> = RwLock::new(String::new());

pub fn remember_reader(language: &str) {
    if let Ok(mut reader) = READER.write() {
        language.clone_into(&mut reader);
    }
}

/// `text` in the reader's language.
pub fn reader_text(key: &str) -> String {
    let language = READER.read().map(|reader| reader.clone()).unwrap_or_default();
    text(&language, key)
}

// Columns follow LANGUAGES. Keep these native menu labels with the Tauri commands.
const MAIL_MENU_LABELS: [(&str, [&str; LANGUAGES.len()]); 8] = [
    (
        "nessie-mail",
        [
            "Mail", "Mail", "Pošta", "E-Mail", "Courrier", "Posta", "Correo",
        ],
    ),
    (
        "nessie-mail-new-email",
        [
            "New Email",
            "New Email",
            "Nový e-mail",
            "Neue E-Mail",
            "Nouveau message",
            "Nuova e-mail",
            "Nuevo correo",
        ],
    ),
    (
        "nessie-mail-reply",
        [
            "Reply",
            "Reply",
            "Odpovědět",
            "Antworten",
            "Répondre",
            "Rispondi",
            "Responder",
        ],
    ),
    (
        "nessie-mail-reply-all",
        [
            "Reply All",
            "Reply All",
            "Odpovědět všem",
            "Allen antworten",
            "Répondre à tous",
            "Rispondi a tutti",
            "Responder a todos",
        ],
    ),
    (
        "nessie-mail-forward",
        [
            "Forward",
            "Forward",
            "Přeposlat",
            "Weiterleiten",
            "Transférer",
            "Inoltra",
            "Reenviar",
        ],
    ),
    (
        "nessie-mail-archive",
        [
            "Archive",
            "Archive",
            "Archivovat",
            "Archivieren",
            "Archiver",
            "Archivia",
            "Archivar",
        ],
    ),
    (
        "nessie-mail-mark-unread",
        [
            "Mark as Unread",
            "Mark as Unread",
            "Označit jako nepřečtené",
            "Als ungelesen markieren",
            "Marquer comme non lu",
            "Segna come non letto",
            "Marcar como no leído",
        ],
    ),
    (
        "nessie-mail-flag",
        [
            "Flag",
            "Flag",
            "Označit příznakem",
            "Kennzeichnen",
            "Ajouter un indicateur",
            "Contrassegna",
            "Marcar con bandera",
        ],
    ),
];

fn source(language: &str) -> &'static str {
    match language {
        "en-US" => include_str!("../locales/en-US/native.json"),
        "cs" => include_str!("../locales/cs/native.json"),
        "de" => include_str!("../locales/de/native.json"),
        "fr" => include_str!("../locales/fr/native.json"),
        "it" => include_str!("../locales/it/native.json"),
        "es" => include_str!("../locales/es/native.json"),
        _ => include_str!("../locales/en-GB/native.json"),
    }
}

pub fn text(language: &str, key: &str) -> String {
    if let Some((_, labels)) = MAIL_MENU_LABELS.iter().find(|(id, _)| *id == key) {
        let index = LANGUAGES
            .iter()
            .position(|locale| *locale == language)
            .unwrap_or(0);
        return labels[index].to_owned();
    }
    let source = if LANGUAGES.contains(&language) {
        source(language)
    } else {
        source("en-GB")
    };
    serde_json::from_str::<serde_json::Value>(source)
        .ok()
        .and_then(|catalogue| {
            catalogue
                .get(key)
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_else(|| key.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{text, LANGUAGES, MAIL_MENU_LABELS};

    #[test]
    fn every_supported_language_has_native_confirmation_copy() {
        for language in ["en-GB", "en-US", "cs", "de", "fr", "it", "es"] {
            assert_ne!(text(language, "prepareTitle"), "prepareTitle", "{language}");
            assert_ne!(text(language, "cancel"), "cancel", "{language}");
            for key in [
                "tools",
                "dictation",
                "dictationOpenFailed",
                "openBrowser",
                "openBrowserFailed",
            ] {
                assert_ne!(text(language, key), key, "{language}");
            }
        }
    }

    #[test]
    fn computer_refusals_have_words_and_never_say_executor() {
        for language in ["en-GB", "en-US"] {
            for key in COMPUTER_REFUSALS {
                let words = text(language, key);
                assert_ne!(words, key, "{language}");
                assert!(!words.to_lowercase().contains("executor"), "{language}: {key}");
            }
        }
    }

    const COMPUTER_REFUSALS: [&str; 65] = [
        "computerIdMalformed",
        "enrollmentIdMalformed",
        "computerStateUnverified",
        "computerStorageNotFolder",
        "computerStorageCreateFailed",
        "computerStorageCheckFailed",
        "computerStorageSecureFailed",
        "computerPackagedUnavailable",
        "computerPackagedNotRunnable",
        "computerStartFailed",
        "computerPairWaitFailed",
        "computerPairCheckFailed",
        "computerSuperviseFailed",
        "computerInspectFailed",
        "computerStateUnavailable",
        "computerStopRequestFailed",
        "computerStopUnsupported",
        "computerPackagedNotFound",
        "computerPackagedInvalid",
        "computerPackagedAltered",
        "computerNeedsPinnedRuntime",
        "computerNeedsValidPinnedRuntime",
        "computerPackagedMismatch",
        "computerPackagedCheckFailed",
        "computerNeedsPackageInstall",
        "computerNeedsPinnedTeam",
        "computerNeedsIntactRelease",
        "computerNeedsPinnedSignature",
        "computerPolicyUnreadable",
        "computerStateNotFile",
        "computerStateMalformed",
        "computerForgetBusy",
        "computerStateSecureFailed",
        "computerDraftsRemoveFailed",
        "computerForgetFailed",
        "computerAppNeedsPinnedTeam",
        "computerAppCheckFailed",
        "computerAppDevelopmentOnly",
        "computerAppOpenFailed",
        "computerAppNotShipped",
        "computerAppUnverified",
        "computerAddAccountInMenuBar",
        "computerStorageUnresolved",
        "computerConnectFailed",
        "computerNotPaired",
        "computerStillStopping",
        "computerStopPending",
        "computerForgetWhileStopping",
        "computerKeepStoppedFailed",
        "computerMenuBarSupervising",
        "computerDialogFailed",
        "computerCallerUnverified",
        "computerCallerRefused",
        "computerGrantNotFile",
        "computerGrantRevokeFailed",
        "computerGrantUnverified",
        "computerFolderRoot",
        "computerAvailable",
        "computerNeedsKvm",
        "computerNeedsHyperV",
        "computerUnsupportedPlatform",
        "computerReleaseCheckFailed",
        "computerBundleNotFound",
        "computerNeedsPinnedPublisher",
        "computerNeedsPublisherSignature",
    ];

    #[test]
    fn unknown_language_falls_back_to_british_english() {
        assert_eq!(
            text("unsupported", "prepareTitle"),
            text("en-GB", "prepareTitle")
        );
    }

    #[test]
    fn mail_menu_labels_cover_every_supported_language() {
        for (id, _) in MAIL_MENU_LABELS {
            let english = text("en-GB", id);
            assert_eq!(text("unsupported", id), english);
            for language in LANGUAGES {
                let label = text(language, id);
                assert!(!label.is_empty() && label != id, "{language}: {id}");
                if !language.starts_with("en") {
                    assert_ne!(label, english, "{language}: {id}");
                }
            }
        }
    }
}
