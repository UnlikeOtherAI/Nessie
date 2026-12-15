//! Alt+Shift / Option+Shift: fire once after release, never for a longer chord.
//! Only transient physical key state is retained; no text is read or recorded.
use std::collections::HashSet;

#[derive(Default)]
struct Chord {
    other: HashSet<u16>,
    armed: bool,
    cancelled: bool,
}
impl Chord {
    fn update(&mut self, modifiers: u8, key: Option<(u16, bool)>) -> bool {
        if let Some((key, down)) = key {
            if down {
                self.other.insert(key);
            } else {
                self.other.remove(&key);
            }
        }
        if modifiers != 0 && (!self.other.is_empty() || modifiers & !3 != 0) {
            self.cancelled = true;
        }
        if modifiers == 3 && !self.cancelled {
            self.armed = true;
        }
        if modifiers != 0 {
            return false;
        }
        let fire = self.armed && !self.cancelled;
        self.armed = false;
        self.cancelled = false;
        fire
    }
}

#[cfg(windows)]
mod platform {
    use super::Chord;
    use std::{cell::RefCell, sync::mpsc, thread::JoinHandle};
    use windows_sys::Win32::{
        Foundation::{LPARAM, LRESULT, WPARAM},
        System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    };
    struct Handler {
        chord: Chord,
        modifiers: [bool; 8],
        callback: Box<dyn Fn() + Send>,
    }
    thread_local! { static HANDLER: RefCell<Option<Handler>> = const { RefCell::new(None) }; }
    unsafe extern "system" fn event(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
        if code >= 0 {
            let key = unsafe { &*(data as *const KBDLLHOOKSTRUCT) };
            let down = matches!(message as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            let up = matches!(message as u32, WM_KEYUP | WM_SYSKEYUP);
            if down || up {
                HANDLER.with(|handler| {
                    let mut handler = handler.borrow_mut();
                    let Some(handler) = handler.as_mut() else {
                        return;
                    };
                    let modifier = match key.vkCode as u16 {
                        VK_MENU => Some(if key.flags & LLKHF_EXTENDED != 0 {
                            1
                        } else {
                            0
                        }),
                        VK_LMENU => Some(0),
                        VK_RMENU => Some(1),
                        VK_SHIFT => Some(if key.scanCode == 0x36 { 3 } else { 2 }),
                        VK_LSHIFT => Some(2),
                        VK_RSHIFT => Some(3),
                        VK_CONTROL => Some(if key.flags & LLKHF_EXTENDED != 0 {
                            5
                        } else {
                            4
                        }),
                        VK_LCONTROL => Some(4),
                        VK_RCONTROL => Some(5),
                        VK_LWIN => Some(6),
                        VK_RWIN => Some(7),
                        _ => None,
                    };
                    if let Some(index) = modifier {
                        handler.modifiers[index] = down;
                    }
                    let flags =
                        handler
                            .modifiers
                            .chunks(2)
                            .enumerate()
                            .fold(0, |flags, (index, keys)| {
                                flags | if keys[0] || keys[1] { 1 << index } else { 0 }
                            });
                    if handler.chord.update(
                        flags,
                        modifier.is_none().then_some((key.vkCode as u16, down)),
                    ) {
                        (handler.callback)();
                    }
                });
            }
        }
        // Observe only: ordinary typing and OS keyboard shortcuts keep working.
        unsafe { CallNextHookEx(std::ptr::null_mut(), code, message, data) }
    }
    pub struct Listener {
        id: u32,
        thread: Option<JoinHandle<()>>,
    }
    impl Listener {
        pub fn start(callback: impl Fn() + Send + 'static) -> Result<Self, String> {
            let (send, receive) = mpsc::sync_channel(1);
            let thread = std::thread::spawn(move || unsafe {
                HANDLER.with(|handler| {
                    *handler.borrow_mut() = Some(Handler {
                        chord: Chord::default(),
                        modifiers: [false; 8],
                        callback: Box::new(callback),
                    })
                });
                let mut message: MSG = std::mem::zeroed();
                PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
                let hook = SetWindowsHookExW(
                    WH_KEYBOARD_LL,
                    Some(event),
                    GetModuleHandleW(std::ptr::null()),
                    0,
                );
                if hook.is_null() {
                    let _ = send.send(Err("shortcut".to_string()));
                    return;
                }
                let _ = send.send(Ok(GetCurrentThreadId()));
                while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
                UnhookWindowsHookEx(hook);
                HANDLER.with(|handler| *handler.borrow_mut() = None);
            });
            match receive.recv().map_err(|_| "shortcut")? {
                Ok(id) => Ok(Self {
                    id,
                    thread: Some(thread),
                }),
                Err(error) => {
                    let _ = thread.join();
                    Err(error)
                }
            }
        }
    }
    impl Drop for Listener {
        fn drop(&mut self) {
            unsafe {
                PostThreadMessageW(self.id, WM_QUIT, 0, 0);
            }
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        fn send(keys: &[(u16, bool)]) -> Result<(), std::io::Error> {
            let inputs: Vec<INPUT> = keys
                .iter()
                .map(|&(key, down)| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: key,
                            wScan: 0,
                            dwFlags: if down { 0 } else { KEYEVENTF_KEYUP },
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                })
                .collect();
            let sent = unsafe {
                SendInput(
                    inputs.len() as u32,
                    inputs.as_ptr(),
                    std::mem::size_of::<INPUT>() as i32,
                )
            };
            if sent == inputs.len() as u32 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        }
        struct Release;
        impl Drop for Release {
            fn drop(&mut self) {
                let _ = send(&[(VK_LMENU, false), (VK_LSHIFT, false)]);
            }
        }
        #[test]
        #[ignore = "interactive Windows desktop: sends only Alt/Shift, outside CI"]
        fn windows_delivers_each_modifier_order_once_after_release() {
            let (send_event, receive) = mpsc::channel();
            let listener = Listener::start(move || {
                let _ = send_event.send(());
            })
            .unwrap();
            let _release = Release;
            for (first, second) in [(VK_LMENU, VK_LSHIFT), (VK_LSHIFT, VK_LMENU)] {
                send(&[(first, true), (second, true)]).expect("interactive desktop input");
                assert!(matches!(
                    receive.recv_timeout(std::time::Duration::from_millis(150)),
                    Err(mpsc::RecvTimeoutError::Timeout)
                ));
                send(&[(second, false), (first, false)]).expect("interactive desktop release");
                receive
                    .recv_timeout(std::time::Duration::from_secs(2))
                    .expect("native modifier release");
                assert!(receive.try_recv().is_err());
            }
            drop(listener);
            send(&[
                (VK_LMENU, true),
                (VK_LSHIFT, true),
                (VK_LSHIFT, false),
                (VK_LMENU, false),
            ])
            .unwrap();
            assert!(matches!(
                receive.recv_timeout(std::time::Duration::from_millis(150)),
                Err(mpsc::RecvTimeoutError::Disconnected)
            ));
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::Chord;
    use std::{ffi::c_void, sync::Mutex};
    struct Handler {
        chord: Chord,
        callback: Box<dyn Fn() + Send>,
    }
    unsafe extern "C" {
        fn nessie_dictation_modifier_start(
            context: *mut c_void,
            callback: extern "C" fn(*mut c_void, u8, u16, bool),
        ) -> *mut c_void;
        fn nessie_dictation_modifier_stop(listener: *mut c_void);
    }
    extern "C" fn event(context: *mut c_void, flags: u8, key: u16, down: bool) {
        // The monitors are removed synchronously on the main thread before
        // this context is freed; callbacks cannot outlive the listener.
        let handler = unsafe { &*(context as *const Mutex<Handler>) };
        if let Ok(mut handler) = handler.lock() {
            if handler
                .chord
                .update(flags, (key != u16::MAX).then_some((key, down)))
            {
                (handler.callback)();
            }
        }
    }
    pub struct Listener {
        native: usize,
        context: usize,
    }
    impl Listener {
        pub fn start(callback: impl Fn() + Send + 'static) -> Result<Self, String> {
            let context = Box::into_raw(Box::new(Mutex::new(Handler {
                chord: Chord::default(),
                callback: Box::new(callback),
            })));
            let native = unsafe { nessie_dictation_modifier_start(context.cast(), event) };
            if native.is_null() {
                unsafe {
                    drop(Box::from_raw(context));
                }
                return Err("shortcut".into());
            }
            Ok(Self {
                native: native as usize,
                context: context as usize,
            })
        }
    }
    impl Drop for Listener {
        fn drop(&mut self) {
            unsafe {
                nessie_dictation_modifier_stop(self.native as *mut c_void);
                drop(Box::from_raw(self.context as *mut Mutex<Handler>));
            }
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    pub struct Listener;
    impl Listener {
        pub fn start(_: impl Fn() + Send + 'static) -> Result<Self, String> {
            Err("shortcut".into())
        }
    }
}
pub use platform::Listener;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn either_order_fires_once_after_both_modifiers_are_released() {
        for states in [[1, 3, 2, 0], [2, 3, 1, 0], [1, 3, 3, 0]] {
            let mut chord = Chord::default();
            for flags in states.into_iter().take(3) {
                assert!(!chord.update(flags, None));
            }
            assert!(chord.update(0, None));
            assert!(!chord.update(0, None));
        }
    }
    #[test]
    fn typing_extra_modifiers_and_keys_already_held_do_not_activate() {
        for extra in [4, 8] {
            let mut chord = Chord::default();
            for flags in [1, 3, 3 | extra, 3, 0] {
                assert!(!chord.update(flags, None));
            }
        }
        let mut chord = Chord::default();
        assert!(!chord.update(1, None));
        assert!(!chord.update(3, None));
        assert!(!chord.update(3, Some((42, true))));
        assert!(!chord.update(3, Some((42, false))));
        assert!(!chord.update(0, None));
        assert!(!chord.update(0, Some((42, true))));
        for flags in [1, 3, 0] {
            assert!(!chord.update(flags, None));
        }
        assert!(!chord.update(0, Some((42, false))));
    }
}
