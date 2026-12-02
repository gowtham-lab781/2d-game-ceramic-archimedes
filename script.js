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
        BG_COLOR: "#17110e",
        ACCENT_COLOR: "#4ecdc4",
        KILN_AMBER: "#ff9f1c",
        GLAZE_TURQUOISE: "#38d9a9",
        GLAZE_COBALT: "#4dabf7",
        TEXT_COLOR: "#f3ead8",
        MUTED_TEXT: "#b5a695",
        CONTAINER_PADDING: 16
    });

    // =========================================================================
    // 2. CANVAS & OFFSCREEN STATIC LAYER SETUP
    // =========================================================================
    const canvas = document.getElementById("gameCanvas");
    const ctx = canvas.getContext("2d", { alpha: false });

    // Offscreen static backdrop cache (avoids redrawing hundreds of bricks/stones every frame)
    const staticLayer = document.createElement("canvas");
    const staticCtx = staticLayer.getContext("2d", { alpha: false });
    let staticDirty = true;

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

        canvas.style.width = targetWidth + "px";
        canvas.style.height = targetHeight + "px";

        const bufferWidth = Math.round(CONFIG.LOGICAL_WIDTH * dpr);
        const bufferHeight = Math.round(CONFIG.LOGICAL_HEIGHT * dpr);

        if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
            canvas.width = bufferWidth;
            canvas.height = bufferHeight;
            staticLayer.width = bufferWidth;
            staticLayer.height = bufferHeight;
            staticDirty = true;
        }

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
    // 3. ENVIRONMENT GEOMETRY & CENTRAL GAME STATE
    // =========================================================================
    const environment = {
        platforms: [
            { id: "ground_left", x: 0, y: 476, width: 340, height: 64, material: "stone" },
            { id: "kiln_plinth", x: 340, y: 468, width: 280, height: 72, material: "stone" },
            { id: "ground_right", x: 620, y: 476, width: 340, height: 64, material: "stone" },
            { id: "ledge_low_left", x: 64, y: 374, width: 196, height: 22, material: "carved_stone" },
            { id: "ledge_low_right", x: 700, y: 374, width: 196, height: 22, material: "carved_stone" },
            { id: "kiln_bridge", x: 356, y: 284, width: 248, height: 22, material: "carved_stone" },
            { id: "aqueduct_left", x: 76, y: 254, width: 210, height: 24, material: "aqueduct_stone" },
            { id: "aqueduct_right", x: 674, y: 254, width: 210, height: 24, material: "aqueduct_stone" },
            { id: "cistern_left", x: 52, y: 138, width: 184, height: 20, material: "cistern_rim" },
            { id: "cistern_right", x: 724, y: 138, width: 184, height: 20, material: "cistern_rim" }
        ],
        cisterns: [
            { id: "upper_cistern_left", x: 56, y: 74, width: 176, height: 64, waterLevel: 0.78, spoutSide: "right" },
            { id: "upper_cistern_right", x: 728, y: 74, width: 176, height: 64, waterLevel: 0.78, spoutSide: "left" }
        ],
        waterChannels: [
            { id: "channel_mid_left", x: 84, y: 248, width: 194, height: 10, dir: 1 },
            { id: "channel_mid_right", x: 682, y: 248, width: 194, height: 10, dir: -1 },
            { id: "channel_floor", x: 42, y: 504, width: 876, height: 20, dir: 1 }
        ],
        waterFalls: [
            { x: 244, yStart: 120, yEnd: 248, width: 8 },
            { x: 282, yStart: 252, yEnd: 504, width: 6 },
            { x: 716, yStart: 120, yEnd: 248, width: 8 },
            { x: 678, yStart: 252, yEnd: 504, width: 6 }
        ],
        kiln: {
            x: 382,
            y: 306,
            width: 196,
            height: 162,
            hearthX: 480,
            hearthY: 424
        },
        glazeNodes: [
            { x: 164, y: 196, radius: 15, color: "#38d9a9" },
            { x: 796, y: 196, radius: 15, color: "#38d9a9" },
            { x: 164, y: 432, radius: 12, color: "#4dabf7" },
            { x: 796, y: 432, radius: 12, color: "#4dabf7" },
            { x: 418, y: 344, radius: 9, color: "#4dabf7" },
            { x: 542, y: 344, radius: 9, color: "#4dabf7" },
            { x: 480, y: 318, radius: 11, color: "#ffd166" }
        ]
    };

    // Pre-allocated kiln ember particles (zero GC allocations during runtime)
    const embers = Array.from({ length: 14 }, (_, i) => ({
        x: 446 + ((i * 19) % 68),
        y: 448 - ((i * 11) % 36),
        vy: 14 + (i % 4) * 5,
        phase: i * 0.7,
        size: 1.5 + (i % 3) * 0.7
    }));

    const gameState = {
        phase: 2,
        scene: "kiln_chamber",
        running: true,
        paused: false,
        manualPaused: false,
        elapsedTime: 0,
        frameCount: 0,
        fps: 0,
        environment,
        custom: {
            kilnHeat: 0.85,
            waterFlowRate: 1.0,
            glazePulse: 0.5
        },
        entities: [],
        hud: {
            status: "READY",
            chamberName: "KILN CHAMBER",
            message: "Phase 02: Ancient Pottery Kiln Chamber",
            showDebug: true
        }
    };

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
    // 5. COLLISION & GEOMETRY UTILITIES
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
    // 6. STATIC 2D SIDE-VIEW CHAMBER BUILDER (PRE-RENDERED TO OFFSCREEN)
    // =========================================================================
    function drawBrickWallRegion(c, x, y, w, h, brickW, brickH, palette) {
        c.fillStyle = "#140d0a";
        c.fillRect(x, y, w, h);

        const rows = Math.ceil(h / brickH);
        const cols = Math.ceil(w / brickW) + 1;

        for (let r = 0; r < rows; r++) {
            const by = y + r * brickH;
            const offset = (r % 2) * (brickW * 0.5);
            for (let col = -1; col < cols; col++) {
                const bx = x + col * brickW + offset;
                if (bx + brickW < x || bx > x + w) continue;

                const drawX = Math.max(x, bx + 1);
                const drawW = Math.min(x + w, bx + brickW - 1) - drawX;
                const drawH = Math.min(y + h, by + brickH - 1) - (by + 1);
                if (drawW <= 0 || drawH <= 0) continue;

                const shadeIdx = (r * 7 + col * 13 + 100) % palette.length;
                c.fillStyle = palette[shadeIdx];
                c.fillRect(drawX, by + 1, drawW, drawH);

                // Top bevel highlight
                c.fillStyle = "rgba(255, 224, 185, 0.08)";
                c.fillRect(drawX, by + 1, drawW, 2);
            }
        }
    }

    function drawPotSilhouette(c, cx, bottomY, scale, bodyColor, glazeColor) {
        c.save();
        c.translate(cx, bottomY);
        c.scale(scale, scale);

        // Body
        c.fillStyle = bodyColor;
        c.beginPath();
        c.moveTo(-8, 0);
        c.quadraticCurveTo(-15, -14, -7, -26);
        c.lineTo(-9, -32);
        c.lineTo(9, -32);
        c.lineTo(7, -26);
        c.quadraticCurveTo(15, -14, 8, 0);
        c.closePath();
        c.fill();

        // Glaze band
        c.fillStyle = glazeColor;
        c.fillRect(-11, -18, 22, 4);
        c.fillRect(-8, -32, 16, 2);

        // Handles
        c.strokeStyle = bodyColor;
        c.lineWidth = 2;
        c.beginPath();
        c.arc(-9, -22, 4, Math.PI * 0.5, Math.PI * 1.5);
        c.stroke();
        c.beginPath();
        c.arc(9, -22, 4, -Math.PI * 0.5, Math.PI * 0.5);
        c.stroke();

        c.restore();
    }

    function drawWallAlcove(c, x, y, w, h) {
        const cx = x + w * 0.5;
        const archR = w * 0.5;

        // Outer terracotta arch frame
        c.fillStyle = "#5c3323";
        c.beginPath();
        c.arc(cx, y + archR, archR + 8, Math.PI, 0);
        c.lineTo(x + w + 8, y + h);
        c.lineTo(x - 8, y + h);
        c.closePath();
        c.fill();

        // Inner recessed niche shadow
        c.fillStyle = "#160e0c";
        c.beginPath();
        c.arc(cx, y + archR, archR, Math.PI, 0);
        c.lineTo(x + w, y + h);
        c.lineTo(x, y + h);
        c.closePath();
        c.fill();

        // Ceramic glazed tile medallion inlay inside alcove
        c.strokeStyle = "#2b6e70";
        c.lineWidth = 3;
        c.beginPath();
        c.arc(cx, y + 32, 15, 0, Math.PI * 2);
        c.stroke();

        // Stone shelf inside niche with pottery vessels
        const shelfY = y + h - 16;
        c.fillStyle = "#4d433b";
        c.fillRect(x + 6, shelfY, w - 12, 5);
        drawPotSilhouette(c, cx - 26, shelfY, 0.72, "#9e5438", "#38d9a9");
        drawPotSilhouette(c, cx, shelfY, 0.85, "#b46241", "#ffd166");
        drawPotSilhouette(c, cx + 26, shelfY, 0.68, "#87472f", "#4dabf7");
    }

    function drawGlazedFrieze(c, x, y, w) {
        c.fillStyle = "#2a1d19";
        c.fillRect(x, y, w, 14);
        c.fillStyle = "#d99b52";
        c.fillRect(x, y, w, 2);
        c.fillRect(x, y + 12, w, 2);

        // Repeating turquoise & ochre ceramic tile diamonds
        for (let tx = x + 8; tx < x + w - 8; tx += 20) {
            c.fillStyle = (tx / 20) % 2 === 0 ? "#2b8a82" : "#3a6ea5";
            c.beginPath();
            c.moveTo(tx, y + 3);
            c.lineTo(tx + 5, y + 7);
            c.lineTo(tx, y + 11);
            c.lineTo(tx - 5, y + 7);
            c.closePath();
            c.fill();
        }
    }

    function drawAncientKiln(c, kiln) {
        const cx = kiln.x + kiln.width * 0.5;
        const baseBottom = kiln.y + kiln.height;

        // Chimney flue rising to vaulted ceiling
        c.fillStyle = "#4e2a1e";
        c.fillRect(cx - 28, 48, 56, kiln.y - 34);
        drawBrickWallRegion(c, cx - 24, 52, 48, kiln.y - 38, 24, 12, ["#6e3b29", "#5c3021", "#7c4530"]);

        // Chimney copper/bronze bands
        c.fillStyle = "#8f6239";
        c.fillRect(cx - 30, 124, 60, 5);
        c.fillRect(cx - 30, 210, 60, 5);

        // Domed terracotta kiln body
        c.fillStyle = "#5c3021";
        c.beginPath();
        c.moveTo(kiln.x, baseBottom);
        c.lineTo(kiln.x + 8, kiln.y + 62);
        c.quadraticCurveTo(cx, kiln.y - 18, kiln.x + kiln.width - 8, kiln.y + 62);
        c.lineTo(kiln.x + kiln.width, baseBottom);
        c.closePath();
        c.fill();

        // Inner kiln brick rings
        c.strokeStyle = "#8a4b34";
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(kiln.x + 12, baseBottom - 4);
        c.lineTo(kiln.x + 18, kiln.y + 66);
        c.quadraticCurveTo(cx, kiln.y - 4, kiln.x + kiln.width - 18, kiln.y + 66);
        c.lineTo(kiln.x + kiln.width - 12, baseBottom - 4);
        c.stroke();

        // Glazed decorative shoulder band on kiln dome
        c.strokeStyle = "#38d9a9";
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(kiln.x + 22, kiln.y + 72);
        c.quadraticCurveTo(cx, kiln.y + 58, kiln.x + kiln.width - 22, kiln.y + 72);
        c.stroke();

        // Kiln firing arch opening
        const archW = 86;
        const archH = 92;
        const archX = cx - archW * 0.5;
        const archY = baseBottom - archH;

        // Stone & glazed tile arch surround
        c.fillStyle = "#3d2f2a";
        c.beginPath();
        c.arc(cx, archY + archW * 0.5, archW * 0.5 + 10, Math.PI, 0);
        c.lineTo(archX + archW + 10, baseBottom);
        c.lineTo(archX - 10, baseBottom);
        c.closePath();
        c.fill();

        // Dark firing chamber cavity
        c.fillStyle = "#190a06";
        c.beginPath();
        c.arc(cx, archY + archW * 0.5, archW * 0.5, Math.PI, 0);
        c.lineTo(archX + archW, baseBottom);
        c.lineTo(archX, baseBottom);
        c.closePath();
        c.fill();

        // Firing vessels visible inside kiln hearth
        drawPotSilhouette(c, cx - 18, baseBottom - 8, 0.85, "#421d13", "#ff9f1c");
        drawPotSilhouette(c, cx + 18, baseBottom - 8, 0.9, "#3b1910", "#ffd166");
    }

    function drawStonePlatform(c, p) {
        // Drop shadow beneath elevated ledges
        if (p.y < 460) {
            c.fillStyle = "rgba(0, 0, 0, 0.38)";
            c.fillRect(p.x + 4, p.y + p.height, p.width - 8, 6);
        }

        // Main stone body
        c.fillStyle = "#4d4640";
        c.fillRect(p.x, p.y, p.width, p.height);

        // Carved block joints
        const blockW = 48;
        c.strokeStyle = "#2b2622";
        c.lineWidth = 1.5;
        for (let bx = p.x + blockW; bx < p.x + p.width; bx += blockW) {
            c.beginPath();
            c.moveTo(bx, p.y + 2);
            c.lineTo(bx, p.y + p.height - 2);
            c.stroke();
        }

        // Top weathered cap slab
        c.fillStyle = p.material === "aqueduct_stone" ? "#6c655d" : "#685e54";
        c.fillRect(p.x, p.y, p.width, 6);

        // Warm mineral top edge highlight
        c.fillStyle = "#918374";
        c.fillRect(p.x, p.y, p.width, 2);

        // Underside shadow bevel
        c.fillStyle = "#312b27";
        c.fillRect(p.x, p.y + p.height - 4, p.width, 4);

        // Decorative turquoise ceramic inlay dots on carved stone ledges
        if (p.material === "carved_stone") {
            c.fillStyle = "#2b8a82";
            for (let dx = p.x + 18; dx < p.x + p.width - 14; dx += 48) {
                c.fillRect(dx, p.y + 10, 6, 4);
            }
        }

        // Recessed trough lip for aqueduct platforms (open spillway toward center)
        if (p.material === "aqueduct_stone") {
            c.fillStyle = "#213638";
            c.fillRect(p.x + 8, p.y - 4, p.width - 16, 8);
            c.fillStyle = "#7a7066";
            if (p.id === "aqueduct_left") {
                c.fillRect(p.x + 4, p.y - 6, 6, 10);
            } else {
                c.fillRect(p.x + p.width - 10, p.y - 6, 6, 10);
            }
        }
    }

    function drawUpperCisternStructure(c, cistern) {
        const { x, y, width, height, spoutSide } = cistern;

        // Stone corbel brackets supporting cistern
        c.fillStyle = "#463f39";
        c.beginPath();
        c.moveTo(x + 12, y + height);
        c.lineTo(x + 42, y + height);
        c.lineTo(x + 12, y + height + 24);
        c.closePath();
        c.fill();

        c.beginPath();
        c.moveTo(x + width - 12, y + height);
        c.lineTo(x + width - 42, y + height);
        c.lineTo(x + width - 12, y + height + 24);
        c.closePath();
        c.fill();

        // Outer stone & ceramic basin walls
        c.fillStyle = "#5c534a";
        c.fillRect(x, y, width, height);

        // Decorative glazed band around cistern exterior
        c.fillStyle = "#2b8a82";
        c.fillRect(x + 4, y + 12, width - 8, 6);
        c.fillStyle = "#d99b52";
        c.fillRect(x + 4, y + 10, width - 8, 2);

        // Interior basin cavity (shows water inside)
        c.fillStyle = "#162428";
        c.fillRect(x + 10, y + 6, width - 20, height - 14);

        // Carved bronze/stone spout
        const spoutX = spoutSide === "right" ? x + width - 2 : x - 14;
        c.fillStyle = "#8f6239";
        c.fillRect(spoutX, y + 40, 16, 10);
        c.fillStyle = "#b9844e";
        c.fillRect(spoutX, y + 40, 16, 3);
    }

    function buildStaticChamber() {
        const dpr = viewport.dpr;
        staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 1. Deep kiln-warm chamber backdrop gradient
        const bgGrad = staticCtx.createLinearGradient(0, 0, 0, CONFIG.LOGICAL_HEIGHT);
        bgGrad.addColorStop(0, "#170f0d");
        bgGrad.addColorStop(0.55, "#261813");
        bgGrad.addColorStop(1, "#140d0a");
        staticCtx.fillStyle = bgGrad;
        staticCtx.fillRect(0, 0, CONFIG.LOGICAL_WIDTH, CONFIG.LOGICAL_HEIGHT);

        // 2. Subtle recessed ceramic brick wall pattern
        drawBrickWallRegion(staticCtx, 42, 48, 876, 428, 44, 22, [
            "#291a15",
            "#2e1e18",
            "#241612",
            "#33211a"
        ]);

        // 3. Decorative arched wall alcoves with pottery & glaze medallions
        drawWallAlcove(staticCtx, 116, 164, 96, 82);
        drawWallAlcove(staticCtx, 748, 164, 96, 82);

        // Lower glazed ceramic wall murals flanking the central kiln
        staticCtx.fillStyle = "#241916";
        staticCtx.fillRect(108, 404, 112, 56);
        staticCtx.fillRect(740, 404, 112, 56);
        staticCtx.strokeStyle = "#3b6e75";
        staticCtx.lineWidth = 2;
        staticCtx.strokeRect(108, 404, 112, 56);
        staticCtx.strokeRect(740, 404, 112, 56);

        // 4. Horizontal glazed ceramic frieze border across upper wall
        drawGlazedFrieze(staticCtx, 42, 50, 876);

        // 5. Side ceramic structural wall pillars
        drawBrickWallRegion(staticCtx, 0, 0, 42, CONFIG.LOGICAL_HEIGHT, 28, 16, [
            "#6b3928",
            "#592f21",
            "#78422e"
        ]);
        drawBrickWallRegion(staticCtx, 918, 0, 42, CONFIG.LOGICAL_HEIGHT, 28, 16, [
            "#6b3928",
            "#592f21",
            "#78422e"
        ]);

        // 6. Upper arched stone/ceramic ceiling cornice
        drawBrickWallRegion(staticCtx, 0, 0, CONFIG.LOGICAL_WIDTH, 48, 36, 16, [
            "#4f2b1f",
            "#5f3526",
            "#44251a"
        ]);
        staticCtx.fillStyle = "#3a2822";
        staticCtx.fillRect(0, 46, CONFIG.LOGICAL_WIDTH, 4);

        // 7. Central ancient pottery kiln
        drawAncientKiln(staticCtx, environment.kiln);

        // 8. Upper stone cistern structures
        for (let i = 0; i < environment.cisterns.length; i++) {
            drawUpperCisternStructure(staticCtx, environment.cisterns[i]);
        }

        // 9. All stone platforms
        for (let i = 0; i < environment.platforms.length; i++) {
            drawStonePlatform(staticCtx, environment.platforms[i]);
        }

        // 10. Lower ceramic-lined water channel trough carved into floor
        const floorCh = environment.waterChannels[2];
        staticCtx.fillStyle = "#2b231f";
        staticCtx.fillRect(floorCh.x - 6, floorCh.y - 6, floorCh.width + 12, floorCh.height + 10);
        staticCtx.fillStyle = "#122226";
        staticCtx.fillRect(floorCh.x, floorCh.y, floorCh.width, floorCh.height);
        // Ceramic turquoise curb tiles along floor channel
        staticCtx.fillStyle = "#2b8a82";
        staticCtx.fillRect(floorCh.x, floorCh.y - 3, floorCh.width, 3);

        staticDirty = false;
    }

    // =========================================================================
    // 7. UPDATE & DYNAMIC RENDER PIPELINE
    // =========================================================================
    function update(dt) {
        if (gameState.paused) return;

        gameState.elapsedTime += dt;
        gameState.frameCount += 1;

        // Update custom kiln & glaze pulse state variables
        gameState.custom.glazePulse = 0.5 + 0.5 * Math.sin(gameState.elapsedTime * 2.2);

        // Update lightweight rising kiln ember motes
        for (let i = 0; i < embers.length; i++) {
            const m = embers[i];
            m.y -= m.vy * dt;
            m.x += Math.sin(gameState.elapsedTime * 2.5 + m.phase) * 8 * dt;
            if (m.y < 386) {
                m.y = 456;
                m.x = 446 + ((i * 19 + gameState.frameCount) % 68);
            }
        }

        for (let i = 0; i < gameState.entities.length; i++) {
            const entity = gameState.entities[i];
            if (entity && typeof entity.update === "function") {
                entity.update(dt, gameState);
            }
        }
    }

    function renderBackground() {
        if (staticDirty) {
            buildStaticChamber();
        }
        ctx.drawImage(staticLayer, 0, 0, CONFIG.LOGICAL_WIDTH, CONFIG.LOGICAL_HEIGHT);
    }

    function renderKilnGlowAndEmbers() {
        const t = gameState.elapsedTime;
        const pulse = gameState.custom.glazePulse;
        const { hearthX, hearthY } = environment.kiln;

        // Soft additive-feel ember glow inside the kiln hearth (no expensive shadowBlur)
        const heat = gameState.custom.kilnHeat;
        const glowR = 54 + pulse * 10;
        const grad = ctx.createRadialGradient(hearthX, hearthY, 6, hearthX, hearthY, glowR);
        grad.addColorStop(0, `rgba(255, 209, 102, ${(0.55 * heat).toFixed(2)})`);
        grad.addColorStop(0.45, `rgba(255, 123, 0, ${(0.32 * heat).toFixed(2)})`);
        grad.addColorStop(1, "rgba(255, 90, 0, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
            ctx.arc(hearthX, hearthY, glowR, 0, Math.PI * 2);
            ctx.fill();

            // Glowing molten coal bed
            ctx.fillStyle = "#ff9f1c";
            ctx.fillRect(hearthX - 34, 460, 68, 5);
            ctx.fillStyle = "#ffe082";
            ctx.fillRect(hearthX - 22, 461, 44, 3);

            // Rising embers
            ctx.fillStyle = "#ffd166";
            for (let i = 0; i < embers.length; i++) {
                const m = embers[i];
                ctx.globalAlpha = 0.4 + 0.5 * ((m.y - 386) / 70);
                ctx.fillRect(m.x, m.y, m.size, m.size);
            }
                ctx.globalAlpha = 1;

                // Glowing kiln glaze medallions & ceramic nodes
                for (let i = 0; i < environment.glazeNodes.length; i++) {
                    const node = environment.glazeNodes[i];
                    const shimmer = 0.35 + 0.35 * Math.sin(t * 2.4 + i * 1.1);

                    ctx.strokeStyle = node.color;
                    ctx.globalAlpha = shimmer;
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    ctx.arc(node.x, node.y, node.radius + 3, 0, Math.PI * 2);
                    ctx.stroke();

                    ctx.fillStyle = node.color;
                    ctx.globalAlpha = 0.45 + shimmer * 0.4;
                    ctx.beginPath();
                    ctx.arc(node.x, node.y, node.radius * 0.55, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.globalAlpha = 1;
            }

                function renderWaterSystem() {
                    const t = gameState.elapsedTime;
                    const flowOffset = (t * 42 * gameState.custom.waterFlowRate) % 28;

                    // 1. Upper Cisterns water fill + gentle wave surface
                    for (let i = 0; i < environment.cisterns.length; i++) {
                        const c = environment.cisterns[i];
                        const innerX = c.x + 10;
                        const innerW = c.width - 20;
                        const bottomY = c.y + c.height - 8;
                        const waterH = Math.round((c.height - 16) * c.waterLevel);
                        const topY = bottomY - waterH;

                        ctx.fillStyle = "rgba(38, 178, 184, 0.72)";
                        ctx.beginPath();
                        ctx.moveTo(innerX, bottomY);
                        ctx.lineTo(innerX, topY);
                        const segs = 6;
                        for (let s = 0; s <= segs; s++) {
                            const wx = innerX + (innerW * s) / segs;
                            const wy = topY + Math.sin(t * 3 + s * 1.2 + i) * 1.8;
                            ctx.lineTo(wx, wy);
                        }
                        ctx.lineTo(innerX + innerW, bottomY);
                        ctx.closePath();
                        ctx.fill();

                        // Surface specular highlight
                        ctx.strokeStyle = "#9ef0f0";
                        ctx.lineWidth = 1.5;
                        ctx.beginPath();
                        for (let s = 0; s <= segs; s++) {
                            const wx = innerX + (innerW * s) / segs;
                            const wy = topY + Math.sin(t * 3 + s * 1.2 + i) * 1.8;
                            if (s === 0) ctx.moveTo(wx, wy);
                            else ctx.lineTo(wx, wy);
                        }
                        ctx.stroke();
                    }

                    // 2. Vertical cascading water streams
                    for (let i = 0; i < environment.waterFalls.length; i++) {
                        const wf = environment.waterFalls[i];
                        ctx.fillStyle = "rgba(72, 202, 228, 0.65)";
                        ctx.fillRect(wf.x - wf.width * 0.5, wf.yStart, wf.width, wf.yEnd - wf.yStart);

                        // Animated falling foam streaks
                        ctx.fillStyle = "rgba(202, 240, 248, 0.75)";
                        const dropSpan = 26;
                        const dropShift = (t * 95) % dropSpan;
                        for (let dy = wf.yStart + dropShift; dy < wf.yEnd - 8; dy += dropSpan) {
                            ctx.fillRect(wf.x - 1, dy, 2, 8);
                        }
                    }

                    // 3. Horizontal water channels (mid aqueduct troughs + floor channel)
                    for (let i = 0; i < environment.waterChannels.length; i++) {
                        const ch = environment.waterChannels[i];
                        ctx.fillStyle = "rgba(32, 164, 178, 0.78)";
                        ctx.fillRect(ch.x, ch.y, ch.width, ch.height);

                        // Top shimmer line
                        ctx.fillStyle = "rgba(158, 240, 240, 0.65)";
                        ctx.fillRect(ch.x, ch.y, ch.width, 2);

                        // Scrolling directional flow dashes
                        ctx.fillStyle = "rgba(224, 251, 252, 0.55)";
                        const dirShift = ch.dir > 0 ? flowOffset : 28 - flowOffset;
                        for (let sx = ch.x + dirShift; sx < ch.x + ch.width - 12; sx += 28) {
                            ctx.fillRect(sx, ch.y + ch.height * 0.45, 10, 2);
                        }
                    }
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

                    ctx.fillStyle = "rgba(20, 13, 10, 0.82)";
                    ctx.fillRect(14, 10, 444, 28);
                    ctx.strokeStyle = "#8f6239";
                    ctx.lineWidth = 1;
                    ctx.strokeRect(14, 10, 444, 28);

                    ctx.textAlign = "left";
                    ctx.textBaseline = "middle";
                    ctx.fillStyle = CONFIG.TEXT_COLOR;
                    ctx.font = "12px ui-monospace, SFMono-Regular, Consolas, monospace";
                    ctx.fillText(
                            `${gameState.hud.chamberName} | ${gameState.hud.status} | FPS: ${gameState.fps} | SCALE: ${viewport.scale.toFixed(2)}x | [P] PAUSE`,
                        24,
                        24
                    );
                }

                function render() {
                    renderBackground();
                    renderKilnGlowAndEmbers();
                    renderWaterSystem();
                    renderEntities();
                    renderHUD();
                }

                // =========================================================================
                // 8. MAIN GAME LOOP
                // =========================================================================
                function gameLoop(timestamp) {
                    if (!perf.lastTimestamp) {
                        perf.lastTimestamp = timestamp;
                    }

                    const rawDt = (timestamp - perf.lastTimestamp) / 1000;
                    perf.lastTimestamp = timestamp;
                    const dt = Math.min(Math.max(rawDt, 0), CONFIG.MAX_DT);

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
                // 9. BOOTSTRAP
                // =========================================================================
                function init() {
                    resizeCanvas();
                    bindEvents();
                    buildStaticChamber();
                    perf.lastTimestamp = performance.now();
                    window.requestAnimationFrame(gameLoop);
                }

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
            }) ();
