// Adapted from carina_pillars_webgl2/sky.js. The shared worker owns the canvas.
const W = 1000, H = 667;

const SCENE = {
  starMult: 0.85,
  spikeAng: 0.18,
  stars: [
    [0.66, 0.38, 0.88, 0.95],
    [0.20, 0.54, 0.52, 0.82],
    [-0.82, 0.44, 0.44, 0.20],
    [0.98, 0.02, 0.40, 0.74]
  ]
};

const VS = '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID&1)<<2,(gl_VertexID&2)<<1)-1.0;gl_Position=vec4(p,0.0,1.0);}';

const FS = [
  '#version 300 es',
  'precision highp float;',
  'precision highp int;',
  'uniform sampler2D uN;',
  'uniform vec2 uRes;',
  'uniform float uStarM;',
  'uniform float uSpAng;',
  'uniform vec4 uS[4];',
  'out vec4 O;',
  'const mat2 R=mat2(0.8,0.6,-0.6,0.8);',
  'vec4 n4(vec2 p){',
  '  vec2 i=floor(p),f=fract(p);',
  '  f=f*f*(3.0-2.0*f);',
  '  return textureLod(uN,(i+f+0.5)/256.0,0.0);',
  '}',
  'vec4 fbm(vec2 p,int oct,float lac,float gain,float adv,vec2 bias){',
  '  vec4 s=vec4(0.0);float a=0.5,nm=0.0;vec2 sh=vec2(0.0);',
  '  for(int i=0;i<8;i++){',
  '    if(i>=oct)break;',
  '    vec4 n=n4(p+sh);',
  '    s+=n*a;nm+=a;',
  '    sh=R*sh*0.5+(n.zw-0.5)*adv;',
  '    p=R*(p*lac)+bias+(n.xy-0.5)*(adv*0.65);',
  '    a*=gain;',
  '  }',
  '  return s/nm;',
  '}',
  'vec3 h3(ivec2 c,int z){',
  '  uvec3 v=uvec3(uvec2(c),uint(z))*1664525u+1013904223u;',
  '  v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;',
  '  v^=v>>16u;',
  '  v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;',
  '  return vec3(v)*(1.0/4294967296.0);',
  '}',
  'vec3 bb(float t){',
  '  float r=clamp(1.08-0.32*max(t-0.55,0.0)/0.45,0.65,1.05);',
  '  float g=clamp(0.58+0.46*min(t/0.55,1.0)-0.14*max(t-0.72,0.0)/0.28,0.48,1.02);',
  '  float b=clamp(0.28+0.85*pow(clamp(t,0.0,1.0),1.25),0.22,1.15);',
  '  return vec3(r,g,b);',
  '}',
  'vec3 starL(vec2 u,float sc,int sd,float occ,float dp,float gn,float px,float hg){',
  '  vec2 g=u*sc;ivec2 id=ivec2(floor(g));vec2 f=fract(g);',
  '  vec3 col=vec3(0.0);',
  '  float cs=pow(0.56*px,2.0),h1s=pow(1.95*px,2.0),h2s=pow(4.8*px,2.0),isc2=1.0/(sc*sc);',
  '  for(int dy=-1;dy<=1;dy++){',
  '    for(int dx=-1;dx<=1;dx++){',
  '      ivec2 c=id+ivec2(dx,dy);',
  '      vec3 k=h3(c,sd);vec3 k2=h3(c+ivec2(19,-37),sd+7);',
  '      if(k2.x<=occ)continue;',
  '      vec2 j=vec2(float(dx),float(dy))+0.14+0.72*k.xy-f;',
  '      float d2=dot(j,j)*isc2;',
  '      float lum=pow(k.z,dp)*gn;',
  '      float core=exp(-d2/(cs*(0.82+0.85*min(lum,2.0))));',
  '      float br=max(lum-0.24,0.0)*hg;',
  '      float hl=exp(-d2/(h1s*(0.9+0.65*min(br,2.0))))*0.18+exp(-d2/h2s)*0.036;',
  '      col+=bb(k2.z)*(core*lum+hl*br);',
  '    }',
  '  }',
  '  return col;',
  '}',
  'vec3 focalS(vec2 u,float px){',
  '  vec3 col=vec3(0.0);float ca=cos(uSpAng),sa=sin(uSpAng);',
  '  for(int i=0;i<4;i++){',
  '    vec4 s=uS[i];vec2 d=u-s.xy;float r2=dot(d,d),r=sqrt(r2+1e-10);',
  '    vec2 rd=vec2(ca*d.x-sa*d.y,sa*d.x+ca*d.y);',
  '    float cr=exp(-r2/pow(1.22*px,2.0))*3.1;',
  '    float h1=exp(-r2/pow(4.8*px,2.0))*0.34;',
  '    float h2=exp(-r/(22.0*px))*0.042;',
  '    float w=0.78*px,sl=(18.0+22.0*s.z)*px;',
  '    float sp=(exp(-(rd.y*rd.y)/(w*w))*exp(-abs(rd.x)/sl)+exp(-(rd.x*rd.x)/(w*w))*exp(-abs(rd.y)/sl))*0.22*s.z;',
  '    col+=bb(s.w)*((cr+h1+h2+sp)*s.z);',
  '  }',
  '  return col;',
  '}',
  'vec3 aces(vec3 c){return clamp((c*(2.51*c+0.03))/(c*(2.43*c+0.59)+0.14),0.0,1.0);}',
  'vec2 rot2(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(c*v.x-s*v.y,s*v.x+c*v.y);}',
  'void main(){',
  '  vec2 uv=gl_FragCoord.xy/uRes;',
  '  float asp=uRes.x/uRes.y;',
  '  vec2 u=vec2((uv.x-0.5)*2.0*asp,(uv.y-0.5)*2.0);',
  '  float px=2.0/uRes.y;',
  '  vec2 lp=vec2(0.78,0.48);',
  '  vec2 p0=rot2(u,-0.44)*vec2(1.15,1.58)+vec2(3.4,-1.7);',
  '  vec4 v=fbm(p0,6,2.02,0.52,0.44,vec2(1.3,2.7));',
  '  vec2 p1=p0*1.85+(v.xy-0.5)*1.48+(v.zw-0.5)*vec2(0.58,0.48);',
  '  vec4 f=fbm(p1,8,2.05,0.54,0.54,vec2(2.1,-1.4));',
  '  vec2 p2=p1*2.18+(f.xy-0.5)*1.20+(v.wz-0.5)*0.62;',
  '  vec4 g=fbm(p2,8,2.07,0.52,0.52,vec2(-1.7,3.1));',
  '  vec2 p3=p2*2.55+(g.xy-0.5)*0.86;',
  '  vec4 h=fbm(p3,6,2.08,0.50,0.38,vec2(0.9,1.8));',
  '  float cl=(-0.50*u.x-0.80*u.y)+0.04+(f.x-0.48)*1.08+(v.y-0.50)*0.94+(g.z-0.50)*0.42+(h.y-0.50)*0.11;',
  '  vec2 dl=lp-u;float distL=sqrt(dot(dl,dl)+1e-5);vec2 ou=u+(dl/distL)*0.048;',
  '  vec2 op0=rot2(ou,-0.44)*vec2(1.15,1.58)+vec2(3.4,-1.7);',
  '  vec4 ov=fbm(op0,3,2.02,0.52,0.36,vec2(1.3,2.7));',
  '  vec4 of_=fbm(op0*1.85+(ov.xy-0.5)*1.48+(ov.zw-0.5)*vec2(0.58,0.48),4,2.05,0.54,0.46,vec2(2.1,-1.4));',
  '  float clL=(-0.50*ou.x-0.80*ou.y)+0.04+(of_.x-0.48)*1.08+(ov.y-0.50)*0.94;',
  '  vec2 sp=vec2((0.85*u.x-0.53*u.y)*3.8+(f.y-0.5)*1.65+(g.x-0.5)*0.75,(0.53*u.x+0.85*u.y)*1.35+(v.x-0.5)*1.10+(f.z-0.5)*0.55);',
  '  vec4 evN=fbm(sp,5,2.06,0.52,0.42,vec2(-2.3,1.1));',
  '  float evF=pow(1.0-abs(2.0*evN.x-1.0),2.5)*(0.45+0.85*evN.z);',
  '  float inC=0.58+1.35*f.z+0.85*g.w*h.x;',
  '  float dCore=smoothstep(0.28,0.82,cl)*smoothstep(0.32,0.78,f.w*0.6+g.x*0.4)*1.95;',
  '  float dust=smoothstep(-0.04,0.40,cl)*(1.25*inC+dCore)+smoothstep(0.58,0.86,f.w*0.62+g.x*0.38)*smoothstep(-0.26,0.22,cl)*1.20;',
  '  vec3 ext=exp(-vec3(1.0,1.36,1.60)*dust);',
  '  float lAt=exp(-distL*0.82)*0.92+0.14;',
  '  float abv=max(-cl,0.0);',
  '  float skyF=exp(-abv*1.55)*0.78+exp(-abv*0.45)*0.22;',
  '  float cDk=smoothstep(2.15,0.65,length(u-vec2(0.15,0.05)));',
  '  float wsp=pow(clamp(g.y*0.52+h.z*0.28+evF*0.42,0.0,1.0),1.75);',
  '  vec3 cCol=mix(vec3(0.014,0.052,0.135),vec3(0.052,0.21,0.36),exp(-abv*2.2));',
  '  vec3 emC=cCol*(smoothstep(0.18,-0.22,cl)*skyF*(0.28+0.72*cDk)*(0.14+1.25*wsp)*lAt);',
  '  float stB=exp(-pow((cl+0.14)/0.22,2.0))*smoothstep(0.06,-0.08,cl);',
  '  vec3 emSt=vec3(0.28,0.42,0.56)*(stB*evF*lAt*0.46);',
  '  float fac=smoothstep(-0.008,0.078,cl-clL);',
  '  float wg=exp(-abs(cl-0.015)*6.8)*(0.32+1.05*g.w)*(0.42+0.78*h.y)*(0.42+0.58*fac);',
  '  vec3 emW=vec3(0.82,0.31,0.085)*(wg*lAt*0.62);',
  '  float thS=dust*exp(-dust*1.12)*(0.32+0.92*g.x)*(0.55+0.65*h.z);',
  '  float inT=smoothstep(0.18,0.58,cl)*exp(-abs(f.z-0.56)*14.0)*smoothstep(-0.01,0.07,cl-clL)*(0.45+0.75*h.w)*exp(-dust*0.45);',
  '  vec3 sc=vec3(0.40,0.135,0.042)*(thS*lAt)+vec3(0.52,0.20,0.075)*(inT*lAt*0.58);',
  '  float rd1=exp(-abs(cl+0.004)*29.0)*fac*lAt*(0.35+1.25*h.w)*(0.55+0.65*evN.y);',
  '  float rd2=exp(-abs(cl-0.16)*19.0)*fac*lAt*g.z*(0.45+0.85*h.x)*0.42;',
  '  vec3 emR=vec3(1.35,0.92,0.46)*(rd1*0.95)+vec3(1.05,0.58,0.24)*rd2;',
  '  vec3 sbg=starL(u,12.0,11,0.48,12.0,2.65*uStarM,px,1.0)',
  '          +starL(u,26.0,24,0.58,13.0,1.75*uStarM,px,0.60)',
  '          +starL(u,54.0,40,0.67,14.0,1.10*uStarM,px,0.20)',
  '          +starL(u,108.0,58,0.74,15.0,0.65*uStarM,px,0.0);',
  '  vec3 sEmb=starL(u,22.0,94,0.78,13.5,1.35*uStarM,px,0.45);',
  '  vec3 extE=exp(-vec3(0.52,1.05,1.65)*dust);',
  '  vec3 sfg=starL(u,18.0,70,0.82,14.0,1.05*uStarM,px,0.45);',
  '  vec3 fs=focalS(u,px);',
  '  vec3 bg=vec3(0.0011,0.0019,0.0044)*(0.65+0.70*v.w);',
  '  vec3 hdr=bg+(sbg+emC+emSt)*ext+sEmb*extE+emW*pow(ext,vec3(0.48))+sc+emR+sfg*pow(ext,vec3(0.16))+fs*pow(ext,vec3(0.32));',
  '  vec2 vc=uv-0.5;',
  '  hdr*=1.0-0.32*dot(vc,vc);',
  '  vec3 c=pow(aces(hdr*1.15),vec3(1.0/2.2));',
  '  float luma=dot(c,vec3(0.2126,0.7152,0.0722));',
  '  float dth=(h3(ivec2(gl_FragCoord.xy),991).x-0.5)*(0.28+0.72*smoothstep(0.03,0.15,luma))/255.0;',
  '  O=vec4(clamp(c+dth,0.0,1.0),1.0);',
  '}'
].join('\n');

