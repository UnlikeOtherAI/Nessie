//! Window actions for Other apps (the loopback API) and Phone as keyboard, plus
//! the native typing a paired phone drives. Text goes through the same
//! clipboard-and-paste path as dictation, into whichever app has focus.
use nessie_dictation::{
    insertion::Target,
    receiver::{Input, Typist},
    sharing::Hooks,
    Dictation,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

pub const MUTATIONS: [&str; 6] = [
    "service",
    "serviceKey",
    "phoneKeyboard",
    "phonePair",
    "phonePairCancel",
    "phoneRemove",
];

fn typist() -> Typist {
    Arc::new(|input| {
        let target = Target::capture();
        let sent = match input {
            Input::Text(text) => {
                arboard::Clipboard::new()
                    .and_then(|mut clipboard| clipboard.set_text(text))
                    .map_err(|_| "clipboard")?;
                target.paste()
            }
            Input::Key(key) => target.press(key),
        };
        if sent {
            Ok(())
        } else {
            Err("insertion".into())
        }
    })
}

pub fn start(app: &AppHandle, model: &Dictation) {
    let app = app.clone();
    model.start_sharing(Hooks {
        typist: typist(),
        changed: Arc::new(move || {
            let _ = app.emit("dictation-updated", ());
        }),
    });
}

/// `None` when the action belongs to another part of the controller.
pub fn action(
    model: &Dictation,
    action: &str,
    enabled: Option<bool>,
    payload: Option<&Value>,
) -> Option<Result<Value, String>> {
    let status = |result: Result<nessie_dictation::Status, String>| {
        result.and_then(|status| serde_json::to_value(status).map_err(|_| "runtime".into()))
    };
    Some(match action {
        "service" => match enabled {
            Some(enabled) => status(model.set_local_api(enabled)),
            None => Err("request".into()),
        },
        "serviceKey" => status(model.renew_local_api_key()),
        "token" => model.service_token().map(|token| json!({ "token": token })),
        "phone" => model.phone_status(),
        "phoneKeyboard" => match enabled {
            Some(enabled) => model.set_phone_keyboard(enabled),
            None => Err("request".into()),
        },
        "phonePair" => model.phone_pair(),
        "phonePairCancel" => model.phone_pair_cancel(),
        "phoneRemove" => match payload.and_then(|data| data["id"].as_i64()) {
            Some(id) => model.phone_remove(id),
            None => Err("request".into()),
        },
        _ => return None,
    })
}
