(() => {
  const H = Math.sqrt(3) / 2;
  const MIN_SIDE = 3;
  const MAX_SIDE = 24;
  const LOZENGE_COLORS = ["#d94b44", "#2f9b4b", "#3f72cf"];

  // Offsets in (u, v) triangular-lattice coordinates from a lozenge anchor.
  const ORIENTATION_PATTERNS = [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, -1],
    ],
    [
      [0, 0],
      [1, 0],
      [2, -1],
      [1, -1],
    ],
  ];

  const CENTROID_OFFSETS = ORIENTATION_PATTERNS.map((pattern) => {
    const sum = pattern.reduce(
      (acc, [du, dv]) => ({ u: acc.u + du, v: acc.v + dv }),
      { u: 0, v: 0 },
    );
    return { u: sum.u / 4, v: sum.v / 4 };
  });

  const canvas = document.getElementById("tilingCanvas");
  const ctx = canvas.getContext("2d");
  const stageEl = canvas.parentElement;
  const sideSlider = document.getElementById("sideLength");
  const sideLengthValue = document.getElementById("sideLengthValue");
  const pieceCountEl = document.getElementById("pieceCount");
  const orientationTargetEl = document.getElementById("orientationTarget");
  const solveBtn = document.getElementById("solveBtn");
  const scrambleBtn = document.getElementById("scrambleBtn");

  const state = {
    side: Number(sideSlider.value),
    lozenges: [],
    nextId: 1,
    drag: null,
    animation: null,
    rafId: null,
    viewport: { width: 1, height: 1, dpr: 1 },
    layout: { scale: 1, offsetX: 0, offsetY: 0 },
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function randInt(maxExclusive) {
    return Math.floor(Math.random() * maxExclusive);
  }

  function uvKey(point) {
    return `${point.u},${point.v}`;
  }

  function uvToWorld(u, v) {
    return { x: u + 0.5 * v, y: H * v };
  }

  function worldToUv(x, y) {
    const v = y / H;
    const u = x - 0.5 * v;
    return { u, v };
  }

  function roundUv(point) {
    return { u: Math.round(point.u), v: Math.round(point.v) };
  }

  function worldToScreen(world) {
    return {
      x: world.x * state.layout.scale + state.layout.offsetX,
      y: world.y * state.layout.scale + state.layout.offsetY,
    };
  }

  function uvToScreen(u, v) {
    return worldToScreen(uvToWorld(u, v));
  }

  function screenToWorld(x, y) {
    return {
      x: (x - state.layout.offsetX) / state.layout.scale,
      y: (y - state.layout.offsetY) / state.layout.scale,
    };
  }

  function inHexRegion(u, v, margin = 0) {
    const n = state.side;
    return (
      v >= 0 + margin &&
      v <= 2 * n - margin &&
      u >= -n + margin &&
      u <= n - margin &&
      u + v >= 0 + margin &&
      u + v <= 2 * n - margin
    );
  }

  function lozengeCentroidUv(anchor, orientation) {
    const offset = CENTROID_OFFSETS[orientation];
    return { u: anchor.u + offset.u, v: anchor.v + offset.v };
  }

  function lozengePolygon(anchor, orientation) {
    const points = ORIENTATION_PATTERNS[orientation].map(([du, dv]) =>
      uvToScreen(anchor.u + du, anchor.v + dv),
    );
    const center = points.reduce(
      (acc, p) => ({ x: acc.x + p.x / 4, y: acc.y + p.y / 4 }),
      { x: 0, y: 0 },
    );
    points.sort(
      (a, b) =>
        Math.atan2(a.y - center.y, a.x - center.x) -
        Math.atan2(b.y - center.y, b.x - center.x),
    );
    return points;
  }

  function pointInPolygon(point, polygon) {
    if (!polygon) {
      return false;
    }
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
      const xi = polygon[i].x;
      const yi = polygon[i].y;
      const xj = polygon[j].x;
      const yj = polygon[j].y;
      const intersects =
        yi > point.y !== yj > point.y &&
        point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
      if (intersects) {
        inside = !inside;
      }
    }
    return inside;
  }

  function getCanvasPointer(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function recomputeLayout() {
    const width = state.viewport.width;
    const height = state.viewport.height;
    const n = state.side;
    const desiredHexWidth = Math.max(220, width * 0.36);
    const scale = desiredHexWidth / (2 * n);
    const hexCenterWorld = uvToWorld(0, n);
    const hexCenterScreen = { x: width * 0.42, y: height * 0.53 };

    state.layout = {
      scale,
      offsetX: hexCenterScreen.x - hexCenterWorld.x * scale,
      offsetY: hexCenterScreen.y - hexCenterWorld.y * scale,
    };
  }

  function resizeCanvas() {
    const rect = stageEl.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    canvas.style.width = `${Math.floor(rect.width)}px`;
    canvas.style.height = `${Math.floor(rect.height)}px`;
    state.viewport = {
      width: Math.floor(rect.width),
      height: Math.floor(rect.height),
      dpr,
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    recomputeLayout();
    requestRender();
  }

  function requestRender() {
    if (state.rafId !== null) {
      return;
    }
    state.rafId = requestAnimationFrame(render);
  }

  function setAnimationControls(active) {
    solveBtn.disabled = active;
    scrambleBtn.disabled = active;
    sideSlider.disabled = active;
  }

  function drawHexBoundary() {
    const n = state.side;
    const verticesUv = [
      [0, 0],
      [n, 0],
      [n, n],
      [0, 2 * n],
      [-n, 2 * n],
      [-n, n],
    ];
    const points = verticesUv.map(([u, v]) => uvToScreen(u, v));

    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = "#fffdf6";
    ctx.strokeStyle = "#8d7f69";
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
  }

  function drawLozenges(now) {
    const animation = state.animation;
    let t = 1;
    if (animation) {
      t = clamp((now - animation.startTime) / animation.durationMs, 0, 1);
      if (t >= 1) {
        for (const lozenge of state.lozenges) {
          const end = animation.byId.get(lozenge.id);
          lozenge.anchor = { ...end.endAnchor };
          lozenge.orientation = end.endOrientation;
        }
        state.animation = null;
        setAnimationControls(false);
        t = 1;
      }
    }

    for (const lozenge of state.lozenges) {
      let drawAnchor = lozenge.anchor;
      let drawOrientation = lozenge.orientation;

      if (state.animation) {
        const entry = state.animation.byId.get(lozenge.id);
        drawAnchor = {
          u: entry.startAnchor.u + (entry.endAnchor.u - entry.startAnchor.u) * t,
          v: entry.startAnchor.v + (entry.endAnchor.v - entry.startAnchor.v) * t,
        };
        drawOrientation = t < 0.5 ? entry.startOrientation : entry.endOrientation;
      }

      const polygon = lozengePolygon(drawAnchor, drawOrientation);
      const isDragged =
        !state.animation &&
        state.drag &&
        state.drag.lozengeId === lozenge.id &&
        state.drag.moved;

      ctx.beginPath();
      ctx.moveTo(polygon[0].x, polygon[0].y);
      for (let i = 1; i < polygon.length; i += 1) {
        ctx.lineTo(polygon[i].x, polygon[i].y);
      }
      ctx.closePath();
      ctx.globalAlpha = isDragged ? 0.6 : 1;
      ctx.fillStyle = LOZENGE_COLORS[drawOrientation];
      ctx.strokeStyle = "rgba(16, 15, 14, 0.52)";
      ctx.lineWidth = 1.15;
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (!state.animation) {
        lozenge._screenPoly = polygon;
      }
    }

    if (state.animation) {
      requestRender();
    }
  }

  function render(now = performance.now()) {
    state.rafId = null;
    ctx.clearRect(0, 0, state.viewport.width, state.viewport.height);
    drawHexBoundary();
    drawLozenges(now);
  }

  function findTopmostLozengeIndex(point) {
    for (let i = state.lozenges.length - 1; i >= 0; i -= 1) {
      if (pointInPolygon(point, state.lozenges[i]._screenPoly)) {
        return i;
      }
    }
    return -1;
  }

  function findLozengeById(id) {
    return state.lozenges.find((lozenge) => lozenge.id === id) || null;
  }

  function rotateLozenge(lozenge) {
    const oldOrientation = lozenge.orientation;
    const newOrientation = (oldOrientation + 1) % 3;
    const oldCenter = lozengeCentroidUv(lozenge.anchor, oldOrientation);
    const newOffset = CENTROID_OFFSETS[newOrientation];
    lozenge.orientation = newOrientation;
    lozenge.anchor = roundUv({
      u: oldCenter.u - newOffset.u,
      v: oldCenter.v - newOffset.v,
    });
  }

  function handlePointerDown(event) {
    if (state.animation) {
      return;
    }
    const point = getCanvasPointer(event);
    const index = findTopmostLozengeIndex(point);
    if (index === -1) {
      return;
    }

    const [picked] = state.lozenges.splice(index, 1);
    state.lozenges.push(picked);

    state.drag = {
      pointerId: event.pointerId,
      lozengeId: picked.id,
      startPoint: point,
      startAnchor: { ...picked.anchor },
      startWorld: uvToWorld(picked.anchor.u, picked.anchor.v),
      moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
    requestRender();
  }

  function handlePointerMove(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) {
      return;
    }
    const lozenge = findLozengeById(state.drag.lozengeId);
    if (!lozenge) {
      return;
    }

    const point = getCanvasPointer(event);
    const dx = point.x - state.drag.startPoint.x;
    const dy = point.y - state.drag.startPoint.y;

    if (!state.drag.moved && Math.hypot(dx, dy) > 4) {
      state.drag.moved = true;
    }
    if (!state.drag.moved) {
      return;
    }

    const startWorld = state.drag.startWorld;
    const movedWorld = {
      x: startWorld.x + dx / state.layout.scale,
      y: startWorld.y + dy / state.layout.scale,
    };
    lozenge.anchor = worldToUv(movedWorld.x, movedWorld.y);
    requestRender();
  }

  function endPointerInteraction(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) {
      return;
    }
    const lozenge = findLozengeById(state.drag.lozengeId);
    if (lozenge) {
      if (!state.drag.moved) {
        rotateLozenge(lozenge);
      } else {
        lozenge.anchor = roundUv(lozenge.anchor);
      }
    }
    state.drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    requestRender();
  }

  function randomOutsideAnchor(orientation) {
    const width = state.viewport.width;
    const height = state.viewport.height;
    const edgeMargin = Math.max(24, 0.04 * Math.min(width, height));
    const n = state.side;
    const hexCenter = uvToScreen(0, n);
    const hexRadiusPx = n * state.layout.scale;
    const minR = hexRadiusPx * 0.95;
    const maxR = hexRadiusPx * 1.55;
    const tries = 500;

    function centerWithinSafeBounds(center) {
      const screen = uvToScreen(center.u, center.v);
      return (
        screen.x >= edgeMargin &&
        screen.x <= width - edgeMargin &&
        screen.y >= edgeMargin &&
        screen.y <= height - edgeMargin
      );
    }

    for (let i = 0; i < tries; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = minR + Math.random() * (maxR - minR);
      const sx = hexCenter.x + Math.cos(angle) * radius;
      const sy = hexCenter.y + Math.sin(angle) * radius;

      if (
        sx < edgeMargin ||
        sx > width - edgeMargin ||
        sy < edgeMargin ||
        sy > height - edgeMargin
      ) {
        continue;
      }

      const world = screenToWorld(sx, sy);
      const anchor = roundUv(worldToUv(world.x, world.y));
      const center = lozengeCentroidUv(anchor, orientation);

      // Keep most pieces outside while allowing light overlap with the boundary.
      if (inHexRegion(center.u, center.v, 0.45)) {
        continue;
      }
      if (!centerWithinSafeBounds(center)) {
        continue;
      }
      return anchor;
    }

    // Stable fallback near the right side of the hexagon, still away from edges.
    const fallbackWorld = screenToWorld(
      clamp(hexCenter.x + 1.25 * hexRadiusPx, edgeMargin, width - edgeMargin),
      clamp(hexCenter.y, edgeMargin, height - edgeMargin),
    );
    return roundUv(worldToUv(fallbackWorld.x, fallbackWorld.y));
  }

  function createRandomLozenge() {
    const orientation = randInt(3);
    return {
      id: state.nextId++,
      orientation,
      anchor: randomOutsideAnchor(orientation),
      _screenPoly: null,
    };
  }

  function syncLozengeCount(targetCount) {
    while (state.lozenges.length < targetCount) {
      state.lozenges.push(createRandomLozenge());
    }
    while (state.lozenges.length > targetCount) {
      state.lozenges.pop();
    }
  }

  function updateMeta() {
    const n = state.side;
    const total = 3 * n * n;
    pieceCountEl.textContent = `${total} lozenges total (exactly enough to tile).`;
    orientationTargetEl.textContent = `Full tiling invariant: ${n * n} red, ${n * n} green, ${n * n} blue.`;
  }

  function setSideLength(newSide) {
    const side = clamp(Math.round(newSide), MIN_SIDE, MAX_SIDE);
    state.side = side;
    sideSlider.value = String(side);
    sideLengthValue.textContent = String(side);
    syncLozengeCount(3 * side * side);
    updateMeta();
    state.animation = null;
    setAnimationControls(false);
    recomputeLayout();
    requestRender();
  }

  function startAnimation(targets, durationMs = 780) {
    if (targets.length !== state.lozenges.length) {
      return;
    }
    const byId = new Map();
    for (let i = 0; i < state.lozenges.length; i += 1) {
      const lozenge = state.lozenges[i];
      byId.set(lozenge.id, {
        startAnchor: { ...lozenge.anchor },
        endAnchor: { ...targets[i].anchor },
        startOrientation: lozenge.orientation,
        endOrientation: targets[i].orientation,
      });
    }
    state.animation = {
      startTime: performance.now(),
      durationMs,
      byId,
    };
    setAnimationControls(true);
    requestRender();
  }

  function scramble(animated = true) {
    if (state.animation) {
      return;
    }
    const targets = state.lozenges.map(() => {
      const orientation = randInt(3);
      return {
        orientation,
        anchor: randomOutsideAnchor(orientation),
      };
    });
    if (animated) {
      startAnimation(targets, 820);
    } else {
      for (let i = 0; i < state.lozenges.length; i += 1) {
        state.lozenges[i].orientation = targets[i].orientation;
        state.lozenges[i].anchor = { ...targets[i].anchor };
      }
      requestRender();
    }
  }

  function edgeKey(a, b) {
    if (a.u < b.u || (a.u === b.u && a.v <= b.v)) {
      return `${a.u},${a.v}|${b.u},${b.v}`;
    }
    return `${b.u},${b.v}|${a.u},${a.v}`;
  }

  function classifyEdgeType(a, b) {
    const du = b.u - a.u;
    const dv = b.v - a.v;
    if ((du === 1 && dv === 0) || (du === -1 && dv === 0)) {
      return "a";
    }
    if ((du === 0 && dv === 1) || (du === 0 && dv === -1)) {
      return "b";
    }
    if ((du === 1 && dv === -1) || (du === -1 && dv === 1)) {
      return "c";
    }
    throw new Error(`Unexpected edge vector (${du}, ${dv})`);
  }

  function edgeTypeToOrientation(type) {
    if (type === "c") {
      return 0;
    }
    if (type === "a") {
      return 1;
    }
    return 2;
  }

  function shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = randInt(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
  }

  function hopcroftKarp(adj, leftCount, rightCount) {
    const pairU = new Array(leftCount).fill(-1);
    const pairV = new Array(rightCount).fill(-1);
    const dist = new Array(leftCount).fill(-1);

    function bfs() {
      const queue = [];
      for (let u = 0; u < leftCount; u += 1) {
        if (pairU[u] === -1) {
          dist[u] = 0;
          queue.push(u);
        } else {
          dist[u] = -1;
        }
      }

      let foundAugmenting = false;
      for (let q = 0; q < queue.length; q += 1) {
        const u = queue[q];
        for (const edge of adj[u]) {
          const matchedU = pairV[edge.right];
          if (matchedU === -1) {
            foundAugmenting = true;
          } else if (dist[matchedU] === -1) {
            dist[matchedU] = dist[u] + 1;
            queue.push(matchedU);
          }
        }
      }
      return foundAugmenting;
    }

    function dfs(u) {
      for (const edge of adj[u]) {
        const matchedU = pairV[edge.right];
        if (
          matchedU === -1 ||
          (dist[matchedU] === dist[u] + 1 && dfs(matchedU))
        ) {
          pairU[u] = edge.right;
          pairV[edge.right] = u;
          return true;
        }
      }
      dist[u] = -1;
      return false;
    }

    let cardinality = 0;
    while (bfs()) {
      for (let u = 0; u < leftCount; u += 1) {
        if (pairU[u] === -1 && dfs(u)) {
          cardinality += 1;
        }
      }
    }

    return { pairU, pairV, cardinality };
  }

  function findAnchorFromVertices(vertices, orientation) {
    const pattern = ORIENTATION_PATTERNS[orientation];
    const set = new Set(vertices.map(uvKey));

    for (const candidate of vertices) {
      for (const [du, dv] of pattern) {
        const anchor = { u: candidate.u - du, v: candidate.v - dv };
        let ok = true;
        for (const [pu, pv] of pattern) {
          if (!set.has(`${anchor.u + pu},${anchor.v + pv}`)) {
            ok = false;
            break;
          }
        }
        if (ok) {
          return anchor;
        }
      }
    }
    return null;
  }

  function solvePlacementsForSide(side) {
    const triangles = [];
    const edgeToTriangles = new Map();
    const boundsPad = 2;

    function addTriangle(part, verts) {
      const id = triangles.length;
      triangles.push({ id, part, verts });
      const edgePairs = [
        [0, 1],
        [1, 2],
        [2, 0],
      ];
      for (const [i, j] of edgePairs) {
        const a = verts[i];
        const b = verts[j];
        const key = edgeKey(a, b);
        if (!edgeToTriangles.has(key)) {
          edgeToTriangles.set(key, { a, b, triangles: [id] });
        } else {
          edgeToTriangles.get(key).triangles.push(id);
        }
      }
    }

    function inHexForSide(u, v) {
      return (
        v >= 0 &&
        v <= 2 * side &&
        u >= -side &&
        u <= side &&
        u + v >= 0 &&
        u + v <= 2 * side
      );
    }

    for (let u = -side - boundsPad; u <= side + boundsPad; u += 1) {
      for (let v = -boundsPad; v <= 2 * side + boundsPad; v += 1) {
        if (inHexForSide(u + 1 / 3, v + 1 / 3)) {
          addTriangle("up", [
            { u, v },
            { u: u + 1, v },
            { u, v: v + 1 },
          ]);
        }
        if (inHexForSide(u + 2 / 3, v + 2 / 3)) {
          addTriangle("down", [
            { u: u + 1, v },
            { u, v: v + 1 },
            { u: u + 1, v: v + 1 },
          ]);
        }
      }
    }

    const upIds = [];
    const downIds = [];
    for (const tri of triangles) {
      if (tri.part === "up") {
        upIds.push(tri.id);
      } else {
        downIds.push(tri.id);
      }
    }
    if (upIds.length !== downIds.length) {
      throw new Error("Triangle bipartition mismatch.");
    }

    const upIndexById = new Map();
    const downIndexById = new Map();
    for (let i = 0; i < upIds.length; i += 1) {
      upIndexById.set(upIds[i], i);
      downIndexById.set(downIds[i], i);
    }

    const adj = Array.from({ length: upIds.length }, () => []);
    for (const edge of edgeToTriangles.values()) {
      if (edge.triangles.length !== 2) {
        continue;
      }
      const t1 = triangles[edge.triangles[0]];
      const t2 = triangles[edge.triangles[1]];
      if (t1.part === t2.part) {
        continue;
      }
      const upTri = t1.part === "up" ? t1 : t2;
      const downTri = t1.part === "down" ? t1 : t2;
      const left = upIndexById.get(upTri.id);
      const right = downIndexById.get(downTri.id);
      const type = classifyEdgeType(edge.a, edge.b);
      adj[left].push({ right, type, upId: upTri.id, downId: downTri.id });
    }

    for (const neighbors of adj) {
      shuffleInPlace(neighbors);
    }

    const matching = hopcroftKarp(adj, upIds.length, downIds.length);
    if (matching.cardinality !== upIds.length) {
      throw new Error("Unable to find a full lozenge tiling.");
    }

    const placements = [];
    const orientationCount = [0, 0, 0];

    for (let uIndex = 0; uIndex < upIds.length; uIndex += 1) {
      const right = matching.pairU[uIndex];
      const edge = adj[uIndex].find((option) => option.right === right);
      const orientation = edgeTypeToOrientation(edge.type);
      const upTri = triangles[upIds[uIndex]];
      const downTri = triangles[downIds[right]];
      const merged = new Map();
      for (const point of upTri.verts.concat(downTri.verts)) {
        merged.set(uvKey(point), point);
      }
      const vertices = [...merged.values()];
      const anchor = findAnchorFromVertices(vertices, orientation);
      if (!anchor) {
        throw new Error("Failed to derive lozenge anchor from matched triangles.");
      }
      placements.push({ anchor, orientation });
      orientationCount[orientation] += 1;
    }

    const expectedPerOrientation = side * side;
    if (
      orientationCount[0] !== expectedPerOrientation ||
      orientationCount[1] !== expectedPerOrientation ||
      orientationCount[2] !== expectedPerOrientation
    ) {
      throw new Error("Orientation invariant violated in solver output.");
    }

    placements.sort((a, b) => {
      if (a.anchor.v !== b.anchor.v) {
        return a.anchor.v - b.anchor.v;
      }
      if (a.anchor.u !== b.anchor.u) {
        return a.anchor.u - b.anchor.u;
      }
      return a.orientation - b.orientation;
    });

    return placements;
  }

  function solve(animated = true) {
    if (state.animation) {
      return;
    }
    const targets = solvePlacementsForSide(state.side);
    if (targets.length !== state.lozenges.length) {
      syncLozengeCount(targets.length);
    }
    if (animated) {
      startAnimation(targets, 930);
    } else {
      for (let i = 0; i < state.lozenges.length; i += 1) {
        state.lozenges[i].anchor = { ...targets[i].anchor };
        state.lozenges[i].orientation = targets[i].orientation;
      }
      requestRender();
    }
  }

  function wireEvents() {
    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", endPointerInteraction);
    canvas.addEventListener("pointercancel", endPointerInteraction);

    sideSlider.addEventListener("input", () => {
      setSideLength(Number(sideSlider.value));
    });

    solveBtn.addEventListener("click", () => {
      try {
        solve(true);
      } catch (error) {
        // Solver failures should never happen for this region.
        // Keep the app usable and surface an explicit message.
        // eslint-disable-next-line no-alert
        alert(`Solve failed: ${error.message}`);
      }
    });

    scrambleBtn.addEventListener("click", () => {
      scramble(true);
    });

    window.addEventListener("resize", resizeCanvas);
    const resizeObserver = new ResizeObserver(() => resizeCanvas());
    resizeObserver.observe(stageEl);
  }

  function init() {
    wireEvents();
    resizeCanvas();
    setSideLength(state.side);
    scramble(false);
    requestRender();
  }

  init();
})();
