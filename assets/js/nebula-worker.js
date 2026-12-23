import {drawCarina} from './carina.js';
import {drawRings,ringShader} from './workshop-rings.js';

// Separate fragment programs share a deterministic noise texture and the same star field.
function createRenderer(canvas,source) {
  const gl = canvas.getContext('webgl2', {antialias:false, alpha:false, depth:false, stencil:false, preserveDrawingBuffer:true});
  if (!gl) throw Error('当前设备未启用 WebGL 2');
  const program=gl.createProgram();
  function shader(kind, src) {
    const s=gl.createShader(kind);
    gl.shaderSource(s,src);
    gl.compileShader(s);
    gl.attachShader(program,s);
    gl.deleteShader(s);
    return s;
  }
  const vs=shader(gl.VERTEX_SHADER, `#version 300 es
  void main() {
    vec2 a=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(a*2.0-1.0,0.,1.);
  }`);
  const fs=shader(gl.FRAGMENT_SHADER,sharedShader+source);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getShaderInfoLog(vs)+gl.getShaderInfoLog(fs)+gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const tex=gl.createTexture(), raw=new Uint8Array(256*256*4);
  let state=7904331;
  for(let i=0;i<raw.length;i++){
    state ^= state<<13; state ^= state>>>17; state ^= state<<5;
    raw[i]=state>>>24;
  }
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,raw);
  return {gl,program,tex};
}

const sharedShader=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D T;
out vec4 frag;
#define sat(x) clamp(x,0.,1.)
const mat2 twist = mat2(.8,.6,-.6,.8);
float sq(float x) { return x*x; }
float gauss(float x) { return exp2(-x*x); }
float len2(vec2 p) { return dot(p,p); }
float ellipse(vec2 p, vec2 r) { return exp2(-len2(p/r)); }
vec2 turn(vec2 p,float a) { return mat2(cos(a),-sin(a),sin(a),cos(a))*p; }
float aa;
// Four independent value-noise channels in one texture lookup.
vec4 ns(vec2 p) {
  vec2 f=fract(p);
  return textureLod(T,(floor(p)+f*f*(3.-2.*f)+.5)/256.,0.)*2.-1.;
}
vec4 cloud(vec2 p, int n, float decay) {
  vec4 v=vec4(0.);
  float a=.63;
  for(int i=0;i<n;i++) {
    v+=a*ns(p);
    p=twist*p*2.035+vec2(17.3,9.1);
    a*=decay;
  }
  return v;
}
// Advect each successive octave slightly differently to break up the filaments.
vec4 plume(vec2 p, int n, float shear) {
  vec4 f=vec4(0.);
  float w=.57;
  for(int i=0;i<n;i++){
    vec4 q=ns(p);
    f+=w*q;
    p=twist*(p*2.05+shear*q.zw)+vec2(11.37,15.9);
    w*=.625;
  }
  return f;
}
vec4 hash(vec2 p) {
  uvec4 i=uvec4(ivec4(p.xyxy));
  i=(i.xzxz*1664525u+i.ywyw*1013904223u)^uvec4(394511u,31337u,10799u,50207u);
  i=(i^(i>>16u))*0x7feb352du;
  i=(i^(i>>15u))*0x846ca68bu;
  return vec4(i^(i>>16u))*(1./4294967296.);
}
vec3 temperature(float t){
  return mix(mix(vec3(1.12,.66,.35),vec3(1.,.94,.84),smoothstep(.03,.35,t)),
    vec3(.35,.58,1.32),smoothstep(.41,.98,t));
}
// Analytic point-spread functions. Bright stars have airy haloes and fine diffraction.
vec3 pointLight(vec2 p,float luminosity,vec3 tint,float reach) {
  p=turn(p,.20)*1000.;
  float d=length(p);
  float s=max(aa*.43,1.05);
  float a=1./(1.+sq(d/s));
  float spike=exp(-min(abs(p.x),abs(p.y))*1.35)*exp(-d/(reach*.38));
  float wing=exp(-d/(reach*.52))*.046+exp(-d/5.3)*.16;
  return luminosity*(tint*(a*.94+spike*.16+wing)+vec3(.6)*gauss(d/(s*1.12)));
}
vec3 field(vec2 p, float count, float size, float abundance, float energy) {
  vec2 u=p*count;
  vec4 h=hash(floor(u));
  if(h.z>abundance) return vec3(0.);
  vec2 delta=(fract(u)-.07-h.xy*.86)*(1000./count);
  float k=h.z/max(.000001,abundance);
  float hot=pow(k,12.);
  float r=size*(.65+hot*1.42);
  float s=sq(r)+sq(aa*.445);
  float d2=len2(delta);
  float pin=exp2(-d2/s)*sq(r)/s;
  float halo=.068*exp2(-d2/(s*9.))+.009*exp2(-d2/(s*39.));
  return temperature(h.w)*energy*(.42+.74*k+hot*2.3)*(pin+halo);
}
vec3 stars(vec2 p,float density) {
  return field(p+2.7,44.,.64,.29,1.05)
       + field(p+8.3,125.,.37,.39,.96)
       + field(p+22.5,258.,.28,.24+.56*density,.76)
       + field(p+12.7,445.,.21,.08+.85*density,.74);
}
`;

const skyShader=`
uniform vec2 res;
uniform int scene, lights;
uniform vec4 coords[8];

