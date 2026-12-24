// The front, rounded bevels and sides share a contour for each slice.
function surface() {
  const mesh=[]
  for(const [id,points,index] of slices){
    const n=points.length
    if(!n)continue
    const vertex=(i,k)=>{
      const [x,y]=points[i], a=points[(i+n-1)%n],b=points[(i+1)%n]
      const theta=Math.min(k,9)*Math.PI/18, nx=b[1]-a[1], ny=a[0]-b[0], L=Math.hypot(nx,ny)
      const u=nx/L*Math.sin(theta),v=ny/L*Math.sin(theta), w=Math.cos(theta)
      return [x+.014*u,y+.014*v,k===10?-.185:.166+.014*w,u,v,w,id]
    }
    for(let i of index)mesh.push(...vertex(i,0))
    for(let i=0;i<n;i++)for(let k=0;k<10;k++){
      const j=(i+1)%n,a=vertex(i,k),b=vertex(j,k),c=vertex(i,k+1),d=vertex(j,k+1)
      mesh.push(...a,...c,...b,...c,...b,...d)
    }
  }
  return new Float32Array(mesh)
}
function renderer(c){
 const gl=c.getContext('webgl',{antialias:true,alpha:true,premultipliedAlpha:false})
 if(!gl) return null
 const p=gl.createProgram()
 function attach(type,src){
    const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(p,s)
 }
 attach(gl.VERTEX_SHADER,`
   precision highp float;
   attribute vec3 pos,normal;
   attribute float id;
   uniform vec2 scale;
   uniform float yaw,pitch,roll,spread,phase;
   varying vec3 v,n,local;
   varying float layer;
   mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
   void main(){
     vec3 q=pos,r=normal;
     local=q;layer=id;
     
     q.y+=(4.5-id)*spread;
     q.xz=rot(yaw)*q.xz;r.xz=rot(yaw)*r.xz;
     q.yz=rot(pitch)*q.yz;r.yz=rot(pitch)*r.yz;
     q.xy=rot(roll)*q.xy;r.xy=rot(roll)*r.xy;
     n=r;v=q;
     gl_Position=vec4(q.xy*scale/(1.0-q.z*.09),-q.z*.38,1.);
   }`)
 attach(gl.FRAGMENT_SHADER,`
   precision highp float;
   uniform float phase;
   varying vec3 v,n,local;
   varying float layer;
   float peak(float v,float w){return exp(-abs(v)*w);}
   float random(vec2 k){return fract(sin(dot(mod(k,256.),vec2(12.9898,78.233)))*43758.54);}
   void main(){
     vec3 N=normalize(n);
     float t=phase;
     vec3 view=normalize(vec3(0.,0.,6.)-v);
     vec3 R=reflect(-view,N);
     float x=v.x+.26*R.x;
     float y=v.y+R.y*.35;
     float a=x+.22*y+.24*sin(t*.71)-.085*sin(3.*y);
     float b=R.x+R.y*.5+v.y*.47;
     float d=local.y*1.35+.48*R.y+.28*x;
     float polish=.135+.22*cos(a*5.)+.16*sin(4.5*y-.8)+.20*cos(b*5.);
     polish+=.95*peak(a+.57,3.)+.78*peak(a-.68,4.2)+.32*peak(a+.37,18.);
     polish+=.40*peak(d-.59,8.)+.22*peak(d+.87,4.);
     polish-=.26*peak(a+.12,5.)+.15*peak(d+.5,5.);
     float edge=1.-abs(dot(N,view));
     float side=.09+.13*(1.+R.x)+.58*peak(R.y-.12,9.)+.52*peak(R.x+.76,7.)+.6*peak(b-.4,12.);
     float k=abs(N.z);
     float blend=smoothstep(.57,.97,k);
     float lum=mix(side,polish,blend);
     lum+=.46*pow(max(0.,1.-abs(R.z)),5.)+.14*edge;
     lum+=.32*peak(R.y+.49,14.)+.42*peak(R.x-.83,14.);
     lum*=mix(.42,1.,smoothstep(-.19,.175,local.z));
     lum+=.75*peak(local.z-.173,330.)+.33*peak(local.z-.168,370.);
     float streak=peak(v.x-.32*v.y-mod(t*.68,5.)+2.5,8.);
     lum+=streak*.32;
     lum-=.31*peak(a+.04,5.)+.21*peak(d+.1,7.);
     lum=lum>.8?.8+.23*(1.-exp(-4.*(lum-.8))):lum;
     vec3 silver=vec3(.96,.97,.98)*max(.054,lum);
     silver+=vec3(.027,.029,.031)*(1.-blend)+vec3(.045,.047,.049)*peak(a-.4,2.);
     silver+=vec3(.038,.042,.048)*pow(edge,3.);
     silver+=(random(gl_FragCoord.xy)-.5)*.018;
     gl_FragColor=vec4(silver,1.);
   }`)
 gl.linkProgram(p)
 if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p))
 gl.useProgram(p)
 const data=surface()
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
 gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
 for(const [key,sz,offset] of [['pos',3,0],['normal',3,3],['id',1,6]]){
   const i=gl.getAttribLocation(p,key)
   gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,sz,gl.FLOAT,false,28,offset*4)
 }
 const u={}
 for(const key of ['yaw','pitch','roll','scale','phase','spread'])u[key]=gl.getUniformLocation(p,key)
 gl.enable(gl.DEPTH_TEST)
 return (size,state)=>{
    gl.viewport(0,0,c.width,c.height)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.uniform2f(u.scale,size/c.width,size/c.height)
    
    for(const key of ['yaw','pitch','roll','phase','spread'])gl.uniform1f(u[key],state[key])
    gl.drawArrays(gl.TRIANGLES,0,data.length/7)
 }
}
// A vector version draws the same mark without WebGL.
function vectorView(c){
 const g=c.getContext('2d')
 return (size,s)=>{
    g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,c.width,c.height)
    g.translate(c.width/2,c.height/2);g.scale(size/2,-size/2);g.rotate(s.roll);g.scale(Math.cos(s.yaw),Math.cos(s.pitch))
    const grad=g.createLinearGradient(-1,-.3,1,.1)
    ;['#6f7078','#fff','#666675','#eaeaf6','#737482','#fff'].forEach((v,i)=>grad.addColorStop(i/5,v))
    for(const [k,poly] of slices){
      if(!poly.length)continue
      g.save();g.translate(0,s.spread*(4.5-k))
      g.beginPath();for(let point of poly)g.lineTo(...point)
      g.closePath();g.fillStyle=grad;g.fill()
      g.lineWidth=.009;g.strokeStyle='#c1c1c9';g.stroke()
      g.restore()
    }
 }
}
