//! Opt-in native reporting. All wire events are rebuilt from a closed set of
//! product fault codes and, for panics, known source locations.
use sentry::protocol::{Event, Exception, Frame, Mechanism, Stacktrace};
use sentry::{ClientInitGuard, ClientOptions, Level};
use std::{
    borrow::Cow,
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const MARKER: &str = "nessie-desktop";
const REPORT_WINDOW: Duration = Duration::from_secs(10 * 60);
const MAX_REPORTS: usize = 16;
const FLUSH_TIMEOUT: Duration = Duration::from_secs(2);

const FAULTS: &[(&str, &str, &str)] = &[
    ("shell", "startup", "app_build"),
    ("shell", "startup", "main_window"),
    ("shell", "startup", "deep_link_registration"),
    ("document_window", "open", "build"),
    ("document_window", "raise", "show"),
    ("document_window", "raise", "unminimize"),
    ("document_window", "raise", "focus"),
    ("updater", "check", "configuration"),
    ("updater", "check", "manifest"),
    ("updater", "check", "request"),
    ("updater", "download", "request"),
    ("updater", "download", "signature"),
    ("updater", "install", "installer"),
    ("updater", "preferences", "corrupt_json"),
    ("executor_daemon", "start", "spawn"),
    ("executor_daemon", "supervise", "unexpected_exit"),
    ("executor_daemon", "supervise", "observer_start"),
    ("executor_daemon", "supervise", "wait"),
    ("code_pairing", "run", "spawn"),
    ("code_pairing", "run", "wait"),
    ("code_pairing", "run", "response"),
    ("code_pairing", "worker", "join"),
    ("local_inference", "confirmation", "spawn"),
    ("local_inference", "confirmation", "wait"),
    ("local_inference", "confirmation", "dialog_join"),
    ("local_inference", "direct_host", "spawn"),
    ("local_inference", "direct_host", "readiness"),
    ("local_inference", "direct_host", "wait"),
    ("local_inference", "direct_host", "unexpected_exit"),
    ("notifications_bridge", "initialize", "listener"),
    ("notifications_bridge", "activate", "focus"),
    ("notifications_bridge", "send", "permission"),
    ("notifications_bridge", "send", "notification"),
    ("notifications_bridge", "badge", "update"),
    ("build_freshness_bridge", "check", "parse"),
    ("build_freshness_bridge", "reload", "storage"),
    ("build_freshness_bridge", "initialize", "listener"),
];

const PANIC_FILES: &[&str] = &[
    "src/lib.rs",
    "src/main.rs",
    "src/shell.rs",
    "src/document_window.rs",
    "src/direct_updater.rs",
    "src/executor_companion.rs",
    "src/executor_companion/runtime.rs",
    "src/executor_companion/code_pairing.rs",
    "src/local_inference.rs",
    "src/local_inference/direct_host.rs",
    "src/local_inference/identity.rs",
    "src/local_inference/origins.rs",
    "src/native_i18n.rs",
    "src/telemetry.rs",
];

fn panic_file(file: &str) -> Option<&'static str> {
    let path = file.replace('\\', "/");
    let path = path.strip_prefix("desktop/src-tauri/").unwrap_or(&path);
    PANIC_FILES.iter().copied().find(|known| *known == path)
}

fn opted_in_dsn(runtime: Option<&str>, bundled: Option<&str>) -> Option<sentry::types::Dsn> {
    // Explicit runtime overrides (including blank/invalid ones) take precedence.
    let value = runtime.or(bundled)?.trim();
    if !value.starts_with("https://") {
        return None;
    }
    value.parse().ok()
}

