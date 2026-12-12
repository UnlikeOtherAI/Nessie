#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let dsn = std::env::var("NESSIE_DESKTOP_SENTRY_DSN").ok()
        .or_else(|| option_env!("NESSIE_DESKTOP_SENTRY_DSN").map(str::to_owned))
        .filter(|dsn| !dsn.is_empty());
    let _sentry = dsn.map(|dsn| sentry::init(
        sentry::ClientOptions::new().dsn(&dsn).maybe_release(option_env!("GITHUB_SHA")),
    ));
    nessie_desktop_lib::run()
}
