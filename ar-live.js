/* AR on a phone, without Quick Look.
   The camera picture and the model are drawn together by the page, so the phone's depth sensor
   cannot hide the model behind real furniture. The model is the 1:20 table model (no ceiling, no floor).
   Tracking comes from the XR Engine (Niantic Spatial, XR Engine License Agreement). It loads only when
   a visitor taps "View in AR". Placement is on an imaginary plane in front of the camera, not on a
   detected surface: the visitor taps where the model should stand. */
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

const ENGINE = 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1.0.0/dist/xr.js';
const MODEL = 'ford-parlor-ar-table.glb';
const DEPTH = 0.9;            // scene units in front of the camera at first placement
const MIN = 0.5, MAX = 3;     // pinch range, as a multiple of the 1:20 size
const $ = id => document.getElementById(id);

const MSG = {
  loading: 'Loading AR. Allow camera and motion access if asked.',
  moving: 'Move the phone slowly from side to side until tracking starts.',
  place: 'Tap where the model should stand. A table or the floor works.',
  placed: 'Drag to turn it. Pinch to resize.',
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

export function setupAR() {
  const button = $('bAR'), overlay = $('arlive'), msg = $('armsg'), close = $('arclose'), again = $('aragain'), host = $('arstage');
  let epoch = 0, canvas, stream, scene, camera, root, XR8, handleResize, handleKey;
  let placed = false, tracking = '', since = null, origin = null, moved = false, ready = false;
  let yaw = 0, scale = 1, gesture = null;
  const pointers = new Map();

  const say = key => { if (msg.dataset.key !== key) { msg.dataset.key = key; msg.textContent = MSG[key]; } };
  const status = () => !placed ? (ready ? 'place' : 'moving') : (tracking === 'NORMAL' ? 'placed' : 'lost');

  function stop() {
    epoch++;
    try { XR8?.stop(); XR8?.clearCameraPipelineModules(); } catch (e) { console.warn(e); }
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    removeEventListener('resize', handleResize); removeEventListener('orientationchange', handleResize);
    document.removeEventListener('keydown', handleKey);
    canvas?.remove(); canvas = scene = camera = root = null;
    placed = ready = moved = false; tracking = ''; since = origin = gesture = null; pointers.clear();
    again.hidden = true;
  }
  function closeAR() {
    stop(); overlay.hidden = true; document.documentElement.classList.remove('ar-open');
    button.setAttribute('aria-expanded', 'false'); button.focus();
  }
  function fail(key) { if (!overlay.hidden) { stop(); say(key); } }
  close.onclick = closeAR;
  again.onclick = () => { placed = false; if (root) root.visible = false; again.hidden = true; say(status()); };

  const uvAt = (x, y) => {
    const r = canvas.getBoundingClientRect();
    return r.width && r.height ? {x: (x - r.left) / r.width, y: (y - r.top) / r.height} : null;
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
    placed = true; root.visible = true; again.hidden = false; say(status());
  }
  function bindGestures() {
    const el = canvas;
    el.addEventListener('webglcontextlost', () => fail('failed'));
    el.addEventListener('pointerdown', e => {
      if (!root) return;
      if (!placed) { if (ready) { const uv = uvAt(e.clientX, e.clientY); if (uv) place(uv); } return; }
      pointers.set(e.pointerId, {x: e.clientX, y: e.clientY}); el.setPointerCapture(e.pointerId);
      gesture = null;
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
        if (p) root.position.copy(gesture.position).add(p.sub(gesture.start));
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        gesture.turn += Math.atan2(Math.sin(angle - gesture.angle), Math.cos(angle - gesture.angle));
        gesture.angle = angle; yaw = gesture.yaw - gesture.turn;
        scale = THREE.MathUtils.clamp(gesture.scale * Math.hypot(b.x - a.x, b.y - a.y) / gesture.distance, MIN, MAX);
        pose();
      }
    });
    const release = e => {
      pointers.delete(e.pointerId); gesture = null;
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
      const [xr, asset] = await Promise.all([loadEngine(), loadModel()]);
      if (token !== epoch) return;
      XR8 = xr;
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', 'Camera view. Tap to place the model of the parlor.');
      host.append(canvas);
      handleResize = () => {
        if (!canvas) return;
        const r = Math.min(devicePixelRatio || 1, 2);
        canvas.width = Math.round(innerWidth * r); canvas.height = Math.round(innerHeight * r);
      };
      handleResize(); addEventListener('resize', handleResize); addEventListener('orientationchange', handleResize);
      XR8.clearCameraPipelineModules();
      XR8.XrController.configure({disableWorldTracking: false, scale: 'responsive'});
      XR8.addCameraPipelineModules([
        XR8.GlTextureRenderer.pipelineModule(), XR8.Threejs.pipelineModule(), XR8.XrController.pipelineModule(),
        {
          name: 'ford-parlor-ar',
          onCameraStatusChange: ({status: s, stream: got}) => {
            if (token !== epoch) { got?.getTracks().forEach(t => t.stop()); return; }
            if (got) stream = got;
            if (s === 'failed') fail('failed');
          },
          onStart: () => {
            if (token !== epoch) return;
            ({scene, camera} = XR8.Threejs.xrScene());
            const renderer = XR8.Threejs.xrScene().renderer;
            renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
            root = new THREE.Group();
            const model = asset.clone(true), box = new THREE.Box3().setFromObject(model), c = box.getCenter(new THREE.Vector3());
            model.position.set(-c.x, -box.min.y, -c.z);   // base on the placement point, centered
            root.add(model); root.visible = false; scene.add(root);
            const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.position.set(1, 3, 2);
            scene.add(new THREE.HemisphereLight(0xfff2db, 0x53626a, 2), sun);
            // The engine derives its scale from the starting camera height; zero would stop motion tracking.
            camera.position.set(0, 1.6, 0); camera.quaternion.identity(); camera.updateMatrixWorld(true);
            XR8.XrController.updateCameraProjectionMatrix({origin: camera.position.clone(), facing: camera.quaternion.clone()});
            bindGestures(); say('moving');
          },
          onUpdate: ({processCpuResult}) => {
            if (token !== epoch || !root) return;
            const r = processCpuResult?.reality; if (!r) return;
            const now = performance.now();
            tracking = r.trackingStatus === 'NORMAL' && r.trackingReason !== 'INITIALIZING' ? 'NORMAL' : 'LIMITED';
            if (tracking === 'NORMAL') {
              since ??= now;
              const p = r.position;
              if (p) { origin ??= {x: p.x, y: p.y, z: p.z}; if (Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z) > .05) moved = true; }
              ready = ready || (now - since > 1000 && moved);
            } else { since = null; origin = null; moved = false; if (!placed) ready = false; }
            if (placed) root.visible = tracking === 'NORMAL';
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
