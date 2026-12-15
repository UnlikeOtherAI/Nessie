//! The one owner of the clipboard and synthesized input. Dictation, Copy and a
//! paired phone all deliver through here, one at a time, so one request's Paste
//! can never read another request's text.
use nessie_dictation::{insertion::Target, receiver::Key};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

static DELIVERY: Mutex<()> = Mutex::new(());
/// The target reads the clipboard after it receives Paste, not when the key
/// event is sent, so the clipboard stays ours until it has had time to.
const SETTLE: Duration = Duration::from_millis(300);

fn turn() -> MutexGuard<'static, ()> {
    DELIVERY
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
fn set(text: &str) -> Result<(), String> {
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(text))
        .map_err(|_| "clipboard".into())
}
pub fn copy(text: &str) -> Result<(), String> {
    let _turn = turn();
    set(text)
}
/// The text stays on the clipboard for recovery when the paste is refused.
pub fn paste(target: Target, text: &str) -> Result<bool, String> {
    let _turn = turn();
    set(text)?;
    let sent = target.paste();
    if sent {
        std::thread::sleep(SETTLE);
    }
    Ok(sent)
}
pub fn press(target: Target, key: Key) -> bool {
    let _turn = turn();
    target.press(key)
}