// The five nebula compositions share four turbulence passes and a star field.
vec2 z;
vec4 v, f, g, h;
float starSeed, density;
vec3 strength;
void layers(vec2 p){
  vec2 u=vec2(0.);
  int n=0;
  float k=0.;
  if(scene==1){ z=turn(p-vec2(.07,.03),-.54); u=z*2.7+6.21; n=6; k=.57; }
  else if(scene==2){ z=turn(p+vec2(.038,.0),-1.05); u=z*2.8+vec2(8.52,4.31); n=7; k=.61; }
  else if(scene==3){ z=turn(p-vec2(-.018,.021),.42)*vec2(.83,1.2); u=z*4.+5.1; n=6; k=.51; }
  else if(scene==4){ z=turn(p+vec2(.025,.054),-.56); u=z*3.2+17.28; n=7; k=.58; }
  else if(scene==5){ z=turn(p,.261); u=z*2.48+27.19; n=6; k=.5; }
  v=cloud(u,n,k);
  if(scene==1){ u=(z+.13*v.xy)*vec2(3.9,7.2)+vec2(8.95,21.8); n=9; k=.48; }
  else if(scene==2){ u=(z+v.wy*.15)*vec2(4.,6.5)+12.56; n=9; k=.57; }
  else if(scene==3){ u=(z+.054*v.xy)*7.9+17.2; n=8; k=.52; }
  else if(scene==4){ u=z*vec2(7.4,4.3)+1.14*v.xy+6.21; n=8; k=.56; }
  else if(scene==5){ u=z*vec2(4.,6.)+.76*v.xz+3.14; n=9; k=.49; }
  f=plume(u,n,k);
  if(scene==1){ u=(z+.067*v.zw+.026*f.xy)*vec2(9.,18.); n=7; k=.48; }
  else if(scene==2){ u=z*vec2(9.,15.)+v.xz*1.55+f.xy*.55; n=8; k=.61; }
  else if(scene==3){ u=z*23.+f.wy*.55; n=7; k=.45; }
  else if(scene==4){ u=z*vec2(18.,12.)+.68*f.yw; n=7; k=.52; }
  else if(scene==5){ u=z*vec2(9.,17.)+1.15*v.wy+.62*f.yx; n=7; k=.39; }
  g=plume(u,n,k);
  if(scene==1){ u=vec2((z.x+.13*v.x)*3.7,((z.y+.13*v.y)+.038*f.x+.015*g.z)*63.); n=6; k=.67; }
  else if(scene==2){ u=(z+.026*g.yz)*vec2(27.,17.); n=6; k=.69; }
  else if(scene==3){ u=(z/max(length(z),.0001))*25.5+1.91*f.yx+g.wx*.41; n=5; k=.67; }
  else if(scene==4){ u=z*vec2(65.,44.)+.65*g.xy; n=5; k=.62; }
  h=vec4(0.); if(scene!=5) h=cloud(u,n,k);
}
// Reflection nebula, striations in blue dust and deep irregular cavities.
vec3 reflection(vec2 p){
  vec2 b=z+.13*v.xy;
  float veil=exp2(v.x*.73+f.y*1.33+g.x*.81+h.w*.51);
  float r=length(z);
  float shell=length((b+f.xw*.066)*vec2(1.14,1.42));
  float cloudlight=.59*gauss((shell-.23)*7.3)+.26*gauss((shell-.4)*8.)+.23;
  float flare=.31+.57*gauss((b.y+.28*b.x+f.x*.044)*10.);
  float flux=gauss(r*3.9)*1.2+.19*gauss(r*1.8)+1.38*gauss(r*13.);
  float extinction=exp2(f.z*2.6+g.w*1.38+v.z*1.35+h.y*.34);
  float shadow=(1.08+.12*f.y)*extinction*smoothstep(.008,.182,r);
  vec3 c=vec3(.009,.016,.036);
  c+=vec3(.169,.078,.046)*exp2(v.w+f.x*.96+g.z*.74)*(.33+.68*gauss((shell-.44)*7.));
  vec3 blue=mix(vec3(.041,.176,.62),vec3(.28,.65,1.2),gauss(r*4.5));
  vec3 scatter=blue*flux*cloudlight*veil*(.61+flare*.83);
  float curtain=exp2(f.x*1.7+g.z*.94+.56*h.y)*gauss((b.y+.095)*6.);
  c+=scatter+vec3(.07,.158,.35)*curtain;
  c*=exp(-vec3(.71,.8,.89)*shadow);
  c+=vec3(.042,.071,.135)*exp2(.8*f.y+.42*g.x)*flux;
  c+=vec3(.026,.023,.032)*exp2(v.w+g.y);
  starSeed=18.82; density=.53; strength=vec3((.31+.77*exp(-shadow)));
  c+=pointLight(z,11.5,vec3(.62,.91,1.3),91.);
  return c;
}


