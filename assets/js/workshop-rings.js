// At each orbital radius store reflected light premultiplied by coverage.
// Mip levels then average the same light and transmission as subpixel samples.
function buildProfile(){
  const texels=new Uint8Array(4096*4);
  const sat=v=>Math.max(0,Math.min(1,v));
  const s=v=>sat(v)**2*(3-2*sat(v));
  const hash=i=>{
    let v=(i^97173)|0;
    v=Math.imul(v^(v>>>16),0x7feb352d);
    v=Math.imul(v^(v>>>15),0x846ca68b);
    return ((v^(v>>>16))>>>0)/2147483648-1;
  }
  function noise(x){
    const a=Math.floor(x);
    return hash(a)+(hash(a+1)-hash(a))*s(x-a);
  }
  const pearl=[1.22,1.09,.91],cream=[1.06,.78,.48],bronze=[.55,.302,.171],
    flint=[.57,.614,.707],silver=[.92,1.07,1.24],blue=[.29,.52,.91],white=[1.42,1.43,1.47];
  for(let i=0;i<4096;i++){
    const r=160+(i+.5)/16;
    const band=(a,b,k=.45)=>s((r-a)/k)*s((b-r)/k);
    const g=(a,w)=>Math.exp(-(((r-a)/w)**2));
    const structure=.46*noise(r*.092)+.31*noise(r*.232+331.4)+.32*noise(r*.644)+.4*noise(r*1.224+8.41)+.39*noise(r*3.61);
    const grain=.56*noise(r*.082+15.1)+.28*noise(r*.426)+.41*noise(r*1.41)+.21*noise(r*6.84);
    const wave=.66*Math.cos(.04*(r-275)**2)+.48*Math.cos(.077*(r-374)**2);
    const lines=Math.max(.06,1+structure*.91+.14*wave);
    let tau=0;
    const rgb=[0,0,0];
    function layer(t,c,b=1){
      tau+=t;
      for(let j=0;j<3;j++)rgb[j]+=c[j]*t*b;
    }
    // Dim inner haze, dense amber core, major division, icy outer ring.
    layer(.16*band(182,247,16)*lines,bronze);
    layer(.15*g(221,22)*lines,flint);
    layer(.54*band(221,243,1.4)*lines,cream,.73);
    layer(.44*(g(204,1.2)+g(215,1.6)+g(238,2)),pearl);
    layer((2.52+.65*g(286,17))*band(244,300,1.1)*lines,cream,1+.27*grain);
    layer(1.29*band(269,300,4)*lines,pearl,1+.22*wave);
    layer(.94*g(258,5.8),bronze);
    layer(2.7*g(297,1.9),white,1.2);
    layer(.38*band(300,316,1.1)*lines,bronze);
    layer(.46*g(305,1.9)+.43*g(313,.9),silver);
    layer(1.38*band(316,366,.74)*lines,flint);
    layer(.84*band(316,339,.86)*lines,pearl,.94);
    layer(1.4*g(317,1.8)+.71*g(362,2.4),cream,1.45);
    layer(1.6*g(366,.53)+.94*g(375,.7)+.53*g(379,.44),pearl,1.64);
    layer(.043*g(374,12)*lines,blue);
    const fill=1-.91*band(253,256,.68)-.67*g(290,1.26)-.93*band(346,351,.52)-.69*g(357,1.14);
    // Preserve colour at the edges of narrow dark gaps.
    const opacity=1-Math.exp(-tau*fill);
    const f=(1+.25*grain+.14*structure+.08*wave)*opacity/Math.max(.00001,tau);
    for(let j=0;j<3;j++)texels[4*i+j]=Math.round(255*sat(rgb[j]*f*.25));
    texels[4*i+3]=Math.round(255*opacity);
  }
  return texels;
}

export function drawRings(gl,program) {
  const profile=gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D,profile);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(program,'profile'),1);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,4096,1,0,gl.RGBA,gl.UNSIGNED_BYTE,buildProfile());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.drawArrays(gl.TRIANGLES,0,3);
  gl.deleteTexture(profile);
  if(gl.getError()!==gl.NO_ERROR||gl.isContextLost()) throw Error('Workshop cover render failed');
}

