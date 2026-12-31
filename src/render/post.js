// Final image: contact shading from depth, bloom, tone mapping, then a gentle colour grade.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const GRADE = { // [shadow tint, highlight tint, saturation, contrast]
  green: [[0.0, 0.025, 0.052], [1.055, 1.01, 0.955], 1.03, 1.105], desert: [[0.012, 0.004, 0.022], [1.05, 1.0, 0.92], 1.05, 1.08], ice: [[0.0, 0.01, 0.03], [1.02, 1.0, 0.98], 1.08, 1.1],
  tropic: [[0.0, 0.014, 0.026], [1.03, 1.0, 0.95], 1.1, 1.06], lava: [[0.014, 0.0, 0.018], [1.06, 0.98, 0.9], 1.08, 1.1], metal: [[0.0, 0.023, 0.061], [1.04, 1.0, 0.98], 1.1, 1.14],
};

// The compact HDR format needs an extension that some phones lack. Without it, use the next best buffer.
const hdr = r => { const gl = r.getContext(); return gl.getExtension('EXT_color_buffer_float') ? { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } : gl.getExtension('EXT_color_buffer_half_float') ? { type: THREE.HalfFloatType } : { type: THREE.UnsignedByteType }; };
export class Post {
  constructor(r, cam) {
    this.r = r; this.cam = cam; this.rt = new THREE.WebGLRenderTarget(4, 4, { ...hdr(r), samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.aoRT = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false });
    this.ao = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { d: { value: this.rt.depthTexture }, P: { value: new THREE.Matrix4() }, I: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() } }, vertexShader: VS, fragmentShader: `
      precision highp float;varying vec2 v;uniform sampler2D d;uniform mat4 P,I;uniform vec2 px;
      vec3 vp(vec2 u){u=(floor(u/px)+.5)*px;vec4 q=I*vec4(vec3(u,texture2D(d,u).r)*2.-1.,1.);return q.xyz/q.w;}
      void main(){
        // A half-resolution sample falls on a depth texel boundary at even sizes.
        // Centre the full stencil before differencing, including on flat ground.
        vec2 uv=(floor(v/px+.01)+.5)*px;
        vec3 p=vp(uv),a=vp(uv+vec2(px.x,0.))-p,a2=p-vp(uv-vec2(px.x,0.)),b=vp(uv+vec2(0.,px.y))-p,b2=p-vp(uv-vec2(0.,px.y));
        vec3 n=normalize(cross(abs(a.z)<abs(a2.z)?a:a2,abs(b.z)<abs(b2.z)?b:b2));
        float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832,o=0.;
        for(int i=0;i<8;i++){float t=(float(i)+.5)/8.,g=j+float(i)*2.39996,R=mix(.12,1.7,t*t);vec4 q=P*vec4(p+n*.06+vec3(cos(g),sin(g),0.)*R,1.);vec2 u=q.xy/q.w*.5+.5;vec3 e=vp(u)-p;float l=length(e);o+=max(0.,dot(n,e)/(l+1e-3)-.12)*(1.-smoothstep(.4,3.2,l));}
        gl_FragColor=vec4(vec3(clamp(1.-o/8.*2.35,0.,1.)),1.);}` });
    this.quad = new FullScreenQuad(this.ao);
    // Keep the bloom pyramid small. Filter out ordinary daylight before
    // downsampling so a tracer can glow without washing out the entire field.
    this.glow = Array.from({ length: 4 }, () => new THREE.WebGLRenderTarget(2, 2, { ...hdr(r), depthBuffer: false }));
    this.down = new THREE.ShaderMaterial({
      depthWrite: false, depthTest: false, vertexShader: VS,
      uniforms: { src: { value: null }, stepUV: { value: new THREE.Vector2() }, threshold: { value: 0 } },
      fragmentShader: `
        varying vec2 v;
        uniform sampler2D src;
        uniform vec2 stepUV;
        uniform float threshold;
        vec3 tap(vec2 offset) {
          vec3 c=texture2D(src,v+offset).rgb;
          float peak=max(max(c.r,c.g),c.b);
          return threshold==0. ? c : min(c,vec3(10.))*smoothstep(threshold,threshold+.65,peak);
        }
        void main(){
          vec2 a=stepUV,b=vec2(a.x,-a.y);
          gl_FragColor=vec4(.25*(tap(a)+tap(-a)+tap(b)+tap(-b)),1.);
        }`
    });
    this.grade = new THREE.ShaderMaterial({
      depthWrite: false, depthTest: false, vertexShader: VS,
      uniforms: {
        sceneColor: { value: this.rt.texture }, ao: { value: this.aoRT.texture },
        closeGlow: { value: this.glow[1].texture }, farGlow: { value: this.glow[3].texture },
        px: { value: new THREE.Vector2() }, sh: { value: new THREE.Vector3() },
        hi: { value: new THREE.Vector3() }, k: { value: new THREE.Vector2() }
      },
      fragmentShader: `
        varying vec2 v;
        uniform sampler2D sceneColor,ao,closeGlow,farGlow;
        uniform vec2 px,k;
        uniform vec3 sh,hi;
        void main(){
          vec2 x=vec2(px.x,0.), y=vec2(0.,px.y);
          vec3 c=texture2D(sceneColor,v).rgb;
          vec3 b=.25*(texture2D(sceneColor,v+x).rgb+texture2D(sceneColor,v-x).rgb+
                      texture2D(sceneColor,v+y).rgb+texture2D(sceneColor,v-y).rgb);
          // Multisampling handles edges. Sharpen only the texture inside each plate.
          vec3 diff=abs(c-b);
          float edge=smoothstep(.06,.32,max(diff.r,max(diff.g,diff.b)));
          c=max(vec3(0.),mix(c,b,-.22*(1.-edge)));
          vec2 u=px*vec2(1.,-1.);
          float a=.25*(texture2D(ao,v+u).r+texture2D(ao,v-u).r+texture2D(ao,v+px).r+texture2D(ao,v-px).r);
          c*=mix(vec3(.08,.13,.21),vec3(1.),a);
          c+=texture2D(closeGlow,v).rgb*.19+texture2D(farGlow,v).rgb*.28;
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          c=gl_FragColor.rgb;
          float l=dot(c,vec3(.3,.59,.11));
          c=mix(vec3(l),c,k.x);
          c=mix(c,c*c*(3.-2.*c),(k.y-1.)*3.);
          c=c*mix(vec3(1.),hi,l)+sh*(1.-l);
          vec2 q=v-.5;
          gl_FragColor=vec4(c*(1.-dot(q,q)*.36),1.);
        }`
    });
  }
  theme(t) {
    const g = GRADE[t] || GRADE.green, u = this.grade.uniforms;
    u.sh.value.set(...g[0]); u.hi.value.set(...g[1]); u.k.value.set(g[2], g[3]);
    this.threshold = t === 'ice' ? 1.9 : 1.2;
  }
  resize(w, h, pr) {
    const W = Math.max(1, Math.floor(w * pr)), H = Math.max(1, Math.floor(h * pr));
    this.rt.setSize(W, H);
    this.glow.forEach((target, i) => target.setSize(Math.max(1, W >> (i + 1)), Math.max(1, H >> (i + 1))));
    this.aoRT.setSize(this.glow[0].width, this.glow[0].height);
    this.ao.uniforms.px.value.set(1 / W, 1 / H);
    this.grade.uniforms.px.value.set(1 / W, 1 / H);
  }
  samples(n) { if (this.rt.samples !== n) { this.rt.samples = n; this.rt.dispose(); } }
  pass(material, target) {
    this.quad.material = material;
    this.r.setRenderTarget(target);
    this.quad.render(this.r);
  }
  render(scene) {
    this.r.setRenderTarget(this.rt);
    this.r.render(scene, this.cam);
    this.ao.uniforms.P.value.copy(this.cam.projectionMatrix);
    this.ao.uniforms.I.value.copy(this.cam.projectionMatrixInverse);
    this.pass(this.ao, this.aoRT);
    let src = this.rt;
    const u = this.down.uniforms;
    for (const target of this.glow) {
      const first = src === this.rt, offset = first ? 0.5 : 1.25;
      u.src.value = src.texture;
      u.threshold.value = first ? this.threshold : 0;
      u.stepUV.value.set(offset / src.width, offset / src.height);
      this.pass(this.down, target);
      src = target;
    }
    this.pass(this.grade, null);
  }
}
