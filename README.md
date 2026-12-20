# PortalTab (2-Window Edition) — Cross-Window Physics Handoff

![Demo GIF](./screenshots/portaltab-demo.gif)

> A ball travels horizontally between two side-by-side browser windows.
> Uses `BroadcastChannel`, `window.screenX/screenY`, and delta-time `requestAnimationFrame`.
> Vanilla HTML/CSS/JS only — no frameworks, no physics engines.

---

## ✨ Features

### Checkpoint 1 — Physics & Peer Discovery
- ✅ HTML5 Canvas ball with gravity, drag, restitution
- ✅ Delta-time `requestAnimationFrame` loop (frame-rate independent)
- ✅ Click-and-flick launch (drag to aim, release to throw)
- ✅ `BroadcastChannel('portaltab-sync')` peer discovery
- ✅ HUD: peer status dot, window ID, bounds readout, FPS

### Checkpoint 2 — Horizontal Portal Handoff & Heartbeat
- ✅ Side-by-side detection via `screenX/screenY + innerWidth/innerHeight`
- ✅ Seamless horizontal handoff preserving `vx, vy` and vertical screen position
- ✅ Active portal edges glow cyan + pulse
- ✅ Duplicate-send guard: 250ms cooldown + `pendingHandoff` flag + `ball = null`
- ✅ Heartbeat timeout: peer gone → edge reverts to solid wall in ≤ 2s
- ✅ `beforeunload` sends `bye` for instant cleanup
- ✅ Reset / Spawn Ball button
- ✅ Flick Mode toggle (drag-to-flick vs click-to-launch)

---

## 🧰 Tech Stack

- **HTML5** — `<canvas>`, semantic `<main>`, `<header>`, `<footer>`, ARIA live HUD
- **CSS3** — `100vw/100vh` zero-overflow, `backdrop-filter`, `@keyframes` pulse, gradient portal edges
- **JavaScript (ES6+)** — `BroadcastChannel`, `crypto.randomUUID()`, `requestAnimationFrame`, `performance.now()`, `window.screenX/screenY`
- **Zero dependencies**

---

## 📁 Project Structure
