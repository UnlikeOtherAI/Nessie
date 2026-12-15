//! What a phone on the same network needs to find and trust this computer:
//! a persisted self-signed certificate (pinned by fingerprint, so no CA is
//! involved), the LAN address, the computer's name, an mDNS advertisement and
//! the pairing QR code.
use crate::private_file;
use mdns_sd::{ServiceDaemon, ServiceInfo};
use sha2::{Digest, Sha256};
use std::{net::IpAddr, path::Path};

pub const SERVICE_TYPE: &str = "_nessie-dictation._tcp.local.";
const SERVICE_NAME_LENGTH: u8 = 16;

pub struct Identity {
    pub certificate: Vec<u8>,
    pub key: Vec<u8>,
    /// Lowercase hex SHA-256 of the DER certificate.
    pub fingerprint: String,
}

pub fn fingerprint(certificate: &[u8]) -> String {
    Sha256::digest(certificate)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The first 16 hex digits, uppercase in groups of four, shown beside the code.
pub fn short_fingerprint(fingerprint: &str) -> String {
    fingerprint
        .get(..16)
        .unwrap_or_default()
        .to_ascii_uppercase()
        .as_bytes()
        .chunks(4)
        .map(|chunk| String::from_utf8_lossy(chunk).into_owned())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Generated once; a phone that paired keeps trusting the same certificate.
pub fn identity(directory: &Path) -> Result<Identity, String> {
    let (certificate_path, key_path) = (
        directory.join("receiver-certificate.der"),
        directory.join("receiver-key.der"),
    );
    if let (Some(certificate), Some(key)) = (
        private_file::read(&certificate_path),
        private_file::read(&key_path),
    ) {
        if !certificate.is_empty() && !key.is_empty() {
            let fingerprint = fingerprint(&certificate);
            return Ok(Identity { certificate, key, fingerprint });
        }
    }
    let generated = rcgen::generate_simple_self_signed(vec!["nessie-dictation.local".to_owned()])
        .map_err(|_| "certificate")?;
    let certificate = generated.cert.der().to_vec();
    let key = generated.signing_key.serialize_der();
    private_file::write(&key_path, &key)?;
    private_file::write(&certificate_path, &certificate)?;
    let fingerprint = fingerprint(&certificate);
    Ok(Identity { certificate, key, fingerprint })
}

/// The address of the interface that carries the default route. Connecting a
/// UDP socket sends nothing; it only asks the OS which source it would use.
pub fn lan_address() -> Option<IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    let address = socket.local_addr().ok()?.ip();
    (!address.is_unspecified() && !address.is_loopback()).then_some(address)
}

pub fn computer_name() -> String {
    #[cfg(target_os = "macos")]
    if let Some(name) = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
    {
        return name;
    }
    #[cfg(windows)]
    if let Some(name) = std::env::var("COMPUTERNAME").ok().filter(|name| !name.is_empty()) {
        return name;
    }
    sysinfo::System::host_name()
        .map(|name| name.trim_end_matches(".local").to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "Computer".into())
}

/// TXT `v=1`, `id`, `name`. The instance name carries a short id so two
/// installations on one computer never collide.
pub fn advertise(id: &str, name: &str, port: u16) -> Result<ServiceDaemon, String> {
    let daemon = ServiceDaemon::new().map_err(|_| "mdns")?;
    // "nessie-dictation" is 16 bytes; RFC 6763 suggests 15 and mdns-sd enforces
    // that by default, silently dropping the registration. Bonjour accepts it.
    daemon
        .set_service_name_len_max(SERVICE_NAME_LENGTH)
        .map_err(|_| "mdns")?;
    let short = id.get(..8).unwrap_or(id);
    let label: String = name.chars().take(40).collect();
    let properties = [("v", "1"), ("id", id), ("name", label.as_str())];
    let info = ServiceInfo::new(
        SERVICE_TYPE,
        &format!("{label} ({short})"),
        &format!("nessie-dictation-{short}.local."),
        "",
        port,
        &properties[..],
    )
    .map_err(|_| "mdns")?
    .enable_addr_auto();
    daemon.register(info).map_err(|_| "mdns")?;
    Ok(daemon)
}

/// Dark modules as one SVG path in module units; the page draws it without
/// loading an image, which its content security policy forbids.
pub fn qr_path(payload: &str) -> Result<(usize, String), String> {
    let code = qrcode::QrCode::with_error_correction_level(payload, qrcode::EcLevel::M)
        .map_err(|_| "runtime")?;
    let width = code.width();
    let mut path = String::new();
    for (index, color) in code.to_colors().iter().enumerate() {
        if *color == qrcode::Color::Dark {
            path.push_str(&format!("M{} {}h1v1h-1z", index % width, index / width));
        }
    }
    Ok((width, path))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_certificate_is_generated_once_and_reused() {
        let directory =
            std::env::temp_dir().join(format!("nessie-identity-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&directory);
        let first = identity(&directory).unwrap();
        let again = identity(&directory).unwrap();
        assert_eq!(first.fingerprint, again.fingerprint);
        assert_eq!(first.fingerprint.len(), 64);
        assert_eq!(first.fingerprint, fingerprint(&again.certificate));
        std::fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn the_service_name_length_allowance_matches_the_advertised_type() {
        let name = SERVICE_TYPE.trim_start_matches('_').split('.').next().unwrap();
        assert_eq!(name.len(), usize::from(SERVICE_NAME_LENGTH));
    }
    #[test]
    fn the_short_fingerprint_is_four_groups() {
        assert_eq!(short_fingerprint(&"ab12cd34ef567890".repeat(4)), "AB12 CD34 EF56 7890");
    }
    #[test]
    fn the_qr_covers_the_pairing_link() {
        let (width, path) = qr_path("nessie-dictation://pair?v=1&host=192.168.1.2&port=17862").unwrap();
        assert!(width >= 21);
        assert!(path.starts_with('M') && path.ends_with('z'));
    }
}
