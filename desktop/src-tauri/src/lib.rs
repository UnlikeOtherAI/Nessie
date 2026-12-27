use std::io::{Error, ErrorKind};
use tauri::utils::config::WebviewUrl;
use tauri::Manager;
use tauri::WebviewWindowBuilder;

#[cfg(feature = "direct-updater")]
mod direct_updater;
mod browser_window;
mod document_window;
mod executor_companion;
#[cfg(any(target_os = "macos", windows))]
mod kelpie;
mod local_inference;
mod dictation;
mod app_menu;
#[path = "../../../native/dictation/desktop/mod.rs"]
mod dictation_native;
mod native_i18n;
mod owned_window;
mod shell;
#[cfg(windows)]
mod window_icons;
mod telemetry;

use sentry::Level;
use shell::{desktop_init_script, desktop_platform, should_register_deep_link_schemes};
use telemetry::{capture_fault, flush_telemetry};

#[cfg(test)]
const DEFAULT_DESKTOP_CAPABILITIES: &str = include_str!("../capabilities/default.json");
#[cfg(test)]
const DEVELOPMENT_DESKTOP_CAPABILITIES: &str = include_str!("../capabilities/development.json");
#[cfg(test)]
const ADHOC_MACOS_CONFIG: &str = include_str!("../tauri.adhoc-macos.conf.json");
#[cfg(test)]
const DIRECT_UPDATER_CONFIG: &str = include_str!("../tauri.direct-updater.conf.json");
#[cfg(test)]
const APP_STORE_CONFIG: &str = include_str!("../tauri.appstore.conf.json");
#[cfg(test)]
const BASE_CONFIG: &str = include_str!("../tauri.conf.json");
#[cfg(test)]
const EXECUTOR_MENU_BAR_CONFIG: &str = include_str!("../tauri.executor-menubar.conf.json");
#[cfg(test)]
const DESKTOP_PACKAGE_MANIFEST: &str = include_str!("../../package.json");
const PRODUCTION_ADMIN_URL: &str = "https://app.nessie.works/";

