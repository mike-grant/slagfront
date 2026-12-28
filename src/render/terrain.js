// Terrain: the ground texture is painted once on the GPU from the heightfield, so it
// stays crisp at every zoom and costs a single texture lookup per frame.
import * as THREE from 'three';
import { GROUND, ground as loadGround } from './assets.js';

const col = h => { const c = new THREE.Color(h); return new THREE.Vector3(c.r, c.g, c.b); };
export const SUN = new THREE.Vector3(-0.62, 0.66, -0.16).normalize(); // direction towards the sun
export const THEMES = {
  green: { lo: 0x6f7a3a, mid: 0x4a6129, hi: 0x82804e, cliff: 0x6b5a45, cliff2: 0x8f7c60, shore: 0xb09c6a, water: 0x1d5a78, deep: 0x0c2b44, sun: 0xfff1d6, sky: 0x9cc4e8, gnd: 0x4d5a34, bg: 0x0b1208 },
  desert: { lo: 0xc08a55, mid: 0xb0713f, hi: 0xd2a26c, cliff: 0x8f4426, cliff2: 0xc97a48, shore: 0xd8b27a, water: 0x2d6a7a, deep: 0x123, sun: 0xffe2b8, sky: 0xc8b8d8, gnd: 0x8a5a3a, bg: 0x140b06 },
  ice: { lo: 0xc3d3dc, mid: 0xdde8ee, hi: 0xf4f9fb, cliff: 0x5d6f7e, cliff2: 0x8ea2b0, shore: 0x9fb6c2, water: 0x2f6f93, deep: 0x123a5a, sun: 0xfff4e6, sky: 0xa9cdf0, gnd: 0x8095a8, bg: 0x0a1016 },
  tropic: { lo: 0xd9c58c, mid: 0x7b9a45, hi: 0x5d8238, cliff: 0x86765a, cliff2: 0xb8a57e, shore: 0xe8d9a4, water: 0x1f8f9e, deep: 0x0b3d63, sun: 0xfff3dc, sky: 0x9fd4f0, gnd: 0x6a7a4a, bg: 0x04141c },
  lava: { lo: 0x3f3633, mid: 0x4e4440, hi: 0x6a5b53, cliff: 0x241d1c, cliff2: 0x4a3a34, shore: 0x5a2a18, water: 0xff5a10, deep: 0xb01c00, sun: 0xffd0a8, sky: 0x9a7a78, gnd: 0x5a2c1c, bg: 0x0c0504 },
  metal: { lo: 0x6f7880, mid: 0x7d868e, hi: 0x969fa6, cliff: 0x2e353b, cliff2: 0x545d65, shore: 0x6f7880, water: 0x223, deep: 0x112, sun: 0xeaf2ff, sky: 0x9fb4cc, gnd: 0x4a525a, bg: 0x07090b },
};

