use crate::Dictation;
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, State},
    http::{Request, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use rand_core::{OsRng, RngCore};
use serde::Deserialize;
use std::{net::TcpListener, time::Duration};
use tokio::sync::oneshot;

const ADDRESS: &str = "127.0.0.1:17861";
const MAX_BODY: usize = 2_347_000;
pub struct Service {
    pub url: String,
    pub token: String,
    stop: Option<oneshot::Sender<()>>,
}
impl Drop for Service {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
    }
}
#[derive(Clone)]
struct ServiceState {
    dictation: Dictation,
    authorization: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Audio {
    audio_base64: String,
}

fn equal_token(actual: &[u8], expected: &[u8]) -> bool {
    actual.len() == expected.len()
        && actual
            .iter()
            .zip(expected)
            .fold(0u8, |diff, (a, b)| diff | (a ^ b))
            == 0
}
async fn guard(State(state): State<ServiceState>, request: Request<Body>, next: Next) -> Response {
    let headers = request.headers();
    // No browser access: prevent website-to-localhost calls and DNS rebinding.
    if headers.contains_key("origin")
        || headers.get("host").and_then(|h| h.to_str().ok()) != Some(ADDRESS)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !headers
        .get("authorization")
        .is_some_and(|h| equal_token(h.as_bytes(), state.authorization.as_bytes()))
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match tokio::time::timeout(Duration::from_secs(90), next.run(request)).await {
        Ok(response) => response,
        Err(_) => StatusCode::REQUEST_TIMEOUT.into_response(),
    }
}
async fn transcribe(State(state): State<ServiceState>, Json(audio): Json<Audio>) -> Response {
    let result =
        tokio::task::spawn_blocking(move || state.dictation.transcribe(&audio.audio_base64)).await;
    match result {
        Ok(Ok(text)) => Json(serde_json::json!({"text": text})).into_response(),
        Ok(Err(code)) => {
            let status = match code.as_str() {
                "audio" => StatusCode::BAD_REQUEST,
                "busy" => StatusCode::TOO_MANY_REQUESTS,
                _ => StatusCode::SERVICE_UNAVAILABLE,
            };
            (status, Json(serde_json::json!({"error": code}))).into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
pub fn start(dictation: Dictation) -> Result<Service, String> {
    let listener = TcpListener::bind(ADDRESS).map_err(|_| "port_in_use")?;
    listener.set_nonblocking(true).map_err(|_| "service")?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "service")?;
    let mut bytes = [0u8; 32];
    OsRng.try_fill_bytes(&mut bytes).map_err(|_| "service")?;
    let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let state = ServiceState {
        dictation,
        authorization: format!("Bearer {token}"),
    };
    let router = Router::new()
        .route("/v1/audio/transcriptions", post(transcribe))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state);
    let (stop, stopped) = oneshot::channel();
    std::thread::spawn(move || {
        runtime.block_on(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
                return;
            };
            tokio::select! {
                _ = axum::serve(listener, router) => {},
                _ = stopped => {},
            }
        })
    });
    Ok(Service {
        url: format!("http://{ADDRESS}/v1/audio/transcriptions"),
        token,
        stop: Some(stop),
    })
}

#[cfg(test)]
mod tests {
    use super::equal_token;
    #[test]
    fn tokens_require_every_byte_and_exact_length() {
        assert!(equal_token(b"Bearer abc", b"Bearer abc"));
        assert!(!equal_token(b"Bearer ab", b"Bearer abc"));
        assert!(!equal_token(b"Bearer abd", b"Bearer abc"));
    }
}
