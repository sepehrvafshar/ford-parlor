/* Copied from my Skopiora XR project (tracking-stability.js). Filters the camera pose the XR Engine reports so the model
   does not tremble, without changing what the engine sees. The tuning is from phone tests there. */
import {Vector3, Quaternion} from 'three';

// Rendering-only filtering: never modify the engine's sensor/SLAM input.
// Responsive scene units are not measured metres. This cannot repair a bad
// map, cumulative drift or incorrect camera calibration.
export function createTrackingStability({steadyMs = 700, positionRange = .025,
  angleRange = .025, projectionRange = .003, translationRange = .06,
  translationFrames = 6, enabled = true} = {}) {
  const raw = new Vector3(), rotation = new Quaternion();
  const previous = new Vector3(), previousRotation = new Quaternion();
  const anchor = new Vector3(), anchorRotation = new Quaternion();
  const displayed = new Vector3(), displayedRotation = new Quaternion();
  const filtered = new Vector3(), filteredRotation = new Quaternion();
  const beforeDisplay = new Vector3(), beforeDisplayRotation = new Quaternion();
  const velocity = new Vector3(), angularVelocity = new Vector3(), delta = new Vector3();
  const deltaRotation = new Quaternion();
  const translationOrigin = new Vector3();
  let last = null, steadySince = null, quietSince = null, anchorProjection, previousProjection, outputReady = false;
  let translationStarted = false, translationObserved = false, translationSamples = 0, translationExtent = 0;
  let stats, recent;
  const reset = () => {
    last = steadySince = quietSince = null; outputReady = false; velocity.setScalar(0); angularVelocity.setScalar(0);
    translationStarted = translationObserved = false; translationSamples = translationExtent = 0;
    recent = [];
    stats = {frames: 0, invalidFrames: 0, trackingInterruptions: 0, missingFrames: 0, frameGaps: 0, poseDiscontinuities: 0,
      maxFrameMs: 0, maxRawPositionStep: 0, maxRawAngleStep: 0,
      maxDisplayPositionStep: 0, maxDisplayAngleStep: 0, maxPositionCorrection: 0, maxAngleCorrection: 0,
      maxProjectionStep: 0};
  };
  reset();
  const interrupt = () => {
    last = steadySince = quietSince = null; outputReady = false; velocity.setScalar(0); angularVelocity.setScalar(0);
    if (!translationObserved) { translationStarted = false; translationSamples = 0; }
  };
  const finite = values => values.every(Number.isFinite);
  return {
    reset,
    get translationObserved() { return translationObserved; },
    missing() {stats.missingFrames++;},
    interrupt() {stats.trackingInterruptions++; interrupt();},
    observe(reality, now) {
      const p = reality?.position, q = reality?.rotation, m = reality?.intrinsics;
      if (!p || !q || !m || m.length !== 16 || !finite([p.x,p.y,p.z,q.x,q.y,q.z,q.w,now,...m]) ||
        m[0] <= 0 || m[5] <= 0 || Math.abs(q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w-1) > .05) {
        stats.invalidFrames++; interrupt(); return {valid: false, steady: false};
      }
      raw.set(p.x,p.y,p.z); rotation.set(q.x,q.y,q.z,q.w).normalize();
      const dt = last === null ? 0 : (now-last)/1000;
      let discontinuous = outputReady && (dt > .25 || dt < 0);
      if (discontinuous) stats.frameGaps++;
      const continuous = dt > 0 && dt <= .25;
      // A valid, steady orientation alone does not demonstrate positional
      // tracking. Require sustained reported translation before first placement.
      // These responsive scene units are not a measured physical distance.
      if (!translationStarted || (!continuous && !translationObserved)) {
        translationOrigin.copy(raw); translationStarted = true; translationSamples = 0;
      }
      const distance = raw.distanceTo(translationOrigin);
      translationExtent = Math.max(translationExtent, distance);
      if (!translationObserved) {
        translationSamples = continuous && distance >= translationRange ? translationSamples + 1 : 0;
        translationObserved = translationSamples >= translationFrames;
      }
      const step = continuous ? raw.distanceTo(previous) : 0;
      const turn = continuous ? rotation.angleTo(previousRotation) : 0;
      // Responsive units are not measured metres. These generous bounds reject
      // abrupt single-frame positional corrections, not normal walking or turning.
      if (continuous && step > Math.max(.18, dt*5)) {
        discontinuous = true; stats.poseDiscontinuities++;
        steadySince = null; outputReady = false;
        if (!translationObserved) { translationStarted = false; translationSamples = 0; }
      }
      if (!continuous || step > 1e-9 || turn > 1e-9) quietSince = null;
      else if (quietSince === null) quietSince = now;
      let projectionStep = 0;
      if (continuous && previousProjection) for(let i=0;i<16;i++) {
        projectionStep = Math.max(projectionStep,Math.abs(m[i]-previousProjection[i])/Math.max(1,Math.abs(previousProjection[i])));
      }
      stats.maxProjectionStep = Math.max(stats.maxProjectionStep,projectionStep);
      stats.frames++;
      if (dt > 0) stats.maxFrameMs = Math.max(stats.maxFrameMs,dt*1000);
      stats.maxRawPositionStep = Math.max(stats.maxRawPositionStep,step);
      stats.maxRawAngleStep = Math.max(stats.maxRawAngleStep,turn);
      // Whole-window displacement also rejects slow startup movement; low
      // per-frame velocity by itself does not establish steady preparation.
      const projectionChanged = anchorProjection && Array.from(m).some((value,i) =>
        Math.abs(value-anchorProjection[i]) > projectionRange*Math.max(1,Math.abs(anchorProjection[i])));
      if (!continuous || steadySince === null || raw.distanceTo(anchor) > positionRange ||
        rotation.angleTo(anchorRotation) > angleRange || projectionChanged) {
        steadySince = now; anchor.copy(raw); anchorRotation.copy(rotation); anchorProjection = Array.from(m);
      }
      let displayStep = 0, displayTurn = 0;
      if (!continuous || !outputReady) {
        filtered.copy(raw); filteredRotation.copy(rotation);
        displayed.copy(raw); displayedRotation.copy(rotation); velocity.setScalar(0); angularVelocity.setScalar(0);
      } else {
        const velocityAlpha = -Math.expm1(-dt/.25);
        // Signed derivatives let back-and-forth noise cancel; averaging speed
        // magnitudes would incorrectly classify oscillation as a fast walk.
        velocity.lerp(delta.copy(raw).sub(previous).multiplyScalar(1/dt),velocityAlpha);
        deltaRotation.copy(previousRotation).invert().multiply(rotation).normalize();
        if (deltaRotation.w < 0) deltaRotation.set(-deltaRotation.x,-deltaRotation.y,-deltaRotation.z,-deltaRotation.w);
        const sine = Math.hypot(deltaRotation.x,deltaRotation.y,deltaRotation.z);
        delta.set(deltaRotation.x,deltaRotation.y,deltaRotation.z).multiplyScalar(sine > 1e-8 ? turn/(sine*dt) : 0);
        angularVelocity.lerp(delta,velocityAlpha);
        beforeDisplay.copy(displayed); beforeDisplayRotation.copy(displayedRotation);
        if (enabled) {
          // Low cutoff while still; signed velocity raises it during a walk.
          // The latent filtered pose is independent of the displayed pose:
          // a small, continuous deadband removes residual sub-pixel chatter
          // without accumulating missed slow movement or changing the anchor.
          const speed = velocity.length(), turnSpeed = angularVelocity.length();
          // Identical input poses should converge exactly rather than keep a
          // permanent deadband offset. This branch cannot classify noisy or
          // slow-moving input as still: any real pose delta resets the timer.
          const quietMs = quietSince === null ? 0 : Math.max(0, now-quietSince-180);
          const bandFactor = Math.exp(-quietMs/120);
          filtered.lerp(raw, -Math.expm1(-2*Math.PI*Math.min(30, (quietMs ? 4 : .9) + speed*12)*dt));
          filteredRotation.slerp(rotation, -Math.expm1(-2*Math.PI*Math.min(30, (quietMs ? 5 : 1.8) + turnSpeed*12)*dt));
          const positionDeadband = bandFactor * .0015 / (1 + speed*10);
          const angleDeadband = bandFactor * .0008 / (1 + turnSpeed*5);
          const displacement = displayed.distanceTo(filtered);
          if (displacement > positionDeadband) displayed.lerp(filtered, 1-positionDeadband/displacement);
          const rotationDelta = displayedRotation.angleTo(filteredRotation);
          if (rotationDelta > angleDeadband) displayedRotation.slerp(filteredRotation, 1-angleDeadband/rotationDelta);
          // Keep the existing walk-around error bounds. A slow filter must
          // never turn into a camera that trails the visitor around the room.
          const error = displayed.distanceTo(raw);
          if (error > .04) displayed.lerp(raw, 1-.04/error);
          const angle = displayedRotation.angleTo(rotation);
          if (angle > .008) displayedRotation.slerp(rotation, 1-.008/angle);
          if (quietMs && displayed.distanceToSquared(raw) < 1e-12) displayed.copy(raw);
          if (quietMs && displayedRotation.angleTo(rotation) < 1e-6) displayedRotation.copy(rotation);
        } else {
          filtered.copy(raw); filteredRotation.copy(rotation);
          displayed.copy(raw); displayedRotation.copy(rotation);
        }
        displayStep = beforeDisplay.distanceTo(displayed); displayTurn = beforeDisplayRotation.angleTo(displayedRotation);
        stats.maxDisplayPositionStep = Math.max(stats.maxDisplayPositionStep,displayStep);
        stats.maxDisplayAngleStep = Math.max(stats.maxDisplayAngleStep,displayTurn);
      }
      if (continuous) {
        recent.push({ms:dt*1000,positionStep:step,angleStep:turn,displayPositionStep:displayStep,
          displayAngleStep:displayTurn,projectionStep});
        if (recent.length > 120) recent.shift();
      }
      stats.maxPositionCorrection = Math.max(stats.maxPositionCorrection,raw.distanceTo(displayed));
      stats.maxAngleCorrection = Math.max(stats.maxAngleCorrection,rotation.angleTo(displayedRotation));
      previous.copy(raw); previousRotation.copy(rotation); previousProjection = Array.from(m); last = now; outputReady = true;
      return {valid: true, steady: now-steadySince >= steadyMs, translationObserved, discontinuous};
    },
    apply(camera) {
      if (!outputReady) return;
      camera.position.copy(displayed); camera.quaternion.copy(displayedRotation); camera.updateMatrixWorld(true);
      // Preserve the engine's current projection and camera texture.
    },
    report() {
      const n = recent.length || 1;
      const sum = key => recent.reduce((total,frame) => total+frame[key],0);
      const rms = key => Math.sqrt(recent.reduce((total,frame) => total+frame[key]**2,0)/n);
      return {filterEnabled: enabled, sceneUnits: 'responsive; not measured metres',
        translationObserved, translationExtent, translationThreshold: translationRange,
        limits: {positionCorrection: .04, angleCorrectionRadians: .008, steadyMs, positionDeadband: .0015, angleDeadbandRadians: .0008}, ...stats,
        recent: {frames:recent.length,durationMs:sum('ms'),averageFrameMs:sum('ms')/n,
          rawPositionStepRms:rms('positionStep'),rawAngleStepRms:rms('angleStep'),
          displayPositionStepRms:rms('displayPositionStep'),displayAngleStepRms:rms('displayAngleStep'),
          projectionStepRms:rms('projectionStep')}};
    },
  };
}
