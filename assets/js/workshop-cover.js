// Celestial goldfish. One static WebGL 2 render, no source images or animation loop.
// Screen coordinates are in design pixels with the origin at top left.
const W = 1000, H = 667;
const vertex = `#version 300 es
layout(location=0) in vec4 point;
out vec2 uv;
void main(){
  uv=point.zw;
  gl_Position=vec4(point.xy/vec2(500.,-333.5)+vec2(-1.,1.),0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
uniform int material;
uniform float rays, phase;
out vec4 color;
#define PI 3.14159265
#define sat(x) clamp(x,0.,1.)
const vec3 gold=vec3(1.,.72,.31);
const vec3 pearl=vec3(1.,.945,.755);
const vec3 red=vec3(.92,.112,.038);
const vec3 wine=vec3(.23,.016,.06);
float sq(float x){return x*x;}
float bell(float x){return exp(-x*x);}
float ink(float d,float w){return 1.-smoothstep(w-.65,w+.65,abs(d));}
float hash(vec2 p){
  uvec2 a=uvec2(ivec2(p));
  uint n=a.x*1597334677u+a.y*3812015801u;
  n=(n^(n>>16))*2246822519u;
  n=(n^(n>>13))*3266489917u;
  return float(n^(n>>16))*(1./4294967296.);
}
float value(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float mist(vec2 p){
  float n=0.;
  for(int i=0;i<6;i++){
    n+=value(p)*exp2(-float(i));
    p=mat2(1.67,1.24,-1.24,1.67)*p+4.;
  }
  return n;
}
vec3 spark(vec2 p, float radius){
  float d=length(p);
  float spike=exp(-min(abs(p.x),abs(p.y))*2.-d/(radius*3.6));
  return pearl*(1.8*bell(d/radius)+spike)+gold*.42*exp(-d/(radius*3.));
}
vec3 dust(vec2 p,float tile,float size){
  vec2 cell=floor(p/tile);
  float b=hash(cell+13.);
  vec2 d=(fract(p/tile)-.1-.8*vec2(hash(cell),hash(cell-19.)))*tile;
  float k=pow(b,5.);
  return mix(vec3(.4,.79,1.),gold,hash(cell+5.))*k*
    (bell(length(d)/(size*(.3+k)))+.14*bell(length(d)/(size*3.)));
}
vec3 sky(vec2 p,float grain){
  vec2 q=p-vec2(651.,300.);
  float r=length(q), a=atan(q.y,q.x);
  float band=(p.y-550.+.4*p.x+54.*sin(.009*p.x))/145.;
  float n=mist(p*vec2(.005,.009)+vec2(0.,mist(.005*p)*1.2));
  float veil=bell(band+n-.78);
  vec3 c=vec3(.009,.033,.106)+vec3(.026,.098,.236)*bell(r/446.);
  c+=vec3(.018,.102,.184)*n*veil+vec3(.004,.036,.076)*n;
  c+=vec3(.016,.29,.34)*sq(max(0.,n-.62))*veil;
  c+=vec3(.014,.10,.12)*bell((r-215.)/94.);
  c*=1.-.28*smoothstep(0.,1.,(r-234.)/370.);
  c+=dust(p,27.,.95)+dust(p+391.,13.,.64)*(.37+veil);
  c+=dust(p+87.,5.,.62)*veil*.27;
  // Brushed brass annulus, engraved divisions and an eccentric orbit.
  float tilt=sin(3.*a+.6)*.5+.5;
  float foil=.68+.24*sin(7.*a)+grain*.38;
  float stroke=ink(r-229.,.66)+.48*ink(r-223.,.28)+.38*ink(r-251.,.29);
  float tick=abs(fract(a*180./PI+.5)-.5)*4.1;
  float major=step(.96,cos(a*36.));
  stroke+=ink(tick,.34)*step(231.,r)*step(r,234.+major*6.)*.72;
  stroke+=.6*ink(r-224.-42.*sin(a-.23),.32)*tilt;
  c=mix(c,gold,sat(stroke*foil));
  c+=vec3(1.,.42,.1)*.105*bell((r-229.)/6.)*tilt;
  c+=spark(q-vec2(-206.,-100.),2.1)+spark(q-vec2(212.,86.),2.8);
  c+=spark(p-vec2(952.,91.),1.55)+spark(p-vec2(326.,405.),1.9);
  c+=spark(p-vec2(193.,269.),1.58)+spark(p-vec2(568.,71.),1.35);
  return c;
}
// The fin surface is swept from the root (u=0) to a scalloped trailing edge.
// Each rib has a shadow, a narrow reflected edge and finer translucent barbs.
vec4 silk(vec2 p,float grain){
  float u=uv.x,v=uv.y;
  float w=v*rays+.13*sin(v*17.+u*5.)+.125*sin(u*8.+v*12.);
  float f=fract(w), b=sin(w*PI*2.);
  float crest=pow(.5+.5*cos(w*PI*2.),4.);
  float wave=.5+.5*cos(w*1.97+u*3.+phase);
  float mottle=.5+.43*sin(v*14.+2.2*u+phase)+.23*sin(v*32.-u*5.6);
  float light=smoothstep(.57,1.04,mottle+.54*pow(u,3.));
  vec3 c=mix(vec3(.69,.036,.039),vec3(1.,.32,.059),wave*.78+.22*u);
  c=mix(c,vec3(1.,.85,.56),light);
  c=mix(wine,c,.32+.68*smoothstep(.0,.62,u));
  c*=.84+.18*b+.16*wave;
  c+=vec3(1.,.55,.22)*(.22*crest+.14*bell((f-.24)/.18));
  c+=vec3(1.,.75,.39)*(.043*sin(w*25.+u*3.)+.03*sin(w*53.-u*11.));
  c=mix(c,pearl,.86*bell((f-.095)/.04)*smoothstep(.08,.72,u));
  c=mix(c,pearl,.42*pow(u,4.));
  float edge=min(1.-u,min(v,1.-v));
  float rim=1.-smoothstep(.0,1.8*max(.0001,fwidth(edge)),edge);
  c+=vec3(.62,.62,.44)*rim;
  c+=vec3(.22,.12,.055)*grain;
  c+=gold*step(.457,grain)*smoothstep(.44,.95,u)*.43;
  return vec4(c,.98-.25*u*u+.24*rim);
}
vec3 body(vec2 p,float grain){
  float x=uv.x, y=uv.y;
  float gill=x+.10*sin(PI*y)-.735;
  float glint=bell((y-.315)/.255);
  float cloud=mist(p*.021);
  float blaze=smoothstep(.80,1.02,.48+.32*sin(x*15.+y*3.3)+.27*sin(y*5.7-x*12.)+.34*(cloud-.5));
  vec3 c=mix(vec3(.72,.018,.042),vec3(1.,.35,.044),glint);
  c=mix(c,pearl,blaze*.94);
  c=mix(c,vec3(1.,.80,.49),smoothstep(.64,.92,y)*.88);
  c*=.65+.35*smoothstep(.0,.32,x);
  c+=vec3(.27,.24,.12)*bell((y-.10)/.13);
  // Offset rows of convex scales, tapering along the caudal peduncle.
  vec2 s=vec2(x*17.+y*1.5,y*9.);
  s.x+=.5*mod(floor(s.y),2.);
  float v=fract(s.y)-.5;
  float t=s.x-.97*v*v;
  float h=fract(t);
  float mask=smoothstep(.0,.12,x)*(1.-smoothstep(-.067,.00,gill))*smoothstep(.02,.16,y)*(1.-smoothstep(.80,.98,y));
  float fleck=hash(floor(vec2(t,s.y)));
  vec3 scale=c*(.70+.20*h+.13*fleck+.12*glint);
  scale+=gold*(.92*bell(h/.069)+.18*bell((h-.15)/.18));
  scale+=pearl*(.45+.75*fleck)*glint*bell((h-.085)/.11)*bell(v/.24);
  scale+=gold*.07*sin(34.*sqrt(sq(h-1.2)+sq(v)));
  c=mix(c,scale,mask);
  // Sculpted cheek and operculum.
  vec3 head=mix(vec3(.89,.07,.024),vec3(1.,.52,.10),smoothstep(.16,.63,x-y+.1));
  head=mix(head,pearl,.92*smoothstep(.43,.82,y+.16*(cloud-.8)));
  head+=vec3(.22,.27,.22)*bell((y-.13)/.14);
  c=mix(c,head,smoothstep(-.05,.02,gill));
  c*=1.-.40*bell((gill+.014)/.026);
  c+=pearl*(.73*bell(gill/.0048)+.25*bell((gill-.02)/.017));
  c+=gold*.32*bell((gill-.044)/.005)*bell((y-.61)/.26);
  c*=1.-.36*smoothstep(.68,.99,y);
  c+=pearl*(.65*bell(y/.015)+.66*bell((y-1.)/.014));
  c+=grain*vec3(.14,.125,.089)+vec3(.08,.06,.02)*(cloud-.8);
  // Mouth, nostril, enamel iris and paired window reflections.
  vec2 lip=p-vec2(902.,164.);
  float line=lip.y+.61*lip.x+.018*sq(lip.x);
  c=mix(c,wine,.83*ink(line,1.26)*smoothstep(-23.,-6.,lip.x));
  c+=pearl*.54*ink(line-2.8,1.)*smoothstep(-24.,-5.,lip.x);
  c*=1.-.71*bell(length(p-vec2(879.,151.))/2.5);
  vec2 e=p-vec2(838.,165.);
  float r=length(e),a=atan(e.y,e.x);
  c*=1.-.49*bell(r/23.);
  c=mix(c,vec3(.19,.025,.015),sat(18.9-r));
  c=mix(c,gold*(.8+.18*sin(a)+.10*sin(47.*a)),sat(17.6-r));
  c+=pearl*ink(r-16.9,.9);
  c=mix(c,vec3(.013,.007,.025)+vec3(.071,.085,.107)*bell((e.y+8.)/5.),sat(12.6-length(e-vec2(1.,-.3))));
  c+=vec3(1.4)*bell(length(e+vec2(3.8,5.))/3.3)+pearl*bell(length(e-vec2(4.,4.))/1.55);
  return c;
}
void main(){
  vec2 p=vec2(gl_FragCoord.x,667.-gl_FragCoord.y);
  float grain=hash(floor(p))-.5;
  if(material==0) color=vec4(sky(p,grain)+grain*.036,1.);
  else if(material==1) color=silk(p,grain);
  else if(material==2) color=vec4(body(p,grain),1.);
  else color=vec4(mix(gold,pearl,uv.x),phase*pow(sin(PI*uv.x),.54)*(1.-abs(uv.y*2.-1.)));
}`;

