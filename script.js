(() => {
  "use strict";

  // =========================================================================
  // 1. CONFIGURATION & LOGICAL DIMENSIONS
  // =========================================================================
  const CONFIG = Object.freeze({
    LOGICAL_WIDTH: 960,
    LOGICAL_HEIGHT: 540,
    ASPECT_RATIO: 960 / 540,
    MAX_DT: 0.05,          // Clamp delta time (50ms) to prevent physics spikes
    MAX_DPR: 1.5,          // Cap pixel ratio to keep fill-rate fast on low-end laptops
    BG_COLOR: "#161b22",
    GRID_COLOR: "#1f2630",
    ACCENT_COLOR: "#58a6ff",
    TEXT_COLOR: "#e6edf3",
    MUTED_TEXT: "#8b949e",
    CONTAINER_PADDING: 16
  });

  // =========================================================================
  // 2. CANVAS & RENDER CONTEXT SETUP
  // =========================================================================
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const viewport = {
    cssWidth: CONFIG.LOGICAL_WIDTH,
    cssHeight: CONFIG.LOGICAL_HEIGHT,
    dpr: 1,
    scale: 1
  };

  function resizeCanvas() {
    const availWidth = Math.max(320, window.innerWidth - CONFIG.CONTAINER_PADDING);
    const availHeight = Math.max(180, window.innerHeight - CONFIG.CONTAINER_PADDING);

    let targetWidth = availWidth;
    let targetHeight = targetWidth / CONFIG.ASPECT_RATIO;

    if (targetHeight > availHeight) {
      targetHeight = availHeight;
      targetWidth = targetHeight * CONFIG.ASPECT_RATIO;
    }

    targetWidth = Math.floor(targetWidth);
    targetHeight = Math.floor(targetHeight);

    const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.MAX_DPR);

    viewport.cssWidth = targetWidth;
    viewport.cssHeight = targetHeight;
    viewport.dpr = dpr;
    viewport.scale = targetWidth / CONFIG.LOGICAL_WIDTH;

    // Display size (CSS pixels)
    canvas.style.width = targetWidth + "px";
    canvas.style.height = targetHeight + "px";

    // Backing buffer size (capped DPR for crisp text with low GPU overhead)
    const bufferWidth = Math.round(CONFIG.LOGICAL_WIDTH * dpr);
    const bufferHeight = Math.round(CONFIG.LOGICAL_HEIGHT * dpr);

    if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
      canvas.width = bufferWidth;
      canvas.height = bufferHeight;
    }

    // Map all drawing calls to the fixed 960x540 logical coordinate system
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Convert client/screen coordinates (e.g. mouse or touch) to logical 960x540 space.
   */
  function screenToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CONFIG.LOGICAL_WIDTH,
      y: ((clientY - rect.top) / rect.height) * CONFIG.LOGICAL_HEIGHT
    };
  }

  // =========================================================================
  // 3. CENTRAL GAME STATE & EXTENSIBLE BUCKETS
  // =========================================================================
  const gameState = {
    phase: 1,
    scene: "setup",
    running: true,
    paused: false,
    manualPaused: false,
    elapsedTime: 0,
    frameCount: 0,
    fps: 0,
    custom: {},
    entities: [],
    hud: {
      status: "READY",
      message: "Phase 01: Project Setup Complete",
      showDebug: true
    }
  };

  // Lightweight FPS tracker (updates twice per second to avoid GC/text churn)
  const perf = {
    lastTimestamp: 0,
    fpsTimer: 0,
    fpsFrames: 0
  };

  // =========================================================================
  // 4. INPUT & LIFECYCLE HOOKS
  // =========================================================================
  const input = {
    keys: Object.create(null),
    pointer: { x: 0, y: 0, down: false }
  };

  function bindEvents() {
    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (resizeRaf) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        resizeCanvas();
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        gameState.paused = true;
        gameState.hud.status = "PAUSED";
      } else {
        perf.lastTimestamp = performance.now();
        gameState.paused = gameState.manualPaused;
        gameState.hud.status = gameState.paused ? "PAUSED" : "READY";
      }
    });

    window.addEventListener("keydown", (e) => {
      input.keys[e.code] = true;
      if (e.code === "KeyP") {
        gameState.manualPaused = !gameState.manualPaused;
        gameState.paused = gameState.manualPaused;
        gameState.hud.status = gameState.paused ? "PAUSED" : "READY";
      }
    });

    window.addEventListener("keyup", (e) => {
      input.keys[e.code] = false;
    });
  }

  // =========================================================================
  // 5. COLLISION & ENTITY UTILITIES (Ready for upcoming phases)
  // =========================================================================
  function rectsOverlap(a, b) {
    return (
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y
    );
  }

  // =========================================================================
  // 6. UPDATE & RENDER PIPELINE
  // =========================================================================
  function update(dt) {
    if (gameState.paused) return;

    gameState.elapsedTime += dt;
    gameState.frameCount += 1;

    // Update registered entities in upcoming phases
    for (let i = 0; i < gameState.entities.length; i++) {
      const entity = gameState.entities[i];
      if (entity && typeof entity.update === "function") {
        entity.update(dt, gameState);
      }
    }
  }

  function renderBackground() {
    ctx.fillStyle = CONFIG.BG_COLOR;
    ctx.fillRect(0, 0, CONFIG.LOGICAL_WIDTH, CONFIG.LOGICAL_HEIGHT);

    // Lightweight 48px reference grid
    ctx.strokeStyle = CONFIG.GRID_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 48; x < CONFIG.LOGICAL_WIDTH; x += 48) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CONFIG.LOGICAL_HEIGHT);
    }
    for (let y = 48; y < CONFIG.LOGICAL_HEIGHT; y += 48) {
      ctx.moveTo(0, y);
      ctx.lineTo(CONFIG.LOGICAL_WIDTH, y);
    }
    ctx.stroke();
  }

  function renderScene() {
    const cx = CONFIG.LOGICAL_WIDTH * 0.5;
    const cy = CONFIG.LOGICAL_HEIGHT * 0.5;

    // Subtle loop-heartbeat ring to confirm active delta-time rendering
    const pulse = 0.5 + 0.5 * Math.sin(gameState.elapsedTime * 3);
    ctx.strokeStyle = CONFIG.ACCENT_COLOR;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy - 28, 18 + pulse * 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = CONFIG.ACCENT_COLOR;
    ctx.beginPath();
    ctx.arc(cx, cy - 28, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = CONFIG.TEXT_COLOR;
    ctx.font = "600 22px system-ui, -apple-system, sans-serif";
    ctx.fillText(gameState.hud.message, cx, cy + 20);

    ctx.fillStyle = CONFIG.MUTED_TEXT;
    ctx.font = "14px system-ui, -apple-system, sans-serif";
    ctx.fillText(
      `Logical Canvas: ${CONFIG.LOGICAL_WIDTH}x${CONFIG.LOGICAL_HEIGHT}  |  Press [P] to Pause`,
      cx,
      cy + 50
    );
  }

  function renderEntities() {
    for (let i = 0; i < gameState.entities.length; i++) {
      const entity = gameState.entities[i];
      if (entity && typeof entity.render === "function") {
        entity.render(ctx, gameState);
      }
    }
  }

  function renderHUD() {
    if (!gameState.hud.showDebug) return;

    ctx.fillStyle = "rgba(13, 17, 23, 0.78)";
    ctx.fillRect(12, 12, 310, 32);
    ctx.strokeStyle = "#30363d";
    ctx.lineWidth = 1;
    ctx.strokeRect(12, 12, 310, 32);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = CONFIG.TEXT_COLOR;
    ctx.font = "12px ui-monospace, SFMono-Regular, Consolas, monospace";
    ctx.fillText(
      `STATE: ${gameState.hud.status} | FPS: ${gameState.fps} | SCALE: ${viewport.scale.toFixed(2)}x`,
      22,
      28
    );
  }

  function render() {
    renderBackground();
    renderScene();
    renderEntities();
    renderHUD();
  }

  // =========================================================================
  // 7. MAIN GAME LOOP
  // =========================================================================
  function gameLoop(timestamp) {
    if (!perf.lastTimestamp) {
      perf.lastTimestamp = timestamp;
    }

    const rawDt = (timestamp - perf.lastTimestamp) / 1000;
    perf.lastTimestamp = timestamp;
    const dt = Math.min(Math.max(rawDt, 0), CONFIG.MAX_DT);

    // Update FPS readout every 0.5s
    perf.fpsTimer += Math.min(Math.max(rawDt, 0), 0.25);
    perf.fpsFrames += 1;
    if (perf.fpsTimer >= 0.5) {
      gameState.fps = Math.round(perf.fpsFrames / perf.fpsTimer);
      perf.fpsTimer = 0;
      perf.fpsFrames = 0;
    }

    update(dt);
    render();

    if (gameState.running) {
      window.requestAnimationFrame(gameLoop);
    }
  }

  // =========================================================================
  // 8. BOOTSTRAP
  // =========================================================================
  function init() {
    resizeCanvas();
    bindEvents();
    perf.lastTimestamp = performance.now();
    window.requestAnimationFrame(gameLoop);
  }

  // Expose structured engine interface for future phases & inspection
  window.GameEngine = {
    CONFIG,
    canvas,
    ctx,
    viewport,
    gameState,
    input,
    screenToLogical,
    rectsOverlap
  };

  init();
})();
