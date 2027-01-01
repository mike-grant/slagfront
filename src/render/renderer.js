import * as THREE from 'three';
import { DEFS, W_BY_ID } from '../sim/defs.js';
import { heightAt } from '../sim/map.js';
import { slots } from '../sim/world.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getModel } from './models.js';
import { buildTerrain, patchFog, fogU, SUN } from './terrain.js';
import { buildScenery } from './scenery.js';
import { Post } from './post.js';
import * as assets from './assets.js';

export const TEAM_COLORS = [0x2f7bff, 0xe8352b, 0x35c04a, 0xf2b417, 0xb04bff, 0x1fc7c7, 0xff7ab8, 0xe8e8e8];
const M = new THREE.Matrix4(), M2 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), V = new THREE.Vector3(), V2 = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0), E = new THREE.Euler(), C = new THREE.Color(), Z = new THREE.Vector3(0, 0, 1);
const frustum = new THREE.Frustum(), bounds = new THREE.Sphere(), scale = new THREE.Vector3();
const lerpA = (a, b, t) => { let d = b - a; if (d > Math.PI) d -= 6.283185; else if (d < -Math.PI) d += 6.283185; return a + d * t; };

// One physically lit material for every unit: satin armour with a few long panel lines, team
// paint, light grime near the ground, glow and the nano-construction wireframe.
function unitMaterial() {
  return patchFog(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.45 }), s => {
    s.uniforms.time = unitTime; s.uniforms.wear = wearTex;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec2 aAux;attribute vec3 iTeam;attribute vec4 iData;varying vec2 vAux;varying vec3 vTeam,vL,vLN;varying vec4 vD;varying float vH;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vAux=aAux;vTeam=iTeam;vD=iData;vL=position;vLN=normal;vH=(instanceMatrix*vec4(position,1.)).y;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform float time;uniform sampler2D wear;varying vec2 vAux;varying vec3 vTeam,vL,vLN;varying vec4 vD;varying float vH;float gGrime,gDark,gH,gBare,gT;
      float hh(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float panel(vec2 uv,out float tone){vec2 q=uv*vec2(.62,.8)+.31,i=floor(q),f=fract(q);float k=hh(i+3.);vec2 z=1./vec2(.62,.8);if(k<.4){f.x*=2.;i.x+=floor(f.x)*.5;f.x=fract(f.x);z.x*=.5;}else if(k<.7){f.y*=2.;i.y+=floor(f.y)*.5;f.y=fract(f.y);z.y*=.5;}tone=hh(i*7.3+1.);vec2 e=min(f,1.-f)*z;return min(e.x,e.y);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 an=abs(vLN);vec2 uvp=an.y>an.x&&an.y>an.z?vL.xz:(an.x>an.z?vL.zy:vL.xy);float fw=max(fwidth(uvp.x),fwidth(uvp.y)),fade=1.-smoothstep(.02,.12,fw),tone;
      float d=panel(uvp,tone),seam=(1.-smoothstep(.006,.006+max(.012,fw),d))*fade;gH=smoothstep(.0,.03,d)*fade;
      gT=mod(vAux.x+.01,2.);gT=step(.5,gT);float bev=step(1.5,vAux.x);vec4 wr=texture2D(wear,uvp*.42),w2=texture2D(wear,uvp*1.15+.3);
      vec3 tc=mix(vec3(dot(vTeam,vec3(.3,.5,.2))),vTeam,.97)*1.06;diffuseColor.rgb=mix(diffuseColor.rgb,tc*(.35+.65*dot(diffuseColor.rgb,vec3(.333))),gT);
      gDark=1.-smoothstep(.04,.2,dot(diffuseColor.rgb,vec3(.333)));vec4 nz=texture2D(noise,uvp*.13+tone),n2=texture2D(noise,uvp*.6);
      gGrime=smoothstep(.45,.8,nz.g*.7+n2.r*.45)*(1.-.5*vLN.y);
      diffuseColor.rgb*=(.86+.2*tone)*(1.-.6*seam)*(.62+wr.r*.82);diffuseColor.rgb*=mix(1.,.8,smoothstep(.55,.3,w2.b));
      gBare=clamp(bev*smoothstep(.5,.62,w2.r+nz.g*.3-.1)*.8+smoothstep(.84,.92,wr.g*.6+n2.r*.6)*fade*.6,0.,1.)*(1.-step(.01,vAux.y));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.34,.33,.32)*(.6+w2.r),gBare*.75);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.07,.04),smoothstep(.35,.8,wr.g)*gGrime*.45);diffuseColor.rgb*=mix(vec3(1.),vec3(.62,.58,.54),gGrime*.4);
      diffuseColor.rgb*=mix(.55,1.,smoothstep(-.1,1.,vH-vD.z));
      if(vD.y>.5){diffuseColor.rgb=mix(vec3(.02),diffuseColor.rgb*.22+.012,n2.g);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.06,.025),gGrime*.6);}
      vec3 nano=vec3(0.);
      if(vD.x<1.){float cut=vD.z+vD.x*vD.w;if(vH>cut){vec2 g=abs(fract(uvp*2.6)-.5);float w=.5-max(g.x,g.y);if(w>.035)discard;nano=vec3(.08,.75,1.)*(.5+.3*sin(time*6.+vH*5.));}
        else nano=vec3(.15,.85,1.)*smoothstep(.22,0.,cut-vH)*.9;}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor=clamp(mix(.38,.5,gDark)+(1.-wr.r)*.34-.12+gGrime*.25-gBare*.08+(vD.y>.5?.35:0.),.1,1.);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor=max(gBare*.95,mix(.35,.8,gDark)*(1.-gGrime*.5)*(1.-gT*.5))*(vD.y>.5?.3:1.);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {vec3 sx=dFdx(vViewPosition),sy=dFdy(vViewPosition);vec2 dh=vec2(dFdx(gH),dFdy(gH))*.012;vec3 vn=-sx,vm=-sy;vec3 r1=cross(vm,normal),r2=cross(normal,vn);float det=dot(vn,r1)*faceDirection;
       vec3 gr=sign(det)*(dh.x*r1+dh.y*r2);normal=normalize(max(abs(det),1e-9)*normal-clamp(gr,-abs(det),abs(det)));}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // Painted bevels pick up the sky. Preserve the team colour in deep shadow.
      float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
      vec3 edge=mix(vec3(.12,.23,.36),vTeam*.55,gT)*rim;
      totalEmissiveRadiance+=vD.y>.5?vec3(0.):edge+vTeam*gT*.17+diffuseColor.rgb*vAux.y*2.4+nano;`);
  }, 'unit');
}
// Shield domes: bright at the rim, a slow honeycomb over the top, and a ripple from each hit.
const DOMES = 24;
function domeMesh() {
  const g = new THREE.SphereGeometry(1, 40, 14, 0, 6.2832, 0, 1.62), a = { iTone: 4, iHit: 4 }; for (const k in a) { g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(DOMES * a[k]), a[k]).setUsage(THREE.DynamicDrawUsage)); }
  const m = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { time: unitTime },
    vertexShader: `attribute vec4 iTone,iHit;varying vec3 n,w,l;varying vec4 c,h;void main(){l=position;c=iTone;h=iHit;vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);w=p.xyz;n=normalize(position);gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `uniform float time;varying vec3 n,w,l;varying vec4 c,h;
      float hex(vec2 p){p=abs(p);return max(dot(p,vec2(.5,.866)),p.x);}
      float cell(vec2 p){vec2 r=vec2(1.,1.732),q=mod(p,r)-r*.5,s=mod(p-r*.5,r)-r*.5;return hex(dot(q,q)<dot(s,s)?q:s);}
      void main(){float f=1.-abs(dot(normalize(cameraPosition-w),n)),k=cell(l.xz/(.35+l.y*.65)*9.);
      float e=smoothstep(.43,.5,k),band=smoothstep(.12,0.,abs(l.y-fract(time*.09)*1.3)),d=distance(l,h.xyz),hit=h.w*(smoothstep(.16,0.,abs(d-(1.-h.w)*.8))*1.3+smoothstep(.5,0.,d)*.9*(.4+e));
      float a=pow(f,3.)*.5+.018+e*(.035+.09*band)+smoothstep(.06,0.,l.y)*.35;gl_FragColor=vec4(c.rgb*(a*c.a+hit*(.6+e)),1.);
      #include <colorspace_fragment>
      }` }), DOMES); m.frustumCulled = false; m.renderOrder = 4; m.count = 0; return m;
}
const unitTime = { value: 0 }, wearTex = { value: null };

// Gun cradles by weapon. The Commander fires both of his weapons from the same arm.
const cradles = new Map(), KICK = { shell: 1, bolt: 0.45, msl: 0.25, beam: 0.15, arc: 0.15 }, turrets = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()], M3 = new THREE.Matrix4();
function cradle(def, i) {
  const key = def.id + i; if (!cradles.has(key)) { const parts = getModel(def.id).parts, by = n => parts.find(p => p.name === n), g = by('gun' + i), t = by('turret' + i); cradles.set(key, g ? { n: i, el: g.el, muz: g.muz } : t ? { n: i, el: 0, muz: [[0, 0.35, 0.4]] } : def.key === 'com' ? { ...cradle(def, 0) } : null); }
  return cradles.get(key);
}
// The elevation that sends a shot from here to a point `d` away and `dy` up. Matches fire() in the simulation.
const elevation = (wd, d, dy) => Math.max(-0.45, Math.min(1.25, wd.cruise ? 1.08 : Math.atan2(wd.k === 'shell' ? dy + 4 * Math.max(0.6, d * wd.arc) : wd.k === 'msl' ? dy + d * 0.25 : dy, d)));

