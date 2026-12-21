export function randomSource(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Coordinates of the sun in the uncropped oil painting.
const sunX=.598, sunY=.488;

// Keep the sunset clear of the traveler's shoulder. The painting and the
// small light layer share one crop, even when a standby iframe is moved.
export function fitCoast(layer, image, w, h) {
  const aspect=image.naturalWidth/image.naturalHeight;
  const width=Math.max(w,h*aspect), height=Math.max(h,w/aspect);
  const sun=sunX+.17*Math.min(1,Math.max(0,1.5-w/h));
  layer.style.width=width+'px';
  layer.style.height=height+'px';
  layer.style.left=Math.max(w-width,Math.min(0,w*sun-width*sunX))+'px';
  layer.style.top=(h-height)*.68+'px';
}

// Keep fine grain in the sky after AVIF compression. Generate a small,
// stationary tile once so it never flickers or travels with the petals.
function grain() {
  const tile=document.createElement('canvas');
  tile.width=tile.height=160;
  const ctx=tile.getContext('2d'), random=randomSource(1912);
  const {width,height}=tile;
  const pixels=ctx.createImageData(width,height), data=pixels.data;
  for(let i=0;i<data.length;i+=4) {
    data[i]=data[i+1]=data[i+2]=random()*255;
    data[i+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  return 'url('+tile.toDataURL()+')';
}

function makeGlow() {
  const stamp=document.createElement('canvas');
  stamp.width=stamp.height=64;
  const ctx=stamp.getContext('2d');
  const glow=ctx.createRadialGradient(32,32,0,32,32,32);
  glow.addColorStop(0,'#fffde7');
  glow.addColorStop(.16,'#ffefbde5');
  glow.addColorStop(.4,'#ffc56d69');
  glow.addColorStop(1,'#ff9e4a00');
  ctx.fillStyle=glow;
  ctx.fillRect(0,0,64,64);
  return stamp;
}

export function coastalLight(image,canvas) {
  image.parentElement.style.setProperty('--grain',grain());
  const w=canvas.width=image.naturalWidth, h=image.naturalHeight;
  const height=canvas.height=Math.round(h*.6), offset=h-height;
  const ctx=canvas.getContext('2d');
  const glow=makeGlow(), random=randomSource(3391);
  const sx=sunX*w, sy=sunY*h-offset;
  // Sample only the reflection and neighbouring waves once. Keep the
  // brighter painted crests as anchors, excluding the headland on the right.
  const left=Math.floor(.32*w), top=Math.floor(.534*h)-offset;
  const width=Math.ceil(.32*w), rows=Math.ceil(.18*h);
  ctx.drawImage(image,0,-offset);
  const {data}=ctx.getImageData(left,top,width,rows);
  const waves=[];
  for(let k=0;k<4500 && waves.length<148;k++) {
    const x=Math.floor(random()*width), y=Math.floor(random()*rows);
    const i=(x+width*y)*4;
    if(data[i]<194 || data[i+1]<130 || x+left>w*(.64-.06*(y/rows)**3)) continue;
    waves.push([x+left,y+top,random()*6.28,2+random()*4,2+random()*8]);
  }
  const pollen=Array.from({length:94},()=>[random(),random(),random()*6.28,random()**3]);
  return t=>{
    ctx.clearRect(0,0,w,height);
    ctx.globalAlpha=.32+.042*Math.sin(t*1.6);
    ctx.drawImage(glow,sx-115,sy-66,230,132);
    ctx.globalAlpha=.38;
    ctx.drawImage(glow,sx-95,sy-5,190,10);
    for(const [x,y,phase,speed,r] of waves) {
      const intensity=Math.max(0,Math.sin(phase+t*speed))**6;
      if(intensity<.03)continue;
      ctx.globalAlpha=.84*intensity;
      ctx.drawImage(glow,x-r,y-2,r*2,4);
      ctx.globalAlpha=.28*intensity;
      ctx.drawImage(glow,x-r,y-r,r*2,r*2);
    }
    // Backlit motes rise with the same breeze as the red petals.
    for(const [u,v,phase,depth] of pollen) {
      const x=(u+t*(.008+.026*depth))%1;
      const y=.91-.3*x-.16*v+.03*Math.sin(phase+t*1.2);
      const r=1.8+6*depth;
      ctx.globalAlpha=.36+.33*Math.sin(phase+t*2.4);
      ctx.drawImage(glow,x*w-r,y*h-offset-r,r*2,r*2);
    }
    ctx.globalAlpha=1;
  };
}
