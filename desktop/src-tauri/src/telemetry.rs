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
const MAX_FATAL_REPORTS: usize = 2;
const HTTP_TIMEOUT: Duration = Duration::from_secs(3);
const FLUSH_TIMEOUT: Duration = Duration::from_millis(1500);

const FAULTS: &[(&str, &str, &str)] = &[
    ("shell", "startup", "app_build"),
    ("shell", "startup", "main_window"),
    ("shell", "startup", "deep_link_registration"),
    ("document_window", "open", "build"),
    ("shell", "single_instance", "focus"),
    ("document_window", "raise", "window"),
    ("updater", "check", "configuration"),
    ("updater", "check", "manifest"),
    ("updater", "check", "request"),
    ("updater", "download", "request"),
    ("updater", "download", "signature"),
    ("updater", "install", "installer"),
    ("updater", "preferences", "corrupt_json"),
    ("updater", "preferences", "read"),
    ("updater", "preferences", "write"),
    ("updater", "state", "poisoned"),
    ("executor_runtime", "verify", "missing"),
    ("executor_runtime", "verify", "unsigned"),
    ("executor_runtime", "verify", "not_executable"),
    ("executor_daemon", "connect", "launch"),
    ("executor_daemon", "stop", "signal"),
    ("executor_daemon", "stop", "timeout"),
    ("executor_daemon", "stop", "state"),
    ("executor_menu_bar", "open", "launch"),
    ("executor_daemon", "start", "spawn"),
    ("executor_daemon", "start", "remember"),
    ("executor_daemon", "start", "forget"),
    ("executor_daemon", "supervise", "unexpected_exit"),
    ("executor_daemon", "supervise", "observer_start"),
    ("executor_daemon", "supervise", "resume_start"),
    ("executor_daemon", "supervise", "wait"),
    ("code_pairing", "run", "spawn"),
    ("code_pairing", "run", "wait"),
    ("code_pairing", "run", "response"),
    ("code_pairing", "run", "input"),
    ("code_pairing", "complete", "storage"),
    ("code_pairing", "worker", "join"),
    ("local_inference", "confirmation", "spawn"),
    ("local_inference", "confirmation", "wait"),
    ("local_inference", "confirmation", "dialog_join"),
    ("local_inference", "confirmation", "protocol"),
    ("local_inference", "storage", "identity"),
    ("local_inference", "storage", "receipt_directory"),
    ("local_inference", "direct_host", "protocol"),
    ("local_inference", "direct_host", "persist_epoch"),
    ("local_inference", "direct_host", "observer_start"),
    ("local_inference", "direct_host", "state"),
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
    ("build_freshness_bridge", "check", "http"),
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
    "src/executor_companion/dialogs.rs",
    "src/executor_companion/runtime.rs",
    "src/executor_companion/runtime/availability.rs",
    "src/executor_companion/runtime/integrity.rs",
    "src/executor_companion/runtime/integrity/provenance.rs",
    "src/executor_companion/runtime/local_pairing.rs",
    "src/executor_companion/runtime/menu_bar.rs",
    "src/executor_companion/runtime/resume.rs",
    "src/executor_companion/runtime/start.rs",
    "src/executor_companion/runtime/windows_process.rs",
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
    let path = path
        .strip_prefix("desktop/src-tauri/")
        .or_else(|| {
            path.rsplit_once("/desktop/src-tauri/")
                .map(|(_, file)| file)
        })
        .unwrap_or(&path);
    PANIC_FILES.iter().copied().find(|known| *known == path)
}

fn opted_in_dsn(runtime: Option<&str>, bundled: Option<&str>) -> Option<sentry::types::Dsn> {
    // Explicit runtime overrides (including blank/invalid ones) take precedence.
    let value = runtime.or(bundled)?.trim();
    let (authority, project) = value.strip_prefix("https://")?.split_once('/')?;
    let (key, _) = authority.rsplit_once('@')?;
    let url = reqwest::Url::parse(value).ok()?;
    if key.is_empty()
        || key.contains([':', '@'])
        || url.username().is_empty()
        || url.password().is_some()
        || url.host().is_none()
        || url.path().strip_prefix('/') != Some(project)
        || project.is_empty()
        || !project.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    value.parse().ok()
}

#[derive(Default)]
struct ReportLimit {
    faults: HashMap<Vec<Cow<'static, str>>, Instant>,
    panics: HashMap<Vec<Cow<'static, str>>, Instant>,
}

impl ReportLimit {
    fn admit(&mut self, key: &[Cow<'static, str>], now: Instant) -> bool {
        let (reports, cap) = if key.get(1).is_some_and(|part| part == "panic") {
            (&mut self.panics, MAX_FATAL_REPORTS)
        } else {
            (&mut self.faults, MAX_REPORTS)
        };
        reports.retain(|_, sent| now.duration_since(*sent) < REPORT_WINDOW);
        if reports.len() >= cap || reports.contains_key(key) {
            return false;
        }
        reports.insert(key.to_vec(), now);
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
    let http_client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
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
    let mut options = ClientOptions::new();
    options.dsn = Some(dsn);
    let options = options
        .default_integrations(false)
        .send_default_pii(false)
        .release(release.clone())
        .environment(environment)
        .shutdown_timeout(FLUSH_TIMEOUT)
        .transport(move |options: &ClientOptions| {
            let transport_options = sentry::TransportOptions::try_from_client_options(options)
                .expect("diagnostic transport requires a validated DSN");
            Arc::new(
                sentry::transports::ReqwestHttpTransportOptions::from(transport_options)
                    .with_client(http_client.clone())
                    .build(),
            ) as Arc<dyn sentry::Transport>
        })
        .before_send(move |event| {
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
        })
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

pub fn report_worker_error(
    error: &tauri::Error,
    component: &'static str,
    phase: &'static str,
    code: &'static str,
) {
    if !matches!(error, tauri::Error::JoinError(join) if join.is_panic() || join.is_cancelled()) {
        capture_fault(component, phase, code, Level::Error);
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
    BuildHttp,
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
        BridgeFault::BuildHttp => ("build_freshness_bridge", "check", "http"),
        BridgeFault::BuildStorage => ("build_freshness_bridge", "reload", "storage"),
        BridgeFault::BuildListener => ("build_freshness_bridge", "initialize", "listener"),
    };
    capture_fault(component, phase, code, Level::Warning);
}

#[cfg(test)]
mod tests;
