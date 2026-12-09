/* AR on a phone, without Quick Look.
   The camera picture and the model are drawn together by the page, so the phone's depth sensor
   cannot hide the model behind real furniture. The model is the 1:20 table model (no ceiling, no floor).
   Tracking comes from the XR Engine (Niantic Spatial, XR Engine License Agreement). It loads only when
   a visitor taps "View in AR". Placement is on an imaginary plane in front of the camera, not on a
   detected surface: the visitor taps where the model should stand. */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createTrackingStability} from './ar-tracking.js';
import {loadDrawings, addDrawings, labelPoint, labelText, partOf, cardHTML, cardSpot} from './drawings.js';

const ENGINE = 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1.0.0/dist/xr.js';
const MODEL = 'ford-parlor-ar-table.glb';
const DEPTH = 0.9;            // scene units in front of the camera at first placement
const MIN = 0.5, MAX = 3;     // pinch range, as a multiple of the 1:20 size
const FULL = 20;              // 20 x the 1:20 model is the size written on the sheets
const $ = id => document.getElementById(id);

const MSG = {
  loading: 'Loading AR. Allow camera and motion access if asked.',
  moving: 'Move the phone gently sideways so it can track the room. Turning it on the spot does not help.',
  steady: 'Hold still briefly. Checking camera tracking before placement.',
  light: 'Tracking is not ready. Try a brighter view with visible room details, and keep moving the phone gently sideways.',
  place: 'Tap where the model should stand. A table or the floor works.',
  placed: 'Drag to turn it. Pinch to resize.',
  full: 'Full size. Walk around inside it and drag to turn it until it lines up with your room. Size and floor height are approximate.',
  lost: 'Tracking lost. Move the phone slowly until the model comes back.',
  motion: 'Motion access was not allowed. Allow Motion & Orientation for this site in Safari settings, then try again.',
  failed: 'AR could not start. Check camera and motion permissions, then try again.',
  load: 'AR could not load. Check your connection, then try again.',
};

let enginePromise, modelPromise;
function loadEngine() {
  if (window.XR8?.XrController) return Promise.resolve(window.XR8);
  if (enginePromise) return enginePromise;
  enginePromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const done = fn => value => { clearTimeout(timer); removeEventListener('xrloaded', loaded); fn(value); };
    const loaded = done(() => resolve(window.XR8));
    const failed = done(() => { script.remove(); enginePromise = null; reject(new Error(MSG.load)); });
    const timer = setTimeout(failed, 45000);
    addEventListener('xrloaded', loaded, {once: true});
    script.src = ENGINE; script.async = true; script.crossOrigin = 'anonymous';
    script.setAttribute('data-preload-chunks', 'slam');
    script.onerror = failed; document.head.append(script);
  });
  return enginePromise.then(async xr => {
    if (!xr.XrController) {
      let timer;
      try {
        await Promise.race([xr.loadChunk('slam'),
          new Promise((_, no) => { timer = setTimeout(() => no(new Error(MSG.load)), 45000); })]);
      } finally { clearTimeout(timer); }
    }
    return xr;
  });
}
function loadModel() {
  modelPromise ??= new GLTFLoader().loadAsync(MODEL).then(g => g.scene).catch(e => { modelPromise = null; throw e; });
  return modelPromise;
}
// The drawings are a layer on top; AR still starts if they fail to load.
const loadLayers = () => loadDrawings().catch(e => { console.warn('drawings', e); return null; });

/* The model as AR shows it: centered on its base, with the HABS drawings projected onto its faces.
   Shared with the desktop check of the AR scene. */
export function dressModel(asset, layers) {
  const model = asset.clone(true);
  model.updateMatrixWorld(true);
  const toFull = new THREE.Matrix4().makeScale(FULL, FULL, FULL);
  const drawn = layers ? addDrawings(model, layers, {toModel: m => toFull.clone().multiply(m.matrixWorld)}) : [];
  const box = new THREE.Box3().setFromObject(model), c = box.getCenter(new THREE.Vector3());
  model.position.set(-c.x, -box.min.y, -c.z);   // base on the placement point, centered
  const labels = (layers ?? []).map(L => ({L, p: labelPoint(L).divideScalar(FULL), n: new THREE.Vector3(...L.normal)}));
  return {model, drawn, labels};
}

