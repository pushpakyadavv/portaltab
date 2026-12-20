/* app.js — ball physics, flick launch, portal handoff, duplicate guard */
(() => {
  // ── CONSTANTS ──────────────────────────────────────────────
  const GRAVITY      = 900;       // px/s²
  const AIR_DRAG     = 0.995;     // per-frame drag
  const RESTITUTION  = 0.82;      // wall bounce energy
  const BALL_RADIUS  = 16;
  const HANDOFF_COOLDOWN = 250;   // ms — prevents duplicate sends
  const MAX_DT       = 1 / 30;    // clamp dt to avoid tunneling after tab switch

  // ── DOM ────────────────────────────────────────────────────
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const edgeLeft  = document.getElementById('edgeLeft');
  const edgeRight = document.getElementById('edgeRight');
  const peerStatus = document.getElementById('peerStatus');
  const peerDot    = document.getElementById('peerDot');
  const windowIdEl = document.getElementById('windowId');
  const boundsEl   = document.getElementById('bounds');
  const fpsEl      = document.getElementById('fps');
  const btnSpawn   = document.getElementById('btnSpawn');
  const btnFlick   = document.getElementById('btnFlick');
  const hintEl     = document.getElementById('hint');

  windowIdEl.textContent = `id: ${Sync.myId}`;

  // ── STATE ──────────────────────────────────────────────────
  let W = 0, H = 0;                     // canvas size
  let ball = null;                      // {x, y, vx, vy}
  let flickMode = true;                 // drag-to-flick vs click-to-launch
  let dragging = false;
  let dragStart = null;
  let dragNow   = null;
  let lastTime  = performance.now();
  let fpsFrames = 0, fpsLast = performance.now();

  // portal state (set by peerUpdate)
  let leftPeer  = null;   // peer object if a peer is to our left
  let rightPeer = null;   // peer object if a peer is to our right
  let pendingHandoff = false;   // true while a handoff message is in flight
  let lastHandoffAt = 0;

  // channel for handoff messages (same name, separate instance is fine)
  const channel = new BroadcastChannel('portaltab-sync');

  // ── RESIZE ─────────────────────────────────────────────────
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width  = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width  = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ── BALL SPAWN ─────────────────────────────────────────────
  function spawnBall(cx = W / 2, cy = H / 2, vx = 180, vy = -120) {
    ball = { x: cx, y: cy, vx, vy };
    pendingHandoff = false;
    lastHandoffAt = 0;
  }

  // ── PEER GEOMETRY → PORTAL DETECTION ───────────────────────
  /**
   * Called whenever peers change. Determines if a peer sits directly
   * to our left or right (side-by-side).
   *
   * Rule: a peer is "adjacent right" if its x is within ±80px of our right edge
   *       (our x + width) AND its vertical range overlaps ours.
   */
  function updatePeerLinks(peers) {
    const me = Sync.getWindowBounds();
    leftPeer = null;
    rightPeer = null;

    for (const p of peers) {
      const myRightEdge  = me.x + me.width;
      const myLeftEdge   = me.x;
      const vertOverlap  = p.y < me.y + me.height && p.y + p.height > me.y;
      if (!vertOverlap) continue;

      // peer to the right: its left edge ≈ our right edge
      if (Math.abs(p.x - myRightEdge) < 80) {
        rightPeer = p;
      }
      // peer to the left: its right edge ≈ our left edge
      if (Math.abs((p.x + p.width) - myLeftEdge) < 80) {
        leftPeer = p;
      }
    }

    // update portal glow
    edgeLeft.classList.toggle('active', !!leftPeer);
    edgeRight.classList.toggle('active', !!rightPeer);

    // update HUD
    const anyPeer = leftPeer || rightPeer || peers.length > 0;
    peerDot.classList.toggle('connected', anyPeer);
    peerStatus.textContent = leftPeer || rightPeer
      ? `linked: ${leftPeer ? 'left' : ''}${leftPeer && rightPeer ? ' + ' : ''}${rightPeer ? 'right' : ''}`
      : (peers.length ? `${peers.length} peer(s) not adjacent` : 'searching for peer…');
  }

  // ── PORTAL HANDOFF ─────────────────────────────────────────
  /**
   * Called when the ball's edge crosses a linked portal boundary.
   * Sends a 'handoff' message to the peer with:
   *   - screenX / screenY: ball center in DESKTOP coordinates
   *   - vx, vy: velocity to preserve
   *   - fromId: our id
   * The receiver converts screenX to its local x.
   */
  function sendHandoff(targetPeer, side) {
    const now = performance.now();
    // ── DUPLICATE GUARD #1: cooldown ──
    if (now - lastHandoffAt < HANDOFF_COOLDOWN) return;
    // ── DUPLICATE GUARD #2: in-flight flag ──
    if (pendingHandoff) return;

    pendingHandoff = true;
    lastHandoffAt = now;

    const me = Sync.getWindowBounds();
    // ball center in screen space
    const screenX = me.x + ball.x;
    const screenY = me.y + ball.y;

    channel.postMessage({
      type: 'handoff',
      fromId: Sync.myId,
      toId: targetPeer.id,
      side,                    // 'right' → going to peer on our right
      screenX,
      screenY,
      vx: ball.vx,
      vy: ball.vy,
    });

    // remove our ball — the peer will own it now
    ball = null;

    // release the in-flight flag after cooldown
    setTimeout(() => { pendingHandoff = false; }, HANDOFF_COOLDOWN);
  }

  // ── RECEIVE HANDOFF ────────────────────────────────────────
  channel.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg?.type !== 'handoff' || msg.toId !== Sync.myId) return;

    // Convert screen-space position to OUR local viewport
    const me = Sync.getWindowBounds();
    const localX = msg.screenX - me.x;
    const localY = msg.screenY - me.y;

    // If the peer was slightly lower/higher, localY absorbs the difference
    // automatically because we subtract our own viewport origin.
    const clampedY = Math.max(BALL_RADIUS, Math.min(H - BALL_RADIUS, localY));

    ball = {
      x: localX,
      y: clampedY,
      vx: msg.vx,
      vy: msg.vy,
    };
    pendingHandoff = false;
    lastHandoffAt = performance.now();
  });

  // ── PHYSICS STEP ───────────────────────────────────────────
  function step(dt) {
    if (!ball) return;

    // integrate
    ball.vy += GRAVITY * dt;
    ball.x  += ball.vx * dt;
    ball.y  += ball.vy * dt;

    // drag
    ball.vx *= AIR_DRAG;
    ball.vy *= AIR_DRAG;

    // wall collisions (top, bottom, left/right if no portal)
    if (ball.y - BALL_RADIUS < 0) {
      ball.y = BALL_RADIUS;
      ball.vy = -ball.vy * RESTITUTION;
    }
    if (ball.y + BALL_RADIUS > H) {
      ball.y = H - BALL_RADIUS;
      ball.vy = -ball.vy * RESTITUTION;
    }

    // LEFT edge
    if (ball.x - BALL_RADIUS < 0) {
      if (leftPeer) {
        // portal! send handoff, ball will be set to null inside
        sendHandoff(leftPeer, 'left');
      } else {
        // solid wall
        ball.x = BALL_RADIUS;
        ball.vx = -ball.vx * RESTITUTION;
      }
    }

    // RIGHT edge
    if (ball.x + BALL_RADIUS > W) {
      if (rightPeer) {
        sendHandoff(rightPeer, 'right');
      } else {
        ball.x = W - BALL_RADIUS;
        ball.vx = -ball.vx * RESTITUTION;
      }
    }
  }

  // ── DRAW ───────────────────────────────────────────────────
  function draw() {
    ctx.clearRect(0, 0, W, H);

    // faint grid background
    ctx.strokeStyle = 'rgba(79,195,247,0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // walls (solid unless portal)
    ctx.strokeStyle = leftPeer ? 'rgba(79,195,247,0.35)' : 'rgba(200,214,229,0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, H); ctx.stroke();

    ctx.strokeStyle = rightPeer ? 'rgba(79,195,247,0.35)' : 'rgba(200,214,229,0.25)';
    ctx.beginPath(); ctx.moveTo(W, 0); ctx.lineTo(W, H); ctx.stroke();

    // ball
    if (ball) {
      const grad = ctx.createRadialGradient(
        ball.x - 4, ball.y - 4, 2, ball.x, ball.y, BALL_RADIUS
      );
      grad.addColorStop(0, '#b8e6ff');
      grad.addColorStop(1, '#4fc3f7');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
      ctx.fill();

      // glow ring
      ctx.strokeStyle = 'rgba(79,195,247,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, BALL_RADIUS + 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    // drag arrow preview
    if (dragging && dragStart && dragNow) {
      ctx.strokeStyle = 'rgba(79,195,247,0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(dragStart.x, dragStart.y);
      ctx.lineTo(dragNow.x, dragNow.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // ── MAIN LOOP ──────────────────────────────────────────────
  function loop(now) {
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    // clamp dt so a tab-switch pause doesn't cause tunneling
    if (dt > MAX_DT) dt = MAX_DT;

    step(dt);
    draw();

    // FPS meter
    fpsFrames++;
    if (now - fpsLast >= 500) {
      const fps = Math.round((fpsFrames * 1000) / (now - fpsLast));
      fpsEl.textContent = `fps: ${fps}`;
      fpsFrames = 0;
      fpsLast = now;
    }

    // update bounds HUD
    const b = Sync.getWindowBounds();
    boundsEl.textContent = `x:${Math.round(b.x)} y:${Math.round(b.y)} w:${Math.round(b.width)} h:${Math.round(b.height)}`;

    requestAnimationFrame(loop);
  }

  // ── FLICK INPUT ────────────────────────────────────────────
  function pointerDown(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (flickMode) {
      // in flick mode: dragging anywhere pulls the ball toward the pointer
      dragging = true;
      dragStart = { x, y };
      dragNow = { x, y };
    } else {
      // in click-to-launch mode: spawn ball at click with random velocity
      if (!ball) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 220 + Math.random() * 180;
        spawnBall(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed);
      }
    }
  }

  function pointerMove(e) {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    dragNow = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function pointerUp() {
    if (!dragging) return;
    dragging = false;

    if (dragStart && dragNow && ball) {
      // flick = vector from dragStart to dragNow (opposite for slingshot)
      const dx = dragNow.x - dragStart.x;
      const dy = dragNow.y - dragStart.y;
      const power = 0.9;
      ball.vx = -dx * power * 3;
      ball.vy = -dy * power * 3;
    }
    dragStart = dragNow = null;
  }

  // ── EVENTS ─────────────────────────────────────────────────
  function bind() {
    window.addEventListener('resize', resize);
    canvas.addEventListener('pointerdown', pointerDown);
    canvas.addEventListener('pointermove', pointerMove);
    canvas.addEventListener('pointerup', pointerUp);
    canvas.addEventListener('pointercancel', pointerUp);

    btnSpawn.addEventListener('click', () => {
      spawnBall(W / 2, H / 2, (Math.random() - 0.5) * 400, -200 - Math.random() * 200);
    });

    btnFlick.addEventListener('click', () => {
      flickMode = !flickMode;
      btnFlick.textContent = `💨 Flick Mode: ${flickMode ? 'ON' : 'OFF'}`;
      btnFlick.classList.toggle('active', flickMode);
    });

    // Sync events
    Sync.on('peerUpdate', (peers) => {
      updatePeerLinks(peers);
    });
    Sync.on('peerGone', (id) => {
      // if the lost peer was our portal, edges will be updated by next peerUpdate
      console.log('[app] peer gone:', id);
      // Immediately check if we still have a valid portal
      updatePeerLinks(Sync.getPeers());
    });
  }

  // ── INIT ───────────────────────────────────────────────────
  function init() {
    resize();
    spawnBall();
    Sync.start();
    bind();
    updatePeerLinks(Sync.getPeers());
    requestAnimationFrame(loop);

    // fade the hint after 8s
    setTimeout(() => hintEl.classList.add('fade'), 8000);
  }

  init();
})();