// Magenta emission and a ragged, slanted belt of obscuring gas.
vec3 orchid(vec2 p){
  vec2 b=z+v.wy*.15;
  float arm=b.y+.105*sin(5.4*b.x+.81)+f.x*.082+g.y*.041;
  float d=arm+.022*h.x;
  float wave=gauss(d*4.)*exp2(f.w+v.y+g.x*.82+h.y*.36);
  float line=.34*gauss(d*60.)+.16*gauss((d+.039+g.w*.018)*42.);
  float back=ellipse(z+vec2(.12,-.13),vec2(.41,.24))*exp2(v.z+f.y+g.z*.7);
  float core=ellipse(z-vec2(.05,-.052),vec2(.2,.169));
  vec3 c=vec3(.009,.007,.028)+vec3(.032,.027,.127)*exp2(v.x+f.w+.56*g.z);
  c+=vec3(.63,.054,.12)*back+vec3(.74,.083,.32)*wave;
  c+=vec3(.54,.37,.75)*core*exp2(v.x+f.x+g.y);
  float dust=(.5*gauss((d+.12)*5.)+1.21*gauss((d-.085)*12.))*exp2(1.88*f.z+1.3*g.x+.61*h.y);
  c*=exp(-vec3(1.01,1.28,1.04)*dust);
  c+=vec3(1.38,.67,.65)*line*exp2(f.y+g.w*.71+h.w*.38);
  c+=vec3(.107,.24,.63)*gauss((d+.215)*9.)*exp2(1.29*f.z+g.y*1.02+h.w*.49);
  c+=vec3(.031,.011,.043)*exp2(v.z+g.w*.66);
  starSeed=51.4; density=.44; strength=vec3((.35+.66*exp(-dust)));
  return c;
}


// A ruptured shell of oxygen with a red hydrogen shock front.
vec3 remnant(vec2 p){
  vec2 b=z+.054*v.xy;
  float a=atan(z.y,z.x+.000001);

  float r=length(b)+.026*f.y+.014*g.x;
  float ridge=r-.293+.032*sin(3.*a+.74)+.023*v.w+.013*h.w;
  float knots=exp2(1.71*f.z+.95*g.w+.4*h.y+v.y*.83);
  float tendrils=exp2(h.x*1.04+g.z*.95+f.x*.7);
  float front=gauss(ridge*14.);
  float rim=gauss(ridge*68.)+.55*gauss((ridge-.049-.019*f.w)*42.);
  float inner=gauss((ridge+.098)*13.);
  float fade=gauss(length(z)*3.6);
  vec3 c=vec3(.008,.013,.041)+vec3(.044,.021,.068)*exp2(v.z+f.x+.5*g.y);
  c+=vec3(.038,.011,.018)*knots*gauss(r*1.9);
  c+=vec3(.91,.044,.014)*(front*knots+rim*tendrils*.54);
  c+=vec3(.69,.24,.064)*gauss((ridge+.043)*27.)*tendrils;
  c+=vec3(.053,.47,.53)*fade*exp2(1.09*v.z+.62*f.y+.42*g.z);
  c+=vec3(.04,.39,.58)*inner*exp2(f.w+.41*g.z)*(.27+.48*tendrils);
  c+=vec3(.018,.028,.103)*gauss((ridge-.096)*14.)*knots;
  c*=exp(-.49*exp2(f.x*1.5+g.z*.88)*front);
  starSeed=85.13; density=.37; strength=vec3((.67-.46*front));
  c+=pointLight(z,6.4,vec3(.64,.78,1.),38.);
  return c;
}