/* Labels for the drawings and the tap card, drawn over the AR picture. */
export function createAROverlay(host, {onClose} = {}) {
  const layer = document.createElement('div'); layer.className = 'arlabels'; host.append(layer);
  const card = document.createElement('div'); card.className = 'evcard glass arcard-ev'; card.hidden = true;
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Where this value comes from'); host.append(card);
  let tags = [], open = null, on = true;
  const v = new THREE.Vector3(), n = new THREE.Vector3(), cam = new THREE.Vector3(), q = new THREE.Quaternion();
  const toScreen = (p, camera, box) => { v.copy(p).project(camera); return {x: (v.x + 1) / 2 * box.width + box.left, y: (1 - v.y) / 2 * box.height + box.top, front: v.z < 1}; };
  return {
    set(labels) { layer.textContent = ''; tags = labels.map(l => { const el = document.createElement('span'); el.className = 'dwg-tag'; el.textContent = labelText(l.L); el.hidden = true; layer.append(el); return {...l, el}; }); },
    show(x) { on = x; },
    get openId() { return open?.id ?? null; },
    open(id, local) {
      card.innerHTML = cardHTML(id); open = {id, local: local.clone()};
      card.querySelector('.evx').addEventListener('click', () => { this.close(); onClose?.(); });
      card.hidden = false;
    },
    close() { open = null; card.hidden = true; },
    update(model, camera, box, visible) {
      camera.getWorldPosition(cam); model.getWorldQuaternion(q);
      for (const t of tags) {
        const w = model.localToWorld(v.copy(t.p)), s = toScreen(w, camera, box);
        const facing = n.copy(t.n).applyQuaternion(q).dot(cam.clone().sub(model.localToWorld(t.p.clone()))) > 0;
        const show = visible && on && s.front && facing;
        t.el.hidden = !show; if (show) t.el.style.transform = `translate(${s.x}px,${s.y}px) translate(0,-100%)`;
      }
      if (!open) return;
      if (!visible) { card.style.visibility = 'hidden'; return; }
      card.style.visibility = '';
      const s = toScreen(model.localToWorld(v.copy(open.local)), camera, box), [x, y] = cardSpot(card, s, innerWidth, innerHeight,
        (host.querySelector('.artop')?.getBoundingClientRect().bottom ?? 0) + 8,
        (host.querySelector('.armsg')?.getBoundingClientRect().top ?? innerHeight) - 8);   // keep the message and the engine credit in view
      card.style.transform = `translate(${x}px,${y}px)`;
      card.style.setProperty('--ax', `${s.x - x}px`); card.style.setProperty('--ay', `${s.y - y}px`);
    },
    remove() { layer.remove(); card.remove(); },
  };
}

// Same startup gate as Skopiora: tracking must be NORMAL and steady for a moment before a tap places the model.
function createReadiness({durationMs = 1200, minFrames = 12, maxGapMs = 250} = {}) {
  let since = null, last = null, frames = 0, ready = false;
  const reset = () => { since = last = null; frames = 0; ready = false; };
  return {
    get ready() { return ready; }, reset,
    update(status, now, reason, poseSteady, placed) {
      if (status !== 'NORMAL' || reason === 'INITIALIZING' || !Number.isFinite(now)) { reset(); return false; }
      if (ready) { last = now; return true; }
      if (last !== null && (now < last || now - last > maxGapMs)) reset();
      if (since === null) since = now;
      last = now; frames++;
      ready = placed ? frames >= 3 && now - since >= 100 : poseSteady && frames >= minFrames && now - since >= durationMs;
      return ready;
    },
  };
}
// Show the whole camera picture, never a cropped part of it.
function fitVideo(width, height, videoWidth, videoHeight) {
  if (!(width > 0 && height > 0 && videoWidth > 0 && videoHeight > 0)) return null;
  const k = Math.min(width / videoWidth, height / videoHeight), w = videoWidth * k, h = videoHeight * k;
  return {x: (width - w) / 2, y: (height - h) / 2, width: w, height: h};
}

