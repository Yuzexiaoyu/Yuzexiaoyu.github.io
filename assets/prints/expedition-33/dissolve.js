import {randomSource} from './coast';

const field = Float32Array.from({length:65536},randomSource(1967));
function noise(x,y) {
  const a = Math.floor(x), b = Math.floor(y);
  const i = a & 255, j = (a+1)&255, k = (b&255)*256, l = ((b+1)&255)*256;
  let u = x-a, v = y-b;
  u *= u*(3-2*u);
  v *= v*(3-2*v);
  return (field[k+i]*(1-u)+field[k+j]*u)*(1-v) + (field[l+i]*(1-u)+field[l+j]*u)*v;
}

// A single erosion field drives both the cutout and the particle sources.
// The scarf goes first. Three scales of noise let isolated strands and
// patches of cloth hang on after the rest of that row has gone.
function releaseAt(x,y) {
  const weave = .19*(noise(x*8,y*12)-.5) + .13*(noise(x*24,y*36)-.5)
    + .073*(noise(x*86,y*129)-.5) + .04*(noise(x*211,y*317)-.5);
  const distance = .7*(.84-x) + .71*Math.max(0,y-.25)
    + .096*Math.exp(-(((y-.199)/.064)**2)) - .045*Math.exp(-(((y-.32)/.05)**2));
  return Math.min(255,Math.max(0,Math.floor(255*(.088+distance+weave)/1.13)));
}

export function makeTraveller(canvas,image) {
  const width=canvas.width=image.naturalWidth, height=canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  const picture=ctx.getImageData(0,0,width,height), pixels=picture.data;
  // Counting sort once, then touch only the narrow moving edge each frame.
  const times=new Uint8Array(width*height);
  const ends=new Uint32Array(257);
  for(let p=0;p<times.length;p++) {
    if(pixels[p*4+3]<8) { pixels[p*4+3]=0; continue; }
    const bin=releaseAt((p%width)/width,Math.floor(p/width)/height);
    times[p]=bin;
    ends[bin+1]++;
  }
  for(let i=1;i<=256;i++) ends[i]+=ends[i-1];
  const next=ends.slice();
  const order=new Uint32Array(ends[256]);
  for(let p=0;p<times.length;p++) if(pixels[p*4+3]) order[next[times[p]]++]=p;
  const random=randomSource(3389);
  let last=0, rim=0, sample=0;
  return (fraction,emit) => {
    const bin=Math.min(256,Math.floor(fraction*256));
    const stop=ends[bin];
    if(stop<=last) return;
    // A copper-red leading edge passes through the original fabric. The
    // removed pixels become fully transparent, never a whole-body fade.
    const highlight=ends[Math.min(256,bin+6)];
    for(let i=rim;i<highlight;i++){
      const p=order[i]*4;
      pixels[p]=Math.min(241,pixels[p]+90);
      pixels[p+1]*=.66;
      pixels[p+2]*=.76;
    }
    for(let i=last;i<stop;i++) pixels[order[i]*4+3]=0;
    while(sample<stop) {
      const p=order[sample];
      emit((p%width)/width,Math.floor(p/width)/height);
      sample+=Math.floor(217+random()*264);
    }
    ctx.putImageData(picture,0,0);
    last=stop;
    rim=highlight;
  };
}

// Paint a handful of cupped petal shapes once. Draw the light or dark face
// as each one turns, with narrow veins catching the light from the sea.
function petalAtlas() {
  const sheet=document.createElement('canvas');
  sheet.width=96*6;
  sheet.height=96;
  const c=sheet.getContext('2d'), random=randomSource(78);
  for(let i=0;i<6;i++) {
    c.save();
    c.translate(i*96+48,48);
    c.scale(1,.58+.18*(i%3));
    const shade=c.createLinearGradient(-31,32,18,-34);
    shade.addColorStop(0,i<3?'#50051a':'#801428');
    shade.addColorStop(.6,i<3?'#a90c22':'#d92323');
    shade.addColorStop(1,i<3?'#d72f2c':'#ff8960');
    c.fillStyle=shade;
    c.beginPath();
    c.moveTo(-44,19);
    c.bezierCurveTo(-3,22,17,42,39,-8);
    c.quadraticCurveTo(46,-27,18,-24);
    c.bezierCurveTo(13,-41,-17,-37,-44,19);
    c.fill();
    c.clip();
    for(let k=0;k<24;k++) {
      c.strokeStyle=k%2?'#ffcc8219':'#58132a22';
      c.lineWidth=.35+random()*2.8;
      c.beginPath();
      c.moveTo(-44,19);
      c.quadraticCurveTo(-6,random()*54-26,random()*48,-42+random()*50);
      c.stroke();
    }
    c.restore();
  }
  return sheet;
}

const {sin,cos,abs,min,PI}=Math;
export function petalWind(ctx) {
  const random=randomSource(2551);
  const atlas=petalAtlas(), flying=[];
  const particle=()=>({
    seed:random()*PI*2, speed:random(), depth:random(), turn:random(),
    shape:Math.floor(random()*3)
  });
  const field=Array.from({length:78},()=>({...particle(),u:random(),v:random()}));
  function draw(p,x,y,r,a,roll,opacity) {
    const face=cos(roll);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(a);
    ctx.scale(r,r*(.12+.88*abs(face)));
    ctx.globalAlpha=opacity;
    ctx.drawImage(atlas,(p.shape+(face>0?3:0))*96,0,96,96,-1,-1,2,2);
    ctx.restore();
  }
  return {
    emit(x,y,t) {
      flying.push({...particle(),x,y,t});
    },
    paint(t,view,reveal) {
      const {w,h,left,top,width,height}=view, size=min(w,h);
      ctx.clearRect(0,0,w,h);
      for (const p of field) {
        const depth=p.depth**4;
        const x=((p.u+t*(.042+.117*depth))%1.18-.09)*w;
        const y=(.91-p.v*.85)*h + size*.076*sin(t*1.47+p.seed);
        const r=size*(.002+.029*depth)*(.62+.57*p.turn);
        draw(p,x,y,r,t*1.6+p.seed,t*(3+2*p.turn)+p.seed,(.3+.57*p.depth)*(1-reveal));
      }
      ctx.globalAlpha=1;
      for(let k=flying.length-1;k>=0;k--) {
        const p=flying[k], age=t-p.t;
        if(age>1.68) {
          flying[k]=flying[flying.length-1];
          flying.pop();
          continue;
        }
        // Advection with acceleration, transverse eddies and a slight drop
        // under gravity. Each trajectory starts at a real erased pixel.
        const f=age*(.35+.55*p.speed)*(.64+.45*age);
        const sway=min(1,age*3);
        const z=p.depth**5;
        const x=left+p.x*width + w*f + size*sway*.046*sin(p.seed+age*4);
        const y=top+p.y*height - size*((.29+.45*p.turn)*f + .085*sin(f*7) +
          sway*(.046+age*.076)*sin(p.seed+age*5.3)-age*age*.069);
        if(x>w+100 || y< -100)continue;
        const r=size*(.0028+.01*p.turn+z*(.007+.04*age))*(.55+.45*sway);
        const alpha=min(1,(1.68-age)*2.4)*(1-reveal);
        draw(p,x,y,r,p.seed+age*(1.7+3*p.turn),age*(6+p.speed*7)+p.seed,alpha);
      }
      ctx.globalAlpha=1;
    }
  };
}
