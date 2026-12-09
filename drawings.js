/* HABS drawings laid onto the model, shared by the viewer and AR.
   Each drawing is projected straight onto every face of the model that looks the same way as the drawing
   (a wall face, the front of the chimney breast, the mantel, the rail), so a line on the sheet lands on the
   part it draws. Nothing is redrawn: the pixels are the scan's, cropped and resized by make_drawings.py.
   Placement and scale are in drawings.json, which also records how well each drawing fits the model. */
import * as THREE from 'three';

let pending;
export function loadDrawings() {
  pending ??= fetch('drawings.json').then(r => { if (!r.ok) throw new Error('drawings'); return r.json(); }).then(layers => {
    const loader = new THREE.TextureLoader();
    return Promise.all(layers.map(L => loader.loadAsync(L.file).then(tex => {
      tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
      return {...L, tex};
    })));
  }).catch(e => { pending = null; throw e; });
  return pending;
}

const vertex = `
#include <common>
#include <clipping_planes_pars_vertex>
uniform mat4 uToModel;
varying vec3 vP;
varying vec3 vN;
void main() {
  vP = (uToModel * vec4(position, 1.0)).xyz;
  vN = normalize(mat3(uToModel) * normal);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}`;
const fragment = `
#include <common>
#include <clipping_planes_pars_fragment>
uniform sampler2D uMap;
uniform vec3 uN, uU, uInk;
uniform vec4 uUV;
uniform vec2 uDepth;
uniform float uOpacity;
varying vec3 vP;
varying vec3 vN;
void main() {
  #include <clipping_planes_fragment>
  if (dot(normalize(vN), uN) < 0.7) discard;
  float d = dot(vP, abs(uN));
  if (d < uDepth.x || d > uDepth.y) discard;
  float s = (dot(vP, uU) - uUV.x) / (uUV.y - uUV.x);
  float t = (vP.y - uUV.z) / (uUV.w - uUV.z);
  if (s < 0.0 || s > 1.0 || t < 0.0 || t > 1.0) discard;
  float ink = 1.0 - texture2D(uMap, vec2(s, t)).r;
  if (ink < 0.3) discard;
  gl_FragColor = vec4(uInk, smoothstep(0.3, 0.75, ink) * uOpacity);
}`;

/* Give every mesh under root a see-through child for each drawing that can land on it.
   toModel(mesh) returns the matrix from the mesh's own coordinates to the model's, in metres at full size. */
export function addDrawings(root, layers, {toModel, clipFor = () => null, ink = '#1d2125', opacity = 1}) {
  const made = [];
  const meshes = [];
  root.traverse(o => { if (o.isMesh && !o.userData.drawing) meshes.push(o); });
  for (const mesh of meshes) {
    const M = toModel(mesh);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(M);
    let geo = null;
    for (const L of layers) {
      const n = new THREE.Vector3(...L.normal), a = new THREE.Vector3(...L.normal.map(Math.abs));
      const lo = box.min.dot(a), hi = box.max.dot(a);
      if (hi < L.depth[0] || lo > L.depth[1]) continue;
      geo ??= (() => { const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone(); g.computeVertexNormals(); return g; })();
      const mat = new THREE.ShaderMaterial({
        vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, clipping: true,
        uniforms: {
          uMap: {value: L.tex}, uN: {value: n}, uU: {value: new THREE.Vector3(...L.u)}, uInk: {value: new THREE.Color(ink)},
          uUV: {value: new THREE.Vector4(...L.uv)}, uDepth: {value: new THREE.Vector2(...L.depth)},
          uOpacity: {value: opacity}, uToModel: {value: M},
        },
      });
      const planes = clipFor(mesh); if (planes) mat.clippingPlanes = planes;
      const child = new THREE.Mesh(geo, mat);
      child.userData = {drawing: L.id}; child.renderOrder = 3; child.raycast = () => {};
      mesh.add(child); made.push(child);
    }
  }
  return made;
}

/* Where each drawing's label goes: at the drawing's left edge, on its face. */
export function labelPoint(L) {
  // the s7 range runs from the wall face out past the mantel; the label sits on the wall face itself
  const face = L.id === 's7' ? L.depth[0] + 0.012 : (L.depth[0] + L.depth[1]) / 2 + Math.sign(L.normal.reduce((a, b) => a + b)) * 0.002;
  return new THREE.Vector3(...L.u).multiplyScalar(L.uv[0] + 0.06)
    .add(new THREE.Vector3(0, L.normal[0] < 0 || L.id === 's1' ? 0.12 : L.uv[3] - 0.06, 0))
    .add(new THREE.Vector3(...L.normal.map(Math.abs)).multiplyScalar(face));   // exterior: near the ground; inside: at the drawing's top
}
export const labelText = L => `HABS sheet ${L.sheet} · drawing, documented`;

/* Part names in the model files to the part ids in parlor-evidence.json (same rule as the viewer). */
export const partOf = n => n.startsWith('win_') ? 'windows' : n.startsWith('fireplace') ? 'fireplace' : n.startsWith('cornice') ? 'cornice'
  : n.startsWith('chairrail') ? 'chairrail' : n.startsWith('base_') ? 'base' : n.startsWith('doortrim') ? 'doortrim'
  : n.startsWith('surround') ? 'surround' : n.split('__')[0];

/* The card a tap opens: the part, its evidence level (unchanged), the sheet excerpt its value came from, the value. */
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
export function cardHTML(id) {
  const e = window.META.elements.find(x => x.id === id), c = window.META.crops?.[id];
  if (!e) return '';
  return `<button type="button" class="evx" aria-label="Close">&times;</button>
    <p class="evh">${esc(e.label)}</p>
    <p class="evl"><span class="mk" data-l="${e.evidence}" aria-hidden="true"></span>${esc(window.LEV[e.evidence].n)}</p>
    ${c ? `<img src="crops/${id}.png" width="${c.w}" height="${c.h}" alt="Excerpt of HABS sheet ${c.sheet}. ${esc(c.caption)}.">` : ''}
    <p class="evv">${esc(e.value)}</p>
    <p class="evs">HABS sheet ${esc(e.sheet)}${c ? `. ${esc(c.caption)}` : ''}</p>`;
}

/* Where the card goes. Beside the tapped point when there is room; on a narrow screen it becomes a strip
   across the half that the point is not in, so the point and the rest of the model stay tappable. */
export function cardSpot(el, p, w, h, top = 8, bottom = h - 8) {
  const narrow = w < 34 * 16;
  el.classList.toggle('strip', narrow);
  el.style.maxHeight = narrow ? `${Math.max(120, (bottom - top) / 2 - 8)}px` : '';
  const cw = el.offsetWidth, ch = el.offsetHeight;
  if (narrow) return [8, p.y < (top + bottom) / 2 ? Math.max(top, bottom - ch) : top];
  const right = p.x + 18 + cw <= w - 8;
  return [right ? p.x + 18 : Math.max(8, p.x - 18 - cw), Math.min(Math.max(8, p.y - ch / 2), h - ch - 8)];
}
