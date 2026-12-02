use axum::{
    body::Body,
    http::{header, HeaderValue, Method, Request, Response, StatusCode, Uri},
    routing::get,
    Router,
};
use rust_embed::RustEmbed;
use tower_http::compression::{
    predicate::{DefaultPredicate, NotForContentType, Predicate},
    CompressionLayer,
};

/// Frontend build output embedded into the server binary. The CI pipeline
/// (and `scripts/install.sh --from-source`) runs `pnpm build` ahead of
/// `cargo build -p server`, so the `dist/` directory is always present at
/// compile time.
#[derive(RustEmbed)]
#[folder = "../dist/"]
struct StaticAssets;

/// The static handler behind gzip/brotli. Only this service is compressed: media
/// routes stream ranges of already-compressed audio and video, and WOFF2 fonts
/// are compressed already.
pub(crate) fn service() -> Router {
    Router::new().fallback(get(handle).head(handle)).layer(
        CompressionLayer::new()
            .compress_when(DefaultPredicate::new().and(NotForContentType::const_new("font/"))),
    )
}

/// SPA-aware static handler: tries the requested path first, then falls back
/// to `index.html` so client-side routing keeps working under arbitrary URLs.
async fn handle(request: Request<Body>) -> Response<Body> {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return method_not_allowed();
    }
    let if_none_match = request.headers().get(header::IF_NONE_MATCH).cloned();
    let uri = request.uri().clone();
    serve_path(&uri, if_none_match.as_ref()).unwrap_or_else(|| serve_index(if_none_match.as_ref()))
}

fn serve_path(uri: &Uri, if_none_match: Option<&HeaderValue>) -> Option<Response<Body>> {
    let path = uri.path().trim_start_matches('/');
    if path.is_empty() {
        return None;
    }
    let asset = StaticAssets::get(path)?;
    Some(asset_to_response(path, asset, if_none_match))
}

fn serve_index(if_none_match: Option<&HeaderValue>) -> Response<Body> {
    match StaticAssets::get("index.html") {
        Some(asset) => asset_to_response("index.html", asset, if_none_match),
        None => response(
            StatusCode::NOT_FOUND,
            Body::from("Frontend bundle missing. Did you run `pnpm build`?"),
        ),
    }
}

fn asset_to_response(
    path: &str,
    asset: rust_embed::EmbeddedFile,
    if_none_match: Option<&HeaderValue>,
) -> Response<Body> {
    let etag = HeaderValue::from_str(&format!(
        "\"{}\"",
        asset
            .metadata
            .sha256_hash()
            .map(|byte| format!("{byte:02x}"))
            .concat()
    ))
    .ok();
    if let (Some(etag), Some(requested)) = (&etag, if_none_match) {
        if requested == etag {
            let mut not_modified = response(StatusCode::NOT_MODIFIED, Body::empty());
            not_modified
                .headers_mut()
                .insert(header::ETAG, etag.clone());
            return not_modified;
        }
    }
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let mut response = response(StatusCode::OK, Body::from(asset.data.to_vec()));
    if let Some(etag) = etag {
        response.headers_mut().insert(header::ETAG, etag);
    }
    if let Ok(content_type) = HeaderValue::from_bytes(mime.as_ref().as_bytes()) {
        response
            .headers_mut()
            .insert(header::CONTENT_TYPE, content_type);
    }
    if path.starts_with("assets/") {
        // Vite emits content-hashed filenames under /assets, so they are safe
        // to cache aggressively. Everything else stays short-lived.
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    } else {
        // Revalidate against the ETag so a new deploy shows up on the next load.
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    }
    response
}

fn response(status: StatusCode, body: Body) -> Response<Body> {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    response
}

fn method_not_allowed() -> Response<Body> {
    response(StatusCode::METHOD_NOT_ALLOWED, Body::empty())
}