const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*vn(p);p=p*2.03+17.7;a*=.5;}return v;}`;

// Tiling fractal noise, shared by cloud shadows and ground variation.
function noiseTex() {
  const n = 256, d = new Uint8Array(n * n * 4), rnd = q => { let t = (q * 1664525 + 1013904223) >>> 0; t = Math.imul(t ^ t >>> 15, 0x2c1b3c6d); t = Math.imul(t ^ t >>> 12, 0x297a2d39); return ((t ^ t >>> 15) >>> 0) / 4294967296; };
  for (let c = 0; c < 4; c++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = 0, a = 0.5; for (let f = c ? 8 : 4; f <= 128; f *= 2) { const X = x / n * f, Y = y / n * f, i = Math.floor(X), j = Math.floor(Y), u = X - i, w = Y - j, s = u * u * (3 - 2 * u), t = w * w * (3 - 2 * w), h = (p, q) => rnd((p % f) + (q % f) * 512 + f * 7919 + c * 104729), A = h(i, j), B = h(i + 1, j), C = h(i, j + 1), D = h(i + 1, j + 1); v += a * (A + (B - A) * s + (C + (D - C) * s - A - (B - A) * s) * t); a *= 0.5; } d[(y * n + x) * 4 + c] = Math.min(255, v * 262); }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
export const fogU = { fogTex: { value: null }, mapSize: { value: 1 }, reveal: { value: 0 }, noise: { value: null }, wt: { value: 0 }, cloud: { value: 0.4 } };
export const FOG_GLSL = `uniform sampler2D fogTex,noise;uniform float mapSize,reveal,wt,cloud;
float cloudAt(vec2 w){return smoothstep(.42,.66,texture2D(noise,w*.0042+vec2(wt*.0011,wt*.0006)).r);}
vec3 applyFog(vec3 c,vec2 w){c*=1.-cloud*cloudAt(w);vec2 f=texture2D(fogTex,w/mapSize).rg;float seen=max(f.g,reveal),los=max(f.r,reveal);float g=dot(c,vec3(.3,.55,.15));return mix(mix(c,vec3(g)*vec3(.8,.95,1.15),.55)*.36,c,los)*seen;}`;
// Adds fog of war to any built-in lit material (instanced or not).
export function patchFog(mat, extra, key) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, fogU); if (extra) extra(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFogW;').replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 fw=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nfw=instanceMatrix*fw;\n#endif\nvFogW=(modelMatrix*fw).xz; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFogW;\n' + FOG_GLSL).replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb=applyFog(gl_FragColor.rgb,vFogW);');
  };
  mat.customProgramCacheKey = () => 'fog' + (key || (extra ? extra.toString().length : 0)); // closures stringify alike, so key them apart
  return mat;
}

export function buildTerrain(renderer, map, invalidate) {
  if (!fogU.noise.value) fogU.noise.value = noiseTex();
  const N = map.N, S = map.W, T = THEMES[map.theme], group = new THREE.Group();
  const hd = new Float32Array(N * N * 4), md = new Uint8Array(S * S * 4);
  for (let i = 0; i < N * N; i++) hd[i * 4] = map.heights[i];
  for (let i = 0; i < S * S; i++) md[i * 4] = map.allMetal ? 0 : Math.min(255, map.metal[i] * 2.5);
  const ht = new THREE.DataTexture(hd, N, N, THREE.RGBAFormat, THREE.FloatType); ht.needsUpdate = true;
  const mt = new THREE.DataTexture(md, S, S); mt.magFilter = mt.minFilter = THREE.LinearFilter; mt.needsUpdate = true;
  const u = { ht: { value: ht }, mt: { value: mt }, S: { value: S }, water: { value: map.water }, mode: { value: 0 }, theme: { value: { metal: 1, lava: 2, desert: 3, ice: 4, tropic: 5 }[map.theme] || 0 }, nPads: { value: Math.min(24, (map.pads || []).length) }, pads: { value: Array.from({ length: 24 }, (_, i) => { const q = (map.pads || [])[i]; return new THREE.Vector4(q ? q.x : 0, q ? q.z : 0, q ? q.r : 0, 0); }) } };
  for (const k of ['lo', 'mid', 'hi', 'cliff', 'cliff2', 'shore']) u['c_' + k] = { value: col(T[k]) };
  const paint = new THREE.ShaderMaterial({
    uniforms: u, depthTest: false, vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;varying vec2 v;uniform sampler2D ht,mt;uniform vec4 pads[24];uniform int nPads;uniform float S,water;uniform int theme;uniform vec3 c_lo,c_mid,c_hi,c_cliff,c_cliff2,c_shore;${NOISE}
    float H(vec2 p){p=clamp(p,vec2(0.),vec2(S-.001));vec2 i=floor(p),f=p-i;ivec2 q=ivec2(i);
      return mix(mix(texelFetch(ht,q,0).r,texelFetch(ht,q+ivec2(1,0),0).r,f.x),mix(texelFetch(ht,q+ivec2(0,1),0).r,texelFetch(ht,q+ivec2(1,1),0).r,f.x),f.y);}
    uniform int mode;
    void main(){vec2 p=v*S;float h=H(p);float e=.6;
      vec2 g=vec2(H(p+vec2(e,0))-H(p-vec2(e,0)),H(p+vec2(0,e))-H(p-vec2(0,e)))/(2.*e);float sl=length(g);
      float n=fbm(p*.055),n2=fbm(p*.31+30.),n3=fbm(p*1.9);
      float alt=smoothstep(.47,.64,n*.62+n2*.38+(n3-.5)*.2);if(theme==0)alt=smoothstep(.5,.64,n*.6+n2*.4+(n3-.5)*.22);if(theme==4)alt=smoothstep(.52,.68,n*.6+n2*.4);
      float cl=smoothstep(.5,1.,sl+(n3-.5)*.35);
      float sh=(1.-smoothstep(water+.25,water+(theme==5?2.6:1.3),h+(n2-.5)*1.6))*step(-10.,water);
      if(theme==3)sh=max(sh,smoothstep(.6,.72,fbm(p*.04+80.)+(n3-.5)*.1)*(1.-cl));if(theme==4)sh=max(sh,smoothstep(.6,.74,fbm(p*.07+80.))*.8);if(theme==2)sh=max(sh,smoothstep(.5,.62,fbm(p*.05+80.)));
      float m=texture2D(mt,v).r,ore=smoothstep(.14,.5,m+(n3-.5)*.55);
      float ao=0.;for(int i=0;i<8;i++){float a=float(i)*.785;vec2 d=vec2(cos(a),sin(a));ao+=max(0.,H(p+d*1.6)-h)*.08+max(0.,H(p+d*4.)-h)*.035;}ao=clamp(1.-ao*.5,.45,1.);
      if(mode==0){gl_FragColor=vec4(alt,cl,sh,ore);return;}
      vec3 mc=mix(c_lo,c_mid,smoothstep(.3,.7,n));vec3 t=vec3(1.);
      if(theme==0)t=mix(vec3(1.14,1.1,.82),vec3(.42,.79,1.08),smoothstep(.28,.66,n2*.32+n*.68));else if(theme==5)t=mix(vec3(1.12,1.08,.85),vec3(.85,1.,.88),n2);else t=mix(vec3(1.1,1.03,.96),vec3(.88,.94,1.),smoothstep(.35,.65,n2*.5+n*.5));
      t*=.82+.36*fbm(p*.12+9.);
      if(mode==1){gl_FragColor=vec4(t*.5,ao);return;}
      vec3 c=mix(mix(c_mid,c_lo,alt),mix(c_cliff,c_cliff2,n3),cl);c=mix(c,c_shore,sh*(1.-cl));c=mix(c,vec3(.55,.6,.68),ore*.8);
      if(theme==1){c=mix(c_lo*.55,c_mid*.9,step(.5,h21(floor(p/8.))));c=mix(c,vec3(.05),cl);for(int i=0;i<nPads;i++){vec2 q=abs(p-pads[i].xy);float o=max(max(q.x,q.y),(q.x+q.y)*.7637);if(abs(o-pads[i].z)<1.)c=vec3(.9,.55,.1);}}
      gl_FragColor=vec4(c*t*ao,1.);}`
  });
  const scene = new THREE.Scene(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), paint); quad.frustumCulled = false; scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
  const bake = (n, mode) => { const rt = new THREE.WebGLRenderTarget(n, n, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }); rt.texture.anisotropy = 4; u.mode.value = mode; renderer.setRenderTarget(rt); renderer.render(scene, cam); return rt; };
  const weights = bake(2048, 0), tint = bake(1024, 1), ms = 256, rs = bake(ms, 2);
  const px = new Uint8Array(ms * ms * 4); renderer.readRenderTargetPixels(rs, 0, 0, ms, ms, px); renderer.setRenderTarget(null); renderer.toneMapping = tm; rs.dispose();
  const mini = document.createElement('canvas'); mini.width = mini.height = ms; const x = mini.getContext('2d'), im = x.createImageData(ms, ms), wc = new THREE.Color(T.water), dc = new THREE.Color(T.deep);
  for (let i = 0; i < ms * ms; i++) {
    const cx = i % ms, cz = Math.floor(i / ms), h = map.heights[Math.floor(cz / ms * S) * N + Math.floor(cx / ms * S)]; let r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
    if (h < map.water) { const k = Math.min(1, (map.water - h) / 4); r = wc.r + (dc.r - wc.r) * k; g = wc.g + (dc.g - wc.g) * k; b = wc.b + (dc.b - wc.b) * k; }
    im.data[i * 4] = Math.pow(r, 1 / 2.2) * 285; im.data[i * 4 + 1] = Math.pow(g, 1 / 2.2) * 285; im.data[i * 4 + 2] = Math.pow(b, 1 / 2.2) * 285; im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0); quad.geometry.dispose(); paint.dispose();

  const geo = new THREE.BufferGeometry(), pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), nor = new Float32Array(N * N * 3), idx = new Uint32Array(S * S * 6), H = map.heights;
  for (let z = 0; z < N; z++) for (let xx = 0; xx < N; xx++) {
    const i = z * N + xx; pos[i * 3] = xx; pos[i * 3 + 1] = H[i]; pos[i * 3 + 2] = z; uv[i * 2] = xx / S; uv[i * 2 + 1] = z / S;
    const dx = H[z * N + Math.min(S, xx + 1)] - H[z * N + Math.max(0, xx - 1)], dz = H[Math.min(S, z + 1) * N + xx] - H[Math.max(0, z - 1) * N + xx], L = Math.hypot(dx, 2, dz);
    nor[i * 3] = -dx / L; nor[i * 3 + 1] = 2 / L; nor[i * 3 + 2] = -dz / L;
  }
  let k = 0; for (let z = 0; z < S; z++) for (let xx = 0; xx < S; xx++) { const i = z * N + xx; idx[k++] = i; idx[k++] = i + N; idx[k++] = i + 1; idx[k++] = i + 1; idx[k++] = i + N; idx[k++] = i + N + 1; }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  // Scanned materials, blended by height so stones poke through grass instead of cross-fading.
  const flat = srgb => { const t = new THREE.DataArrayTexture(new Uint8Array([90, 90, 90, 255, 90, 90, 90, 255, 90, 90, 90, 255, 90, 90, 90, 255]).map((q, i) => srgb || i % 4 > 1 ? q : 128), 1, 1, 4); t.needsUpdate = true; return t; };
  const G = GROUND[map.theme], gu = { gc: { value: flat(true) }, gn: { value: flat(false) }, wtex: { value: weights.texture }, ttex: { value: tint.texture }, gt: { value: G.map(l => new THREE.Vector3(...l[1])) }, gs: { value: G.map(l => l[2]) }, wy: { value: map.water }, pads: u.pads, nPads: u.nPads };
  loadGround(map.theme).then(t => { if (t) { gu.gc.value = t.c; gu.gn.value = t.n; invalidate(); } });
  const gmat = patchFog(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), s => {
    Object.assign(s.uniforms, gu);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP,vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=position;vWN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler2DArray;varying vec3 vWP,vWN;uniform sampler2DArray gc,gn;uniform sampler2D wtex,ttex;uniform vec3 gt[4];uniform float gs[4],wy;uniform vec4 pads[24];uniform int nPads;
      vec3 gN;float gR,gM;vec3 gE;
      float gh(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      // One projected layer: colour in rgb, height in a. Adds its tilt to dn. Two rotated scales hide the repeat.
      vec4 lay(int i,vec2 p,vec2 dx,vec2 dy,float mx,out vec2 dn){float s=gs[i];vec3 u=vec3(p*s,float(i));vec2 q=mat2(.79,.61,-.61,.79)*p*s*.43+.37;
        vec3 a=textureGrad(gc,u,dx*s,dy*s).rgb,b=textureGrad(gc,vec3(q,float(i)),dx*s*.43,dy*s*.43).rgb;vec3 m=textureGrad(gn,u,dx*s,dy*s).rgb,n=textureGrad(gn,vec3(q,float(i)),dx*s*.43,dy*s*.43).rgb;
        vec2 nb=(n.xy-.5)*mat2(.79,.61,-.61,.79);dn=mix(m.xy-.5,nb,mx)*2.;return vec4(mix(a,b,mx)*gt[i],mix(m.z,n.z,mx));}
      ${map.theme === 'metal' ? `
      // Metal world: large machined panels, recessed seams, service channels with light strips.
      float pan(vec2 p,float s,out float id,out vec2 c){vec2 q=p/s,i=floor(q),f=fract(q);float k=gh(i+s);vec2 z=vec2(1.);if(k<.3){f.x*=2.;i.x+=floor(f.x)*.5;f.x=fract(f.x);z.x=.5;}else if(k<.6){f.y*=2.;i.y+=floor(f.y)*.5;f.y=fract(f.y);z.y=.5;}c=i;id=gh(i*3.1+s);vec2 e=min(f,1.-f)*z;return min(e.x,e.y)*s;}
      float bev(float d,float w){return smoothstep(0.,w,d);}
      float gPad=0.;float mh(vec2 p){float a,b;vec2 c;float d=pan(p,8.,a,c),h=bev(d-.05,.16)*.16;if(a>.72){float e=pan(p,2.,b,c);h+=bev(e-.02,.06)*.05;}else if(a>.5&&d>.8){vec2 r=abs(fract(p*vec2(1.,.25))-.5);h-=smoothstep(.2,.1,abs(r.x-.25))*.05;}
        vec2 g=abs(fract(p/32.+.5)-.5)*32.;float ch=min(g.x,g.y);h-=.28*(1.-smoothstep(.55,.75,ch))*(1.-gPad);return h;}` : ''}
      ${map.theme === 'lava' ? 'vec3 vor(vec2 p){vec2 i=floor(p),f=fract(p);float a=9.,b=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y);float n=gh(i+g);vec2 o=vec2(n,gh(i+g+n+3.7));float d=length(g+o-f);if(d<a){b=a;a=d;}else if(d<b)b=d;}return vec3(a,b-a,0.);}' : ''}`)
      .replace('#include <color_fragment>', `
      {vec2 p=vWP.xz,uv0=p/mapSize;vec4 w=texture2D(wtex,uv0),t=texture2D(ttex,uv0);vec4 nz=texture2D(noise,p*.021),nf=texture2D(noise,p*.13);gN=normalize(vWN);gE=vec3(0.);gM=0.;
       vec2 dx=dFdx(p),dy=dFdy(p);float mx=smoothstep(.35,.65,nz.g),cl=w.g;vec2 d0,dn=vec2(0.);vec3 c=vec3(0.);
       ${map.theme === 'metal' ? `
        for(int i=0;i<nPads;i++){vec2 q=abs(p-pads[i].xy);gPad=max(gPad,step(max(max(q.x,q.y),(q.x+q.y)*.7637),pads[i].z+.4));}
        float a,b;vec2 ci;float d=pan(p,8.,a,ci);float e=.03;float h0=mh(p);vec2 hg=vec2(mh(p+vec2(e,0.))-h0,mh(p+vec2(0.,e))-h0)/e;float far=1.-smoothstep(.04,.2,fwidth(p.x)+fwidth(p.y));
        vec4 s0=lay(0,p,dx,dy,mx,d0);float lum=dot(s0.rgb,vec3(.33));vec3 base=mix(vec3(.10,.115,.135),vec3(.30,.33,.37),step(.38,a)*(.55+.45*gh(ci+4.)));if(a>.9)base=vec3(.42,.44,.46);
        c=base*(.55+lum*3.2);gR=.42+.3*nf.g+(1.-s0.a)*.12;gM=.72;dn=d0*.25;
        if(a>.72){vec4 s1=lay(1,p,dx,dy,0.,d0);dn+=d0*.5*far;}
        float seam=1.-smoothstep(.04,.16,d);c*=1.-.75*seam;
        vec2 g=abs(fract(p/32.+.5)-.5)*32.;float ch=min(g.x,g.y),lng=g.x<g.y?p.y:p.x,inC=(1.-smoothstep(.55,.72,ch))*(1.-gPad);c=mix(c,vec3(.02,.024,.03),inC);gM*=1.-inC*.6;
        float dash=smoothstep(.5,.46,abs(fract(lng/4.)-.5));vec3 cy=vec3(.08,.62,1.);gE+=cy*(1.-smoothstep(.07,.12,ch))*dash*2.6*(1.-cl)*(1.-gPad);gE+=cy*inC*dash*.07*(1.-cl);
        if(a>.86&&a<.9){float r=abs(length(fract(p/8.)*8.-4.)-1.4);c=mix(c,vec3(.8,.45,.06),(1.-smoothstep(.06,.1,r)));}
        float rust=smoothstep(.56,.74,nz.b*.7+nf.r*.4);c=mix(c,vec3(.12,.06,.035)*(.6+nf.b),rust*.45);gR=mix(gR,.85,rust*.6);gM*=1.-rust*.6;
        gN=normalize(gN+vec3(-hg.x,0.,-hg.y)*(1.-cl)*.9*mix(.35,1.,far)+vec3(dn.x,0.,-dn.y)*(1.-cl));` : `
        float hs[4];vec3 cs[4];vec2 ds[4];float ws[4];ws[0]=1.;ws[1]=w.r;ws[2]=w.a*.9;ws[3]=w.b;ws[0]*=(1.-w.r)*(1.-w.b);ws[1]*=1.-w.b;for(int i=0;i<2;i++)ws[i]*=1.-w.a*.9;
        float top=0.;for(int i=0;i<4;i++){hs[i]=0.;if(ws[i]>.004){vec4 q=lay(i,p,dx,dy,mx,ds[i]);cs[i]=q.rgb;hs[i]=ws[i]+q.a*.55*smoothstep(0.,.2,ws[i]);top=max(top,hs[i]);}}
        float sum=0.;gR=0.;for(int i=0;i<4;i++)if(ws[i]>.004){float k=max(0.,hs[i]-top+.16);sum+=k;vec3 q=cs[i];float r=.93;if(i==2){float l=dot(q,vec3(.33));q=mix(vec3(l),q,.25)*vec3(.95,1.03,1.16)*1.25;r=.42;gM+=k*.75;}c+=q*k;dn+=ds[i]*k;gR+=r*k;}
        c/=sum;dn/=sum;gR/=sum;gM/=sum;gN=normalize(gN+vec3(dn.x,0.,-dn.y)*1.15);`}
       if(cl>.01){vec3 bw=pow(abs(vWN),vec3(4.));bw/=bw.x+bw.y+bw.z;vec2 px=vec2(vWP.z,-vWP.y),pz=vec2(vWP.x,-vWP.y),da,db,dc;vec3 X=dFdx(vWP),Y=dFdy(vWP);
         vec4 A=lay(2,px,vec2(X.z,-X.y),vec2(Y.z,-Y.y),mx,da),B=lay(2,pz,vec2(X.x,-X.y),vec2(Y.x,-Y.y),mx,db),C=lay(2,p,dx,dy,mx,dc);vec4 q=A*bw.x+B*bw.z+C*bw.y;
         vec3 nn=normalize(normalize(vWN)+(vec3(0.,da.y,da.x)*bw.x+vec3(db.x,db.y,0.)*bw.z+vec3(dc.x,0.,-dc.y)*bw.y)*1.5);
         ${map.theme === 'metal' ? 'q.rgb=vec3(.05,.058,.07)*(.5+dot(q.rgb,vec3(.33))*4.);float rib=smoothstep(.42,.5,abs(fract((vWP.x+vWP.z)*.5)-.5));q.rgb*=1.-.6*rib;gE+=vec3(.08,.62,1.)*2.2*smoothstep(.09,.05,abs(vWP.y-1.05))*smoothstep(1.2,2.2,length(vWN.xz)/max(.05,vWN.y));' : ''}
         float k=smoothstep(.25,.6,cl+(q.a-.5)*.5);c=mix(c,q.rgb,k);gN=normalize(mix(gN,nn,k));gR=mix(gR,${map.theme === 'metal' ? '.5' : '.9'},k);gM=mix(gM,${map.theme === 'metal' ? '.6' : '0.'},k);}
       c*=t.rgb*2.*t.a;
       ${map.theme === 'green' ? `
       // Cool grass in the hollows, ochre on exposed ridges. Ore keeps its silver colour.
       float meadow=(1.-cl)*(1.-w.a)*(1.-w.b);
       c*=mix(vec3(1.),mix(vec3(.60,.87,1.07),vec3(1.15,1.04,.88),smoothstep(.32,.67,nz.g+.025*vWP.y)),meadow);
       ` : ''}
       ${map.theme === 'metal' ? `for(int i=0;i<nPads;i++){vec2 q=p-pads[i].xy;float R=pads[i].z,o=max(max(abs(q.x),abs(q.y)),(abs(q.x)+abs(q.y))*.7637);if(o<R&&cl<.6){float an=atan(q.y,q.x),l=length(q);c=mix(c,vec3(.16,.175,.195)*(.6+lum*3.),.8);
          if(o>R-1.1&&o<R-.55){float st=step(.5,fract((q.x+q.y)*.5));c=mix(vec3(.025),vec3(.8,.42,.03),st)*(.75+.4*nf.r);gM=.1;gR=.6;}float ed=1.-smoothstep(.04,.08,abs(o-R+.3));gE+=vec3(1.,.42,.06)*ed*1.8;
          float rg=(1.-smoothstep(.05,.09,abs(l-R*.52)))*step(.12,fract(an*1.9099));c=mix(c,vec3(.75),rg*.8);float cr=(1.-smoothstep(.04,.08,min(abs(q.x),abs(q.y))))*step(R*.6,l)*step(l,R*.74);c=mix(c,vec3(.75),cr*.8);}}` : `
       float wet=(1.-smoothstep(wy+.1,wy+.75,vWP.y+nf.r*.4-.2))*step(-10.,wy);${map.lava ? 'gE+=vec3(1.4,.22,.02)*(1.-smoothstep(wy,wy+1.3,vWP.y))*.5;' : 'c*=mix(vec3(1.),vec3(.5,.52,.55),wet);gR=mix(gR,.35,wet);'}`}
       ${map.theme === 'lava' ? 'vec3 vc=vor(p*.4+nf.rg*.9);float hot=smoothstep(.5,.68,nz.b)*(1.-cl);float cr=smoothstep(.07,.0,vc.y+nf.b*.03)*hot;gE+=vec3(2.6,.42,.03)*cr*cr*1.6;c*=1.-.6*smoothstep(.16,.0,vc.y)*hot;' : ''}
       diffuseColor.rgb=c;}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(gR,.05,1.);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=gM;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(gN,0.)).xyz);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gE;');
  }, 'ground-' + map.theme);
  const ground = new THREE.Mesh(geo, gmat); ground.receiveShadow = true; ground.castShadow = true; group.add(ground);

  let water = null;
  if (map.water > -10) {
    water = new THREE.Mesh(new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2).translate(S / 2, map.water, S / 2), new THREE.ShaderMaterial({
      transparent: !map.lava, depthWrite: false,
      uniforms: { ...fogU, ht: { value: ht }, S: { value: S }, t: { value: 0 }, water: { value: map.water }, a: { value: col(T.water) }, b: { value: col(T.deep) }, skyC: { value: col(T.sky) }, sunD: { value: SUN } },
      vertexShader: 'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
      fragmentShader: `precision highp float;varying vec3 w;uniform sampler2D ht;uniform float S,t,water;uniform vec3 a,b,skyC,sunD;${NOISE}${FOG_GLSL}
      float H(vec2 p){p=clamp(p,vec2(0.),vec2(S-.001));vec2 i=floor(p),f=p-i;ivec2 q=ivec2(i);return mix(mix(texelFetch(ht,q,0).r,texelFetch(ht,q+ivec2(1,0),0).r,f.x),mix(texelFetch(ht,q+ivec2(0,1),0).r,texelFetch(ht,q+ivec2(1,1),0).r,f.x),f.y);}
      void main(){vec2 p=w.xz;float d=water-H(p);vec3 c;float al=1.;
      ${map.lava ? `float n=fbm(p*.22+vec2(t*.03,-t*.02)),m=fbm(p*.5-vec2(t*.05,t*.03)+n*2.);c=mix(b*.25,a*1.25,smoothstep(.3,.62,m));c+=vec3(1.,.75,.25)*smoothstep(.6,.78,m)*1.2;c=mix(c,vec3(.1,.03,.02),smoothstep(.52,.68,n)*.75);c+=a*.6*(1.-smoothstep(0.,.6,d));`
      : `vec2 e=vec2(.0045,0.);vec2 u1=p*.021+t*vec2(.006,.004),u2=mat2(.8,.6,-.6,.8)*p*.067-t*vec2(.011,.006),u3=mat2(.3,.95,-.95,.3)*p*.19+t*vec2(.02,-.014);
        #define W(o) (texture2D(noise,u1+o).g+texture2D(noise,u2+o).b*.45+texture2D(noise,u3+o).a*.2)
        float w0=W(vec2(0.));vec2 dw=vec2(W(e)-w0,W(e.yx)-w0);vec3 n=normalize(vec3(-dw.x*2.6,1.,-dw.y*2.6)),v=normalize(cameraPosition-w),l=normalize(sunD);
        float k=1.-exp(-max(d,0.)*.55);
        float ripple=texture2D(noise,p*.088+dw*.14+t*.004).a;
        float caustic=1.-smoothstep(.015,.09,abs(ripple-.52));
        c=mix(a*vec3(.85,1.5,1.38),b,k)+vec3(.15,.38,.32)*caustic*(1.-k);
        float fr=.03+.97*pow(1.-max(dot(n,v),0.),5.);vec3 rf=reflect(-v,n);vec3 sk=mix(skyC*1.25,skyC*.55,clamp(rf.y,0.,1.));c=mix(c,sk,clamp(fr*1.6+.07,0.,1.));
        float sp=pow(max(dot(rf,l),0.),220.);c+=vec3(1.,.93,.8)*sp*5.;c+=a*.35*smoothstep(.75,1.15,w0)*(1.-k);al=mix(.35,.96,k);al=max(al,fr);
        float fo=(1.-smoothstep(.0,.52,d-.13+sin(t*.8+w0*9.)*.15))*smoothstep(.35,.62,texture2D(noise,p*.16+t*.01).b);c=mix(c,vec3(.86,.93,.95),fo*.8);al=max(al,fo*.85);`}
      gl_FragColor=vec4(applyFog(c,p),al);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`
    }));
    water.renderOrder = 1; group.add(water);
  }
  return { group, water, mini, theme: T, dispose() { geo.dispose(); weights.dispose(); tint.dispose(); ht.dispose(); mt.dispose(); ground.material.dispose(); } };
}
