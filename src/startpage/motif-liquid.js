// Motif "Liquid": smooth live fields, computed by a shader on the GPU, without pictures and without network.
//   chrome  - liquid chrome: metallic ripple with glints, slowly flowing;
//   aurora  - northern lights: vertical curtains of light and twinkling stars;
//   ink     - ink in water: clouds of color spread in dark depth.
// Lightness: one full-screen pass, the canvas internal size is half the screen (a soft picture and a quarter of the pixels), 30 frames
// a second. No WebGL: the canvas stays empty, the theme is still readable by its palette. Settings (shared/theme.ts -> MOTIF_SETTINGS.liquid):
// kind, colors bg/color1/color2/color3, speed 0.2...2, contrast 0.5...1.5.
MOTIFS.liquid = { create(c0, nn, oo) {
  // The page's shared canvas already got a 2D context (motif.js clears it before starting any motif), and a canvas can have only one
  // context type: WebGL on it will return null. So the shader draws on ITS OWN neighbor canvas of the same size and with the same readability mask.
  const c = c0.cloneNode(false); c.removeAttribute('id'); c.removeAttribute('data-motif')
  const cs = getComputedStyle(c0)
  c.style.cssText = `position:${cs.position};inset:0;width:100%;height:100%;pointer-events:none;-webkit-mask-image:${cs.webkitMaskImage};mask-image:${cs.maskImage}`
  c0.after(c)
  const gl = c.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
  if (!gl) { c.remove(); return { stop() {}, resize() {} } }
  const col = (kk, req) => { const s = typeof nn[kk] === 'string' && /^#[0-9a-f]{6}$/i.test(nn[kk]) ? nn[kk] : req; return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) }
  const KINDS = ['chrome', 'aurora', 'ink']
  const V = Math.max(0, KINDS.indexOf(nn.kind))
  const SPD = Math.min(2, Math.max(0.2, nn.speed ?? 1)), CONTRAST = Math.min(1.5, Math.max(0.5, nn.contrast ?? 1))
  const vs = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'
  const fs = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 R; uniform float t,V,K; uniform vec3 bg,c1,c2,c3;
// A hash without sin of large arguments: sin(dot(p,...)*43758) loses precision on hardware and software GL at |p| > ~30, and the noise came out as "bricks"
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s;}
void main(){
  vec2 uv=gl_FragCoord.xy/R.xy; vec2 p=(gl_FragCoord.xy-.5*R.xy)/R.y;
  vec3 col=bg;
  if(V<.5){ // liquid chrome: twice-warped noise, glint bands by value
    vec2 q=vec2(fbm(p*1.4+t*.05),fbm(p*1.4+vec2(5.2,1.3)-t*.04));
    vec2 r=vec2(fbm(p*1.8+q*2.4+vec2(1.7,9.2)+t*.06),fbm(p*1.8+q*2.4+vec2(8.3,2.8)-t*.05));
    float v=fbm(p*1.6+r*2.2);
    float band=pow(abs(sin(v*11.+t*.15)),.7);
    float spec=pow(max(0.,sin(v*22.+r.x*6.)),12.);
    col=mix(bg,c1,smoothstep(.2,.9,v))*(.55+.6*band)+c2*spec*.75+c3*pow(band,6.)*.4;
  } else if(V<1.5){ // northern lights
    float x=p.x*1.6+.6*fbm(vec2(p.x*1.5,t*.08));
    float curtain=fbm(vec2(x*2.2,t*.12))*smoothstep(-.35,.45,p.y)*smoothstep(1.,.15,p.y+.2*fbm(vec2(p.x*3.,t*.2)));
    float rays=.6+.4*sin(x*38.+fbm(vec2(x*5.,t*.3))*6.);
    float k2=clamp(curtain*rays*1.9,0.,1.);
    col=bg+mix(c1,c2,smoothstep(-.3,.6,p.y))*k2+c3*pow(k2,3.)*.5;
    float sd=h(floor(gl_FragCoord.xy/3.)); col+=vec3(.9)*step(.9985,sd)*(.4+.6*sin(t*2.+sd*90.))*smoothstep(-.1,.4,p.y);
  } else if(V<2.5){ // ink in water
    vec2 q=vec2(fbm(p*1.6+t*.04),fbm(p*1.6+vec2(3.1,7.7)-t*.035));
    float a=fbm(p*1.9+q*2.6+t*.03), b=fbm(p*2.4-q*2.1+vec2(4.4,1.1)-t*.04);
    col=bg+c1*smoothstep(.45,.95,a)*1.1+c2*smoothstep(.5,1.,b)*.9+c3*smoothstep(.7,1.05,a*b*2.2)*.8;
    col*=.75+.25*smoothstep(1.1,.2,length(p));
  }
  col=(col-.5)*K+.5; col=clamp(col,0.,1.);
  gl_FragColor=vec4(col,1.);
}`
  const shader = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); return gl.getShaderParameter(x, gl.COMPILE_STATUS) ? x : null }
  const a = shader(gl.VERTEX_SHADER, vs), b = shader(gl.FRAGMENT_SHADER, fs)
  if (!a || !b) return { stop() {}, resize() {} }
  const pr = gl.createProgram(); gl.attachShader(pr, a); gl.attachShader(pr, b); gl.linkProgram(pr)
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return { stop() {}, resize() {} }
  gl.useProgram(pr)
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const at2 = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(at2); gl.vertexAttribPointer(at2, 2, gl.FLOAT, false, 0, 0)
  const uu = (nameText) => gl.getUniformLocation(pr, nameText)
  gl.uniform1f(uu('V'), V); gl.uniform1f(uu('K'), CONTRAST)
  gl.uniform3fv(uu('bg'), col('background', '#05060a')); gl.uniform3fv(uu('c1'), col('color1', '#8aa0c0')); gl.uniform3fv(uu('c2'), col('color2', '#e0e8ff')); gl.uniform3fv(uu('c3'), col('color3', '#ffffff'))
  const uR = uu('R'), uT = uu('t')
  let loop = null
  const size = () => {
    const mm = oo.thumbnail ? 1 : 0.4 // less than a quarter of the screen pixels: the field is soft by nature, and on integrated i3 graphics this is the difference between "background" and "fan"
    c.width = Math.max(2, Math.round((c.clientWidth || innerWidth) * mm)); c.height = Math.max(2, Math.round((c.clientHeight || innerHeight) * mm))
    gl.viewport(0, 0, c.width, c.height); gl.uniform2f(uR, c.width, c.height)
  }
  let previousOne2 = 0
  const frame = (ms, forced) => { if (!forced && ms - previousOne2 < 33) return; previousOne2 = ms; gl.uniform1f(uT, ((ms / 1000) * SPD) % 600); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4) } // no more than ~30 frames a second
  size(); frame(3000, true)
  addEventListener('resize', size)
  if (!oo.thumbnail && !matchMedia('(prefers-reduced-motion: reduce)').matches) loop = startLoop(c, (tt) => frame(tt), { slowly: oo.slow || (() => false) })
  return { stop() { loop?.stop(); removeEventListener('resize', size); gl.getExtension('WEBGL_lose_context')?.loseContext(); c.remove() }, stopLoop() { loop?.stop(); loop = null }, resize() { size() } }
} }
