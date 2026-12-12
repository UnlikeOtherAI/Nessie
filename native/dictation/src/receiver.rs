//! "Phone as keyboard": a paired phone on the same network types into the
//! focused app. HTTPS on all interfaces with the persisted self-signed
//! certificate; the phone pins its SHA-256 fingerprint from the pairing QR.
//!
//! - `POST /v1/pair` `{code, deviceName}` → `{deviceToken, id, name}`
//! - `GET /v1/hello` → `{id, name, v: 1}`
//! - `POST /v1/type` `{text}` → 204
//! - `POST /v1/key` `{key: "enter"|"backspace"|"tab"|"escape"}` → 204
//!
//! Every route but pairing needs `Authorization: Bearer <deviceToken>`.
use crate::{
    lan::Identity,
    pairing::{digest, random_hex, Pairing, Refusal},
};
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, State},
    http::{Request, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use std::{
    net::TcpListener,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

const ADDRESS: &str = "0.0.0.0:17862";
const MAX_BODY: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Key {
    Enter,
    Backspace,
    Tab,
    Escape,
}
pub enum Input {
    Text(String),
    Key(Key),
}
/// Supplied by the desktop shell, which owns the clipboard and synthetic input.
pub type Typist = Arc<dyn Fn(Input) -> Result<(), String> + Send + Sync>;
pub type Changed = Arc<dyn Fn() + Send + Sync>;
/// Paired phones, kept by the shared core as token digests only.
pub trait Devices: Send + Sync {
    fn known(&self, token_hash: &str) -> bool;
    fn add(&self, name: &str, token_hash: &str) -> Result<(), String>;
}

pub struct Receiver {
    pub port: u16,
    pub fingerprint: String,
    pub pairing: Arc<Mutex<Pairing>>,
    stop: Option<oneshot::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
    advertisement: Option<mdns_sd::ServiceDaemon>,
    pub advertised: bool,
}
impl Drop for Receiver {
    fn drop(&mut self) {
        // Withdraw the advertisement first so phones stop offering this computer.
        if let Some(daemon) = self.advertisement.take() {
            let _ = daemon.shutdown();
        }
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[derive(Clone)]
struct Shared {
    devices: Arc<dyn Devices>,
    pairing: Arc<Mutex<Pairing>>,
    typist: Typist,
    changed: Changed,
    id: String,
    name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest {
    code: String,
    device_name: String,
}
#[derive(Deserialize)]
struct TypeRequest {
    text: String,
}
#[derive(Deserialize)]
struct KeyRequest {
    key: Key,
}

fn refuse(status: StatusCode, code: &str) -> Response {
    (status, Json(serde_json::json!({ "error": code }))).into_response()
}

/// Whether a bearer token belongs to a phone that is still paired.
fn known(shared: &Shared, header: Option<&str>) -> bool {
    header
        .and_then(|header| header.strip_prefix("Bearer "))
        .filter(|token| token.len() == 64)
        .is_some_and(|token| shared.devices.known(&digest(token)))
}

async fn browsers(request: Request<Body>, next: Next) -> Response {
    // A web page must never drive the keyboard, even from the same network.
    if request.headers().contains_key("origin") {
        return StatusCode::FORBIDDEN.into_response();
    }
    match tokio::time::timeout(Duration::from_secs(15), next.run(request)).await {
        Ok(response) => response,
        Err(_) => StatusCode::REQUEST_TIMEOUT.into_response(),
    }
}
async fn authorized(State(shared): State<Shared>, request: Request<Body>, next: Next) -> Response {
    let header = request
        .headers()
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let paired = tokio::task::spawn_blocking(move || known(&shared, header.as_deref()))
        .await
        .unwrap_or(false);
    if !paired {
        return refuse(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    next.run(request).await
}
async fn pair(State(shared): State<Shared>, Json(request): Json<PairRequest>) -> Response {
    let name = request.device_name.trim().chars().take(80).collect::<String>();
    if name.is_empty() {
        return refuse(StatusCode::BAD_REQUEST, "request");
    }
    let redeemed = shared
        .pairing
        .lock()
        .map(|mut pairing| pairing.redeem(request.code.trim(), Instant::now()))
        .map_err(|_| ());
    match redeemed {
        Ok(Ok(())) => {}
        Ok(Err(Refusal::Limited)) => return refuse(StatusCode::TOO_MANY_REQUESTS, "rate_limited"),
        Ok(Err(Refusal::Wrong)) => return refuse(StatusCode::UNAUTHORIZED, "code"),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
    let copy = shared.clone();
    let stored = tokio::task::spawn_blocking(move || {
        let token = random_hex(32)?;
        copy.devices.add(&name, &digest(&token))?;
        Ok::<_, String>(token)
    })
    .await;
    match stored {
        Ok(Ok(token)) => {
            (shared.changed)();
            Json(serde_json::json!({ "deviceToken": token, "id": shared.id, "name": shared.name }))
                .into_response()
        }
        Ok(Err(code)) if code == "limit" => refuse(StatusCode::CONFLICT, "limit"),
        _ => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
async fn hello(State(shared): State<Shared>) -> Response {
    Json(serde_json::json!({ "id": shared.id, "name": shared.name, "v": 1 })).into_response()
}
async fn deliver(shared: Shared, input: Input) -> Response {
    let typist = shared.typist.clone();
    match tokio::task::spawn_blocking(move || typist(input)).await {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        // Focus is on Nessie itself, a modifier is held, or the OS refused input.
        Ok(Err(code)) => refuse(StatusCode::CONFLICT, &code),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
async fn type_text(State(shared): State<Shared>, Json(request): Json<TypeRequest>) -> Response {
    if request.text.is_empty() {
        return StatusCode::NO_CONTENT.into_response();
    }
    deliver(shared, Input::Text(request.text)).await
}
async fn press(State(shared): State<Shared>, Json(request): Json<KeyRequest>) -> Response {
    deliver(shared, Input::Key(request.key)).await
}

fn router(shared: Shared) -> Router {
    let protected = Router::new()
        .route("/v1/hello", get(hello))
        .route("/v1/type", post(type_text))
        .route("/v1/key", post(press))
        .route_layer(middleware::from_fn_with_state(shared.clone(), authorized));
    Router::new()
        .route("/v1/pair", post(pair))
        .merge(protected)
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn(browsers))
        .with_state(shared)
}

fn tls(identity: &Identity) -> Result<tokio_rustls::TlsAcceptor, String> {
    use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|_| "certificate")?
    .with_no_client_auth()
    .with_single_cert(
        vec![CertificateDer::from(identity.certificate.clone())],
        PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(identity.key.clone())),
    )
    .map_err(|_| "certificate")?;
    Ok(tokio_rustls::TlsAcceptor::from(Arc::new(config)))
}

pub struct Setup {
    pub devices: Arc<dyn Devices>,
    pub identity: Identity,
    pub typist: Typist,
    pub changed: Changed,
    pub id: String,
    pub name: String,
    pub advertise: bool,
}

pub fn start(setup: Setup) -> Result<Receiver, String> {
    let listener = TcpListener::bind(ADDRESS)
        .or_else(|_| TcpListener::bind("0.0.0.0:0"))
        .map_err(|_| "port_in_use")?;
    let port = listener.local_addr().map_err(|_| "service")?.port();
    listener.set_nonblocking(true).map_err(|_| "service")?;
    let acceptor = tls(&setup.identity)?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "service")?;
    let pairing = Arc::new(Mutex::new(Pairing::default()));
    let app = router(Shared {
        devices: setup.devices,
        pairing: pairing.clone(),
        typist: setup.typist,
        changed: setup.changed,
        id: setup.id.clone(),
        name: setup.name.clone(),
    });
    let (stop, stopped) = oneshot::channel();
    let thread = std::thread::spawn(move || {
        runtime.block_on(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
                return;
            };
            tokio::select! {
                _ = serve(listener, acceptor, app) => {},
                _ = stopped => {},
            }
        })
    });
    // Discovery is a convenience: pairing still works from the QR address alone.
    let advertisement = setup
        .advertise
        .then(|| crate::lan::advertise(&setup.id, &setup.name, port).ok())
        .flatten();
    Ok(Receiver {
        port,
        fingerprint: setup.identity.fingerprint,
        pairing,
        stop: Some(stop),
        thread: Some(thread),
        advertised: advertisement.is_some(),
        advertisement,
    })
}

async fn serve(listener: tokio::net::TcpListener, acceptor: tokio_rustls::TlsAcceptor, app: Router) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let (acceptor, app) = (acceptor.clone(), app.clone());
        tokio::spawn(async move {
            // A stalled handshake only holds its own task, never the listener.
            let Ok(Ok(stream)) =
                tokio::time::timeout(Duration::from_secs(10), acceptor.accept(stream)).await
            else {
                return;
            };
            let service = hyper_util::service::TowerToHyperService::new(app);
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(hyper_util::rt::TokioTimer::new())
                .header_read_timeout(Duration::from_secs(10))
                .serve_connection(hyper_util::rt::TokioIo::new(stream), service)
                .await;
        });
    }
}

#[cfg(test)]
#[path = "receiver_tests.rs"]
mod tests;