export function setupAR() {
  const button = $('bAR'), overlay = $('arlive'), msg = $('armsg'), close = $('arclose'), again = $('aragain'), sizeBtn = $('arsize'), host = $('arstage'), dwgBtn = $('ardwg');
  let epoch = 0, canvas, stream, scene, camera, root, XR8, handleResize, handleKey;
  let startedAt = 0, full = false, tableState = null, placed = false, ready = false, videoSize = null, engineSize = null, stab, readiness;
  let yaw = 0, scale = 1, gesture = null, dressed = null, model = null, down = null;
  let drawingsOn = true; try { drawingsOn = localStorage.getItem('ford-drawings') !== 'off'; } catch {}
  const over = createAROverlay(overlay);
  const syncDrawings = () => {
    dwgBtn.setAttribute('aria-pressed', String(drawingsOn)); over.show(drawingsOn);
    for (const o of dressed?.drawn ?? []) o.visible = drawingsOn;
  };
  dwgBtn.onclick = () => { drawingsOn = !drawingsOn; try { localStorage.setItem('ford-drawings', drawingsOn ? 'on' : 'off'); } catch {} syncDrawings(); };
  const pointers = new Map();

  const say = key => { if (msg.dataset.key !== key) { msg.dataset.key = key; msg.textContent = MSG[key]; } };
  const status = () => {
    if (placed) return ready ? (full ? 'full' : 'placed') : 'lost';
    if (ready) return 'place';
    if (performance.now() - startedAt > 12000) return 'light';
    return stab?.translationObserved ? 'steady' : 'moving';
  };

  function stop() {
    epoch++;
    try { XR8?.stop(); XR8?.clearCameraPipelineModules(); } catch (e) { console.warn(e); }
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    removeEventListener('resize', handleResize); removeEventListener('orientationchange', handleResize);
    document.removeEventListener('keydown', handleKey);
    canvas?.remove(); canvas = scene = camera = root = model = dressed = null; host.removeAttribute('style');
    placed = ready = false; videoSize = engineSize = null; gesture = null; down = null; pointers.clear();
    again.hidden = sizeBtn.hidden = dwgBtn.hidden = true; resetSize(); over.close(); over.set([]);
  }
  function closeAR() {
    stop(); overlay.hidden = true; document.documentElement.classList.remove('ar-open');
    button.setAttribute('aria-expanded', 'false'); button.focus();
  }
  function fail(key) { if (!overlay.hidden) { stop(); say(key); } }
  close.onclick = closeAR;
  function resetSize() { full = false; tableState = null; sizeBtn.textContent = 'Full size'; }
  again.onclick = () => { placed = false; resetSize(); over.close(); if (root) root.visible = false; again.hidden = sizeBtn.hidden = dwgBtn.hidden = true; say(status()); };
  // Full size: 20 x the table model, with its center under the phone and its floor at the height the engine
  // assumes for the floor (the starting camera height is 1.6 units). Both are estimates, not measurements.
  sizeBtn.onclick = () => {
    if (!placed || !root) return;
    if (!full) {
      tableState = {position: root.position.clone(), yaw, scale};
      root.position.set(camera.position.x, 0, camera.position.z); scale = FULL; full = true;
      sizeBtn.textContent = 'Table size';
    } else {
      root.position.copy(tableState.position); yaw = tableState.yaw; scale = tableState.scale;
      resetSize();
    }
    pose(); say(status());
  };

  const uvAt = (x, y) => {
    const r = canvas.getBoundingClientRect();
    const u = (x - r.left) / r.width, v = (y - r.top) / r.height;
    return r.width && r.height && u >= 0 && u <= 1 && v >= 0 && v <= 1 ? {x: u, y: v} : null;
  };
  const rayPoint = (uv, plane) => {
    camera.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(uv.x * 2 - 1, 1 - uv.y * 2), camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  };
  const cameraPlane = at => {
    camera.updateMatrixWorld(true);
    return new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), at);
  };
  const pose = () => { root.rotation.y = yaw; root.scale.setScalar(scale); };

  function place(uv) {
    camera.updateMatrixWorld(true);
    const center = camera.getWorldPosition(new THREE.Vector3())
      .addScaledVector(camera.getWorldDirection(new THREE.Vector3()), DEPTH);
    const point = rayPoint(uv, cameraPlane(center));
    if (!point) return;
    root.position.copy(point); yaw = 0; scale = 1; pose();
    placed = true; root.visible = true; again.hidden = sizeBtn.hidden = false; dwgBtn.hidden = !dressed?.drawn.length; say(status());
  }
  function bindGestures() {
    const el = canvas;
    el.addEventListener('webglcontextlost', () => fail('failed'));
    el.addEventListener('pointerdown', e => {
      if (!root) return;
      if (!placed) { if (ready) { const uv = uvAt(e.clientX, e.clientY); if (uv) place(uv); } return; }
      pointers.set(e.pointerId, {x: e.clientX, y: e.clientY}); el.setPointerCapture(e.pointerId);
      gesture = null; down = pointers.size === 1 ? {x: e.clientX, y: e.clientY, t: performance.now(), yaw} : null;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
        const plane = cameraPlane(root.position), start = rayPoint(uvAt(mid.x, mid.y) ?? {x: .5, y: .5}, plane);
        gesture = start && {plane, start, position: root.position.clone(), scale, yaw,
          distance: Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1), angle: Math.atan2(b.y - a.y, b.x - a.x), turn: 0};
      }
    });
    el.addEventListener('pointermove', e => {
      const was = pointers.get(e.pointerId);
      if (!was || !root || !placed) return;
      const now = {x: e.clientX, y: e.clientY}; pointers.set(e.pointerId, now);
      if (pointers.size === 1) { yaw += (now.x - was.x) * .008; pose(); }
      else if (pointers.size === 2 && gesture) {
        const [a, b] = [...pointers.values()];
        const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, uv = uvAt(mid.x, mid.y);
        const p = uv && rayPoint(uv, gesture.plane);
        if (p && !full) root.position.copy(gesture.position).add(p.sub(gesture.start));
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        gesture.turn += Math.atan2(Math.sin(angle - gesture.angle), Math.cos(angle - gesture.angle));
        gesture.angle = angle; yaw = gesture.yaw - gesture.turn;
        if (!full) scale = THREE.MathUtils.clamp(gesture.scale * Math.hypot(b.x - a.x, b.y - a.y) / gesture.distance, MIN, MAX);
        pose();
      }
    });
    // A short tap without a drag shows where the tapped part's value comes from. Tap it again, or anywhere else, to close.
    const release = e => {
      const tap = e.type === 'pointerup' && down && pointers.size === 1 && pointers.has(e.pointerId)
        && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10 && performance.now() - down.t < 350;
      pointers.delete(e.pointerId); gesture = null;
      if (!tap) { down = null; return; }
      yaw = down.yaw; pose(); down = null;
      const uv = uvAt(e.clientX, e.clientY); if (!uv || !model) return;
      camera.updateMatrixWorld(true); root.updateMatrixWorld(true);
      const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(uv.x * 2 - 1, 1 - uv.y * 2), camera);
      const hit = ray.intersectObject(model, true).find(h => h.object.isMesh && !h.object.userData.drawing);
      const id = hit && partOf(hit.object.name.replace(/^cap_/, ''));
      if (!id || !window.META?.elements.some(x => x.id === id) || over.openId === id) { over.close(); return; }
      over.open(id, model.worldToLocal(hit.point.clone()));
    };
    el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release);
  }

  async function open() {
    // iOS asks for motion access only inside the tap that starts the session.
    const asks = [];
    for (const T of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
      if (typeof T?.requestPermission === 'function') {
        try { asks.push(T.requestPermission()); } catch (e) { asks.push(Promise.reject(e)); }
      }
    }
    stop();
    const token = ++epoch;
    overlay.hidden = false; document.documentElement.classList.add('ar-open');
    button.setAttribute('aria-expanded', 'true'); close.focus();
    msg.dataset.key = ''; say('loading');
    handleKey = e => { if (e.key === 'Escape') closeAR(); };
    document.addEventListener('keydown', handleKey);
    try {
      let granted; try { granted = await Promise.all(asks); } catch { granted = ['denied']; }
      if (token !== epoch) return;
      if (granted.some(r => r !== 'granted')) { say('motion'); return; }
      window.THREE = THREE;
      const [xr, asset, layers] = await Promise.all([loadEngine(), loadModel(), loadLayers()]);
      if (token !== epoch) return;
      XR8 = xr;
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', 'Camera view. Tap to place the model of the parlor.');
      host.append(canvas);
      // The engine does not always report the picture size, so it is also read from the camera stream.
      const streamSize = () => {
        const t = stream?.getVideoTracks()[0]?.getSettings?.();
        if (!t?.width || !t?.height) return null;
        const portrait = innerHeight >= innerWidth;
        return (t.height >= t.width) === portrait ? {width: t.width, height: t.height} : {width: t.height, height: t.width};
      };
      handleResize = () => {
        if (!canvas) return;
        videoSize = engineSize ?? streamSize();
        // The engine rewrites the canvas style, so the picture is fitted by sizing its container instead.
        const box = overlay.getBoundingClientRect();
        const fit = videoSize ? fitVideo(box.width, box.height, videoSize.width, videoSize.height) : {x: 0, y: 0, width: box.width, height: box.height};
        if (!fit) return;
        Object.assign(host.style, {left: `${fit.x}px`, top: `${fit.y}px`, width: `${fit.width}px`, height: `${fit.height}px`, right: 'auto', bottom: 'auto'});
        const r = Math.min(devicePixelRatio || 1, 2), w = Math.round(fit.width * r), h = Math.round(fit.height * r);
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
      };
      handleResize(); addEventListener('resize', handleResize); addEventListener('orientationchange', handleResize);
      stab = createTrackingStability(); readiness = createReadiness();
      XR8.clearCameraPipelineModules();
      XR8.XrController.configure({disableWorldTracking: false, scale: 'responsive'});
      XR8.addCameraPipelineModules([
        XR8.GlTextureRenderer.pipelineModule(), XR8.Threejs.pipelineModule(), XR8.XrController.pipelineModule(),
        {
          name: 'ford-parlor-ar',
          onCameraStatusChange: ({status: s, stream: got}) => {
            if (token !== epoch) { got?.getTracks().forEach(t => t.stop()); return; }
            if (got) { stream = got; handleResize?.(); }
            if (s === 'failed') fail('failed');
          },
          onVideoSizeChange: ({videoWidth, videoHeight}) => {
            if (token !== epoch) return;
            engineSize = {width: videoWidth, height: videoHeight}; handleResize();
          },
          onStart: () => {
            if (token !== epoch) return;
            ({scene, camera} = XR8.Threejs.xrScene());
            const renderer = XR8.Threejs.xrScene().renderer;
            renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
            root = new THREE.Group();
            dressed = dressModel(asset, layers); model = dressed.model; over.set(dressed.labels); syncDrawings();
            root.add(model); root.visible = false; scene.add(root);
            const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.position.set(1, 3, 2);
            scene.add(new THREE.HemisphereLight(0xfff2db, 0x53626a, 2), sun);
            // The engine derives its scale from the starting camera height; zero would stop motion tracking.
            camera.position.set(0, 1.6, 0); camera.quaternion.identity(); camera.updateMatrixWorld(true);
            XR8.XrController.updateCameraProjectionMatrix({origin: camera.position.clone(), facing: camera.quaternion.clone()});
            startedAt = performance.now(); bindGestures(); say('moving');
          },
          onUpdate: ({processCpuResult}) => {
            if (token !== epoch || !root) return;
            const r = processCpuResult?.reality;
            if (!r) { stab.missing(); return; }
            const next = r.trackingStatus ?? 'LIMITED', now = performance.now();
            if (next !== 'NORMAL' || r.trackingReason === 'INITIALIZING') stab.interrupt();
            const q = next === 'NORMAL' && r.trackingReason !== 'INITIALIZING' ? stab.observe(r, now) : {valid: false, steady: false};
            if (q.discontinuous && !placed) readiness.reset();
            ready = readiness.update(q.valid ? next : 'LIMITED', now, r.trackingReason, q.steady && stab.translationObserved, placed);
            // Draw with the smoothed camera pose. The engine keeps its own pose for tracking.
            if (q.valid) stab.apply(camera);
            root.visible = placed && ready;
            if (model) { root.updateMatrixWorld(true); camera.updateMatrixWorld(true); over.update(model, camera, host.getBoundingClientRect(), root.visible); }
            say(status());
          },
          onException: () => fail('failed'),
        },
      ]);
      const timer = setTimeout(() => { if (token === epoch && !root) fail('failed'); }, 45000);
      await XR8.run({canvas, allowedDevices: XR8.XrConfig.device().MOBILE,
        cameraConfig: {direction: XR8.XrConfig.camera().BACK},
        sessionConfiguration: {defaultEnvironment: {disabled: true}}});
      clearTimeout(timer);
    } catch (e) {
      console.warn(e);
      if (token === epoch) { stop(); msg.dataset.key = ''; msg.textContent = e?.message === MSG.load ? MSG.load : MSG.failed; msg.dataset.key = 'err'; }
    }
  }

  if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    button.onclick = () => { const n = $('noar'); n.hidden = !n.hidden; };
  } else {
    button.onclick = open;
  }
  button.disabled = false;
  $('arhow').hidden = false;
}