// Sculpted dust towers, with warm ionization edges against a turquoise nebula.
float tower(vec2 p,vec2 tip,float w,float bend) {
  p-=tip;
  float x=p.x+bend*p.y+.032*sin(10.*p.y);
  float r=w+max(0.,-p.y)*.26+.021*cos(18.*p.y);
  return length(vec2(x,max(p.y,0.)*.78))-r;
}
vec3 pillars(vec2 p){
  vec2 q=z+.085*v.xy+.049*f.yw+.019*g.wx+.007*h.zw;
  float d=tower(q,vec2(-.134,.247),.056,.16);
  d=min(d,tower(q,vec2(-.224,.153),.032,.28));
  d=min(d,tower(q,vec2(.081,.074),.049,-.024));
  d=min(d,tower(q,vec2(.271,-.061),.042,.11));
  d=min(d,tower(q,vec2(-.486,-.143),.114,.16));
  d+=.017*f.x+.011*g.y+.005*h.w;
  float core=ellipse(p-vec2(.14,.15),vec2(.455,.327));
  float sky=exp2(v.w+.8*f.z+.52*g.w+.32*h.w);
  float flow=exp2(v.z+1.3*f.x+g.z*.8+.52*h.y);
  vec3 c=vec3(.006,.024,.052)+vec3(.011,.128,.186)*sky;
  c+=vec3(.086,.441,.456)*core*(.59+.73*flow);
  c+=vec3(.46,.42,.13)*exp(-abs(d)*8.)*sky;
  float thickness=exp2(-1.46*f.x+g.w*1.18+.38*h.x);
  float fog=exp(-max(0.,-d+.019)*68.*thickness);
  float edge=exp(-abs(d)*85.);
  vec3 dark=vec3(.028,.018,.017)+vec3(.059,.024,.014)*flow*exp2(.74*g.x);
  dark+=vec3(.25,.081,.022)*exp(-abs(d)*14.)*exp2(f.z+g.w+h.z*.45);
  dark+=vec3(.029,.065,.104)*sky*gauss((z.y+.43)*7.);
  c=mix(dark,c,fog);
  c+=vec3(1.06,.466,.123)*(edge+.28*exp(-abs(d)*29.))*exp2(g.z+.46*h.z)*(.57+core);
  starSeed=81.96; density=.27; strength=vec3((.25+.63*fog));
  return c;
}


// A translucent supernova veil. Multiple offsets stand in for folded sheets.
vec3 veil(vec2 p){
  float s=z.y+.209*sin(4.46*z.x-.2)-.068*sin(8.04*z.x)+.106*v.x+.076*f.w+.025*g.z;
  float diffuse=gauss(s*5.1);
  vec3 c=vec3(.005,.011,.032)+vec3(.017,.027,.053)*exp2(f.z+v.y+.68*g.x);
  c+=vec3(.097,.014,.042)*exp2(f.x+g.y*.6+v.x)*diffuse;
  float intensity=exp2(v.z*.82+f.x+.53*g.z);
  for(int i=0;i<7;i++){
    float k=float(i)/6.;
    float d=s+(k-.5)*(.22+.145*sin(5.*z.x+1.74))+.042*sin(z.x*9.+k*4.)+.039*f.z*sin(k*7.1)+.013*g.x*cos(k*10.);
    float peak=gauss(d*246.)+.34*gauss(d*74.)+.14*gauss(d*23.);
    vec3 color=mix(vec3(1.4,.076,.049),vec3(.045,.792,1.08),smoothstep(.19,.67,k));
    c+=color*peak*intensity*(.52+g.w*.39);
    c+=vec3(.125,.204,.235)*gauss((d+.013)*118.)*exp2(g.z+.52*f.y);
  }
  c+=vec3(.026,.077,.159)*gauss((s+.144)*7.6)*exp2(g.x+.72*f.y);
  c+=vec3(.031,.01,.034)*exp2(f.y+.51*g.w);
  starSeed=16.2; density=.48; strength=vec3(.76);
  return c;
}

