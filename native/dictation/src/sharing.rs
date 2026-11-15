//! Dictation beyond its own window: the loopback API other local apps use
//! (on by default) and the LAN receiver a paired phone types through (off
//! until the person turns it on). Both choices persist in the shared core.
use crate::{
    lan, local_api,
    receiver::{self, Changed, Devices, Typist},
    service, Dictation, Status,
};
use serde_json::{json, Value};
use std::{sync::Arc, time::Instant};

/// Native capabilities only the desktop shell has: synthetic input and window events.
#[derive(Clone)]
pub struct Hooks {
    pub typist: Typist,
    pub changed: Changed,
}
#[derive(Default)]
pub(crate) struct Sharing {
    service: Option<service::Service>,
    receiver: Option<receiver::Receiver>,
    phone_error: Option<String>,
    hooks: Option<Hooks>,
}

impl Devices for Dictation {
    fn known(&self, token_hash: &str) -> bool {
        self.library("pairedDeviceFind", &json!({ "tokenHash": token_hash }))
            .is_ok()
    }
    fn add(&self, name: &str, token_hash: &str) -> Result<(), String> {
        self.library("pairedDeviceAdd", &json!({ "name": name, "tokenHash": token_hash }))
            .map(|_| ())
    }
}

impl Dictation {
    fn sharing(&self) -> Result<std::sync::MutexGuard<'_, Sharing>, String> {
        self.sharing.lock().map_err(|_| "runtime".into())
    }
    fn machine_id(&self) -> Result<String, String> {
        self.settings()?["machineId"]
            .as_str()
            .map(str::to_owned)
            .ok_or("storage".into())
    }
    fn open_service(&self, sharing: &mut Sharing) -> Result<(), String> {
        sharing.service = None;
        let result = (|| {
            let token = local_api::key(&self.directory, false)?;
            let service = service::start(self.clone(), token.clone())?;
            if let Some(path) = local_api::discovery_path() {
                local_api::publish(&path, &service.url, &token)?;
            }
            Ok(service)
        })();
        let outcome = result.map(|service| sharing.service = Some(service));
        self.inner.lock().unwrap().status.service_url =
            sharing.service.as_ref().map(|service| service.url.clone());
        outcome
    }
    fn close_service(&self, sharing: &mut Sharing) {
        if let Some(service) = sharing.service.take() {
            if let Some(path) = local_api::discovery_path() {
                local_api::withdraw(&path, &service.url);
            }
        }
        self.inner.lock().unwrap().status.service_url = None;
    }
    fn open_receiver(&self, sharing: &mut Sharing) -> Result<(), String> {
        sharing.receiver = None;
        let result = (|| {
            let hooks = sharing.hooks.clone().ok_or("unsupported")?;
            receiver::start(receiver::Setup {
                devices: Arc::new(self.clone()),
                identity: lan::identity(&self.directory)?,
                typist: hooks.typist,
                changed: hooks.changed,
                id: self.machine_id()?,
                name: lan::computer_name(),
                advertise: true,
            })
        })();
        sharing.phone_error = result.as_ref().err().cloned();
        result.map(|receiver| sharing.receiver = Some(receiver))
    }

    /// Applies the persisted choices once, when the desktop shell starts.
    pub fn start_sharing(&self, hooks: Hooks) {
        let settings = self.settings().unwrap_or_default();
        let Ok(mut sharing) = self.sharing() else {
            return;
        };
        sharing.hooks = Some(hooks);
        if settings["localApi"].as_bool() == Some(true) {
            let _ = self.open_service(&mut sharing);
        }
        if settings["phoneKeyboard"].as_bool() == Some(true) {
            let _ = self.open_receiver(&mut sharing);
        }
    }
    pub fn set_local_api(&self, enabled: bool) -> Result<Status, String> {
        self.library("localApi", &json!({ "enabled": enabled }))?;
        let mut sharing = self.sharing()?;
        if !enabled {
            self.close_service(&mut sharing);
        } else if sharing.service.is_none() {
            self.open_service(&mut sharing)?;
        }
        Ok(self.status())
    }
    /// Apps holding the old key stop working at once; the address is unchanged.
    pub fn renew_local_api_key(&self) -> Result<Status, String> {
        let sharing = self.sharing()?;
        let token = local_api::key(&self.directory, true)?;
        if let Some(service) = &sharing.service {
            service.rekey(&token);
            if let Some(path) = local_api::discovery_path() {
                local_api::publish(&path, &service.url, &token)?;
            }
        }
        Ok(self.status())
    }
    /// Deliberate reveal action only; never included in status broadcasts.
    pub fn service_token(&self) -> Result<String, String> {
        self.sharing()?
            .service
            .as_ref()
            .map(service::Service::token)
            .ok_or("service_off".into())
    }

    pub fn set_phone_keyboard(&self, enabled: bool) -> Result<Value, String> {
        self.library("phoneKeyboard", &json!({ "enabled": enabled }))?;
        let mut sharing = self.sharing()?;
        if !enabled {
            sharing.receiver = None;
            sharing.phone_error = None;
        } else if sharing.receiver.is_none() {
            self.open_receiver(&mut sharing)?;
        }
        drop(sharing);
        self.phone_status()
    }
    pub fn phone_status(&self) -> Result<Value, String> {
        let enabled = self.settings()?["phoneKeyboard"].as_bool() == Some(true);
        let devices = self.library("pairedDevices", &json!({}))?;
        let sharing = self.sharing()?;
        let receiver = sharing.receiver.as_ref();
        Ok(json!({
            "enabled": enabled,
            "running": receiver.is_some(),
            "error": sharing.phone_error,
            "port": receiver.map(|r| r.port),
            "advertised": receiver.is_some_and(|r| r.advertised),
            "fingerprint": receiver.map(|r| lan::short_fingerprint(&r.fingerprint)),
            "pairing": receiver.is_some_and(|r| {
                r.pairing.lock().is_ok_and(|pairing| pairing.active(Instant::now()))
            }),
            "devices": devices,
        }))
    }
    /// A new two-minute offer. The QR carries the long secret; the six-digit
    /// code and short fingerprint are for typing on the phone instead.
    pub fn phone_pair(&self) -> Result<Value, String> {
        let id = self.machine_id()?;
        let sharing = self.sharing()?;
        let receiver = sharing.receiver.as_ref().ok_or("phone_off")?;
        let host = lan::lan_address().ok_or("network")?;
        let (secret, code) = {
            let mut pairing = receiver.pairing.lock().map_err(|_| "runtime")?;
            let offer = pairing.offer(Instant::now())?;
            (offer.secret.clone(), offer.code.clone())
        };
        let link = format!(
            "nessie-dictation://pair?v=1&host={host}&port={}&id={id}&fp={}&code={secret}",
            receiver.port, receiver.fingerprint
        );
        let (size, path) = lan::qr_path(&link)?;
        Ok(json!({
            "code": code,
            "qr": { "size": size, "path": path },
            "fingerprint": lan::short_fingerprint(&receiver.fingerprint),
            "host": host.to_string(),
            "port": receiver.port,
            "expiresIn": crate::pairing::VALID_FOR.as_secs(),
        }))
    }
    pub fn phone_pair_cancel(&self) -> Result<Value, String> {
        if let Some(receiver) = self.sharing()?.receiver.as_ref() {
            receiver.pairing.lock().map_err(|_| "runtime")?.cancel();
        }
        self.phone_status()
    }
    pub fn phone_remove(&self, id: i64) -> Result<Value, String> {
        self.library("pairedDeviceRemove", &json!({ "id": id }))?;
        self.phone_status()
    }
}