#[derive(Default)]
struct ReportLimit(HashMap<Vec<Cow<'static, str>>, Instant>);

impl ReportLimit {
    fn admit(&mut self, key: &[Cow<'static, str>], now: Instant) -> bool {
        self.0
            .retain(|_, sent| now.duration_since(*sent) < REPORT_WINDOW);
        if self.0.len() >= MAX_REPORTS || self.0.contains_key(key) {
            return false;
        }
        self.0.insert(key.to_vec(), now);
        true
    }
}

fn allowlisted_event(event: Event<'static>) -> Option<Event<'static>> {
    let parts: Vec<_> = event.fingerprint.iter().map(|part| part.as_ref()).collect();
    let (component, phase, code, fingerprint, location) = match parts.as_slice() {
        [MARKER, "panic", file, line] => {
            let location =
                panic_file(file).zip(line.parse::<u64>().ok().filter(|n| *n > 0 && *n <= 100_000));
            let (file, line) = location.unwrap_or(("unknown", 0));
            (
                "shell",
                "runtime",
                "panic",
                vec![
                    MARKER.into(),
                    "panic".into(),
                    file.into(),
                    line.to_string().into(),
                ],
                location,
            )
        }
        [MARKER, component, phase, code] => {
            let &(component, phase, code) = FAULTS
                .iter()
                .find(|entry| **entry == (*component, *phase, *code))?;
            (
                component,
                phase,
                code,
                vec![MARKER.into(), component.into(), phase.into(), code.into()],
                None,
            )
        }
        _ => return None,
    };
    let message = format!("{component}.{phase}.{code}");
    let mut safe = Event {
        event_id: event.event_id,
        timestamp: event.timestamp,
        level: event.level,
        platform: "native".into(),
        message: Some(message.clone()),
        fingerprint: Cow::Owned(fingerprint),
        tags: [
            ("component", component),
            ("phase", phase),
            ("fault_code", code),
        ]
        .into_iter()
        .map(|(key, value)| (key.into(), value.into()))
        .collect(),
        ..Default::default()
    };
    if code == "panic" {
        safe.exception = vec![Exception {
            ty: "RustPanic".into(),
            value: Some(message),
            mechanism: Some(Mechanism {
                ty: "panic".into(),
                handled: Some(false),
                ..Default::default()
            }),
            stacktrace: location.map(|(file, line)| Stacktrace {
                frames: vec![Frame {
                    filename: Some(file.into()),
                    lineno: Some(line),
                    in_app: Some(true),
                    ..Default::default()
                }],
                ..Default::default()
            }),
            ..Default::default()
        }]
        .into();
    }
    Some(safe)
}

pub fn init(version: &str, distribution: &'static str) -> Option<ClientInitGuard> {
    let runtime = std::env::var_os("NESSIE_DESKTOP_SENTRY_DSN");
    let runtime = runtime
        .as_ref()
        .map(|value| value.to_str().unwrap_or_default());
    let dsn = opted_in_dsn(runtime, option_env!("NESSIE_DESKTOP_SENTRY_DSN"))?;
    let release = format!("nessie-desktop@{version}");
    let environment = if cfg!(debug_assertions) {
        "development"
    } else {
        "production"
    };
    let limiter = Mutex::new(ReportLimit::default());
    let panic_integration =
        sentry::integrations::panic::PanicIntegration::new().add_extractor(|info| {
            let (file, line) = info
                .location()
                .and_then(|location| {
                    panic_file(location.file()).map(|file| (file, location.line()))
                })
                .unwrap_or(("unknown", 0));
            Some(Event {
                level: Level::Fatal,
                fingerprint: Cow::Owned(vec![
                    MARKER.into(),
                    "panic".into(),
                    file.into(),
                    line.to_string().into(),
                ]),
                ..Default::default()
            })
        });
    let options = ClientOptions {
        dsn: Some(dsn),
        default_integrations: false,
        send_default_pii: false,
        traces_sample_rate: 0.0,
        release: Some(release.clone().into()),
        environment: Some(environment.into()),
        shutdown_timeout: FLUSH_TIMEOUT,
        before_send: Some(Arc::new(move |event| {
            let mut safe = allowlisted_event(event)?;
            if !limiter
                .lock()
                .ok()?
                .admit(&safe.fingerprint, Instant::now())
            {
                return None;
            }
            safe.release = Some(release.clone().into());
            safe.environment = Some(environment.into());
            safe.tags.extend([
                ("surface".into(), "desktop".into()),
                ("os".into(), std::env::consts::OS.into()),
                ("distribution".into(), distribution.into()),
            ]);
            Some(safe)
        })),
        ..Default::default()
    }
    .add_integration(panic_integration);
    Some(sentry::init(options))
}

pub fn capture_fault(
    component: &'static str,
    phase: &'static str,
    fault_code: &'static str,
    level: Level,
) {
    sentry::capture_event(Event {
        level,
        fingerprint: Cow::Owned(vec![
            MARKER.into(),
            component.into(),
            phase.into(),
            fault_code.into(),
        ]),
        ..Default::default()
    });
}

pub fn flush_telemetry() {
    if let Some(client) = sentry::Hub::main().client() {
        client.flush(Some(FLUSH_TIMEOUT));
    }
}

/// IPC accepts only a closed enum, with no fields carrying WebView data.
#[derive(serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BridgeFault {
    NotificationListener,
    NotificationFocus,
    NotificationPermission,
    NotificationSend,
    NotificationBadge,
    BuildParse,
    BuildStorage,
    BuildListener,
}

#[tauri::command]
pub fn desktop_report_bridge_fault(fault: BridgeFault) {
    let (component, phase, code) = match fault {
        BridgeFault::NotificationListener => ("notifications_bridge", "initialize", "listener"),
        BridgeFault::NotificationFocus => ("notifications_bridge", "activate", "focus"),
        BridgeFault::NotificationPermission => ("notifications_bridge", "send", "permission"),
        BridgeFault::NotificationSend => ("notifications_bridge", "send", "notification"),
        BridgeFault::NotificationBadge => ("notifications_bridge", "badge", "update"),
        BridgeFault::BuildParse => ("build_freshness_bridge", "check", "parse"),
        BridgeFault::BuildStorage => ("build_freshness_bridge", "reload", "storage"),
        BridgeFault::BuildListener => ("build_freshness_bridge", "initialize", "listener"),
    };
    capture_fault(component, phase, code, Level::Warning);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_requires_an_explicit_valid_https_dsn() {
        let valid = "https://public@example.com/123";
        for value in [
            None,
            Some(""),
            Some("not-a-dsn"),
            Some("http://public@example.com/123"),
        ] {
            assert!(opted_in_dsn(value, None).is_none());
        }
        assert!(opted_in_dsn(None, Some(valid)).is_some());
        assert!(opted_in_dsn(Some(valid), None).is_some());
        assert!(opted_in_dsn(Some("invalid"), Some(valid)).is_none());
    }

    #[test]
    fn wire_events_are_rebuilt_without_paths_or_secrets() {
        let sensitive = r"C:\Users\alice\work /Users/bob/notes /home/carla/documents PrivateTitle https://example.com/oauth?code=private SECRET_ENV=secret --token=credential";
        let event = Event {
            level: Level::Fatal,
            fingerprint: Cow::Owned(vec![
                MARKER.into(),
                "panic".into(),
                "src/lib.rs".into(),
                "21".into(),
            ]),
            message: Some(sensitive.into()),
            exception: vec![Exception {
                ty: sensitive.into(),
                value: Some(sensitive.into()),
                ..Default::default()
            }]
            .into(),
            tags: [("unsafe".into(), sensitive.into())].into(),
            extra: [("argv".into(), sensitive.into())].into(),
            server_name: Some(sensitive.into()),
            ..Default::default()
        };
        let safe = allowlisted_event(event).unwrap();
        assert_eq!(
            safe.exception.values[0].stacktrace.as_ref().unwrap().frames[0].lineno,
            Some(21)
        );
        let wire = serde_json::to_string(&safe).unwrap();
        for forbidden in [
            "alice",
            "bob",
            "carla",
            "PrivateTitle",
            "oauth",
            "SECRET_ENV",
            "credential",
            "argv",
            "unsafe",
        ] {
            assert!(!wire.contains(forbidden), "{forbidden} reached the wire");
        }
        assert!(panic_file("/Users/alice/project/src/lib.rs").is_none());
        assert!(allowlisted_event(Event {
            fingerprint: Cow::Owned(vec![
                MARKER.into(),
                "document_window".into(),
                "open".into(),
                "PrivateTitle".into()
            ]),
            ..Default::default()
        })
        .is_none());
    }

    #[test]
    fn rate_limit_deduplicates_bounds_and_expires() {
        let mut limit = ReportLimit::default();
        let now = Instant::now();
        let first = [Cow::Borrowed("first")];
        assert!(limit.admit(&first, now));
        assert!(!limit.admit(&first, now));
        for index in 1..MAX_REPORTS {
            assert!(limit.admit(&[Cow::Owned(index.to_string())], now));
        }
        assert!(!limit.admit(&[Cow::Borrowed("overflow")], now));
        assert!(limit.admit(&first, now + REPORT_WINDOW));
    }
}