// An embedded Tauri bundle is served from tauri://localhost. Its requests to
// api.nessie.works are third-party in macOS WebKit, which blocks the HttpOnly
// refresh cookie that keeps a short-lived access JWT renewable. A normal
// release therefore loads the hosted admin as its top-level, same-site document.
// The explicit embedded-build command is the one supported exception: its App
// URL contains a locally built admin bundle pinned to the production API.
fn desktop_webview_url(configured: WebviewUrl, release: bool) -> WebviewUrl {
    if !release || matches!(configured, WebviewUrl::App(_)) {
        return configured;
    }

    WebviewUrl::External(
        PRODUCTION_ADMIN_URL
            .parse()
            .expect("the hard-coded production admin URL must be valid"),
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let version = context.package_info().version.to_string();
    let distribution = shell::distribution(std::env::consts::OS, &context.config().identifier);
    let _telemetry_guard = telemetry::init(&version, distribution);
    // Resolved before the first window exists: an unsupported target has no
    // frame the admin knows how to draw, so it must not reach a window at all.
    let platform = desktop_platform();
    let mut builder = tauri::Builder::default();

    // Direct installers carry the signed updater. App Store and development
    // builds deliberately leave it out, rather than merely hiding its UI.
    #[cfg(feature = "direct-updater")]
    {
        builder = direct_updater::configure(builder);
    }

    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    {
        // The single-instance plugin must be registered first, and its
        // deep-link feature is what carries a second launch's `nessie://`
        // callback into the running instance's onOpenUrl listeners.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                if window.set_focus().is_err() {
                    capture_fault("shell", "single_instance", "focus", Level::Warning);
                }
            }
        }));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(executor_companion::ExecutorCompanionState::default())
        .manage(local_inference::LocalInferenceState::default())
        .manage(dictation_native::NativeDictation::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_uri_scheme_protocol("dictation", dictation_native::protocol)
        .invoke_handler(tauri::generate_handler![
            app_menu::desktop_set_menu_language,
            dictation::desktop_dictation,
            dictation_native::dictation_local,
            executor_companion::executor_companion_forget,
            executor_companion::executor_companion_open_menu_bar_app,
            executor_companion::executor_companion_pair,
            executor_companion::code_pairing::executor_companion_pairing_start,
            executor_companion::code_pairing::executor_companion_pairing_confirm,
            executor_companion::code_pairing::executor_companion_pairing_cancel,
            executor_companion::executor_companion_start,
            executor_companion::executor_companion_status,
            executor_companion::executor_companion_stop,
            local_inference::local_inference_desktop_status,
            local_inference::local_inference_forget_local_state,
            local_inference::local_inference_prepare_desktop_enrollment,
            local_inference::local_inference_rotate_machine_key,
            local_inference::local_inference_start_direct_host,
            local_inference::local_inference_stop_direct_host,
            #[cfg(any(target_os = "macos", windows))]
            kelpie::desktop_kelpie,
            shell::desktop_set_badge,
            shell::desktop_set_chrome,
            browser_window::desktop_open_browser_window,
            telemetry::desktop_report_bridge_fault,
            document_window::desktop_open_document_window,
            #[cfg(feature = "direct-updater")]
            direct_updater::desktop_direct_update_check,
            #[cfg(feature = "direct-updater")]
            direct_updater::desktop_direct_update_install,
            #[cfg(feature = "direct-updater")]
            direct_updater::desktop_direct_update_skip,
            #[cfg(feature = "direct-updater")]
            direct_updater::desktop_direct_update_remind,
        ])
        .setup(move |app| {
            #[cfg(windows)]
            window_icons::set_taskbar_identity(&app.config().identifier)?;
            #[cfg(target_os = "macos")]
            {
                app.manage(app_menu::MenuLanguage::default());
                app_menu::install(app.handle())?;
            }
            dictation_native::initialize(app.handle());
            #[cfg(windows)]
            app.manage(window_icons::WindowIcons::load()?);

            if should_register_deep_link_schemes(
                std::env::consts::OS,
                std::env::var_os("APPIMAGE").as_deref(),
                cfg!(debug_assertions),
            ) {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all().map_err(|error| {
                    capture_fault("shell", "startup", "deep_link_registration", Level::Error);
                    Error::new(ErrorKind::Other, error)
                })?;
            }

            let main_window = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .ok_or_else(|| {
                    capture_fault("shell", "startup", "main_window", Level::Error);
                    Error::new(ErrorKind::NotFound, "missing main window config")
                })?;

            let mut window_config = main_window.clone();
            window_config.url = desktop_webview_url(window_config.url, !cfg!(debug_assertions));
            let admin_origin = match &window_config.url {
                WebviewUrl::External(url) => url.origin().ascii_serialization(),
                _ => PRODUCTION_ADMIN_URL.trim_end_matches('/').to_owned(),
            };

            #[cfg(any(target_os = "macos", windows))]
            {
                let origin = kelpie::configured_origin(&window_config, &app.config().build, tauri::is_dev());
                app.manage(kelpie::KelpieState::new(origin));
            }
            let window_builder = WebviewWindowBuilder::from_config(app.handle(), &window_config)?
                .initialization_script(desktop_init_script(platform, &admin_origin, &version, &app.config().identifier));
            #[cfg(any(target_os = "macos", windows))]
            let window_builder = window_builder.on_page_load(kelpie::page_load);
            let window = window_builder.build().map_err(|error| {
                capture_fault("shell", "startup", "main_window", Level::Error);
                error
            })?;
            #[cfg(windows)]
            window_icons::install(&window)?;
            #[cfg(not(windows))]
            let _ = window;

            if executor_companion::observe_daemons(
                app.state::<executor_companion::ExecutorCompanionState>()
                    .inner(),
            )
            .is_err()
            {
                capture_fault(
                    "executor_daemon",
                    "supervise",
                    "observer_start",
                    Level::Warning,
                );
            }
            executor_companion::resume_daemons(app.handle());
            if local_inference::observe_direct_host(
                app.state::<local_inference::LocalInferenceState>().inner(),
            )
            .is_err()
            {
                capture_fault("local_inference", "direct_host", "observer_start", Level::Warning);
            }
            Ok(())
        })
        .build(context)
        .inspect_err(|_| {
            capture_fault("shell", "startup", "app_build", Level::Error);
            flush_telemetry();
        })
        .expect("error while building Nessie Desktop")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(any(target_os = "macos", windows))]
                kelpie::shutdown(app);
                executor_companion::shutdown(
                    app.state::<executor_companion::ExecutorCompanionState>()
                        .inner(),
                );
                local_inference::shutdown(
                    app.state::<local_inference::LocalInferenceState>().inner(),
                );
                flush_telemetry();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{
        desktop_webview_url, ADHOC_MACOS_CONFIG, APP_STORE_CONFIG, BASE_CONFIG,
        DEFAULT_DESKTOP_CAPABILITIES, DESKTOP_PACKAGE_MANIFEST, DEVELOPMENT_DESKTOP_CAPABILITIES,
        DIRECT_UPDATER_CONFIG, EXECUTOR_MENU_BAR_CONFIG, PRODUCTION_ADMIN_URL,
    };
    use tauri::utils::config::WebviewUrl;

    const EXECUTOR_MENU_BAR_CONFIG_FILE: &str = "src-tauri/tauri.executor-menubar.conf.json";

    /// The nested menu bar app is placed by `bundle.macOS.files`, whose keys Tauri
    /// resolves relative to the bundle's `Contents` directory — the same mechanism
    /// the App Store configuration already uses for its provisioning profile.
    /// `Library/LoginItems` is where macOS expects a menu bar helper and the only
    /// place `SMAppService.loginItem` can register one, so the path is the
    /// contract, not a convenience.
    #[test]
    fn the_nested_menu_bar_app_lands_where_macos_expects_a_login_item() {
        let config: serde_json::Value = serde_json::from_str(EXECUTOR_MENU_BAR_CONFIG).unwrap();
        let files = config["bundle"]["macOS"]["files"].as_object().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(
            files["Library/LoginItems/Nessie Executor.app"],
            "./resources/executor-menubar/Nessie Executor.app",
        );
        assert_eq!(
            super::executor_companion::NESTED_MENU_BAR_APP_PATH,
            "Library/LoginItems/Nessie Executor.app",
            "the path Desktop opens must be the path the bundler wrote",
        );
    }

    /// The sandboxed App Store build replaces the base resource map with an
    /// empty array. Tauri's config merge would otherwise keep the executor
    /// runtime from the base map. It also never passes the nesting
    /// configuration, so the menu bar app cannot enter the Store bundle.
    #[test]
    fn the_app_store_build_carries_no_executor_at_all() {
        let store: serde_json::Value = serde_json::from_str(APP_STORE_CONFIG).unwrap();
        let resources = store["bundle"]["resources"].as_array().unwrap();
        assert!(resources.is_empty());
        let files = store["bundle"]["macOS"]["files"].as_object().unwrap();
        assert_eq!(files.len(), 1);
        assert!(files.contains_key("embedded.provisionprofile"));
        assert!(
            !files.keys().any(|path| path.contains("LoginItems")),
            "the sandboxed store build must not nest the executor menu bar app",
        );

        // The base configuration has no `files` of its own, so nothing is inherited
        // into the store build from it either.
        let base: serde_json::Value = serde_json::from_str(BASE_CONFIG).unwrap();
        assert!(base["bundle"]["macOS"].get("files").is_none());

        let manifest: serde_json::Value = serde_json::from_str(DESKTOP_PACKAGE_MANIFEST).unwrap();
        let scripts = &manifest["scripts"];
        let store_build = scripts["tauri:build:appstore"].as_str().unwrap();
        assert!(store_build.contains("tauri.appstore.conf.json"));
        // The store build tells the admin it sells nothing; no other build does.
        assert!(store_build.contains("--features app-store"));
        for (name, script) in scripts.as_object().unwrap() {
            if name != "tauri:build:appstore" {
                assert!(
                    !script.as_str().unwrap().contains("app-store"),
                    "{name} must not claim to be the App Store build",
                );
            }
        }
        assert!(
            !store_build.contains(EXECUTOR_MENU_BAR_CONFIG_FILE),
            "the store build must never be handed the nesting configuration",
        );
        assert!(!store_build.contains("prepare:executor-menubar"));

        // The Developer ID executor build is the one that nests it, and it stages
        // the bundle before Tauri seals the enclosing app around it.
        let executor_build = scripts["tauri:build:executor"].as_str().unwrap();
        assert!(executor_build.contains(EXECUTOR_MENU_BAR_CONFIG_FILE));
        let staged = executor_build.find("prepare:executor-menubar").unwrap();
        let bundled = executor_build.find("tauri build").unwrap();
        assert!(
            staged < bundled,
            "signing is inside-out: the nested app is staged first"
        );
    }

    #[test]
    fn release_window_uses_the_hosted_same_site_admin() {
        let configured = WebviewUrl::External("https://ignored.example/".parse().unwrap());
        let url = desktop_webview_url(configured, true);
        assert_eq!(url.to_string(), PRODUCTION_ADMIN_URL);
    }

    #[test]
    fn release_window_keeps_an_explicitly_embedded_admin() {
        let configured = WebviewUrl::App("index.html".into());
        assert_eq!(desktop_webview_url(configured.clone(), true), configured);
    }

    #[test]
    fn custom_window_controls_have_the_native_actions_they_need() {
        let actions = [
            "core:window:allow-close",
            "core:window:allow-minimize",
            "core:window:allow-is-maximized",
            "core:window:allow-maximize",
            "core:window:allow-unmaximize",
            "core:window:allow-current-monitor",
            "core:window:allow-set-position",
            "core:window:allow-set-size",
            "core:window:allow-is-fullscreen",
            "core:window:allow-set-fullscreen",
        ];
        for capabilities in [
            DEFAULT_DESKTOP_CAPABILITIES,
            DEVELOPMENT_DESKTOP_CAPABILITIES,
        ] {
            for action in actions {
                assert!(
                    capabilities.contains(action),
                    "missing native window permission: {action}"
                );
            }
        }
    }

    /// A document window draws the same frame the main window does, and on
    /// Windows and Linux that frame *is* the only way to move or close it. A
    /// capability scoped to `main` alone would leave every document window
    /// with a title bar whose buttons do nothing, so the grant and the label
    /// the shell builds are asserted together rather than trusted to match.
    #[test]
    fn document_windows_are_inside_the_capability_that_grants_that_frame() {
        let label = super::document_window::document_window_label("page1")
            .expect("an ordinary page id must produce a label");
        for capabilities in [
            DEFAULT_DESKTOP_CAPABILITIES,
            DEVELOPMENT_DESKTOP_CAPABILITIES,
        ] {
            let windows: serde_json::Value = serde_json::from_str(capabilities).unwrap();
            let globs = windows["windows"].as_array().unwrap();
            assert!(globs.iter().any(|glob| glob == "main"));
            let document_glob = globs
                .iter()
                .filter_map(serde_json::Value::as_str)
                .find(|glob| glob.ends_with('*'))
                .expect("the capability must grant a document-window glob");
            assert!(
                label.starts_with(document_glob.trim_end_matches('*')),
                "the shell builds `{label}`, which `{document_glob}` does not cover",
            );
        }
    }

    /// A popped-out browser wears the same frame, so on Windows and Linux its
    /// lights are only reachable inside the capability that grants them.
    #[test]
    fn browser_windows_are_inside_the_capability_that_grants_that_frame() {
        let label = super::browser_window::browser_window_label("9f8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f")
            .expect("a session id must produce a label");
        for capabilities in [
            DEFAULT_DESKTOP_CAPABILITIES,
            DEVELOPMENT_DESKTOP_CAPABILITIES,
        ] {
            let windows: serde_json::Value = serde_json::from_str(capabilities).unwrap();
            let covered = windows["windows"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(serde_json::Value::as_str)
                .any(|glob| glob.ends_with('*') && label.starts_with(glob.trim_end_matches('*')));
            assert!(covered, "the shell builds `{label}`, which no capability glob covers");
        }
    }

    #[test]
    fn only_the_direct_configuration_enables_the_signed_updater() {
        let direct: serde_json::Value = serde_json::from_str(DIRECT_UPDATER_CONFIG).unwrap();
        assert_eq!(direct["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(
            direct["plugins"]["updater"]["endpoints"][0],
            "https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/latest/download/latest.json"
        );
        assert!(direct["plugins"]["updater"]["pubkey"]
            .as_str()
            .is_some_and(|key| !key.is_empty()));

        let store: serde_json::Value = serde_json::from_str(APP_STORE_CONFIG).unwrap();
        assert!(store.get("plugins").is_none());
    }

    #[test]
    fn adhoc_macos_configuration_explicitly_selects_codesign_dash() {
        let adhoc: serde_json::Value = serde_json::from_str(ADHOC_MACOS_CONFIG).unwrap();
        assert_eq!(adhoc["bundle"]["macOS"]["signingIdentity"], "-");
    }

    #[test]
    fn second_launches_forward_deep_links_to_the_running_app() {
        let cargo_manifest = include_str!("../Cargo.toml");
        assert!(cargo_manifest.contains(
            "tauri-plugin-single-instance = { version = \"2.4.4\", features = [\"deep-link\"] }"
        ));
    }

    #[test]
    fn debug_window_preserves_its_configured_local_url() {
        let configured = WebviewUrl::External("http://localhost:5455/".parse().unwrap());
        assert_eq!(desktop_webview_url(configured.clone(), false), configured,);
    }

    #[test]
    fn this_build_uses_the_same_origin_selection_as_app_startup() {
        let configured = WebviewUrl::App("index.html".into());
        let selected = desktop_webview_url(configured.clone(), !cfg!(debug_assertions));

        assert_eq!(selected, configured);
    }
}