void main() {
  float scale=max(res.y,res.x/1.5);
  aa=1000./scale;
  vec2 p=(gl_FragCoord.xy-res*.5)/scale;
  layers(p);
  vec3 c;
  if(scene==1) c=reflection(p);
  else if(scene==2) c=orchid(p);
  else if(scene==3) c=remnant(p);
  else if(scene==4) c=pillars(p);
  else c=veil(p);
  c+=stars(p+starSeed,density)*strength;
  for(int i=0;i<lights;i++){
    vec4 a=coords[i*2];
    c+=pointLight(p-a.xy,a.z,coords[i*2+1].rgb,a.w);
  }
  c*=1.-.42*len2(p);
  c=1.-exp(-max(c,vec3(0.)));
  c=pow(c,vec3(.92));
  float grain=dot(hash(gl_FragCoord.xy),vec4(.25))-.5;
  c+=grain*(.021+.083*sqrt(max(0.,c.g)));
  frag=vec4(c,1.);
}`;

function createSky(canvas) {
  const {gl,program,tex}=createRenderer(canvas,skyShader);
  // x, y, luminosity, halo size, RGB tint, pad.
  const flares=[
    [], // Carina uses its own stellar distribution.
    [-0.278,0.18,4.4,51.0,0.42,0.59,1.0,0,0.261,-0.214,2.8,45.0,0.48,0.73,1.0,0,0.354,-0.159,1.8,31.0,0.61,0.67,1.0,0,-0.382,-0.189,2.7,37.0,1.0,0.62,0.4,0],
    [0.093,-0.036,8.4,72.0,0.79,0.69,1.0,0,-0.12,0.22,3.7,39.0,1.0,0.68,0.52,0,-0.365,0.032,3.2,41.0,0.63,0.7,1.0,0,0.394,0.291,1.9,34.0,0.76,0.7,1.0,0],
    [-0.399,0.248,2.51,38.0,0.63,0.81,1.0,0,0.436,-0.169,4.21,49.0,0.98,0.62,0.38,0],
    [0.322,0.253,6.8,72.0,0.62,0.8,1.0,0,0.22,0.211,2.95,41.0,0.84,1.0,0.94,0,-0.072,0.237,2.67,44.0,0.95,0.8,0.64,0,-0.241,0.022,2.3,31.0,1.0,0.6,0.22,0],
    [-0.203,0.136,7.3,82.0,0.59,0.813,1.0,0,0.308,-0.192,3.1,42.0,1.0,0.6,0.39,0,0.32,0.269,2.9,34.0,0.78,0.86,1.0,0]
  ].map(a=>new Float32Array(a));
  const coords=gl.getUniformLocation(program,'coords[0]'), lights=gl.getUniformLocation(program,'lights');
  const size=gl.getUniformLocation(program,'res'), mode=gl.getUniformLocation(program,'scene');
  return {
    paint(index,w=1000,h=667) {
      if(!Number.isInteger(index)||index<1||index>=flares.length) throw new RangeError('Invalid scene');
      if(canvas.width!==w) canvas.width=w;
      if(canvas.height!==h) canvas.height=h;
      gl.viewport(0,0,w,h);
      gl.uniform2f(size,w,h);
      gl.uniform1i(mode,index);
      gl.uniform1i(lights,flares[index].length/8);
      gl.uniform4fv(coords,flares[index]);
      gl.drawArrays(gl.TRIANGLES,0,3);
      return canvas;
    },
    dispose(){gl.deleteTexture(tex);gl.useProgram(null);gl.deleteProgram(program);}
  };
}

// Encode locally, preserving the pixels and letting every existing <img> share
// the same URL. No PNG bytes cross the network. Process visible cards first.
let sky;
function paint(id) {
  if (id === 1) return drawCarina(new OffscreenCanvas(1000, 667));
  if (id === 7) {
    const canvas = new OffscreenCanvas(1000, 667);
    const {gl, program, tex} = createRenderer(canvas, ringShader);
    try {
      drawRings(gl, program);
      return canvas;
    } finally {
      gl.deleteTexture(tex);
      gl.useProgram(null);
      gl.deleteProgram(program);
    }
  }
  return (sky ??= createSky(new OffscreenCanvas(1000, 667))).paint(id - 1);
}

let queue = Promise.resolve();
self.onmessage = ({data: id}) => {
  queue = queue.then(async () => {
    const blob = await paint(id).convertToBlob({type: 'image/png'});
    self.postMessage({id, blob});
  }).catch(() => self.postMessage({id, error: true}));
};