class Batch { // all instances of one def
  constructor(scene, id, mat, distant) {
    this.model = getModel(id, distant); this.scene = scene; this.mat = mat; this.cap = 0; this.n = 0; this.meshes = []; this.grow(8);
  }
  grow(cap) {
    for (const m of this.meshes) { this.scene.remove(m); m.dispose(); m.geometry.dispose(); }
    this.cap = cap; this.team = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); this.data = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.team.setUsage(THREE.DynamicDrawUsage); this.data.setUsage(THREE.DynamicDrawUsage);
    this.meshes = this.model.parts.map(p => {
      const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'color', 'aAux']) g.setAttribute(k, p.geo.attributes[k].clone()); g.setAttribute('iTeam', this.team); g.setAttribute('iData', this.data);
      const m = new THREE.InstancedMesh(g, this.mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.count = 0; m.userData = p; this.scene.add(m); return m;
    });
  }
  flush() { for (const m of this.meshes) { m.count = this.n; m.visible = this.n > 0; if (this.n) { m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, this.n * 16); m.instanceMatrix.needsUpdate = true; } } if (this.n) { this.team.needsUpdate = true; this.data.needsUpdate = true; } }
}

const PMAX = 6000;
class Particles { // GPU-animated billboards in a ring buffer
  constructor(scene, additive) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = {}; for (const [k, n] of [['aP', 4], ['aV', 4], ['aC', 4], ['aS', 4]]) { this.a[k] = new THREE.InstancedBufferAttribute(new Float32Array(PMAX * n).fill(k === 'aP' ? -99 : 0), n); this.a[k].setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, this.a[k]); }
    g.instanceCount = 0; this.i = 0; this.pending = 0; this.until = 0; this.t = { value: 0 };
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { t: this.t },
      vertexShader: `attribute vec4 aP,aV,aC,aS;uniform float t;varying vec2 q;varying vec4 c;varying float k,sd;
      void main(){float a=t-aP.w;k=a/aV.w;if(k<0.||k>=1.){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec3 p=aP.xyz+aV.xyz*a*(1.-.45*k*aS.w)+vec3(0.,aS.z*a*a*.5,0.);float s=mix(aS.x,aS.y,sqrt(k));q=position.xy;c=aC;sd=fract(aP.w*7.13+aP.x);
        float r=sd*6.28+k*.7;vec2 o=mat2(cos(r),-sin(r),sin(r),cos(r))*position.xy*s;vec4 v=viewMatrix*vec4(p,1.);v.xy+=o;gl_Position=projectionMatrix*v;
        v.z=min(v.z+s,-1.);vec4 e=projectionMatrix*v;gl_Position.z=e.z/e.w*gl_Position.w;}`, // as deep as a ball of its size, or the ground slices big ones in half
      fragmentShader: `varying vec2 q;varying vec4 c;varying float k,sd;
      float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      void main(){float d=length(q);if(d>1.)discard;float z=n(q*2.4+sd*40.)*.6+n(q*5.+sd*90.)*.4;float a=${additive ? '(1.-d)*(1.-d)*(.5+z)*(1.-k)*1.9' : '(1.-smoothstep(.24,1.,d+(z-.38)*.52))*(1.-k)*smoothstep(0.,.12,k)'};
        gl_FragColor=vec4(${additive ? 'mix(c.rgb,c.rgb*vec3(1.,.35,.12),k*.85)*c.a*a,1.' : 'c.rgb*(.48+z+.32*q.y)+vec3(.062,.073,.089)*smoothstep(.25,.85,d)*(.65+.35*q.y),a*c.a'});
        #include <colorspace_fragment>
      }`
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 6 : 5; scene.add(this.mesh);
  }
  put(x, y, z, vx, vy, vz, life, s0, s1, col, alpha = 1, grav = 0, drag = 1, delay = 0) {
    const i = this.i;
    this.i = (i + 1) % PMAX;
    this.pending++;
    this.until = Math.max(this.until, this.t.value + delay + life);
    this.mesh.geometry.instanceCount = Math.max(this.mesh.geometry.instanceCount, i + 1);
    C.setHex(col); const { aP, aV, aC, aS } = this.a;
    aP.setXYZW(i, x, y, z, this.t.value + delay); aV.setXYZW(i, vx, vy, vz, life);
    aC.setXYZW(i, C.r, C.g, C.b, alpha); aS.setXYZW(i, s0, s1, grav, drag);
  }
  flush() {
    if (this.t.value > this.until) this.i = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = this.mesh.geometry.instanceCount > 0;
    if (!this.pending) return;
    const start = this.i - Math.min(this.pending, PMAX);
    for (const a of Object.values(this.a)) {
      a.clearUpdateRanges();
      if (start < 0) a.addUpdateRange((PMAX + start) * 4, -start * 4);
      if (this.i) a.addUpdateRange(Math.max(0, start) * 4, (this.i - Math.max(0, start)) * 4);
      a.needsUpdate = true;
    }
    this.pending = 0;
  }
}

const R = (a = 1, b = 0) => b + Math.random() * a, RS = a => (Math.random() * 2 - 1) * a;

