/* sync.js — cross-window discovery, bounds broadcast, heartbeat */
const Sync = (() => {
  const CHANNEL_NAME = 'portaltab-sync';
  const HEARTBEAT_MS = 500;          // broadcast bounds + heartbeat every 500ms
  const PEER_TIMEOUT_MS = 1600;      // > 3 missed heartbeats → peer dead (1–2s window)

  const channel = new BroadcastChannel(CHANNEL_NAME);
  const myId = crypto.randomUUID().slice(0, 8);   // short id for HUD

  // peerId → { id, x, y, width, height, timestamp }
  const peers = new Map();

  // listeners for app.js
  const listeners = {
    peerUpdate: [],     // (peersArray) => void
    peerGone:   [],     // (peerId) => void
  };

  let heartbeatTimer = null;
  let cleanupDone = false;

  // ── BOUNDS ────────────────────────────────────────────────
  /**
   * Convert this window's viewport into shared desktop coordinates.
   * screenX / screenY are the window's outer top-left on the desktop.
   * outerHeight - innerHeight = browser chrome (tab bar + address bar) height.
   * Adding chromeOffsetY to screenY gives the viewport's top edge in screen space.
   */
  function getWindowBounds() {
    const chromeOffsetY = window.outerHeight - window.innerHeight;
    return {
      id: myId,
      x: window.screenX,
      y: window.screenY + chromeOffsetY,
      width: window.innerWidth,
      height: window.innerHeight,
      timestamp: Date.now(),
    };
  }

  // ── BROADCAST ─────────────────────────────────────────────
  function broadcastBounds() {
    const msg = { type: 'bounds', ...getWindowBounds() };
    channel.postMessage(msg);
  }

  // ── INCOMING ──────────────────────────────────────────────
  function onMessage(e) {
    const msg = e.data;
    if (!msg || !msg.type || msg.id === myId) return;  // ignore own messages

    if (msg.type === 'bounds') {
      const existed = peers.has(msg.id);
      peers.set(msg.id, {
        id: msg.id,
        x: msg.x, y: msg.y,
        width: msg.width, height: msg.height,
        timestamp: Date.now(),
      });
      if (!existed) console.log('[sync] peer discovered:', msg.id);
      emit('peerUpdate', [...peers.values()]);
    }

    if (msg.type === 'hello') {
      // new window asking for peers — respond immediately with our bounds
      broadcastBounds();
    }

    if (msg.type === 'bye') {
      peers.delete(msg.id);
      emit('peerGone', msg.id);
      emit('peerUpdate', [...peers.values()]);
    }
  }

  // ── HEARTBEAT SWEEP ───────────────────────────────────────
  /**
   * Runs every 250ms. Any peer whose timestamp is older than PEER_TIMEOUT_MS
   * is considered dead (tab closed or crashed without sending 'bye').
   */
  function sweepDeadPeers() {
    const now = Date.now();
    let changed = false;
    for (const [id, p] of peers) {
      if (now - p.timestamp > PEER_TIMEOUT_MS) {
        peers.delete(id);
        console.log('[sync] peer timeout:', id);
        emit('peerGone', id);
        changed = true;
      }
    }
    if (changed) emit('peerUpdate', [...peers.values()]);
  }

  // ── LIFECYCLE ─────────────────────────────────────────────
  function start() {
    channel.addEventListener('message', onMessage);

    // announce ourselves and ask for existing peers
    channel.postMessage({ type: 'hello', id: myId });
    broadcastBounds();

    heartbeatTimer = setInterval(() => {
      broadcastBounds();
      sweepDeadPeers();
    }, HEARTBEAT_MS);

    // also sweep at double frequency for snappier timeout
    setInterval(sweepDeadPeers, 250);

    window.addEventListener('resize', broadcastBounds);
    // window.moveTo / drag fires 'resize' only sometimes — also listen to scroll
    window.addEventListener('scroll', broadcastBounds, { passive: true });

    // clean teardown
    window.addEventListener('beforeunload', () => {
      if (cleanupDone) return;
      cleanupDone = true;
      channel.postMessage({ type: 'bye', id: myId });
      channel.close();
      clearInterval(heartbeatTimer);
    });
  }

  // ── EVENT EMITTER (tiny) ──────────────────────────────────
  function on(event, cb) { listeners[event]?.push(cb); }
  function emit(event, payload) { listeners[event]?.forEach(cb => cb(payload)); }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    myId,
    start,
    on,
    getPeers: () => [...peers.values()],
    getWindowBounds,
    broadcastBounds,
  };
})();