// D1, warm broad rings. The shared worker supplies noise, star fields and the full-screen triangle.
export const ringShader=`
uniform sampler2D profile;
float ink(float d,float w){return 1.-smoothstep(w-.59,w+.59,abs(d));}
float mist(vec2 p){return cloud(p,6,.52).x;}
vec3 light(vec2 p,float size,vec3 col){return pointLight(p*.001,size,col,48.*sqrt(size));}
vec3 dust(vec2 p){return stars(p*.0015,.52);}
const vec3 pearl=vec3(1.,.94,.8), ice=vec3(.44,.82,1.24);
vec3 film(vec3 c){return pow(1.-exp(-max(vec3(0.),c)),vec3(.92));}
// Sunrise across the ring plane.
const vec3 L=vec3(-.637,-.54,-.55);
const float ringScale=.875;
const vec3 wheat=vec3(1.14,.72,.358);
const vec3 lapis=vec3(.15,.5,1.14);

const float tilt=.301;
const float cosT=sqrt(1.-tilt*tilt);
vec3 nebula(vec2 p){
  vec2 uv=turn((p-vec2(607.,317.))*.001,-.48);
  vec4 a=cloud(uv*3.7+8.95,7,.56);
  vec4 b=plume(uv*vec2(4.1,8.7)+1.04*a.wy+7.32,9,.46);
  vec4 f=plume(uv*vec2(8.,21.)+1.66*a.xz+.50*b.xy+3.31,8,.54);
  vec4 g=cloud(uv*vec2(51.,112.)+2.*b.xy+1.3*f.wz,5,.62);
  float d=uv.y+.055*sin(uv.x*12.-.5)+a.x*.15+.057*b.x+.024*f.y+.006*g.w;
  float density=exp2(1.02*a.y+1.41*b.w+1.13*f.z+.42*g.z);
  float flux=gauss(d*5.5)+.34*gauss((d+.2)*11.);
  float t=exp2(1.83*b.y+1.32*f.x+1.28*a.w+.5*g.x)*(.59+gauss((d+.022)*24.));
  vec3 c=vec3(.008,.014,.046)+vec3(.028,.043,.12)*exp2(b.x+f.w+.7*g.y);
  c+=mix(vec3(.047,.103,.37),vec3(.095,.54,.65),smoothstep(-.24,.12,uv.x))*(.12+flux)*density;
  c+=wheat*exp2(b.w+f.w+a.y)*(.22*gauss((d+.09)*15.)+.78*gauss((d+.07)*47.));
  c*=exp(-vec3(.93,.84,.76)*t);
  c+=vec3(.079,.033,.04)*gauss(d*6.)*exp2(a.x+f.y+.62*b.x);
  c+=vec3(.014,.016,.038)*exp2(a.w+b.x+.47*f.z);
  c+=dust(p+68.)*(.28+.52*exp(-t));
  c+=light(p-vec2(322.,476.),2.9,ice)+light(p-vec2(814.,43.),2.4,pearl);
  c+=light(p-vec2(91.,337.),2.65,wheat)+light(p-vec2(936.,346.),2.98,ice);
  return c;
}

// The radial lookup spans radii 160...416, with sixteen samples per unit.
vec4 optical(float d,float footprint){
  return textureLod(profile,vec2((d-160.)/256.,.5),log2(max(1.,16.*footprint)));
}
vec4 ringSample(vec2 q,float d){
  // Project a square pixel onto the radial axis of the inclined plane.
  vec2 grad=turn(vec2(q.x,q.y/sq(tilt))/max(.01,d),.373);
  float dx=max(abs(grad.x),abs(grad.y)),dy=min(abs(grad.x),abs(grad.y));
  float width=max(.18,.4*dx);
  vec4 sum=vec4(0.);
  for(int i=0;i<4;i++){
    float x=d+(.25*float(i)-.375)*dx;
    sum+=optical(x-.25*dy,width)+optical(x+.25*dy,width);
  }
  return sum*.125;
}
vec3 world(vec3 n){
  float lat=asin(clamp(dot(n,vec3(0.,-cosT,tilt)),-1.,1.));
  vec2 u=vec2(atan(n.x,n.y*tilt+n.z*cosT),lat);
  vec4 b=cloud(u*vec2(3.,7.7),6,.57);
  vec4 g=plume(u*vec2(5.,21.)+.78*b.xy,7,.57);
  float y=lat+.017*b.w+.011*g.x;
  float v=mist(vec2(y*9.,9.4))+.26*mist(vec2(y*62.,2.))+.12*mist(vec2(y*175.,2.))+.1*g.w;
  vec3 c=mix(vec3(.142,.255,.41),vec3(.73,.676,.57),smoothstep(-.72,.51,v-.072));
  c=mix(c,vec3(.97,.46,.184),gauss((y-.07)*5.)*(.5+.4*g.w));
  c+=vec3(.161,.17,.16)*gauss((y+.37)*18.)+.062*b.y;
  float l=dot(n,L);
  float edge=pow(1.-n.z,3.);
  float t=dot(n,vec3(0.,-cosT,tilt))/dot(-L,vec3(0.,-cosT,tilt));
  float tr=t>0.?1.-.82*optical(length(n+L*t)*168./ringScale,5.3).a:1.;
  vec3 outC=c*wheat*3.72*pow(max(0.,l),.61)*tr;
  outC+=c*vec3(.064,.183,.36)*(.32+.89*smoothstep(.12,1.,n.y)+.24*b.w);
  outC+=vec3(.007,.015,.043);
  outC+=vec3(.095,.32,.62)*(.36+.57*b.w)*edge*sat(-l+.17);
  outC+=wheat*(.13+.8*edge)*exp(-abs(min(l,0.))*8.)*(.7+sat(l));
  return outC;
}

vec3 ringLight(vec3 sky,vec2 q,float r,vec2 pixel){
  vec3 m=vec3(q,q.y*cosT/tilt);
  float d=length(m)/ringScale;
  if(d<=194.||d>=416.)return sky;
  float visible=q.y>=0.?1.:smoothstep(167.34,168.66,r);
  if(visible<=0.)return sky;
  vec3 dir=normalize(L);
  float along=max(-dot(m,dir),0.);
  float clearance=length(m+dir*along)-168.;
  float direct=smoothstep(-21.,26.,clearance);
  float penumbra=gauss(clearance/21.)*smoothstep(1.,65.,along);
  float toward=sat(.5-.5*q.x/(d*ringScale));
  float front=sat(.5+.5*m.z/(d*ringScale));
  vec4 band=ringSample(q/ringScale,d)*smoothstep(194.,211.,d);
  vec3 reflectance=band.rgb*4.;
  vec3 irradiance=mix(vec3(.89,.94,1.07),vec3(1.8,1.36,.93),toward);
  irradiance*=.83+.39*front;
  vec3 bounce=vec3(.061,.132,.259)*(.64+.68*front);
  float vapor=gauss((d-285.)/66.)+.23*gauss((d-364.)/24.);
  vec3 illum=bounce+direct*irradiance+vec3(.13,.11,.097)*penumbra;
  float grain=hash(pixel+618.).w-.5;
  vec3 result=sky*pow(1.-band.a,1.26)+reflectance*illum*(1.+.136*grain);
  vec3 haze=mix(vec3(.25,.54,.88),wheat,toward);
  result+=haze*vapor*(.027+.05*direct)*(.48+.51*front);
  return mix(sky,result,visible);
}
void main(){
  aa=1.25;
  vec2 p=vec2(gl_FragCoord.x,667.-gl_FragCoord.y);
  vec2 q=turn(p-vec2(665.,294.),-.373);
  float r=length(q),rad=168.;
  float k=dot(q/max(r,.001),normalize(L.xy));
  vec3 c=nebula(p);
  float h=max(0.,r-rad);
  c+=wheat*(.75*exp(-h*.048)+2.21*exp(-h*.22)+.18*exp(-h*.009))*pow(sat(k),5.);
  c+=lapis*(.43*exp(-h*.127)+.125*exp(-h*.023))*pow(sat(-k),3.);
  if(r<rad+1.){
    vec3 n=vec3(q/rad,sqrt(sat(1.-sq(r/rad))));
    c=mix(c,world(n),sat(rad+.5-r));
  }
  c+=mix(lapis*.51,wheat*1.72,smoothstep(-.3,.88,k))*ink(r-rad,.89);

  c=ringLight(c,q,r,p);
  vec2 st=q-normalize(L.xy)*(rad+1.2);
  float dist=length(st);
  c+=vec3(1.21,.62,.254)*(1.44*exp(-dist/47.)+.25*gauss(dist/128.));
  c+=vec3(2.8,1.3,.42)*(exp(-abs(-st.x*.365+st.y*.931)/2.4-dist/95.)+.65*exp(-abs(-st.x*.365+st.y*.931)/8.-dist/114.));
  c+=pointLight(turn(st,.373)*.001,28.,vec3(1.24,.76,.48),121.);

  c*=1.-.53*len2((p-vec2(541.,280.))/710.);
  frag=vec4(film(c)+(hash(p).x-.5)*.023,1.);
}`;