// Things worth finding, built into the ground: a glowing crater on every steam vent and, where
// the whole floor is metal, a copper-ringed seam on each rich deposit.
function landmarks(map) {
  const g = new THREE.Group(), D = new THREE.Object3D(), put = (geo, mat, list, y, s = 1) => { const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((q, i) => { D.position.set(q.x + (q.dx || 0), heightAt(map, q.x, q.z) + y, q.z + (q.dz || 0)); D.rotation.set(0, q.a || 0, 0); D.scale.setScalar(s * (q.s || 1)); D.updateMatrix(); m.setMatrixAt(i, D.matrix); }); m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); };
  const mat = (color, o) => patchFog(new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.2, ...o }), null, 'mark'), vents = map.geos;
  if (vents.length) {
    const rim = new THREE.LatheGeometry([[2.1, -0.2], [1.75, 0.16], [1.3, 0.42], [1.0, 0.4], [0.8, 0.05]].map(p => new THREE.Vector2(...p)), 11);
    put(rim, mat(0x2a2624, { flatShading: true, side: THREE.DoubleSide }), vents, 0); put(new THREE.CircleGeometry(0.95, 20).rotateX(-Math.PI / 2), mat(0x301005, { emissive: 0xff5a14, emissiveIntensity: 2.4 }), vents, 0.14);
  }
  if (map.allMetal) {
    const cu = mat(0xb8652a, { metalness: 0.85, roughness: 0.35, emissive: 0x7a3208, emissiveIntensity: 0.5 }), bits = []; map.spots.forEach((s, i) => { for (let k = 0; k < 5; k++) { const a = i * 1.7 + k * 1.257, r = 0.35 + (k % 3) * 0.3; bits.push({ x: s.x, z: s.z, dx: Math.sin(a) * r, dz: Math.cos(a) * r, a: a * 3, s: 0.6 + (k % 3) * 0.25 }); } });
    put(new THREE.RingGeometry(1.75, 2.05, 6).rotateX(-Math.PI / 2), cu, map.spots, 0.05); put(new THREE.CircleGeometry(1.7, 6).rotateX(-Math.PI / 2), mat(0x15100d, { roughness: 0.95 }), map.spots, 0.04); put(new THREE.OctahedronGeometry(0.36, 0), cu, bits, 0.12);
  }
  return g;
}
// What each quality level spends. `px` caps the pixels drawn, `ratio` how far past CSS size they go,
// `shadow` is how many frames share one shadow map, and `rate` the frames a second to aim for.
const QUALITY = {
  high: { ratio: 1.25, px: 3200000, samples: 4, shadow: 2, map: 2048, rate: 60 },
  balanced: { ratio: 1, px: 2000000, samples: 4, shadow: 3, map: 1536, rate: 60 },
  saver: { ratio: 0.85, px: 1300000, samples: 2, shadow: 2, map: 1024, rate: 30 },
};
export const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas; const r = this.r = new THREE.WebGLRenderer({ canvas, powerPreference: 'low-power' });
    this.want = localStorage.taQuality || (localStorage.taSaver === '1' ? 'saver' : 'auto'); this.unplugged = false; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12;
    this.fancy = localStorage.taGfx !== '0';
    this.cam = new THREE.PerspectiveCamera(32, 1, 1, 900); this.focus = new THREE.Vector3(50, 0, 50); this.dist = 62; this.distT = 62; this.shake = 0; this.tilt = 0.82; this.yaw = 0;
    this.ray = new THREE.Raycaster(); this.time = 0; this.sound = null;
    // Phones drop the graphics context when the page is put away. Rebuild the scene when it returns.
    canvas.addEventListener('webglcontextrestored', () => { if (this.world) { const { focus, dist, distT } = this; this.load(this.world, this.me); Object.assign(this, { focus, dist, distT }); this.invalidate?.(); } });
    // Browsers that report the battery let Auto step down when the charger is out.
    navigator.getBattery?.().then(b => { const f = () => { this.unplugged = !b.charging; if (this.want === 'auto') this.resize(); }; b.addEventListener('chargingchange', f); f(); }, () => {});
  }
  get level() { return QUALITY[this.want] ? this.want : TOUCH || this.unplugged ? 'balanced' : 'high'; }
  get q() { return QUALITY[this.level]; }
  setQuality(k) { this.want = k; localStorage.taQuality = k; this.resize(); }
  load(world, me) {
    this.unload(); this.world = world; this.me = me; const map = world.map, S = this.scene = new THREE.Scene();
    fogU.mapSize.value = map.W; const fw = world.fw; this.fogData = new Uint8Array(fw * fw * 4); this.fogCur = new Float32Array(fw * fw * 2);
    const ft = this.fogTex = new THREE.DataTexture(this.fogData, fw, fw); ft.magFilter = ft.minFilter = THREE.LinearFilter; fogU.fogTex.value = ft; fogU.reveal.value = 0;
    this.terrain = buildTerrain(this.r, map, this.invalidate); S.add(this.terrain.group); const T = this.terrain.theme; S.background = new THREE.Color(T.bg);
    S.add(new THREE.HemisphereLight(T.sky, T.gnd, 0.47)); this.makeSky(T); assets.sky(map.theme).then(h => { if (!h || this.scene !== S) return; h.mapping = THREE.EquirectangularReflectionMapping; const p = new THREE.PMREMGenerator(this.r), e = p.fromEquirectangular(h); p.dispose(); if (this.env) this.env.dispose(); this.env = e; S.environment = e.texture; S.environmentIntensity = { ice: 0.55, lava: 0.8, metal: 0.75, desert: 0.7 }[map.theme] || 0.65; this.invalidate(); }); fogU.cloud.value = { metal: 0.22, lava: 0.3, ice: 0.3 }[map.theme] ?? 0.42;
    const sun = this.sun = new THREE.DirectionalLight(T.sun, { ice: 2.6, lava: 3.2, metal: 3.4 }[map.theme] || 4.2); sun.castShadow = true; sun.shadow.mapSize.setScalar(this.q.map); sun.shadow.autoUpdate = false; this.shadowAge = 2; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05; sun.shadow.radius = 1.25; S.add(sun, sun.target);
    this.flash = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffaa55, 0, 40, 1.6); l.userData.life = 0; S.add(l); return l; });
    assets.armour().then(t => { if (t) wearTex.value = t; this.invalidate(); }); this.unitMat = unitMaterial(); this.batches = new Map(); this.wrecks = new Map();
    this.fire = new Particles(S, true); this.smoke = new Particles(S, false);
    this.dome = domeMesh(); S.add(this.dome);
    this.beams = []; const bg = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    this.beamMesh = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), 1500); this.beamMesh.frustumCulled = false; this.beamMesh.setColorAt(0, C.setHex(0)); this.beamMesh.renderOrder = 7; S.add(this.beamMesh);
    const mg = new THREE.CylinderGeometry(0.06, 0.13, 0.75, 6).rotateX(Math.PI / 2); this.mslMesh = new THREE.InstancedMesh(mg, new THREE.MeshLambertMaterial({ color: 0xe8e4d8, emissive: 0x443322 }), 500); this.mslMesh.frustumCulled = false; S.add(this.mslMesh);
    this.shellMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ toneMapped: false }), 800); this.shellMesh.frustumCulled = false; this.shellMesh.setColorAt(0, C.setHex(0)); S.add(this.shellMesh);
    // Scorch marks.
    this.scN = 0; this.scorch = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), patchFog(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, map: scorchTex() })), 400); this.scorch.frustumCulled = false; this.scorch.count = 0; S.add(this.scorch);
    this.scenery = null; this.gone = []; assets.props().then(P => { if (!P || this.scene !== S) return; this.scenery = buildScenery(S, world, P); for (const id of this.gone) this.scenery.drop(id); this.invalidate(); }); this.geoVents = map.geos; S.add(landmarks(map));
    this.chunks = []; const cg = new THREE.BoxGeometry(0.3, 0.12, 0.22); this.chunkMesh = new THREE.InstancedMesh(cg, new THREE.MeshLambertMaterial({ color: 0x4a4744 }), 600); this.chunkMesh.count = 0; this.chunkMesh.frustumCulled = false; this.chunkMesh.castShadow = true; S.add(this.chunkMesh);
    this.coverKey = ''; this.view = new Map(); this.paths = new Map(); this.visible = []; this.ghosts = [];
    // Soft contact shadows under everything that touches the ground.
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: blobTex(), color: 0x000000, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -1.5 }), 2000); this.blob.frustumCulled = false; this.blob.count = 0; S.add(this.blob);
    if (!this.post) this.post = new Post(this.r, this.cam); this.post.theme(map.theme); this.resize();
  }
  // A tiny painted sky, used only for reflections on metal.
  makeSky(T) {
    const s = new THREE.Scene(), top = new THREE.Color(T.sky), g = new THREE.Color(T.gnd); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { a: { value: top }, b: { value: g }, c: { value: new THREE.Color(T.sun) } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 d;uniform vec3 a,b,c;void main(){vec3 n=normalize(d);vec3 k=n.y>0.?mix(c*.95,a*.6,pow(n.y,.55)):b*.35;k+=c*9.*pow(max(dot(n,normalize(vec3(.47,.82,.33))),0.),60.);k*=n.y>0.?.85+.3*sin(n.x*7.+n.z*5.)*(1.-n.y):1.;gl_FragColor=vec4(k,1.);}' })));
    const p = new THREE.PMREMGenerator(this.r); if (this.env) this.env.dispose(); this.env = p.fromScene(s, 0.02); this.scene.environment = this.env.texture; this.scene.environmentIntensity = 0.75; p.dispose();
  }
  unload() {
    if (!this.scene) return;
    this.terrain.dispose(); this.sun.shadow.dispose(); this.fogTex.dispose();
    this.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
    this.scene = this.world = null;
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    // The DOM and tactical overlay stay sharp at the display resolution.
    const q = this.q; this.maxPR = Math.min(devicePixelRatio * (q.ratio < 1 ? q.ratio : 1), q.ratio, Math.sqrt(q.px / (w * h)));
    if (this.post) this.post.samples(q.samples);
    if (this.sun && this.sun.shadow.mapSize.x !== q.map) { this.sun.shadow.mapSize.setScalar(q.map); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; this.shadowAge = 99; }
    this.pace = { t: 0, n: 0, wait: 2, tries: 0 };
    this.setResolution(this.maxPR);
  }
  setResolution(pr) {
    const w = innerWidth, h = innerHeight;
    this.r.setPixelRatio(pr); this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.w = w; this.h = h; if (this.post) this.post.resize(w, h, pr);
  }

  dropFeature(id) { if (this.scenery) this.scenery.drop(id); else this.gone.push(id); }

  // Compare against the current cap. Intentional idle time is not GPU pressure.
  adapt(dt, fps) {
    const p = this.pace;
    if (p.fps !== fps) { p.t = p.n = 0; p.fps = fps; }
    if ((p.wait -= dt) > 0) return;
    p.n++; p.t += dt;
    if (p.t < 1) return;
    const load = p.t * fps / p.n, pr = this.r.getPixelRatio();
    p.t = p.n = 0;
    if (load > 1.25 && pr > 0.65) {
      this.setResolution(Math.max(0.65, pr * (load > 1.8 ? 0.7 : 0.85)));
      p.wait = 1;
      p.hold = 25 * 2 ** Math.min(4, p.tries++);
    } else if (load < 1.08 && pr < this.maxPR && --p.hold < 0) {
      this.setResolution(Math.min(this.maxPR, pr * 1.18));
      p.wait = 1; p.hold = 4;
    }
  }

  // ---- camera ------------------------------------------------------------
  // The bottom panels hide part of the canvas, so aim the camera at the middle of what is left.
  updateCamera(dt) {
    this.dist += (this.distT - this.dist) * Math.min(1, dt * 12); const S = this.world.W, f = this.focus; f.x = Math.max(0, Math.min(S, f.x)); f.z = Math.max(0, Math.min(S, f.z));
    const gy = Math.max(this.world.map.water, heightAt(this.world.map, f.x, f.z)); f.y += (gy * 0.6 - f.y) * Math.min(1, dt * 4);
    const t = this.tilt + Math.min(0.32, Math.max(0, (this.dist - 30) / 260)), sh = this.shake; this.shake *= Math.exp(-dt * 5);
    this.cam.position.set(f.x + RS(sh), f.y + Math.sin(t) * this.dist + RS(sh), f.z + Math.cos(t) * this.dist); this.cam.lookAt(f.x, f.y, f.z); this.cam.near = Math.max(1, this.dist * 0.2); this.cam.far = this.dist * 3 + 150; const off = this.inset || 0; if (off) this.cam.setViewOffset(this.w, this.h, 0, off / 2, this.w, this.h); else this.cam.clearViewOffset(); this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
    frustum.setFromProjectionMatrix(M.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    // Shadow coordinates and the cached texture must advance together.
    // Sharing one between a few frames keeps them under moving units at a fraction of the cost.
    if (++this.shadowAge < this.q.shadow && this.sun.target.position.distanceTo(f) < this.dist * 0.22) return;
    this.shadowAge = 0;
    this.sun.shadow.needsUpdate = true;
    const r = Math.min(170, this.dist * Math.max(0.72, this.cam.aspect * 0.4) + 6), sc = this.sun.shadow.camera; sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.near = 1; sc.far = 320;
    const q = r / 256; const sx = Math.round(f.x / q) * q, sz = Math.round((f.z - this.dist * 0.08) / q) * q; this.sun.target.position.set(sx, f.y, sz); this.sun.position.set(sx + SUN.x * 130, f.y + SUN.y * 130, sz + SUN.z * 130); sc.updateProjectionMatrix();
  }
  project(x, y, z) { V.set(x, y, z).project(this.cam); return [(V.x + 1) / 2 * this.w, (1 - V.y) / 2 * this.h, V.z]; }
  // Screen to ground by marching the heightfield.
  pick(sx, sy) {
    this.ray.setFromCamera({ x: sx / this.w * 2 - 1, y: 1 - sy / this.h * 2 }, this.cam); const o = this.ray.ray.origin, d = this.ray.ray.direction, m = this.world.map; if (d.y >= -0.01) return null;
    let t = Math.max(0, (o.y - 32) / -d.y), prev = t; const top = m.water;
    for (let i = 0; i < 700; i++) { const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, g = Math.max(top, heightAt(m, x, z)); if (y <= g) { for (let k = 0; k < 8; k++) { const mid = (prev + t) / 2, yy = o.y + d.y * mid; if (yy <= Math.max(top, heightAt(m, o.x + d.x * mid, o.z + d.z * mid))) t = mid; else prev = mid; } return { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t }; } prev = t; t += Math.max(0.35, (y - g) * 0.35); }
    return null;
  }

  // ---- events from the simulation -----------------------------------------
  canSee(x, z) { return fogU.reveal.value > 0 || this.world.los[this.world.players[this.me].team][this.world.fk(x, z)] === 1; }
  // Where a unit's shot really leaves, taken from the barrel as last drawn. Null if it was not on screen.
  muzzle(e, wd) {
    const u = this.world.byId.get(e.id), v = this.view.get(e.id), c = u && cradle(u.def, e.i), m = c && v && v.gt === this.time && v.g[c.n]; if (!m) return null;
    const all = e.k === 'shell' || e.k === 'beam', i = v['n' + c.n] = ((v['n' + c.n] ?? -1) + 1) % c.muz.length, pts = (all ? c.muz : [c.muz[i]]).map(q => V.set(...q).applyMatrix4(m).toArray()), dir = V.set(0, Math.sin(c.el), Math.cos(c.el)).transformDirection(m).toArray();
    v['r' + c.n] = Math.max(v['r' + c.n] || 0, KICK[e.k] || 0);
    if (e.k === 'shell' && u.def.mobile && !u.def.air) { v.kick = Math.min(0.13, 0.035 * (wd.scale || 1) ** 1.5 * (u.def.cls === 8 ? 0.5 : 1)); v.kt = 0; v.kx = -dir[2]; v.kz = dir[0]; }
    return { pts, dir };
  }
  // Flame thrown forward out of the barrel, then smoke. Big guns also light the ground and kick up dust.
  blaze(p, d, s, col, smoke) {
    const f = this.fire, g = this.smoke; for (let i = 0; i < 4; i++) { const q = s * 0.42 * i; f.put(p[0] + d[0] * q, p[1] + d[1] * q, p[2] + d[2] * q, d[0] * s * 4, d[1] * s * 4, d[2] * s * 4, 0.07 + i * 0.012, s * (0.62 - i * 0.1), s * (0.8 - i * 0.14), col, 2); }
    if (!smoke) return;
    for (let i = 0; i < 2 + s * 2; i++) { const k = R(2.4, 0.6) * s; g.put(p[0] + d[0] * s * 0.3, p[1] + d[1] * s * 0.3, p[2] + d[2] * s * 0.3, d[0] * k + RS(0.5), d[1] * k + 0.4, d[2] * k + RS(0.5), R(0.6, 0.6), s * 0.22, s * 0.95, 0xb4aea2, 0.36, 0, 1.6); }
    for (let i = 0; i < s * 4; i++) f.put(p[0], p[1], p[2], d[0] * R(9, 5) + RS(2), d[1] * R(9, 5) + RS(2), d[2] * R(9, 5) + RS(2), R(0.16, 0.12), 0.09, 0.02, 0xffe0a0, 1.6, -9);
    if (s < 1.2) return; this.light(p[0], p[1] - 1, p[2], 26 * s); const y = Math.max(this.world.map.water, heightAt(this.world.map, p[0], p[2])); if (p[1] - y < 5) for (let i = 0; i < 14; i++) { const a = i * 0.449; g.put(p[0], y + 0.15, p[2], Math.cos(a) * s * 2.4, 0.2, Math.sin(a) * s * 2.4, 0.8, 0.2 * s, 0.8 * s, 0xa09078, 0.26, 0, 1.6); }
  }
  event(e) {
    const w = this.world, snd = this.sound;
    switch (e.t) {
      case 'fire': {
        if (!this.canSee(e.x, e.z) && !this.canSee(e.tx, e.tz)) return; const wd = W_BY_ID[e.w], mz = this.muzzle(e, wd), at = mz ? mz.pts : [[e.x, e.y, e.z]], d = Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z) || 1, dir = mz ? mz.dir : [(e.tx - e.x) / d, (e.ty - e.y) / d, (e.tz - e.z) / d];
        // The simulation starts every shot at one spot on the unit. Remember how far off the barrel is.
        if (mz && e.k !== 'beam' && e.k !== 'arc') { const off = at.map(p => [p[0] - e.x, p[1] - e.y, p[2] - e.z]), far = Math.hypot(e.tx - e.x, e.tz - e.z); this.paths.set(e.s, { x: e.x, z: e.z, off, L: Math.max(0.5, Math.min(far * 0.8, Math.max(8, 4 * Math.hypot(...off[0])))) }); }
        if (e.k === 'beam') {
          for (const [X, Y, Z] of at) this.beams.push({ x: X, y: Y, z: Z, tx: e.tx, ty: e.ty, tz: e.tz, w: at.length > 1 ? wd.w * 0.75 : wd.w, col: wd.col, t: 0, life: wd.w > 0.3 ? 0.4 : 0.16 }); this.fire.put(e.tx, e.ty, e.tz, 0, 0.5, 0, 0.25, 0.2 + wd.w * 2, 0.7 + wd.w * 5, wd.col, 1.2);
          for (let i = 0; i < 2 + wd.w * 12; i++) this.fire.put(e.tx, e.ty, e.tz, RS(4), R(4, 1), RS(4), 0.35, 0.12, 0.02, 0xffd9a0, 1.5, -14); for (const p of at) this.fire.put(p[0], p[1], p[2], 0, 0, 0, 0.1, 0.3 + wd.w * 2, 0.4, wd.col, 1);
        } else if (e.k === 'arc') { const [ox, oy, oz] = at[0]; let px = ox, py = oy, pz = oz; for (let i = 1; i <= 8; i++) { const t = i / 8, j = i < 8 ? 0.7 : 0, x = ox + (e.tx - ox) * t + RS(j), y = oy + (e.ty - oy) * t + RS(j), z = oz + (e.tz - oz) * t + RS(j); this.beams.push({ x: px, y: py, z: pz, tx: x, ty: y, tz: z, w: 0.11, col: 0xa8dcff, t: 0, life: 0.22 }); px = x; py = y; pz = z; } this.fire.put(e.tx, e.ty, e.tz, 0, 0, 0, 0.3, 0.6, 1.6, 0x88ccff, 1.4); }
        else if (e.k === 'disrupt') { this.fire.put(...at[0], 0, 0, 0, 0.3, 1, 2, 0xffcc55, 2); this.shake = Math.max(this.shake, 0.12); }
        else if (e.k === 'nuke') { for (let i = 0; i < 40; i++) this.smoke.put(e.x + RS(1.5), e.y, e.z + RS(1.5), RS(3), R(2), RS(3), R(3, 2), 0.8, 3, 0xcfcac0, 0.6); }
        else if (e.k === 'torp') { for (let i = 0; i < 8; i++) this.smoke.put(e.x + RS(0.3), w.map.water + 0.1, e.z + RS(0.3), RS(1.2), R(1.6, 0.6), RS(1.2), 0.7, 0.15, 0.6, 0xe4f4fa, 0.6, -5); }
        else if (e.k !== 'bomb' && e.k !== 'flame') { const s = (wd.scale || 1) * (e.k === 'shell' ? 0.85 : 0.42); for (const p of at) this.blaze(p, dir, at.length > 1 ? s * 0.8 : s, 0xffd080, e.k !== 'bolt'); }
        if (snd) snd.weapon(e.k, wd, e.x, e.z); break;
      }
      case 'hit': {
        if (!this.canSee(e.x, e.z)) return; const wd = W_BY_ID[e.w], a = wd.aoe || 0.4;
        if (e.k === 'bolt') { this.fire.put(e.x, e.y, e.z, 0, 0, 0, 0.14, 0.2, 0.45, 0xffd080, 1.2); if (Math.random() < 0.3) this.fire.put(e.x, e.y, e.z, RS(3), R(3), RS(3), 0.3, 0.1, 0.02, 0xffe0a0, 1.5, -12); }
        else if (e.k === 'flame') this.fire.put(e.x, e.y, e.z, 0, 1.5, 0, 0.35, 0.4, 0.9, 0xff8822, 0.8);
        else if (e.k === 'nuke') this.nuke(e.x, e.y, e.z); else if (e.water) { for (let i = 0; i < 8 + a * 3; i++) this.smoke.put(e.x + RS(a * 0.3), e.y, e.z + RS(a * 0.3), RS(1.5), R(6, 3), RS(1.5), 0.9, 0.25, 0.8 + a * 0.15, 0xdff2fa, 0.8, -13); }
        else this.boom(e.x, e.y, e.z, a * 0.42, false);
        if (snd) snd.boom(e.k === 'nuke' ? 6 : a * 0.4, e.x, e.z); break;
      }
      case 'jump': if (!this.canSee(e.x, e.z)) return; for (let i = 0; i < 12; i++) { const a = i * 0.5236; this.smoke.put(e.x, e.y + 0.15, e.z, Math.cos(a) * 2.6, 0.3, Math.sin(a) * 2.6, 0.8, 0.2, 0.9, 0xa89c88, 0.4, 0, 1.6); } if (snd) snd.jump(e.x, e.z); break;
      case 'soak': { const v = this.view.get(e.id), u = w.byId.get(e.id); if (!v || !u || !this.canSee(e.x, e.z)) return; const r = u.def.shield.r; v.hit = [(e.x - u.x) / r, (e.y - u.y) / r, (e.z - u.z) / r]; v.hitT = 1; this.fire.put(e.x, e.y, e.z, 0, 0, 0, 0.22, 0.4, 0.9 + Math.min(2, e.d * 0.004), 0x9fe4ff, 1.6); if (snd) snd.soak(e.d, e.x, e.z); break; }
      case 'shdown': { const u = w.byId.get(e.id); if (!u || !this.canSee(e.x, e.z)) return; const r = u.def.shield.r; for (let i = 0; i < 90; i++) { const a = R(6.283), q = R(1.5), c = Math.cos(q); this.fire.put(e.x + Math.cos(a) * c * r, e.y + Math.sin(q) * r, e.z + Math.sin(a) * c * r, RS(1.5), R(1, -2), RS(1.5), R(0.7, 0.4), 0.5, 0.1, 0x8fdcff, 1.5, -5); } this.light(e.x, e.y + 5, e.z, 160); if (snd) snd.soak(2000, e.x, e.z); break; }
      case 'die': {
        const d = DEFS[e.def]; if (e.how === 'cargo') { this.view.delete(e.id); return; } this.view.delete(e.id); if (!this.canSee(e.x, e.z) && e.owner !== this.me) return; if (e.how === 'cancel') { for (let i = 0; i < 14; i++) this.fire.put(e.x + RS(d.r), e.y + R(d.h), e.z + RS(d.r), 0, 1, 0, 0.6, 0.25, 0.05, 0x55ff77, 0.9); return; }
        const s = (d.trap ? 1.2 : d.boom ? d.boom.big : 0) + d.r * (d.building ? 0.75 : 0.95); this.boom(e.x, e.y + d.h * 0.4, e.z, s, true, e); if (d.key === 'com') this.nuke(e.x, e.y, e.z, 0.6); if (snd) snd.boom(1 + s, e.x, e.z); break;
      }
      case 'fgone': this.dropFeature(e.id); if (e.how === 'burn' && this.canSee(e.x, e.z)) for (let i = 0; i < 6; i++) { this.fire.put(e.x + RS(0.5), e.y + R(1.5), e.z + RS(0.5), 0, 1.4, 0, R(0.8, 0.4), 0.5, 0.9, 0xff8a30, 0.9, 0, 1, R(0.4)); this.smoke.put(e.x, e.y + 1, e.z, RS(0.5), 1.4, RS(0.5), 2.2, 0.4, 1.4, 0x3a3634, 0.5, 0, 1, R(0.8)); } break;
      case 'intercept': this.beams.push({ x: e.fx, y: e.fy + 2, z: e.fz, tx: e.x, ty: e.y, tz: e.z, w: 0.25, col: 0xaaffcc, t: 0, life: 0.7 }); this.boom(e.x, e.y, e.z, 4, false); if (snd) snd.boom(4, e.x, e.z); break;
    }
  }
  light(x, y, z, p) { const l = this.flash.reduce((a, b) => (a.userData.life < b.userData.life ? a : b)); l.position.set(x, y + 1.5, z); l.userData.life = 0.4; l.userData.p = p; }
  boom(x, y, z, s, death, e) {
    const f = this.fire, m = this.smoke, n = Math.min(26, 5 + s * 5);
    f.put(x, y, z, 0, 0, 0, 0.16, s * 1.1, s * 1.65, 0xffe7a5, 3.6); if (s > 1.2) for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; m.put(x, y - 0.2, z, Math.cos(a) * s * 3.4, 0.25, Math.sin(a) * s * 3.4, 0.7 + s * 0.12, s * 0.2, s * 0.75, 0x9a8c78, 0.34, 0, 1.7); }
    for (let i = 0; i < n; i++) { f.put(x + RS(s * 0.4), y + R(s * 0.4), z + RS(s * 0.4), RS(s * 1.8), R(s * 1.8), RS(s * 1.8), R(0.45, 0.3), s * 0.35, s * 0.85, 0xffa040, 1.1, 0, 1.5, R(0.08)); }
    for (let i = 0; i < n * 0.6; i++) m.put(x + RS(s * 0.5), y + R(s * 0.5), z + RS(s * 0.5), RS(s * 0.7), R(s * 1.1, 0.5), RS(s * 0.7), R(1.5, 0.9), s * 0.4, s * 1.3, 0x38332f, 0.5, 0, 1, 0.1 + R(0.15));
    for (let i = 0; i < n; i++) f.put(x, y, z, RS(s * 5 + 2), R(s * 4 + 3, 1), RS(s * 5 + 2), R(0.6, 0.35), 0.11 + s * 0.04, 0.02, 0xffd890, 1.8, -14, 0.5);
    if (s > 0.9) { this.light(x, y, z, 60 * s); this.mark(x, z, s * 1.5); } if (s > 2) this.shake = Math.max(this.shake, Math.min(0.8, s * 0.1) * Math.min(1, 70 / this.dist));
    if (death && this.chunks.length < 560) { const k = Math.min(16, 4 + s * 4); for (let i = 0; i < k; i++) this.chunks.push({ x, y, z, vx: RS(4 + s) + (e ? e.vx : 0) * 0.5, vy: R(6 + s * 2, 3), vz: RS(4 + s) + (e ? e.vz : 0) * 0.5, r: R(6), rv: RS(12), s: R(0.8, 0.5) * (0.6 + s * 0.35), t: R(1.5, 1.8) }); }
  }
  nuke(x, y, z, s = 1.6) {
    const f = this.fire, m = this.smoke; this.shake = 2.2 * s; this.light(x, y + 6, z, 1500 * s); this.mark(x, z, 11 * s); f.put(x, y + 2, z, 0, 0, 0, 0.5, 14 * s, 22 * s, 0xffffff, 3);
    for (let i = 0; i < 90; i++) { const a = R(6.283), q = 11 * s * (0.8 + R(0.4)); f.put(x, y + 0.8, z, Math.cos(a) * q, R(1), Math.sin(a) * q, R(0.7, 0.8), 2 * s, 3.6 * s, 0xffa850, 0.8); m.put(x, y + 0.8, z, Math.cos(a) * q, R(1), Math.sin(a) * q, R(2, 2), 1.5 * s, 4.5 * s, 0x8a7a68, 0.5, 0, 1, 0.2); }
    for (let i = 0; i < 80; i++) { const up = R(14, 4) * s; f.put(x + RS(1.5), y, z + RS(1.5), RS(1.6), up, RS(1.6), R(1.6, 1), 2 * s, 4 * s, 0xff9038, 0.9, 0, 1.2, R(0.6)); m.put(x + RS(1), y, z + RS(1), RS(1.6 + (up > 13 ? 4 : 0)), up, RS(1.6 + (up > 13 ? 4 : 0)), R(3, 3), 2 * s, 5 * s, 0x5a4c42, 0.6, 0, 1.2, R(0.9)); }
  }
  mark(x, z, s) {
    const m = this.world.map, y = heightAt(m, x, z); if (y < m.water) return; const i = this.scN++ % 400, e = 1, n = V.set(heightAt(m, x - e, z) - heightAt(m, x + e, z), 2 * e, heightAt(m, x, z - e) - heightAt(m, x, z + e)).normalize();
    Q.setFromUnitVectors(UP, n).multiply(Q2.setFromAxisAngle(UP, R(6))); M.compose(V2.set(x, y + 0.12, z), Q, new THREE.Vector3(s, 1, s)); this.scorch.setMatrixAt(i, M); this.scorch.count = Math.min(400, this.scN); this.scorch.instanceMatrix.needsUpdate = true;
  }

  // ---- per-frame -----------------------------------------------------------
  updateFog(dt) {
    const w = this.world, t = w.players[this.me].team, L = w.los[t], S = w.seen[t], d = this.fogData, c = this.fogCur, k = Math.min(1, dt * 7); if (fogU.reveal.value) return; let moved = false;
    // The texture is only sent again while some cell is still fading in or out.
    for (let i = 0; i < L.length; i++) { const p = L[i] - c[i * 2], q = S[i] - c[i * 2 + 1]; if (p) { c[i * 2] = Math.abs(p) < 0.004 ? L[i] : c[i * 2] + p * k; d[i * 4] = c[i * 2] * 255; moved = true; } if (q) { c[i * 2 + 1] = Math.abs(q) < 0.004 ? S[i] : c[i * 2 + 1] + q * k; d[i * 4 + 1] = c[i * 2 + 1] * 255; moved = true; } }
    if (moved) this.fogTex.needsUpdate = true;
  }
  // Shade the ground a radar covers, or would. `key` says which, so it is only worked out when that changes.
  showCover(key, cells) {
    if (key === this.coverKey) return; this.coverKey = key; const d = this.fogData; for (let i = 2; i < d.length; i += 4) d[i] = 0;
    if (key) for (const k of cells()) d[k * 4 + 2] = 255; this.fogTex.needsUpdate = true;
  }
  batch(map, id) {
    const distant = this.dist > 56, key = distant ? id + ':far' : id;
    let b = map.get(key);
    if (!b) map.set(key, b = new Batch(this.scene, id, this.unitMat, distant));
    return b;
  }
  // Cull individual instances before posing them. Allow for barrels, shadows
  // and radar markers projected on the ground beneath aircraft.
  inView(d, x, y, z) {
    bounds.center.set(x, y, z);
    bounds.radius = Math.max(4, d.r * 2.5, d.h * 1.6);
    return frustum.intersectsSphere(bounds);
  }
  addUnit(b, col, prog, wreck, y, top) { if (b.n >= b.cap) { const old = b.meshes.map(m => m.instanceMatrix.array.slice()), t = b.team.array.slice(), d = b.data.array.slice(); b.grow(b.cap * 2); b.meshes.forEach((m, i) => m.instanceMatrix.array.set(old[i])); b.team.array.set(t); b.data.array.set(d); } const i = b.n++; C.setHex(col); b.team.setXYZ(i, C.r, C.g, C.b); b.data.setXYZW(i, prog, wreck, y, top); return i; }
  frame(dt, alpha, simSpeed = 1, fps = 30) {
    if (simSpeed) this.adapt(dt, fps);
    const w = this.world, T = this.time += dt; unitTime.value = fogU.wt.value = T; this.fire.t.value = this.smoke.t.value = T; this.updateCamera(dt); this.updateFog(dt); if (this.scenery) this.scenery.lod(this.dist); if (this.terrain.water) this.terrain.water.material.uniforms.t.value = T;
    const team = w.players[this.me].team, map = w.map, rev = fogU.reveal.value > 0; for (const b of this.batches.values()) b.n = 0; for (const b of this.wrecks.values()) b.n = 0;
    this.visible.length = 0; let nBlob = 0, nDome = 0; const blob = (x, y, z, rx, h, a) => { if (nBlob >= 2000) return; const e = 0.7, n = V.set(heightAt(map, x - e, z) - heightAt(map, x + e, z), 2 * e, heightAt(map, x, z - e) - heightAt(map, x, z + e)).normalize(); Q.setFromUnitVectors(UP, n).multiply(Q2.setFromAxisAngle(UP, h)); M.compose(V2.set(x, y + 0.07, z), Q, scale.set(rx, 1, rx * a)); this.blob.setMatrixAt(nBlob++, M); };
    for (const u of w.units) {
      const car = u.in ? w.byId.get(u.in) : null, vis = rev ? 2 : w.vis(team, car || u); if (!vis || car && vis === 1) continue;
      let x = u.px + (u.x - u.px) * alpha, z = u.pz + (u.z - u.pz) * alpha; const y = u.py + (u.y - u.py) * alpha; let v = this.view.get(u.id); if (!v) this.view.set(u.id, v = { phase: 0, bank: 0, rec: 0, nx: 0, nz: 0, spin: Math.random() * 6 });
      if (car) { const [ox, oz] = this.berths(car).get(u.id), h = lerpA(car.ph, car.h, alpha); x += Math.cos(h) * ox + Math.sin(h) * oz; z += Math.cos(h) * oz - Math.sin(h) * ox; } // slung in the gantry
      v.x = x; v.y = y; v.z = z; v.vis = vis; if (u.def.shield && vis === 2 && nDome < DOMES) { if (u.up || v.hitT > 0) this.putDome(nDome++, u, v, x, y, z, dt); } if (vis === 2 && !this.inView(u.def, x, y, z)) continue; if (!car) this.visible.push(u); if (vis === 1) continue;
      const d = u.def, b = this.batch(this.batches, d.id), h = lerpA(u.ph, u.h, alpha), i = this.addUnit(b, this.colorOf(u.owner), u.prog, 0, y - 0.3, b.model.top + 0.4), sp = Math.sqrt((u.x - u.px) ** 2 + (u.z - u.pz) ** 2) * (u.jmp || u.in ? 0 : 20);
      if (u.cloaked) b.data.array[i * 4] = 0.35;
      if (!d.air && !u.in && d.cls !== 8 && !d.water && y > map.water - 0.2 && this.dist < 150) blob(x, d.building ? heightAt(map, x, z) : y, z, d.r * (d.building ? 1.38 : 1.45), h, 1);
      // Body pose.
      let yy = y; E.set(0, h, 0, 'YXZ');
      if (d.air) { v.bank += ((u.bankT || 0) * (u.flying ? 1 : 0) - v.bank) * Math.min(1, dt * 5); E.z = v.bank; E.x = u.flying && !d.hover ? -0.03 : 0; if (d.hover && u.flying) yy += Math.sin(T * 2 + u.id) * 0.12; yy += 0.15; } else if (d.cls === 8) { E.x = Math.sin(T * 1.1 + u.id) * 0.02; E.z = Math.sin(T * 0.9 + u.id * 2) * 0.03; yy += Math.sin(T * 1.3 + u.id) * 0.06; }
      Q.setFromEuler(E);
      if (d.cls === 2) { const e = 0.8, nx = heightAt(map, x - e, z) - heightAt(map, x + e, z), nz = heightAt(map, x, z - e) - heightAt(map, x, z + e), k = Math.min(1, dt * 8); v.nx += (nx - v.nx) * k; v.nz += (nz - v.nz) * k; Q2.setFromUnitVectors(UP, V.set(v.nx, 2 * e, v.nz).normalize()); Q.premultiply(Q2); }
      if (v.kick) { v.kt += dt * simSpeed; const a = v.kick * Math.exp(-6 * v.kt) * Math.cos(9 * v.kt); if (v.kt > 1) v.kick = 0; Q.premultiply(Q2.setFromAxisAngle(V.set(v.kx, 0, v.kz).normalize(), a)); }
      M.compose(V.set(x, yy, z), Q, ONE); const walking = d.mobile && !d.air && sp > 0.15; if (walking) v.phase += dt * simSpeed * Math.min(16, 3 + sp * 2.4 / Math.max(0.6, d.r));
      const bob = walking && b.meshes.some(m => m.userData.name === 'legL') ? Math.abs(Math.sin(v.phase)) * 0.06 * d.r : 0;
      for (const m of b.meshes) {
        const p = m.userData, n = p.name; if (n === 'body') { if (bob) { M2.makeTranslation(0, bob, 0).premultiply(M); m.setMatrixAt(i, M2); } else m.setMatrixAt(i, M); continue; }
        V.set(p.pivot[0], p.pivot[1], p.pivot[2]); E.set(0, 0, 0, 'YXZ');
        if (n[0] === 't') { const wp = u.w[+n[6]] || u.w[0]; let yaw = wp ? wp.yaw - u.h : 0; if (!wp && u.nano && u.nanoOn > w.tick - 5) { const t = u.nano.f ? w.features.get(u.nano.id) : w.byId.get(u.nano.id); if (t) yaw = Math.atan2(t.x - u.x, t.z - u.z) - u.h; } const cur = v[n] ?? 0; v[n] = lerpA(cur, Math.atan2(Math.sin(yaw), Math.cos(yaw)), Math.min(1, dt * 14)); E.y = v[n]; V.y += bob; }
        else if (n[0] === 'g') { m.setMatrixAt(i, this.cradle(u, v, p, +n[3], dt, simSpeed)); continue; }
        else if (n === 'legL') { E.x = walking ? Math.sin(v.phase) * 0.55 : 0; } else if (n === 'legR') { E.x = walking ? -Math.sin(v.phase) * 0.55 : 0; }
        else if (n === 'spin') { if (u.prog >= 1 && u.on) v.spin += dt * simSpeed * (d.radar ? 1.1 : d.extract ? 0.8 + (u.ore || 0) : 1.5); E.y = v.spin; } else if (n === 'yaw' || n === 'rotor') { const wy = w.windA + 0.6 - h; if (n === 'yaw') E.y = wy; else { v.spin += u.prog >= 1 ? dt * simSpeed * w.wind * 0.28 : 0; E.y = wy; E.z = v.spin; V.x = Math.sin(wy) * 0.45; V.z = Math.cos(wy) * 0.45; } }
        M2.compose(V, Q2.setFromEuler(E), ONE).premultiply(M); m.setMatrixAt(i, M2);
        if (n[0] === 't') { const k = +n[6]; turrets[k].copy(M2); if (d.weapons.length) { ((v.g ||= [])[k] ||= new THREE.Matrix4()).copy(M2); v.gt = T; } }
      }
      if (u.jmp) for (const s of [-1, 1]) if (Math.random() < dt * 90) { const q = 0.3 * s, X = x + Math.cos(h) * q - Math.sin(h) * 0.6, Z1 = z - Math.sin(h) * q - Math.cos(h) * 0.6; this.fire.put(X, y + 0.8, Z1, RS(0.5), -5, RS(0.5), 0.22, 0.32, 0.08, d.faction === 'a' ? 0x66bbff : 0xffa050, 1.6); this.smoke.put(X, y + 0.3, Z1, RS(0.4), -1.5, RS(0.4), 0.8, 0.15, 0.6, 0xb8b2a6, 0.3); }
      // Nano spray.
      if (u.nano && u.nanoOn >= w.tick - 2 && this.dist < 130) {
        const t = u.nano.f ? w.features.get(u.nano.id) : w.byId.get(u.nano.id);
        if (t) { const td = t.def ? DEFS[t.def.id || t.def] : null, tr = td ? td.r * 0.7 : 0.5, th = td ? td.h : 1, rec = u.nano.k === 'x', n = d.factory ? 3 : 2, pl = w.players[u.owner], flow = rec ? 1 : u.nano.k === 'b' ? Math.min(pl.rM, pl.rE) : pl.rE; for (let q = 0; q < n; q++) { if (Math.random() > dt * 45 * Math.max(0.06, flow)) continue; // the spray thins out when resources run short
          const sd = d.factory ? (q % 2 ? 1 : -1) : 0, ax = d.factory ? x + Math.cos(h) * sd * 2 : x + Math.sin(h) * d.r, az = d.factory ? z - Math.sin(h) * sd * 2 : z + Math.cos(h) * d.r, ay = y + d.h * 0.65, bx = t.x + RS(tr), by = t.y + R(th), bz = t.z + RS(tr), L = Math.max(0.25, Math.hypot(bx - ax, by - ay, bz - az) / 13); if (rec) this.fire.put(bx, by, bz, (ax - bx) / L, (ay - by) / L, (az - bz) / L, L, 0.17, 0.08, 0x8fe6ff, 1.3, 0, 0); else this.fire.put(ax, ay, az, (bx - ax) / L, (by - ay) / L, (bz - az) / L, L, 0.1, 0.2, 0x59d8ff, 1.3, 0, 0); } }
      }
      if (u.prog >= 1 && u.hp < d.hp * 0.45 && Math.random() < dt * 7 * (d.building ? 1.5 : 1)) { this.smoke.put(x + RS(d.r * 0.5), y + d.h * 0.8, z + RS(d.r * 0.5), RS(0.3) + 0.3, 1.5, RS(0.3), 1.5, 0.25, 0.8 + d.r * 0.2, 0x2c2826, 0.55); if (u.hp < d.hp * 0.22) this.fire.put(x + RS(d.r * 0.4), y + d.h * 0.7, z + RS(d.r * 0.4), 0, 1.3, 0, 0.45, 0.35, 0.55, 0xff8a30, 0.8); }
      if (d.air && u.flying && u.sp > 4 && Math.random() < dt * 30) this.fire.put(x - Math.sin(h) * d.r * 1.5, y + 0.3, z - Math.cos(h) * d.r * 1.5, 0, 0, 0, 0.3, 0.16, 0.05, d.faction === 'a' ? 0x66bbff : 0xffa050, 0.8);
      if (d.cls === 2 && sp > 1.5 && Math.random() < dt * 6 && y > map.water) this.smoke.put(x - Math.sin(h) * d.r, y + 0.1, z - Math.cos(h) * d.r, 0, 0.5, 0, 0.9, 0.2, 0.8, 0x9a8a70, 0.25); if (d.cls === 8 && sp > 0.8 && Math.random() < dt * 22) this.smoke.put(x - Math.sin(h) * d.r * 1.4 + RS(d.r * 0.4), map.water + 0.1, z - Math.cos(h) * d.r * 1.4 + RS(d.r * 0.4), 0, 0.05, 0, 1.8, 0.3, 1.1, 0xe4f4fa, 0.4);
      if (d.key === 'fusion' && u.prog >= 1 && Math.random() < dt * 8) this.fire.put(x + RS(1.5), y + 3, z + RS(1.5), 0, 1.4, 0, 0.8, 0.5, 0.15, 0x7fd4ff, 0.7); if (d.key === 'geo' && u.prog >= 1 && Math.random() < dt * 6) this.smoke.put(x, y + 2.8, z, RS(0.3) + 0.3, 2, RS(0.3), 2.5, 0.5, 1.6, 0xe8e4dc, 0.35);
    }
    for (const g of this.ghosts || []) { const b = this.batch(this.batches, g.d), y = w.baseY(DEFS[g.d], g.x, g.z), i = this.addUnit(b, 0x33ff66, 0, 0, y - 0.6, b.model.top + 0.4); Q.setFromAxisAngle(UP, (g.f || 0) * Math.PI / 2); M.compose(V.set(g.x, y, g.z), Q, ONE); for (const m of b.meshes) { const p = m.userData; m.setMatrixAt(i, M2.makeTranslation(...p.pivot).premultiply(M)); } }
    const seen = w.seen[team];
    for (const f of w.features.values()) if (f.type === 'wreck' && (rev || seen[w.fk(f.x, f.z)]) && this.inView(DEFS[f.def], f.x, f.y, f.z)) {
      const b = this.batch(this.wrecks, f.def), i = this.addUnit(b, 0x222222, 1, 1, 0, 9), q = (f.id * 7 % 10 - 5) * 0.03, bl = DEFS[f.def].building; E.set(q, f.h, bl ? q * 0.4 : 0.16, 'YXZ'); M.compose(V.set(f.x, f.y - (bl ? 0.3 : 0.12), f.z), Q.setFromEuler(E), V2.set(1, bl ? 0.42 : 0.6, 1));
      for (const m of b.meshes) { const p = m.userData; if (p.name.startsWith('leg') || p.name === 'rotor' && bl) { m.setMatrixAt(i, M2.makeScale(0, 0, 0)); continue; } if (p.name === 'body') { m.setMatrixAt(i, M); continue; } if (p.name[0] === 'g') { m.setMatrixAt(i, M2.compose(V.set(...p.off), Q2.setFromAxisAngle(V2.set(1, 0, 0), 0.2), ONE).premultiply(turrets[+p.name[3]])); continue; } const s = p.name[0] === 't' ? 0.5 : 0; E.set(0.15, s, 0.1); M2.compose(V.set(p.pivot[0], p.pivot[1] * (DEFS[f.def].cat === 'walker' ? 0.35 : 0.85), p.pivot[2]), Q2.setFromEuler(E), ONE).premultiply(M); m.setMatrixAt(i, M2); if (s) turrets[+p.name[6]].copy(M2); }
      if (Math.random() < dt * 0.6) this.smoke.put(f.x, f.y + 0.8, f.z, 0.3, 1.1, 0, 2.4, 0.3, 1.1, 0x3a3532, 0.35);
    }
    this.blob.count = nBlob; this.dome.count = nDome; this.dome.visible = nDome > 0; if (nDome) { this.dome.instanceMatrix.needsUpdate = true; this.dome.geometry.attributes.iTone.needsUpdate = this.dome.geometry.attributes.iHit.needsUpdate = true; }
    if (nBlob) {
      this.blob.instanceMatrix.clearUpdateRanges();
      this.blob.instanceMatrix.addUpdateRange(0, nBlob * 16);
      this.blob.instanceMatrix.needsUpdate = true;
    }
    for (const b of this.batches.values()) b.flush(); for (const b of this.wrecks.values()) b.flush();
    for (const g of this.geoVents) if (Math.random() < dt * 14 && !w.occ[Math.floor(g.z) * w.W + Math.floor(g.x)] && this.canSee(g.x, g.z)) this.smoke.put(g.x + RS(0.4), heightAt(map, g.x, g.z), g.z + RS(0.4), 0.3 + RS(0.2), 3, RS(0.2), 3.2, 0.4, 1.9, 0xf0ece4, 0.5);
    this.projectiles(dt, alpha); this.debris(dt);
    for (const l of this.flash) { l.userData.life -= dt; l.intensity = l.userData.life > 0 ? l.userData.p * (l.userData.life / 0.4) ** 2 : 0; }
    for (const mesh of [this.blob, this.chunkMesh, this.beamMesh, this.mslMesh, this.shellMesh, this.scorch]) mesh.visible = mesh.count > 0;
    this.fire.flush(); this.smoke.flush(); if (this.fancy) this.post.render(this.scene); else this.r.render(this.scene, this.cam);
  }
  // Tilt a gun toward its target, slide it back after a shot, and note where it ended up.
  cradle(u, v, p, k, dt, speed) {
    const w = this.world, wd = u.def.weapons[k], gun = u.w[k], e = 'e' + k, r = 'r' + k; let want = p.el;
    if (wd && gun && u.prog >= 1) {
      const t = gun.t ? w.byId.get(gun.t) : null, a = u.atk; let x, y, z; if (t && !t.dead) { x = t.x; y = t.y + t.def.h * 0.5; z = t.z; } else if (a && !a.id && a.x !== undefined) { x = a.x; z = a.z; y = Math.max(w.map.water, heightAt(w.map, x, z)); }
      if (x !== undefined) want = elevation(wd, Math.hypot(x - u.x, z - u.z) || 1, y - u.y - u.def.h * 0.8);
    }
    v[e] = v[e] === undefined ? p.el : v[e] + (want - v[e]) * Math.min(1, dt * speed * 7);
    if (v[r]) { v[r] *= Math.exp(-dt * speed * ((wd && wd.scale > 1.5) ? 3.2 : 6)); if (v[r] < 0.01) v[r] = 0; }
    const back = (v[r] || 0) * Math.min(1.1, 0.2 * p.muz[0][2]);
    M2.compose(V.set(...p.off), Q2.setFromAxisAngle(V2.set(1, 0, 0), p.el - v[e]), ONE).multiply(M3.makeTranslation(0, -Math.sin(p.el) * back, -Math.cos(p.el) * back)).premultiply(turrets[k]);
    v.g[k].copy(M2); return M2;
  }
  // Where each passenger hangs under its transport: two small ones abreast, tanks down the middle.
  berths(c) {
    const out = new Map(); let row = 0, half = 0; const us = c.cargo.map(id => this.world.byId.get(id)).filter(Boolean).sort((a, b) => b.def.r - a.def.r || a.id - b.id);
    for (const u of us) { const n = slots(u.def); if (n === 4) { out.set(u.id, [0, 0.8 - row * 1.6]); row += 2; } else if (n === 2) out.set(u.id, [0, 1.6 - row++ * 1.6]); else { out.set(u.id, [half ? 0.55 : -0.55, 1.6 - row * 1.6]); row += half; half ^= 1; } } return out;
  }
  // A dome glows in its owner's colour, and dims and reddens as it runs out.
  putDome(i, u, v, x, y, z, dt) {
    const s = u.def.shield, k = u.sh / s.max; v.hitT = Math.max(0, (v.hitT || 0) - dt * 2.2); v.up = (v.up ?? (u.up ? 1 : 0)) + ((u.up ? 1 : 0) - (v.up ?? 0)) * Math.min(1, dt * 5); C.setHex(0x5fc8ff).lerp(new THREE.Color(0xff6a3a), Math.max(0, 1 - k * 2.2)).lerp(new THREE.Color(this.colorOf(u.owner)), 0.25);
    this.dome.setMatrixAt(i, M.makeScale(s.r, s.r, s.r).setPosition(x, y, z)); const { iTone: a, iHit: h } = this.dome.geometry.attributes; a.setXYZW(i, C.r, C.g, C.b, v.up * (0.55 + 0.45 * k)); h.setXYZW(i, ...(v.hit || [0, 1, 0]), v.hitT);
  }
  colorOf(owner) { return this.colors ? this.colors[owner] : TEAM_COLORS[owner]; }
  projectiles(dt, a) {
    let nb = 0, nm = 0, ns = 0; const w = this.world, B = this.beamMesh, seg = (x, y, z, tx, ty, tz, wd, col, k) => { if (nb >= 1499) return; V.set(tx - x, ty - y, tz - z); const L = V.length(); if (L < 0.01) return; Q.setFromUnitVectors(Z, V.divideScalar(L)); for (const [m, c] of [[1, 0.55], [0.35, 1]]) { M.compose(V2.set(x, y, z), Q, V.set(wd * m, wd * m, L)); B.setMatrixAt(nb, M); C.setHex(col); if (m < 1) C.lerp(new THREE.Color(1, 1, 1), 0.65); B.setColorAt(nb++, C.multiplyScalar(k * c)); } };
    this.beams = this.beams.filter(b => { b.t += dt; if (b.t > b.life) return false; const k = 1 - b.t / b.life; seg(b.x, b.y, b.z, b.tx, b.ty, b.tz, b.w * (0.7 + k), b.col, k * 1.6); return true; });
    if (this.paths.size > w.shots.length + 60) { const live = new Set(w.shots.map(s => s.id)); for (const id of this.paths.keys()) if (!live.has(id)) this.paths.delete(id); }
    const one = [[0, 0, 0]];
    for (const s of w.shots) {
      if (!this.canSee(s.x, s.z)) continue; const X = s.px + (s.x - s.px) * a, Y = s.py + (s.y - s.py) * a, Z0 = s.pz + (s.z - s.pz) * a, wd = s.wd;
      // Ease from the barrel to the simulated path, turning the shell to match the line it is drawn on.
      const path = this.paths.get(s.id), q = path ? 1 - Math.min(1, Math.hypot(X - path.x, Z0 - path.z) / path.L) : 0, vh = Math.hypot(s.vx, s.vz) || 0.01;
      for (const o of q ? path.off : one) { const x = X + o[0] * q * q, y = Y + o[1] * q * q, z = Z0 + o[2] * q * q, turn = q ? 2 * q / path.L * vh : 0, vx = s.vx - o[0] * turn, vyy = s.vy - o[1] * turn, vz = s.vz - o[2] * turn;
      if (s.k === 'torp') { if (Math.random() < dt * 55) this.smoke.put(x + RS(0.12), w.map.water + 0.08, z + RS(0.12), 0, 0.03, 0, 1.3, 0.16, 0.5, 0xe9f7fc, 0.55); seg(x - vx / vh * 0.8, w.map.water + 0.02, z - vz / vh * 0.8, x, w.map.water + 0.02, z, 0.14, 0xbfefff, 0.5); }
      else if (s.k === 'bolt') { const L = Math.hypot(vx, vyy, vz) || 1, l = 0.9 * (wd.scale || 1); seg(x, y, z, x + vx / L * l, y + vyy / L * l, z + vz / L * l, 0.1 * (wd.scale || 1), wd.col, 2); }
      else if (s.k === 'disrupt') { for (let i = 0; i < 3; i++) if (Math.random() < dt * 60) { this.fire.put(x + RS(0.4), y + RS(0.3), z + RS(0.4), RS(1), R(1), RS(1), 0.45, 1.1, 0.3, 0xffb03a, 1.4); } this.fire.put(x, y, z, 0, 0, 0, 0.09, 1.2, 1.4, 0xfff0a0, 1.5); }
      else if (s.k === 'flame') { if (Math.random() < dt * 60) this.fire.put(x, y, z, s.vx * 0.3, 0.6, s.vz * 0.3, 0.35, 0.25, 0.85, 0xff9030, 0.9); }
      else if (s.k === 'msl' || s.k === 'nuke' || wd.trail) { const vy = vyy, L = Math.hypot(vx, vy, vz) || 1; Q.setFromUnitVectors(Z, V.set(vx / L, vy / L, vz / L)); const k = s.k === 'nuke' ? 4 : wd.scale || 1; if (nm < 499) { M.compose(V2.set(x, y, z), Q, V.set(k, k, k)); this.mslMesh.setMatrixAt(nm++, M); } if (Math.random() < dt * 60) { this.smoke.put(x, y, z, 0, 0.2, 0, 0.9 * Math.sqrt(k), 0.12 * k, 0.4 * k, 0xd8d4cc, 0.45); this.fire.put(x - vx / L * 0.4 * k, y - vy / L * 0.4 * k, z - vz / L * 0.4 * k, 0, 0, 0, 0.1, 0.25 * k, 0.1, 0xffb050, 1.4); } }
      else if (ns < 799) { const k = s.k === 'bomb' ? 1.2 : wd.scale || 1; const L = Math.hypot(vx, vyy, vz) || 1, bomb = s.k === 'bomb', l = Math.min(1.5 * k, path ? Math.hypot(X - path.x, Z0 - path.z) : 9); if (!bomb && l > 0.05) seg(x - vx / L * l, y - vyy / L * l, z - vz / L * l, x, y, z, 0.16 * k, wd.col, 1.5); Q.setFromUnitVectors(Z, V.set(vx / L, vyy / L, vz / L)); const c = bomb ? k : k * 0.6; M.compose(V2.set(x, y, z), Q, V.set(c, c, c * 2)); this.shellMesh.setMatrixAt(ns, M); this.shellMesh.setColorAt(ns++, C.setHex(bomb ? 0x302a26 : wd.col).multiplyScalar(bomb ? 1 : 3.5)); if (s.k === 'shell' && k > 1.4 && Math.random() < dt * 40) this.smoke.put(x, y, z, 0, 0.1, 0, 0.6, 0.1 * k, 0.25 * k, 0x9a948a, 0.35); }
      }
    }
    B.count = nb; B.instanceMatrix.needsUpdate = true; B.instanceColor.needsUpdate = true; this.mslMesh.count = nm; this.mslMesh.instanceMatrix.needsUpdate = true; this.shellMesh.count = ns; this.shellMesh.instanceMatrix.needsUpdate = true; this.shellMesh.instanceColor.needsUpdate = true;
  }
  debris(dt) {
    const m = this.world.map; let n = 0;
    this.chunks = this.chunks.filter(c => { c.t -= dt; if (c.t <= 0) return false; c.vy -= 16 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; const g = heightAt(m, c.x, c.z); if (c.y < g) { c.y = g; c.vy *= -0.35; c.vx *= 0.5; c.vz *= 0.5; c.rv *= 0.4; } c.r += c.rv * dt; E.set(c.r, c.r * 0.7, 0); const s = c.s * Math.min(1, c.t * 2); M.compose(V.set(c.x, c.y, c.z), Q.setFromEuler(E), V2.set(s, s, s)); if (n < 600) this.chunkMesh.setMatrixAt(n++, M); if (c.vy > 0 && Math.random() < dt * 14) this.smoke.put(c.x, c.y, c.z, 0, 0.4, 0, 0.6, 0.1, 0.35, 0x4a4440, 0.4); return true; });
    this.chunkMesh.count = n; this.chunkMesh.instanceMatrix.needsUpdate = true;
  }
}
function blobTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), im = x.createImageData(64, 64); for (let i = 0; i < 4096; i++) { const a = Math.abs((i % 64) / 31.5 - 1), b = Math.abs(Math.floor(i / 64) / 31.5 - 1), d = Math.pow(a ** 3.2 + b ** 3.2, 1 / 3.2); im.data[i * 4 + 3] = 170 * Math.min(1, Math.max(0, (1 - d) / 0.42)) ** 1.3; } x.putImageData(im, 0, 0); return new THREE.CanvasTexture(c); }
function scorchTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (let i = 0; i < 60; i++) { const a = Math.random() * 6.28, d = Math.random() ** 1.5 * 42, r = 8 + Math.random() * 16 * (1 - d / 60), g = x.createRadialGradient(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 0, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r); g.addColorStop(0, 'rgba(14,11,9,.32)'); g.addColorStop(1, 'rgba(14,11,9,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Build-menu portraits, rendered from the real models.
const studio = new Map(); let booth = null; // one shared context: browsers only allow a handful
export function portraits(color) {
  if (!studio.has(color)) studio.set(color, takePortraits(color)); return studio.get(color);
}
function takePortraits(color) {
  const r = booth ||= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(112, 112); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.3;
  const cache = new Map(), s = new THREE.Scene(); s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.7; const l = new THREE.DirectionalLight(0xfff0d8, 3); l.position.set(-4, 7, 3); s.add(l); const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 100), old = fogU.reveal.value;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.4 });
  return id => {
    if (cache.has(id)) return cache.get(id); const m = getModel(id), g = new THREE.Group(), tc = new THREE.Color(color);
    for (const p of m.parts) { const q = p.geo.clone(), c = q.attributes.color.array, a = q.attributes.aAux.array; for (let i = 0; i < c.length / 3; i++) if (a[i * 2] % 2 > 0.5) { const q = 0.35 + 0.65 * c[i * 3]; c[i * 3] = tc.r * q; c[i * 3 + 1] = tc.g * q; c[i * 3 + 2] = tc.b * q; } else if (a[i * 2 + 1] > 0) for (let k = 0; k < 3; k++) c[i * 3 + k] *= 1 + a[i * 2 + 1] * 2; const o = new THREE.Mesh(q, mat); o.position.set(...p.pivot); g.add(o); }
    s.add(g); const box = new THREE.Box3().setFromObject(g); box.min.y = Math.max(box.min.y, DEFS[id].cls === 8 || DEFS[id].water ? -0.6 : 0); const c = box.getCenter(new THREE.Vector3()), R0 = box.getSize(new THREE.Vector3()).length() / 2; cam.position.copy(c).add(new THREE.Vector3(0.62, 0.62, 0.85).normalize().multiplyScalar(R0 / Math.sin(0.227) * 0.88)); cam.lookAt(c); r.render(s, cam);
    const url = r.domElement.toDataURL(); s.remove(g); g.traverse(o => o.geometry && o.geometry.dispose()); cache.set(id, url); return url;
  };
}
