use serde::Serialize;
use tokio::sync::broadcast;

const CAPACITY: usize = 256;

/// Event envelope pushed to every WebSocket client.
#[derive(Clone, Debug, Serialize)]
pub struct EventEnvelope {
    pub r#type: String,
    pub payload: serde_json::Value,
    /// Apple TV session the event belongs to. Clients scoped to another
    /// session never receive it; events without one go to everybody.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

/// Broadcast bus for server events.
/// Cloning the bus is cheap; senders go through `broadcast::Sender`, receivers
/// are spawned per-WebSocket.
#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<EventEnvelope>,
}

impl app_api::CommandRuntime for EventBus {
    fn emit(&self, name: &str, payload: serde_json::Value) {
        self.emit_value(name, payload);
    }
}

impl Default for EventBus {
    fn default() -> Self {
        Self::new()
    }
}

impl EventBus {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(CAPACITY);
        Self { tx }
    }

    /// Subscribe to every event emitted through this bus.
    pub fn subscribe(&self) -> broadcast::Receiver<EventEnvelope> {
        self.tx.subscribe()
    }

    pub fn emit_value(&self, name: &str, payload: serde_json::Value) {
        self.send(name, payload, None);
    }

    /// Emits an event only the clients scoped to `session` will receive.
    pub fn emit_scoped(&self, session: &str, name: &str, payload: serde_json::Value) {
        self.send(name, payload, Some(session.to_string()));
    }

    fn send(&self, name: &str, payload: serde_json::Value, session: Option<String>) {
        let envelope = EventEnvelope {
            r#type: name.to_string(),
            payload,
            session,
        };
        // A `SendError` here only means no clients are currently listening,
        // which is a normal state for an empty broadcast bus.
        let _ = self.tx.send(envelope);
    }

    pub fn emit<T: Serialize>(&self, name: &str, payload: &T) {
        match serde_json::to_value(payload) {
            Ok(value) => self.emit_value(name, value),
            Err(e) => tracing::warn!("failed to serialise event {name}: {e}"),
        }
    }
}

/// Command runtime of one Apple TV session: everything it emits stays inside that session.
pub(crate) struct ScopedRuntime {
    bus: EventBus,
    session: String,
}

impl ScopedRuntime {
    pub(crate) fn new(bus: EventBus, session: String) -> Self {
        Self { bus, session }
    }
}

impl app_api::CommandRuntime for ScopedRuntime {
    fn emit(&self, name: &str, payload: serde_json::Value) {
        self.bus.emit_scoped(&self.session, name, payload);
    }
}