function makeNoise() {
  let x = 0x9E3779B9 >>> 0;
  const out = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < out.length; i++) {
    x = (x + 0x6D2B79F5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1) >>> 0;
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) >>> 0;
    out[i] = ((t ^ (t >>> 14)) >>> 24) & 255;
  }
  return out;
}

export function drawCarina(canvas) {
  const sc = SCENE;
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: true
  });
  if (!gl) throw new Error('WebGL 2 unavailable');

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const err = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('Shader compile failed: ' + err);
    }
    return sh;
  }

  const vs = compile(gl.VERTEX_SHADER, VS);
  const fs = compile(gl.FRAGMENT_SHADER, FS);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('Program link failed: ' + gl.getProgramInfoLog(prog));
  }

  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, makeNoise());

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.viewport(0, 0, W, H);
  gl.useProgram(prog);
  gl.uniform1i(gl.getUniformLocation(prog, 'uN'), 0);
  gl.uniform2f(gl.getUniformLocation(prog, 'uRes'), W, H);
  gl.uniform1f(gl.getUniformLocation(prog, 'uStarM'), sc.starMult);
  gl.uniform1f(gl.getUniformLocation(prog, 'uSpAng'), sc.spikeAng);

  const sArr = new Float32Array(16);
  for (let j = 0; j < 4; j++) {
    sArr[j * 4] = sc.stars[j][0];
    sArr[j * 4 + 1] = sc.stars[j][1];
    sArr[j * 4 + 2] = sc.stars[j][2];
    sArr[j * 4 + 3] = sc.stars[j][3];
  }
  gl.uniform4fv(gl.getUniformLocation(prog, 'uS'), sArr);

  gl.drawArrays(gl.TRIANGLES, 0, 3);

  gl.bindVertexArray(null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteVertexArray(vao);
  gl.deleteTexture(tex);
  gl.deleteProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return canvas;
}
