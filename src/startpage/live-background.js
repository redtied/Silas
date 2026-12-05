// The "live picture": animates a still picture with a shader, without video and without network.
//  - clouds slowly breathe and drift (a soft distortion of the upper part);
//  - the sea goes in waves, stronger at the front edge, and glints play on the water where the picture is light;
//  - the ship rocks around its hull (a rotation of a part of the picture with a soft edge) and slightly rises on the wave;
//  - the whole frame shifts slightly, as in a ship's motion.
// Pictures without a sea (sea = 0, horizon = 1) get only the breathing of light and a light drift: "The Last Supper", "The School of Athens".
//
// WHY BYTES OVER IPC. WebGL does not accept a picture from file:// (the origin is considered foreign and "dirty"), so main gives
// the file bytes, and we build a blob: from them, which is of the same origin, and the texture loads.
// WHY LIGHT. One full-screen pass, the internal size no more than 1280 px on the long side (an oil painting
// does not need sharpness, while an i3 with 8 GB needs lightness), 30 frames a second, paused in a hidden window.
const BACKGROUND_LIVE = {
  async create(layer, ff) {
    const bytes = await window.silasTheme?.bytes?.(ff.file)
    if (!bytes) return null
    const url = URL.createObjectURL(new Blob([bytes], { type: /\.png$/i.test(ff.file) ? 'image/png' : 'image/jpeg' }))
    const picture = new Image()
    try { await new Promise((ok, no) => { picture.onload = ok; picture.onerror = no; picture.src = url }) } catch { URL.revokeObjectURL(url); return null }
    URL.revokeObjectURL(url)
    const c = document.createElement('canvas'); c.className = 'background-live'
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'
    const gl = c.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
    if (!gl) return null
    const vertex = 'attribute vec2 a;varying vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}'
    const fragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v; uniform sampler2D T; uniform vec2 R; uniform float A,t,S,H,KR,Z,E; uniform vec2 K,P;
float lum(vec3 c){return dot(c,vec3(.3,.59,.11));}
float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
// dust motes in a light ray: three cell layers, in some cells a dot floats and slowly rises
float motes(vec2 s){
  float a=0.;
  for(int i=0;i<3;i++){
    float f=float(i); vec2 g=s*vec2(R.x/R.y,1.)*(8.+f*6.); g.y-=t*(.04+.025*f); g.x+=sin(t*.17+f)*.5;
    vec2 id=floor(g), fr=fract(g)-.5; float h=hs(id+f*17.);
    vec2 o=(vec2(hs(id*1.7+f),hs(id*2.3+f))-.5)*.55+.09*vec2(sin(t*.6+h*6.28),cos(t*.5+h*5.1));
    a+=smoothstep(.075,.0,length(fr-o))*step(.6,h)*(.45+.55*sin(t*1.1+h*40.));
  }
  return a;
}
void main(){
  vec2 s=vec2(v.x,1.-v.y);
  // cover mode + zoom; the camera slowly "breathes" and drifts: the motion is visible at once, without staring
  vec2 sc=vec2(min(1.,(R.x/R.y)/A),min(1.,A/(R.x/R.y)))/(Z*(1.+.045*S*sin(t*.13)));
  vec2 u=P*(1.-sc)+s*sc;
  u+=S*vec2(.012*sin(t*.083),.008*cos(t*.071));
  float mor=smoothstep(H-.004,H+.03,u.y)*(1.-step(.999,H));
  float sky=1.-mor;
  // sky: clouds drift and sway
  u+=sky*S*vec2(.006*sin(u.y*7.+t*.23)+.0035*sin(u.y*19.-t*.15)+.003*sin(t*.1),.004*cos(u.x*6.+t*.19));
  // sea: running waves, bigger up close
  float g=clamp((u.y-H)/(1.-H+.001),0.,1.);
  u.y+=mor*S*(.004+.014*g)*sin(u.x*34.+t*1.3+g*9.)+mor*S*.002*g*sin(u.x*79.-t*1.9);
  u.x+=mor*S*(.003+.010*g)*sin(u.y*58.-t*1.0);
  // ship: rocking around the hull, drift back and forth, fading toward the radius edge
  if(KR>0.){
    vec2 q=(u-K)*vec2(A,1.); float d=length(q);
    float w=1.-smoothstep(KR*.5,KR,d);
    float a=S*w*(.034*sin(t*.85)+.014*sin(t*1.9+.7));
    float cs=cos(a),sn=sin(a);
    q=vec2(cs*q.x-sn*q.y,sn*q.x+cs*q.y);
    u=K+q/vec2(A,1.);
    u.y+=S*w*.005*sin(t*1.05);
    u.x+=S*w*.006*sin(t*.31);
  }
  vec3 c=texture2D(T,clamp(u,0.,1.)).rgb;
  float L=lum(c);
  // glints on the water where the picture is light
  float spark=mor*S*pow(L,2.2)*.5*(.5+.5*sin(u.x*210.+t*2.6+sin(u.y*90.-t*1.3)*3.))*(.5+.5*sin(u.y*150.-t*2.1));
  c+=c*spark;
  c*=1.+S*.05*sin(t*.6+u.x*3.)*(1.-.5*mor);
  if(E>.5&&E<1.5){ // candles: a warm flicker of the whole frame, vignette breathing, dust motes
    float fl=1.+S*.09*(.6*sin(t*6.1)+.4*sin(t*9.7+1.3)+.3*sin(t*2.3));
    c*=fl; c*=1.-S*.28*smoothstep(.35,1.,length(s-.5)*1.35+.05*sin(t*.5));
    c+=vec3(1.,.82,.5)*motes(s)*S*.55*(.4+L);
  }
  if(E>2.5){ // twinkling of stars and lights: light spots in the sky flare and fade, each at its own rhythm
    float cell=hs(floor(u*90.));
    float tw=pow(max(L-.28,0.),1.6)*(.55+.45*sin(t*(1.4+cell*2.2)+cell*40.))*S*1.6;
    c+=c*tw*(sky*.9+.35);
  }
  if(E>1.5&&E<2.5){ // light rays from above and dust motes
    float r=pow(max(0.,.5+.5*sin(dot(s,vec2(8.,-3.5))+t*.3)),5.)*smoothstep(.95,.0,s.y);
    c+=vec3(1.,.9,.7)*r*S*.2;
    c+=vec3(1.,.9,.7)*motes(s)*S*.5*(.3+L);
  }
  gl_FragColor=vec4(c,1.);
}`
    const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null }
    const vs = shader(gl.VERTEX_SHADER, vertex), fs = shader(gl.FRAGMENT_SHADER, fragment)
    if (!vs || !fs) return null
    const pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr)
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null
    gl.useProgram(pr)
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    const aa = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(aa); gl.vertexAttribPointer(aa, 2, gl.FLOAT, false, 0, 0)
    const cur = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, cur)
    // Without mipmaps and with clamping at the edge: the texture is not a power of two (WebGL1 otherwise gives a black screen)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // We shrink a very large picture to 2560 on the long side: the screen needs no more, and a weak machine's video memory is not rubber
    let src2 = picture
    const mm = Math.max(picture.naturalWidth, picture.naturalHeight)
    if (mm > 2560) { const k = 2560 / mm; const t2 = document.createElement('canvas'); t2.width = Math.round(picture.naturalWidth * k); t2.height = Math.round(picture.naturalHeight * k); t2.getContext('2d').drawImage(picture, 0, 0, t2.width, t2.height); src2 = t2 }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src2)
    const uu = (nameText) => gl.getUniformLocation(pr, nameText)
    gl.uniform1i(uu('T'), 0)
    gl.uniform1f(uu('A'), picture.naturalWidth / picture.naturalHeight)
    gl.uniform1f(uu('S'), Math.min(1, Math.max(0, ff.live ?? 0.6)))
    gl.uniform1f(uu('H'), ff.horizon ?? 1)
    gl.uniform1f(uu('KR'), ff.kr ?? 0)
    gl.uniform1f(uu('E'), ff.effect === 'candle' ? 1 : ff.effect === 'rays' ? 2 : ff.effect === 'twinkle' ? 3 : 0)
    gl.uniform1f(uu('Z'), 1 + (ff.zoom ?? 0))
    gl.uniform2f(uu('K'), ff.kx ?? 0.5, ff.ky ?? 0.5)
    gl.uniform2f(uu('P'), (ff.x ?? 50) / 100, (ff.y ?? 50) / 100)
    const uR = uu('R'), uT = uu('t')
    const size = () => {
      const zoom = Math.min(1, 1280 / Math.max(layer.clientWidth || innerWidth, layer.clientHeight || innerHeight))
      c.width = Math.max(2, Math.round((layer.clientWidth || innerWidth) * zoom)); c.height = Math.max(2, Math.round((layer.clientHeight || innerHeight) * zoom))
      gl.viewport(0, 0, c.width, c.height); gl.uniform2f(uR, c.width, c.height)
    }
    // Time modulo 600 s: sin of a large number on mediump gives steps and "shaking"
    const frame = (ms) => { gl.uniform1f(uT, (ms / 1000) % 600); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4) }
    layer.append(c); size(); frame(1500)
    const loop = typeof startLoop === 'function'
      ? startLoop(c, (ms) => frame(performance.now()), { slowly: () => document.documentElement.classList.contains('slow') })
      : null
    addEventListener('resize', size)
    const kind = { stop() { loop?.stop(); removeEventListener('resize', size); gl.getExtension('WEBGL_lose_context')?.loseContext(); c.remove() }, frame, canvas: c } // the frame and canvas are for the test bench check
    BACKGROUND_LIVE.last = kind
    return kind
  },
}
