//! LAN queue link: the QR code the host shows and the address phones can reach.

use std::net::{IpAddr, Ipv4Addr, UdpSocket};

use serde::Serialize;

const QR_QUIET_MODULES: i64 = 3;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    /// `None` when no LAN address could be detected; the UI then reports that
    /// instead of showing a code that would not resolve.
    pub url: Option<String>,
    pub qr_svg: Option<String>,
    /// Typeable form of the pairing code, for phones that cannot scan the QR.
    pub invite: Option<String>,
}

impl RemoteInfo {
    /// Builds the payload around the queue page URL the caller worked out. The
    /// server knows the real scheme and host from the request, which a LAN
    /// address guess cannot see (reverse proxies, custom ports).
    pub fn for_url(url: Option<String>, invite: Option<String>) -> Self {
        Self {
            invite,
            qr_svg: url.as_deref().and_then(|url| qr_svg(url).ok()),
            url,
        }
    }
}

/// Best-effort LAN address: connecting a UDP socket to a public address only
/// resolves a route, it sends nothing. Behind a VPN or with an unusual routing
/// table this can still be wrong, which is why the UI also shows the URL text
/// and lets the operator correct it.
pub fn lan_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(8, 8, 8, 8), 80)).ok()?;
    let address = socket.local_addr().ok()?.ip();

    (!address.is_loopback() && !address.is_unspecified()).then_some(address)
}

fn qr_svg(data: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(data.as_bytes()).map_err(|error| error.to_string())?;
    let colors = code.to_colors();
    let width = code.width() as i64;
    let side = width + QR_QUIET_MODULES * 2;

    let mut path = String::new();
    for (index, color) in colors.iter().enumerate() {
        if *color != qrcode::types::Color::Dark {
            continue;
        }
        let x = (index as i64 % width) + QR_QUIET_MODULES;
        let y = (index as i64 / width) + QR_QUIET_MODULES;
        path.push_str(&format!("M{x} {y}h1v1h-1z"));
    }

    Ok(format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" shape-rendering="crispEdges"><rect width="{side}" height="{side}" fill="#fff"/><path d="{path}" fill="#000"/></svg>"##
    ))
}
