use super::*;

#[test]
fn telemetry_requires_an_explicit_valid_https_dsn() {
    let valid = "https://public@example.com/123";
    for value in [
        None,
        Some(""),
        Some("not-a-dsn"),
        Some("http://public@example.com/123"),
        Some("https://public:secret@example.com/123"),
        Some("https://public:@example.com/123"),
        Some("https://public@example.com/prefix/123"),
        Some("https://public@example.com/project"),
        Some("https://public@example.com/123?secret=value"),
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

#[test]
fn full_fault_budget_leaves_two_deduplicated_panic_slots() {
    let mut limit = ReportLimit::default();
    let now = Instant::now();
    for index in 0..MAX_REPORTS {
        assert!(limit.admit(
            &[MARKER.into(), "shell".into(), index.to_string().into()],
            now
        ));
    }
    let panic = |line: &'static str| {
        [
            MARKER.into(),
            "panic".into(),
            "src/lib.rs".into(),
            line.into(),
        ]
    };
    assert!(limit.admit(&panic("1"), now));
    assert!(!limit.admit(&panic("1"), now));
    assert!(limit.admit(&panic("2"), now));
    assert!(!limit.admit(&panic("3"), now));
    assert!(limit.admit(&panic("3"), now + REPORT_WINDOW));
}

#[test]
fn panic_paths_keep_only_known_desktop_source_files() {
    let file = "src/executor_companion/runtime/integrity/provenance.rs";
    assert_eq!(panic_file(file), Some(file));
    assert_eq!(panic_file(&format!("desktop/src-tauri/{file}")), Some(file));
    assert_eq!(
        panic_file(&format!("/Users/private/repo/desktop/src-tauri/{file}")),
        Some(file)
    );
    assert_eq!(
        panic_file(
            r"C:\private\repo\desktop\src-tauri\src\executor_companion\runtime\menu_bar.rs"
        ),
        Some("src/executor_companion/runtime/menu_bar.rs")
    );
    assert_eq!(panic_file("/private/notdesktop/src-tauri/src/lib.rs"), None);
    assert_eq!(
        panic_file("/private/desktop/src-tauri/src/unknown.rs"),
        None
    );
}