// Catmull-Rom sections keep the authored outline while interpolating the fin rays.
function section(rows, v) {
  const n=rows.length-1, i=Math.min(n-1, Math.floor(v*n)), t=v*n-i;
  const a=rows[Math.max(0,i-1)], b=rows[i], c=rows[i+1], d=rows[Math.min(n,i+2)];
  return b.map((x,j) => x+.5*t*(c[j]-a[j]+t*(2*a[j]-5*x+4*c[j]-d[j]+t*(3*(x-c[j])+d[j]-a[j]))));
}

function draw(canvas) {
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:false,stencil:false});
  if (!gl) throw Error('WebGL 2 unavailable');
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const data=[], strips=[];
  function surface(material,cols,rows,point,rays=0,phase=0) {
    const start=data.length/4;
    let prev;
    for (let j=0;j<=rows;j++){
      const v=j/rows, row=[];
      for (let i=0;i<=cols;i++){
        const u=i/cols;
        row.push([...point(u,v),u,v]);
      }
      if(prev){
        if(j>1) data.push(...prev[cols],...prev[0]);
        for(let i=0;i<=cols;i++) data.push(...prev[i],...row[i]);
      }
      prev=row;
    }
    strips.push([material,rays,phase,start,data.length/4-start]);
  }
  surface(0,1,1,(u,v)=>[W*u,H*v]);
  function thread(points,width,alpha){
    surface(3,128,1,(u,v)=>{
      const [x,y]=section(points,u);
      const [a,b]=section(points,Math.min(1,u+.002));
      const k=(v-.5)*width/(Math.hypot(a-x,b-y)||1);
      return [x+(b-y)*k,y-(a-x)*k];
    },0,alpha);
  }
  // A fan is a family of cubic Beziers. The outer edge flutes between ribs.
  function fan(paths,rays,phase){
    surface(1,32,rays*6,(u,v)=>{
      const r=section(paths,v);
      const t=u-.042*Math.pow(u,6)*Math.abs(Math.sin(Math.PI*v*rays));
      const s=1-t;
      const axis=i=>s*s*s*r[i]+3*s*s*t*r[i+2]+3*s*t*t*r[i+4]+t*t*t*r[i+6];
      return [axis(0),axis(1)];
    },rays,phase);
  }
  for(let i=0;i<6;i++){
    thread([[-15,403+i*48],[165,342+i*42],[380,389+i*20],[523,330+i*7],[667,218+i*8]],i===1?3:1.7,.74-i*.062);
  }
  thread([[72,81],[278,202],[593,162],[819,97],[1027,191]],2,.54);
  thread([[204,610],[450,554],[697,536],[961,387]],1.8,.7);
  // Far pelvic and lower fins.
  fan([[822,270,846,301,869,352,825,411],
       [789,294,824,358,763,367,758,441],
       [749,291,755,359,709,397,679,407]],8,3);
  fan([[727,320,677,371,734,465,637,496],
       [684,323,660,418,600,418,550,494],
       [622,320,614,366,563,373,558,429]],10,1);
  // Dorsal crest.
  fan([[785,158,671,123,680,34,524,63],
       [706,204,643,136,558,69,468,159],
       [664,247,576,194,520,126,403,226],
       [625,289,548,231,501,187,487,276]],15,2);
  // Billowing split tail.
  fan([[601,323,529,344,507,115,273,230],
       [593,328,490,377,423,151,216,309],
       [592,335,497,371,339,239,302,371],
       [598,339,482,366,388,370,238,445],
       [602,341,487,361,496,518,224,559],
       [603,345,478,388,577,571,303,564],
       [610,348,512,401,635,514,411,606],
       [620,351,555,394,625,473,520,553]],27,.5);
  const body=[
    [561,317,585,370],[601,300,630,357],[624,273,674,350],
    [647,232,727,344],[670,188,779,330],[700,151,822,309],
    [739,128,859,277],[782,116,883,246],[824,119,897,212],
    [863,129,902,186],[904,162,904,162]
  ];
  surface(2,120,1,(u,v)=>{
    const [x,y,a,b]=section(body,u);
    return [x+(a-x)*v,y+(b-y)*v];
  });
  fan([[791,272,712,209,625,337,587,426],
       [797,276,727,253,697,374,581,458],
       [795,280,736,288,775,400,638,436],
       [792,287,773,316,779,377,704,409]],12,-1);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    throw Error(gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)).join(' ')+gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  const kind=gl.getUniformLocation(program,'material');
  const ribs=gl.getUniformLocation(program,'rays');
  const offset=gl.getUniformLocation(program,'phase');
  for(const [material,rays,phase,start,count] of strips){
    gl.uniform1i(kind,material);
    gl.uniform1f(ribs,rays);
    gl.uniform1f(offset,phase);
    gl.drawArrays(gl.TRIANGLE_STRIP,start,count);
  }
  if(gl.getError()!==gl.NO_ERROR || gl.isContextLost()) throw Error('Workshop cover render failed');
}

self.onmessage=async () => {
  try {
    const canvas=new OffscreenCanvas(W,H);
    draw(canvas);
    const blob=await canvas.convertToBlob({type:'image/png'});
    self.postMessage({blob});
  } catch (error) { self.postMessage({error:String(error)}); }
};
