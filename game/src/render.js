import { clamp, hash, smooth } from './math.js';

const TAU = Math.PI * 2;
const PALETTE = { deep:'#071a2c', water:'#103951', sea:'#347083', land:'#42634c', dune:'#a18e66', high:'#60645a', snow:'#c8d3d6', ink:'#07131e', mint:'#83f0d7', gold:'#ffd77c' };
function shade(color,light){const value=parseInt(color.slice(1),16);const r=clamp(Math.round(((value>>16)&255)*light),0,255),g=clamp(Math.round(((value>>8)&255)*light),0,255),b=clamp(Math.round((value&255)*light),0,255);return `rgb(${r} ${g} ${b})`}
const TERRAIN_STOPS=[[0,'#b9aa83'],[18,'#9f9872'],[50,'#6e805c'],[125,'#4d684d'],[280,'#56634f'],[480,'#65675f'],[660,'#898e8b'],[880,'#d0d3cf'],[1180,'#e1e4e2']];
function terrainColor(height){let i=1;while(i<TERRAIN_STOPS.length-1&&height>TERRAIN_STOPS[i][0])i++;const [a,ca]=TERRAIN_STOPS[i-1],[b,cb]=TERRAIN_STOPS[i],t=smooth(0,1,(height-a)/(b-a));const x=parseInt(ca.slice(1),16),y=parseInt(cb.slice(1),16),r=Math.round(((x>>16)&255)*(1-t)+((y>>16)&255)*t),g=Math.round(((x>>8)&255)*(1-t)+((y>>8)&255)*t),bl=Math.round((x&255)*(1-t)+(y&255)*t);return `#${((r<<16)|(g<<8)|bl).toString(16).padStart(6,'0')}`}
const TERRAIN_LIGHTING=Array.from({length:1201},(_,i)=>Array.from({length:21},(__,j)=>shade(terrainColor(i),.88+j*.012)));

export function createRenderer(canvas,landscape,world) {
  const ctx = canvas.getContext('2d', { alpha:true });
  let gl=null,bgProgram=null,terrainProgram=null,bgBuffer=null;const heightCache=new Map(),terrainTiles=[];
  function buildStaticTerrain(world){
    const spacing=100,minX=-5000,minZ=-1000,cols=110,rows=180,tileCells=20,width=cols+1,heights=new Float32Array(width*(rows+1));
    for(let r=0;r<=rows;r++){const z=minZ+r*spacing;for(let c=0;c<=cols;c++)heights[r*width+c]=world.terrainHeight(minX+c*spacing,z)}
    const normal=(r,c)=>{const left=heights[r*width+Math.max(0,c-1)],right=heights[r*width+Math.min(cols,c+1)],back=heights[Math.max(0,r-1)*width+c],front=heights[Math.min(rows,r+1)*width+c],dx=(right-left)/(spacing*(c===0||c===cols?1:2)),dz=(front-back)/(spacing*(r===0||r===rows?1:2)),length=Math.hypot(dx,1,dz);return[-dx/length,1/length,-dz/length]};
    for(let r0=0;r0<rows;r0+=tileCells)for(let c0=0;c0<cols;c0+=tileCells){
      let minY=Infinity,maxY=-Infinity;for(let r=r0;r<=r0+tileCells;r++)for(let c=c0;c<=c0+tileCells;c++){const y=heights[r*width+c];minY=Math.min(minY,y);maxY=Math.max(maxY,y)}if(maxY< -100)continue;
      const vertices=new Float32Array(tileCells*tileCells*6*6);let offset=0;
      const put=(r,c)=>{const x=minX+c*spacing,z=minZ+r*spacing,y=heights[r*width+c],n=normal(r,c);vertices[offset++]=x;vertices[offset++]=y;vertices[offset++]=z;vertices[offset++]=n[0];vertices[offset++]=n[1];vertices[offset++]=n[2]};
      for(let r=r0;r<r0+tileCells;r++)for(let c=c0;c<c0+tileCells;c++){put(r,c);put(r,c+1);put(r+1,c+1);put(r,c);put(r+1,c+1);put(r+1,c)}
      const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      const x0=minX+c0*spacing,z0=minZ+r0*spacing,size=tileCells*spacing,centerY=(minY+maxY)*.5,radius=Math.hypot(size*.5,size*.5,(maxY-minY)*.5);
      terrainTiles.push({buffer,count:vertices.length/6,x:x0+size*.5,y:centerY,z:z0+size*.5,radius});
    }
  }
  try {
    gl=landscape.getContext('webgl',{alpha:false,antialias:false,depth:true,stencil:false,powerPreference:'high-performance'});
    if(!gl)throw new Error('WebGL unavailable');
    const shader=(type,source)=>{const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));return sh};
    const program=(vs,fs)=>{const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return p};
    const bgVs=`attribute vec2 aPosition; varying vec2 vUv; void main(){vUv=aPosition*.5+.5;gl_Position=vec4(aPosition,0.,1.);}`;
    const bgFs=`precision mediump float; varying vec2 vUv; uniform float uTime; uniform float uPitch; uniform float uHeading;
      float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
      float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<3;i++){v+=noise(p)*a;p=p*2.03+7.1;a*=.5;}return v;}
      void main(){vec2 uv=vUv;float horizon=.585+uPitch*.13;float skyMask=smoothstep(horizon-.008,horizon+.015,uv.y);
        vec3 sky=mix(vec3(.75,.79,.75),vec3(.24,.43,.58),smoothstep(horizon+.02,1.,uv.y));sky=mix(sky,vec3(.48,.64,.70),smoothstep(.62,.78,uv.y)*.45);
        vec2 cloudUv=vec2(uv.x*6.5+uTime*.006+uHeading*.08,uv.y*10.);float clouds=noise(cloudUv)*.68+noise(cloudUv*2.4)*.32;float cloudMask=smoothstep(.55,.71,clouds)*smoothstep(horizon+.02,horizon+.22,uv.y);float cloudLight=.83+.17*noise(cloudUv*3.2);sky=mix(sky,vec3(cloudLight),cloudMask*.72);
        vec2 sunPos=vec2(.76-sin(uHeading)*.12,horizon+.22);float sunD=length((uv-sunPos)*vec2(1.,1.45));float glow=exp(-sunD*8.);sky+=vec3(.34,.28,.16)*glow;sky=mix(sky,vec3(1.,.92,.73),(1.-smoothstep(0.,.028,sunD))*.72);
        vec3 sea=mix(vec3(.025,.12,.20),vec3(.13,.30,.34),smoothstep(0.,horizon,uv.y));float wave=noise(vec2(uv.x*35.+uTime*.015,uv.y*85.));float glint=smoothstep(.78,.96,wave)*.12;float reflection=exp(-abs(uv.x-sunPos.x)*42.)*exp(-abs(uv.y-horizon*.48)*8.);sea+=vec3(.17,.21,.17)*(glint+reflection*.12);
        vec3 color=mix(sea,sky,skyMask);float haze=exp(-abs(uv.y-horizon)*14.)*.1;color=mix(color,vec3(.66,.74,.72),haze);gl_FragColor=vec4(color,1.);}`;
    const terrainPrecision=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT).precision?'highp':'mediump';
    const terrainVs=`attribute vec3 aPosition; attribute vec3 aNormal; uniform vec3 uCamera; uniform vec3 uForward; uniform vec3 uRight; uniform vec3 uUp; uniform float uTanHalfFov; uniform float uAspect; uniform float uNear; uniform float uFar; varying vec2 vWorld; varying float vHeight; varying float vDistance; varying vec3 vNormal; void main(){vec3 rel=aPosition-uCamera;float depth=dot(rel,uForward);float zScale=(uFar+uNear)/(uFar-uNear),zOffset=(2.*uFar*uNear)/(uFar-uNear);gl_Position=vec4(dot(rel,uRight)/(uTanHalfFov*uAspect),dot(rel,uUp)/uTanHalfFov,zScale*depth-zOffset,depth);vHeight=aPosition.y;vWorld=aPosition.xz;vNormal=aNormal;vDistance=depth;}`;
    const terrainFs=`precision ${terrainPrecision} float; varying vec2 vWorld; varying float vHeight; varying float vDistance; varying vec3 vNormal;
      float hash(vec2 p){p=fract(p*vec2(127.1,311.7));p+=dot(p,p+19.19);return fract(p.x*p.y);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
      float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<3;i++){v+=noise(p)*a;p=p*2.01+vec2(7.3,3.7);a*=.5;}return v;}
      void main(){float h=vHeight;vec2 p=vWorld;if(h< -100.)discard;
        if(h<0.){float depth=-h,reef=noise(p*.028),caustic=noise(p*.24);vec3 lagoon=mix(vec3(.08,.43,.43),vec3(.02,.21,.29),smoothstep(5.,100.,depth));lagoon+=vec3(.08,.11,.06)*smoothstep(.58,.82,reef)*(.25+caustic*.25);lagoon=mix(lagoon,vec3(.035,.16,.25),smoothstep(2100.,12500.,vDistance)*.7);gl_FragColor=vec4(lagoon,1.);return;}
        float macro=noise(p*.0022),mid=noise(p*.024),leaf=noise(p*.17),fine=noise(p*.72);
        vec3 beach=mix(vec3(.42,.40,.31),vec3(.82,.77,.62),macro);beach=mix(beach,vec3(.72,.80,.71),smoothstep(.76,.92,noise(p*.12))*.24);
        float canopy=noise(p*.105+vec2(mid*1.7,macro*2.3)),leafCluster=canopy;float slope=1.-clamp(vNormal.y,0.,1.);
        vec3 forest=mix(vec3(.045,.16,.082),vec3(.09,.29,.13),mid);float crownMask=smoothstep(.25,.72,canopy),crownSpecies=hash(floor(p*.052));vec3 crownColor=mix(vec3(.13,.32,.14),vec3(.27,.47,.20),crownSpecies);crownColor=mix(crownColor,vec3(.065,.25,.16),step(.68,crownSpecies));crownColor*=.86+.14*leaf;forest=mix(forest,crownColor,crownMask*.95);forest=mix(forest,vec3(.35,.49,.22),smoothstep(.78,.94,leafCluster)*crownMask*.19);forest*=.91+fine*.14;
        vec3 rock=mix(vec3(.105,.14,.13),vec3(.47,.42,.34),fbm(p*.031));float strata=noise(vec2(p.x*.018+p.y*.003,p.y*.014));rock*=.78+strata*.34;
        float cliffMask=smoothstep(.24,.57,slope)*smoothstep(105.,330.,h);float alpineRock=smoothstep(370.,610.,h);rock=mix(rock,vec3(.17,.20,.18),smoothstep(.34,.76,slope)*.34);
        vec3 color=mix(beach,forest,smoothstep(2.,12.,h));color=mix(color,rock,max(cliffMask*.84,alpineRock*.72));
        float riverAxisA=300.*sin(p.y*.0008+1.2)+78.*sin(p.y*.0023+2.1),riverAxisB=-520.+210.*sin(p.y*.00068+4.4);float riverDistance=min(abs(p.x-riverAxisA),abs(p.x-riverAxisB));float river=(1.-smoothstep(10.,72.,riverDistance))*smoothstep(14.,72.,h)*(1.-smoothstep(360.,520.,h));
        float detail=(fine-.5)*.29+(macro-.5)*.16;color*=.79+detail;vec3 n=normalize(vNormal);vec3 light=normalize(vec3(-.42,.84,.34));float shade=.26+.82*max(dot(n,light),0.);color*=shade;
        color=mix(color,vec3(.018,.22,.23),river*.91);float fall=(1.-smoothstep(14.,62.,riverDistance))*smoothstep(.18,.47,slope)*smoothstep(70.,200.,h)*(1.-smoothstep(410.,560.,h));float cascade=fall*(.52+.48*noise(vec2(p.x*.11,p.y*.026)));color=mix(color,vec3(.72,.91,.87),cascade*.95);
        float shoreFoam=(1.-smoothstep(1.5,7.,h))*smoothstep(-2.,1.5,h)*noise(p*.055);color=mix(color,vec3(.73,.83,.76),shoreFoam*.42);
        color=mix(color,vec3(.66,.75,.72),smoothstep(2200.,12500.,vDistance)*.72);gl_FragColor=vec4(color,1.);}`;
    bgProgram=program(bgVs,bgFs);terrainProgram=program(terrainVs,terrainFs);bgBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bgBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);buildStaticTerrain(world);
  } catch(error) { console.warn('WebGL terrain renderer unavailable; using Canvas fallback.',error);gl=null; }
  const grainCanvas=document.createElement('canvas');grainCanvas.width=256;grainCanvas.height=256;const grainCtx=grainCanvas.getContext('2d'),grainImage=grainCtx.createImageData(256,256);
  for(let i=0;i<256*256;i++){const x=i%256,y=Math.floor(i/256),n=hash(x,y)*255,cloud=(Math.sin(x*.08)*Math.sin(y*.067)+Math.sin((x+y)*.021))*.5,v=clamp(Math.round(126+(n-127)*.53+cloud*25),0,255),p=i*4;grainImage.data[p]=v;grainImage.data[p+1]=v;grainImage.data[p+2]=v;grainImage.data[p+3]=255}grainCtx.putImageData(grainImage,0,0);const terrainGrain=ctx.createPattern(grainCanvas,'repeat');
  let w=0,h=0,dpr=1;
  function resize() { dpr=Math.min(window.devicePixelRatio||1, 2); w=innerWidth; h=innerHeight; canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);if(gl){landscape.width=Math.max(1,Math.round(w*dpr*.5));landscape.height=Math.max(1,Math.round(h*dpr*.5));gl.viewport(0,0,landscape.width,landscape.height)} }
  window.addEventListener('resize', resize); resize();
  function cameraFrame(world){
    const s=world.state,a=s.heading*Math.PI/180,pitch=-.115+s.pitch*.32,cp=Math.cos(pitch),sp=Math.sin(pitch),fx=Math.sin(a),fz=Math.cos(a),forward=[fx*cp,sp,fz*cp],flatRight=[Math.cos(a),0,-Math.sin(a)];
    const baseUp=[forward[1]*flatRight[2]-forward[2]*flatRight[1],forward[2]*flatRight[0]-forward[0]*flatRight[2],forward[0]*flatRight[1]-forward[1]*flatRight[0]],bank=s.bank*.34,cb=Math.cos(bank),sb=Math.sin(bank),right=flatRight.map((v,i)=>v*cb+baseUp[i]*sb),up=baseUp.map((v,i)=>v*cb-flatRight[i]*sb);
    return {camera:[s.x-fx*350,s.y+80,s.z-fz*350],forward,right,up,fx,fz};
  }
  function project(world, x, z, y, cam) {
    const frame=cam?.frame||cameraFrame(world),rel=[x-frame.camera[0],y-frame.camera[1],z-frame.camera[2]],dot=v=>rel[0]*v[0]+rel[1]*v[1]+rel[2]*v[2],forward=dot(frame.forward),right=dot(frame.right),vertical=dot(frame.up);
    if(forward<12)return null;
    const f=h/(2*Math.tan(Math.PI/6));
    return {x:w/2+right*f/forward,y:h/2-vertical*f/forward,scale:f/forward,forward,right};
  }
  function renderHeight(world,x,z){const ix=Math.round(x/4),iz=Math.round(z/4),key=ix*100000+iz;let value=heightCache.get(key);if(value===undefined){value=world.terrainHeight(ix*4,iz*4);heightCache.set(key,value);if(heightCache.size>180000)heightCache.clear()}return value}
  function polygon(points, fill, stroke, width=1) { if(points.some(p=>!p))return; ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);for(let i=1;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke()} }
  function drawLandscape(world){
    if(!gl)return;
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.useProgram(bgProgram);gl.bindBuffer(gl.ARRAY_BUFFER,bgBuffer);
    let loc=gl.getAttribLocation(bgProgram,'aPosition');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    gl.uniform1f(gl.getUniformLocation(bgProgram,'uTime'),world.state.elapsed);gl.uniform1f(gl.getUniformLocation(bgProgram,'uPitch'),world.state.pitch);gl.uniform1f(gl.getUniformLocation(bgProgram,'uHeading'),world.state.heading*Math.PI/180);gl.drawArrays(gl.TRIANGLES,0,6);
    gl.clearDepth(1);gl.clear(gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
    const frame=cameraFrame(world),near=24,far=15500,tanHalf=Math.tan(Math.PI/6),aspect=w/h;
    gl.useProgram(terrainProgram);
    gl.uniform3fv(gl.getUniformLocation(terrainProgram,'uCamera'),frame.camera);gl.uniform3fv(gl.getUniformLocation(terrainProgram,'uForward'),frame.forward);gl.uniform3fv(gl.getUniformLocation(terrainProgram,'uRight'),frame.right);gl.uniform3fv(gl.getUniformLocation(terrainProgram,'uUp'),frame.up);gl.uniform1f(gl.getUniformLocation(terrainProgram,'uTanHalfFov'),tanHalf);gl.uniform1f(gl.getUniformLocation(terrainProgram,'uAspect'),aspect);gl.uniform1f(gl.getUniformLocation(terrainProgram,'uNear'),near);gl.uniform1f(gl.getUniformLocation(terrainProgram,'uFar'),far);
    for(const tile of terrainTiles){
      const rel=[tile.x-frame.camera[0],tile.y-frame.camera[1],tile.z-frame.camera[2]],dot=v=>rel[0]*v[0]+rel[1]*v[1]+rel[2]*v[2],depth=dot(frame.forward),side=dot(frame.right),vertical=dot(frame.up),radius=tile.radius;
      if(depth+radius<near||depth-radius>far||Math.abs(side)>(depth+radius)*tanHalf*aspect+radius||Math.abs(vertical)>(depth+radius)*tanHalf+radius)continue;
      gl.bindBuffer(gl.ARRAY_BUFFER,tile.buffer);
      const stride=24,position=gl.getAttribLocation(terrainProgram,'aPosition'),normal=gl.getAttribLocation(terrainProgram,'aNormal');
      gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,3,gl.FLOAT,false,stride,0);gl.enableVertexAttribArray(normal);gl.vertexAttribPointer(normal,3,gl.FLOAT,false,stride,12);
      gl.drawArrays(gl.TRIANGLES,0,tile.count);
    }
    gl.disable(gl.DEPTH_TEST);
  }
  function sky(world) {
    const pitch=world.state.pitch, horizon=h*.42-pitch*90;
    const sky=ctx.createLinearGradient(0,0,0,horizon+110);sky.addColorStop(0,'#4f91b4');sky.addColorStop(.38,'#8eb6c3');sky.addColorStop(.78,'#c5d0ca');sky.addColorStop(1,'#ead7c0');ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
    const sunX=w*.76-Math.sin(world.state.heading*Math.PI/180)*75,sunY=horizon*.39;
    const sun=ctx.createRadialGradient(sunX,sunY,4,sunX,sunY,230);sun.addColorStop(0,'#fff9d9df');sun.addColorStop(.23,'#fff3c47c');sun.addColorStop(1,'#fff0c200');ctx.fillStyle=sun;ctx.fillRect(0,0,w,horizon+190);
    ctx.save();ctx.globalAlpha=.18;const rays=ctx.createLinearGradient(sunX-150,0,sunX+290,horizon+150);rays.addColorStop(0,'#fff5cf00');rays.addColorStop(.48,'#fff5cf');rays.addColorStop(1,'#fff5cf00');ctx.fillStyle=rays;ctx.beginPath();ctx.moveTo(sunX-20,sunY);ctx.lineTo(sunX-280,horizon+135);ctx.lineTo(sunX+360,horizon+135);ctx.closePath();ctx.fill();ctx.restore();
    // Soft, layered cumulus groups drift slowly past the canopy.
    for(let i=0;i<10;i++){
      const speed=3.5+(i%4)*1.7,wrap=w+440,x=((i*271+world.state.elapsed*speed-world.state.x*.006+wrap*2)%wrap)-220;
      const y=horizon*(.28+(i%5)*.105),scale=.55+(i%4)*.19,alpha=.22+(i%3)*.055;
      ctx.save();ctx.globalAlpha=alpha;ctx.fillStyle='#60747c55';ctx.beginPath();ctx.ellipse(x,y+14*scale,93*scale,16*scale,-.04,0,TAU);ctx.fill();
      const cloud=ctx.createRadialGradient(x-18*scale,y-25*scale,3,x,y,78*scale);cloud.addColorStop(0,'#fffefa');cloud.addColorStop(.42,'#f2f5f0');cloud.addColorStop(.78,'#d5e0df');cloud.addColorStop(1,'#c4d4d800');ctx.fillStyle=cloud;
      ctx.beginPath();ctx.moveTo(x-81*scale,y+10*scale);ctx.bezierCurveTo(x-92*scale,y-9*scale,x-60*scale,y-22*scale,x-43*scale,y-15*scale);ctx.bezierCurveTo(x-39*scale,y-50*scale,x+4*scale,y-55*scale,x+15*scale,y-26*scale);ctx.bezierCurveTo(x+39*scale,y-48*scale,x+72*scale,y-31*scale,x+67*scale,y-8*scale);ctx.bezierCurveTo(x+98*scale,y-7*scale,x+87*scale,y+15*scale,x+59*scale,y+13*scale);ctx.lineTo(x-81*scale,y+10*scale);ctx.fill();ctx.restore();
    }
    // Two distant island silhouettes fade into blue haze.
    for(let layer=0;layer<3;layer++){
      const base=horizon+8+layer*13;ctx.fillStyle=['#718f91','#658584','#597978'][layer];ctx.globalAlpha=[.38,.3,.24][layer];ctx.beginPath();ctx.moveTo(0,base+18);
      for(let x=0;x<=w+24;x+=18){const n=Math.sin(x*(.0045+layer*.001)+1.7+layer)*23+Math.sin(x*(.012+layer*.0014)+4)*12+Math.cos(x*.022+layer)*5;const peak=Math.max(0,Math.sin((x/w*2.2+layer*.41)*Math.PI));ctx.lineTo(x,base-13-n-peak*(26+layer*8))}
      ctx.lineTo(w,base+26);ctx.lineTo(0,base+26);ctx.fill();
    }ctx.globalAlpha=1;
    const haze=ctx.createLinearGradient(0,horizon-90,0,horizon+125);haze.addColorStop(0,'#d8e7df00');haze.addColorStop(.55,'#dce9dc98');haze.addColorStop(1,'#dce9dc00');ctx.fillStyle=haze;ctx.fillRect(0,horizon-90,w,230);
  }
  function water(world) {
    const horizon=h*.42-world.state.pitch*90,water=ctx.createLinearGradient(0,horizon,0,h);water.addColorStop(0,'#809da0');water.addColorStop(.12,'#416e80');water.addColorStop(.52,'#12415d');water.addColorStop(1,'#061c35');ctx.fillStyle=water;ctx.fillRect(0,horizon,w,h-horizon);
    const sunX=w*.76-Math.sin(world.state.heading*Math.PI/180)*75;const reflection=ctx.createLinearGradient(sunX-95,0,sunX+90,0);reflection.addColorStop(0,'#ffe6ae00');reflection.addColorStop(.5,'#ffe6ae36');reflection.addColorStop(1,'#ffe6ae00');ctx.fillStyle=reflection;ctx.fillRect(sunX-95,horizon,185,h-horizon);
    ctx.save();for(let i=0;i<168;i++){const depth=((i*.071+world.state.elapsed*.024)%(1));const y=horizon+22+depth*depth*(h-horizon-18);const span=(3+(i*17%27))*(.2+depth*depth*1.6);const x=((i*113+Math.sin(i*4.7)*130+world.state.x*.085)%(w+140)+w+140)%(w+140)-70;ctx.globalAlpha=.055+depth*.22;ctx.strokeStyle=i%5===0?'#f8e8be':'#c7f3e7';ctx.lineWidth=.45+depth*1.1;ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+span*.4,y-1.5-depth,x+span,y);ctx.stroke()}ctx.restore();
  }
  function terrain(world) {
    const horizon=h*.42-world.state.pitch*90,angle=world.state.heading*Math.PI/180;
    const fx=Math.sin(angle),fz=Math.cos(angle),rx=Math.cos(angle),rz=-Math.sin(angle),f=Math.min(w,h)*.82;
    const rows=48,cols=42,near=150,far=13000,ratio=(far/near)**(1/rows),distances=Array.from({length:rows+1},(_,i)=>near*ratio**i),projected=[],landMask=new Path2D();
    for(let r=0;r<=rows;r++){
      const d=distances[r],cx=world.state.x+fx*d,cz=world.state.z+fz*d,half=(d+180)*w/(2*f)*1.18,row=[];
      for(let c=0;c<=cols;c++){const side=(c/cols*2-1)*half,x=cx+rx*side,z=cz+rz*side,elev=world.terrainHeight(x,z);row.push({x,z,elev,p:project(world,x,z,elev,{})})}
      projected.push(row);
    }
    for(let r=rows-1;r>=0;r--)for(let c=0;c<cols;c++){
      const v=[projected[r][c],projected[r][c+1],projected[r+1][c+1],projected[r+1][c]],x=(v[0].x+v[1].x+v[2].x+v[3].x)*.25,z=(v[0].z+v[1].z+v[2].z+v[3].z)*.25,elev=(v[0].elev+v[1].elev+v[2].elev+v[3].elev)*.25;if(elev<5||v.some(q=>!q.p))continue;
      const micro=hash(Math.floor(x/13),Math.floor(z/17));
      const crossSlope=((v[1].elev+v[2].elev)-(v[0].elev+v[3].elev))*.5,foreSlope=((v[0].elev+v[1].elev)-(v[2].elev+v[3].elev))*.5;
      const light=clamp(.99-crossSlope*.00022+foreSlope*.00017+(micro-.5)*.018,.88,1.12),lit=TERRAIN_LIGHTING[clamp(Math.round(elev),0,1200)][clamp(Math.round((light-.88)/.012),0,20)];
      const points=v.map(q=>q.p);polygon(points,lit,null);landMask.moveTo(points[0].x,points[0].y);for(let k=1;k<points.length;k++)landMask.lineTo(points[k].x,points[k].y);landMask.closePath();
    }
    ctx.save();ctx.clip(landMask);ctx.globalCompositeOperation='soft-light';ctx.globalAlpha=.17;ctx.fillStyle=terrainGrain;ctx.fillRect(0,0,w,h);ctx.restore();
    const mist=ctx.createLinearGradient(0,horizon-30,0,horizon+125);mist.addColorStop(0,'#c7d9d300');mist.addColorStop(.48,'#cad8d259');mist.addColorStop(1,'#cad8d200');ctx.fillStyle=mist;ctx.fillRect(0,horizon-30,w,170);
  }
  function beacon(world, item, type, label) {
    if(type==='runway'){runwayScene(world,item);return;}
    const p=project(world,item.x,item.z,item.y||0,{});if(!p||p.scale<.002||p.y>h+180)return;
    const radius=Math.min(190,item.size*p.scale*.88);if(radius<2)return;
    ctx.save();ctx.translate(p.x,p.y);const tilt=world.state.bank*.2;ctx.rotate(tilt);
    ctx.globalAlpha=clamp(1-p.forward/11000,.15,1);
    if(type==='gate'){
      const g=ctx.createRadialGradient(0,0,Math.max(1,radius*.65),0,0,radius*1.25);g.addColorStop(0,'#fff4cf00');g.addColorStop(.82,'#ffdf8430');g.addColorStop(1,'#ffcc6640');ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,radius*1.25,0,TAU);ctx.fill();
      ctx.strokeStyle='#ffe298';ctx.lineWidth=Math.max(1.6,radius*.045);ctx.shadowColor='#ffc75d';ctx.shadowBlur=Math.min(30,radius*.35);ctx.beginPath();ctx.ellipse(0,0,radius,radius*.78,0,0,TAU);ctx.stroke();ctx.shadowBlur=0;
      ctx.strokeStyle='#fff7dfcc';ctx.lineWidth=Math.max(1,radius*.012);ctx.beginPath();ctx.ellipse(0,0,radius*.83,radius*.64,0,0,TAU);ctx.stroke();
      ctx.fillStyle='#fff0bd';ctx.font=`700 ${clamp(radius*.15,9,16)}px ui-monospace,monospace`;ctx.textAlign='center';ctx.fillText(label,0,-radius*1.13);
    }else{
      const rw=radius*2.2,rl=radius*4.3;ctx.fillStyle='#3c5057';ctx.beginPath();ctx.moveTo(-rw/2,0);ctx.lineTo(rw/2,0);ctx.lineTo(rw*.75,rl);ctx.lineTo(-rw*.75,rl);ctx.closePath();ctx.fill();
      ctx.strokeStyle='#e5ece1';ctx.lineWidth=Math.max(1,radius*.08);for(let i=-2;i<=2;i++){ctx.beginPath();ctx.moveTo(i*rw*.19,3);ctx.lineTo(i*rw*.19,rl);ctx.stroke()}
      for(let i=1;i<=7;i++){const y=rl*i/8,ww=rw*(.5+.2*i/8);ctx.fillStyle=i%2?'#e5e6d4':'#f0a776';ctx.fillRect(-ww/2,y,ww,Math.max(1,radius*.07))}
    }
    ctx.restore();
  }
  function runwayScene(world,item){
    const heading=item.heading*Math.PI/180,rx=Math.cos(heading),rz=-Math.sin(heading),threshold=item.z-200,end=threshold+item.length;
    const farMarker=project(world,item.x,threshold,world.terrainHeight(item.x,threshold)+3,{});if(!farMarker)return;
    if(farMarker.forward>8600)return;
    if(farMarker.forward>6500){for(let i=0;i<7;i++){const z=threshold+i*100,p=project(world,item.x,z,world.terrainHeight(item.x,z)+5,{});if(p){ctx.fillStyle='#eaffdf';ctx.globalAlpha=clamp(p.scale*.65,.25,.8);ctx.shadowColor='#c8ffd7';ctx.shadowBlur=4;ctx.beginPath();ctx.arc(p.x,p.y,clamp(3*p.scale,1,3),0,TAU);ctx.fill();ctx.shadowBlur=0}}ctx.globalAlpha=1;return;}
    const point=(side,z)=>{const x=item.x+rx*side*item.width*.5,zz=z+rz*side*item.width*.5,y=world.terrainHeight(x,zz)+2;return project(world,x,zz,y,{})};
    const corners=[point(-1,threshold),point(1,threshold),point(1,end),point(-1,end)];if(corners.every(Boolean)){
      const topY=(corners[0].y+corners[1].y)*.5,bottomY=(corners[2].y+corners[3].y)*.5,asphalt=ctx.createLinearGradient(0,topY,0,bottomY);asphalt.addColorStop(0,'#454b47');asphalt.addColorStop(.3,'#343a37');asphalt.addColorStop(1,'#282f2e');polygon(corners,asphalt,'#d3cdb0',1.4);
      ctx.save();ctx.globalAlpha=.75;ctx.strokeStyle='#e9dfb9';ctx.lineWidth=1.4;for(const side of [-1,1]){const a=point(side*1.045,threshold),b=point(side*1.045,end);if(a&&b){ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()}}ctx.restore();
      for(let i=0;i<7;i++){const lateral=(i-3)*item.width*.105,z0=threshold+32,z1=z0+13,bar=[point(lateral/item.width*2-0.055,z0),point(lateral/item.width*2+0.055,z0),point(lateral/item.width*2+0.055,z1),point(lateral/item.width*2-0.055,z1)];polygon(bar,'#f5f0dc',null)}
      for(let i=0;i<12;i++){const z0=threshold+110+i*78,z1=z0+32,a=point(-.014,z0),b=point(.014,z0),c=point(.014,z1),d=point(-.014,z1);polygon([a,b,c,d],'#e9e5ce',null)}
      for(const z of [threshold+165,threshold+230,threshold+740,threshold+805])for(let side of [-1,1]){const x=item.x+side*item.width*.24,a=point(side*.48,z),b=point(side*.28,z),c=point(side*.28,z+26),d=point(side*.48,z+26);polygon([a,b,c,d],'#e9e5ce',null)}
      const number=project(world,item.x,threshold+98,world.terrainHeight(item.x,threshold+98)+3,{});if(number){ctx.save();ctx.translate(number.x,number.y);ctx.fillStyle='#e5e1cf';ctx.font=`700 ${clamp(17*number.scale,5,24)}px ui-monospace,monospace`;ctx.textAlign='center';ctx.fillText('36',0,0);ctx.restore()}
    }
    for(let i=0;i<=12;i++){
      const z=threshold+item.length*i/12;
      for(const side of [-1,1]){const x=item.x+side*(item.width*.5+13),p=project(world,x,z,world.terrainHeight(x,z)+3,{});if(!p||p.scale<.014)continue;const r=clamp(2.4*p.scale,1.1,5);ctx.globalAlpha=clamp(p.scale*.65,.28,.9);ctx.fillStyle='#d8ffe2';ctx.shadowColor='#b5ffcf';ctx.shadowBlur=clamp(5*p.scale,1,7);ctx.beginPath();ctx.arc(p.x,p.y,r,0,TAU);ctx.fill();ctx.shadowBlur=0}ctx.globalAlpha=1;
    }
    for(let i=0;i<5;i++)for(const side of [-1,1]){const z=threshold-65-i*66,x=item.x+side*(i%2?22:0),p=project(world,x,z,world.terrainHeight(x,z)+4,{});if(p){ctx.fillStyle='#f3edcf';ctx.shadowColor='#fff7cf';ctx.shadowBlur=4;ctx.beginPath();ctx.arc(p.x,p.y,clamp(2.5*p.scale,1.2,3.5),0,TAU);ctx.fill();ctx.shadowBlur=0}}
    const approach=world.approach(),papiZ=threshold-18,papiX=item.x+item.width*.72;
    for(let i=0;i<4;i++){let color='#fff2d1';if(approach.glide==='LOW')color='#ff5441';else if(approach.glide==='ON PATH')color=i<2?'#ff6250':'#fff4d7';const x=papiX+i*8,z=papiZ+(i%2)*2,p=project(world,x,z,world.terrainHeight(x,z)+5,{});if(p){ctx.globalAlpha=clamp(p.scale*.8,.35,1);ctx.fillStyle=color;ctx.shadowColor=color;ctx.shadowBlur=clamp(5*p.scale,1,8);ctx.beginPath();ctx.arc(p.x,p.y,clamp(3.1*p.scale,1.3,4.5),0,TAU);ctx.fill();ctx.shadowBlur=0}}
    ctx.globalAlpha=1;
  }
  function aircraft(world) {
    const s=world.state,cx=w/2-s.bank*75,cy=h*.64+s.pitch*45,scale=Math.min(1.15,w/900),wreck=s.phase==='crashed';
    ctx.save();ctx.translate(cx,cy);ctx.rotate(-s.bank*.26+(wreck?Math.min(.55,s.crashAge*.16):0));ctx.scale(scale,scale);
    if(s.speed>145&&s.phase==='play'){ctx.save();ctx.globalAlpha=clamp((s.speed-145)/120,.08,.28);const trail=ctx.createLinearGradient(0,0,0,100);trail.addColorStop(0,'#e7ffff00');trail.addColorStop(.45,'#e7ffff');trail.addColorStop(1,'#e7ffff00');ctx.strokeStyle=trail;ctx.lineWidth=2;for(const side of [-1,1]){ctx.beginPath();ctx.moveTo(side*139,42);ctx.quadraticCurveTo(side*157,77,side*168,124+Math.sin(s.elapsed*3+side)*8);ctx.stroke()}ctx.restore()}
    ctx.shadowColor='#061621bb';ctx.shadowBlur=20;
    const wing=ctx.createLinearGradient(0,-25,0,54);wing.addColorStop(0,'#80a9aa');wing.addColorStop(.35,'#3e7480');wing.addColorStop(1,'#163f51');
    polygon([{x:-14,y:-7},{x:-32,y:-19},{x:-57,y:-18},{x:-176,y:37},{x:-186,y:46},{x:-174,y:52},{x:-47,y:23},{x:-23,y:14},{x:-14,y:24},{x:14,y:24},{x:23,y:14},{x:47,y:23},{x:174,y:52},{x:186,y:46},{x:176,y:37},{x:57,y:-18},{x:32,y:-19},{x:14,y:-7}],wing,'#c2e1d8',1.4);
    ctx.shadowBlur=0;
    polygon([{x:-49,y:7},{x:-90,y:29},{x:-157,y:45},{x:-91,y:34},{x:-43,y:17}],'#a4c6bd','#d9eee1',.55);
    polygon([{x:49,y:7},{x:90,y:29},{x:157,y:45},{x:91,y:34},{x:43,y:17}],'#a4c6bd','#d9eee1',.55);
    // Fine control-surface seams and specular panel breaks give the swept wing a metal skin.
    for(const side of [-1,1]){
      ctx.strokeStyle='#163d4b';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(side*67,11);ctx.lineTo(side*151,38);ctx.stroke();
      ctx.strokeStyle='#b2d0c8a0';ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(side*76,-4);ctx.lineTo(side*150,30);ctx.stroke();
      ctx.strokeStyle='#315c67';ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(side*93,30);ctx.lineTo(side*143,42);ctx.moveTo(side*116,20);ctx.lineTo(side*122,39);ctx.moveTo(side*132,25);ctx.lineTo(side*138,39);ctx.stroke();
    }
    // Swept tailplanes and twin fins make the trainer read as a built aircraft.
    polygon([{x:-8,y:11},{x:-20,y:18},{x:-63,y:42},{x:-70,y:40},{x:-39,y:20},{x:-23,y:5},{x:23,y:5},{x:39,y:20},{x:70,y:40},{x:63,y:42},{x:20,y:18},{x:8,y:11}],'#335f6a','#a8cbc4',1);
    polygon([{x:-18,y:14},{x:-22,y:-22},{x:-17,y:-47},{x:-11,y:-49},{x:-7,y:-19},{x:-4,y:6}],'#284f60','#b5d6ce',1);
    polygon([{x:18,y:14},{x:22,y:-22},{x:17,y:-47},{x:11,y:-49},{x:7,y:-19},{x:4,y:6}],'#284f60','#b5d6ce',1);
    const fuselage=ctx.createLinearGradient(-16,0,16,0);fuselage.addColorStop(0,'#315b68');fuselage.addColorStop(.38,'#c8e6d6');fuselage.addColorStop(.58,'#8fc9c0');fuselage.addColorStop(1,'#244c5d');
    polygon([{x:-15,y:19},{x:-12,y:-9},{x:-8,y:-42},{x:-4,y:-62},{x:0,y:-69},{x:4,y:-62},{x:8,y:-42},{x:12,y:-9},{x:15,y:19},{x:8,y:37},{x:0,y:43},{x:-8,y:37}],fuselage,'#e1f0df',1.2);
    polygon([{x:-8,y:-37},{x:-5,y:-54},{x:0,y:-61},{x:5,y:-54},{x:8,y:-37},{x:4,y:-31},{x:-4,y:-31}],'#254e61','#d5fff2',.8);
    const canopy=ctx.createLinearGradient(-6,-59,6,-33);canopy.addColorStop(0,'#b4d9d6');canopy.addColorStop(.32,'#4f8390');canopy.addColorStop(.7,'#244a5b');canopy.addColorStop(1,'#102d3b');ctx.fillStyle=canopy;ctx.beginPath();ctx.ellipse(0,-46,5.8,10.5,-.05,0,TAU);ctx.fill();ctx.strokeStyle='#d0f0e7';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(-3,-52);ctx.quadraticCurveTo(-1,-55,1,-54);ctx.stroke();ctx.fillStyle='#8bb9b4';ctx.beginPath();ctx.moveTo(0,-58);ctx.lineTo(0,-33);ctx.strokeStyle='#ecfff0';ctx.lineWidth=.8;ctx.stroke();
    // Twin turbine nacelles and restrained exhaust bloom.
    for(const side of [-1,1]){ctx.fillStyle='#183b4a';ctx.beginPath();ctx.ellipse(side*47,15,10,17,-side*.16,0,TAU);ctx.fill();ctx.strokeStyle='#9bc9c2';ctx.lineWidth=1;ctx.stroke();ctx.fillStyle='#537784';ctx.beginPath();ctx.ellipse(side*47,7,6,5,-side*.16,0,TAU);ctx.fill();ctx.strokeStyle='#b1ccc4';ctx.lineWidth=.7;ctx.stroke();ctx.fillStyle='#ffcf83';ctx.globalAlpha=.45+s.throttle*.45;ctx.beginPath();ctx.ellipse(side*47,31,4+s.throttle*2,5+s.throttle*4,0,0,TAU);ctx.fill();ctx.globalAlpha=1}
    for(const side of [-1,1]){ctx.fillStyle=side<0?'#ff756d':'#9cffe0';ctx.beginPath();ctx.arc(side*170,46,3.7,0,TAU);ctx.fill();ctx.strokeStyle='#f2fff0';ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(side*125,43);ctx.lineTo(side*171,46);ctx.stroke()}
    ctx.restore();
  }
  function crashEffect(world){
    const s=world.state;if(s.phase!=='crashed')return;const age=s.crashAge,cx=w/2-s.bank*75,cy=h*.64+s.pitch*45;
    ctx.save();ctx.globalCompositeOperation='screen';
    if(age<.48){const flash=ctx.createRadialGradient(cx,cy,2,cx,cy,180+age*250);flash.addColorStop(0,`rgba(255,246,206,${.55*(1-age/.48)})`);flash.addColorStop(.35,`rgba(255,139,67,${.24*(1-age/.48)})`);flash.addColorStop(1,'rgba(255,120,55,0)');ctx.fillStyle=flash;ctx.fillRect(cx-300,cy-300,600,600)}
    for(let i=0;i<13;i++){const seed=i*2.399,delay=(i%5)*.09,t=clamp((age-delay)/2.8,0,1);if(t<=0)continue;const radius=(18+(i%4)*8)*t+8,px=cx+Math.cos(seed)*t*(35+(i%6)*13),py=cy-18-t*(25+(i%5)*15);const smoke=ctx.createRadialGradient(px,py,1,px,py,radius);smoke.addColorStop(0,`rgba(255,213,155,${.34*(1-t)})`);smoke.addColorStop(.36,`rgba(148,112,84,${.22*(1-t)})`);smoke.addColorStop(1,'rgba(80,91,91,0)');ctx.fillStyle=smoke;ctx.beginPath();ctx.arc(px,py,radius,0,TAU);ctx.fill()}
    for(let i=0;i<22;i++){const angle=hash(i,7)*TAU,delay=hash(i,11)*.16,t=clamp((age-delay)/.9,0,1);if(t>=1)continue;const travel=t*(24+hash(i,19)*92),px=cx+Math.cos(angle)*travel,py=cy+Math.sin(angle)*travel*.72+t*t*36;ctx.globalAlpha=1-t;ctx.strokeStyle=i%4===0?'#eaf7df':'#ffb96b';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-Math.cos(angle)*8*(1-t),py-Math.sin(angle)*8*(1-t));ctx.stroke()}
    ctx.restore();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  }
  function reticle(world) {
    const cx=w/2,cy=h*.405-world.state.pitch*65;ctx.save();ctx.strokeStyle='#d9fff0a0';ctx.lineWidth=1;ctx.beginPath();ctx.arc(cx,cy,18,0,TAU);ctx.moveTo(cx-30,cy);ctx.lineTo(cx-20,cy);ctx.moveTo(cx+20,cy);ctx.lineTo(cx+30,cy);ctx.moveTo(cx,cy-30);ctx.lineTo(cx,cy-20);ctx.moveTo(cx,cy+20);ctx.lineTo(cx,cy+30);ctx.stroke();ctx.fillStyle='#f6fff4';ctx.beginPath();ctx.arc(cx,cy,2,0,TAU);ctx.fill();ctx.restore();
  }
  function instrumentPanel(world) {
    const s=world.state,panelH=clamp(h*.245,148,198),top=h-panelH;
    const metal=ctx.createLinearGradient(0,top,0,h);metal.addColorStop(0,'#29343a');metal.addColorStop(.08,'#18242b');metal.addColorStop(.52,'#101b22');metal.addColorStop(1,'#080e14');ctx.fillStyle=metal;ctx.fillRect(0,top,w,panelH);
    ctx.fillStyle='#d7e4e315';for(let y=top+7;y<h;y+=4)ctx.fillRect(0,y,w,1);
    ctx.fillStyle='#a8c0c61a';ctx.fillRect(0,top,w,2);ctx.fillStyle='#03080bb0';ctx.fillRect(0,top+3,w,3);
    for(const x of [14,w-14])for(const y of [top+13,h-13]){ctx.fillStyle='#89979a';ctx.beginPath();ctx.arc(x,y,2.1,0,TAU);ctx.fill();ctx.fillStyle='#18242a';ctx.fillRect(x-1,y-.4,2,.8)}
    const spacing=Math.min(153,(w-24)/8),radius=Math.min(47,(spacing-10)/2, (panelH-56)/2),cy=top+panelH*.52;
    const commonStart=-Math.PI*.75,commonSweep=Math.PI*1.5;
    const gauges=[
      {name:'AIRSPEED',unit:'KNOTS',value:Math.round(s.speed),max:220,major:11,minor:2,labels:[0,40,80,120,160,200],color:'#f0e6c6'},
      {name:'ATTITUDE',unit:'PITCH / BANK',type:'attitude'},
      {name:'ALTIMETER',unit:'FEET',value:s.y*3.28084,max:10000,major:10,minor:2,labels:[0,2,4,6,8],color:'#f0e6c6'},
      {name:'HEADING',unit:'MAGNETIC',type:'heading'},
      {name:'VERT SPEED',unit:'FT / MIN',value:s.verticalSpeedFpm,max:2000,major:8,minor:2,labels:['-20','-10','0','10','20'],color:'#f0e6c6',signed:true},
      {name:'TURN COORD',unit:'STANDARD RATE',type:'turn'},
      {name:'ENGINE RPM',unit:'RPM',value:s.rpm,max:3000,major:10,minor:2,labels:[0,6,12,18,24,30],color:'#f0e6c6'},
      {name:'FUEL',unit:'PERCENT',value:s.fuel,max:100,major:10,minor:2,labels:['E','','½','','F'],color:'#f0e6c6'},
    ];
    function hand(angle,len,width,color='#d9d5c6') {ctx.save();ctx.rotate(angle);ctx.beginPath();ctx.moveTo(-width*.55,8);ctx.lineTo(-width*.35,-len*.72);ctx.lineTo(0,-len);ctx.lineTo(width*.35,-len*.72);ctx.lineTo(width*.55,8);ctx.closePath();ctx.fillStyle=color;ctx.shadowColor='#fff3ce80';ctx.shadowBlur=4;ctx.fill();ctx.restore();ctx.shadowBlur=0;ctx.fillStyle='#c5b98e';ctx.beginPath();ctx.arc(0,0,3.2,0,TAU);ctx.fill();ctx.fillStyle='#172028';ctx.beginPath();ctx.arc(0,0,1.25,0,TAU);ctx.fill()}
    function faceBase(x,y,r,label,index){
      ctx.save();ctx.translate(x,y);ctx.fillStyle='#070b0e';ctx.beginPath();ctx.arc(0,1,r+4,0,TAU);ctx.fill();ctx.strokeStyle='#6a777a';ctx.lineWidth=2.2;ctx.beginPath();ctx.arc(0,0,r+2,0,TAU);ctx.stroke();ctx.strokeStyle='#c7d2d0';ctx.lineWidth=.7;ctx.beginPath();ctx.arc(0,0,r-1,0,TAU);ctx.stroke();
      const glass=ctx.createRadialGradient(-r*.28,-r*.42,1,0,0,r);glass.addColorStop(0,'#485052');glass.addColorStop(.27,'#202a2e');glass.addColorStop(1,'#0c1419');ctx.fillStyle=glass;ctx.beginPath();ctx.arc(0,0,r-2,0,TAU);ctx.fill();
      ctx.save();ctx.beginPath();ctx.arc(0,0,r-2,0,TAU);ctx.clip();const shine=ctx.createLinearGradient(-r,-r,r*.8,r*.5);shine.addColorStop(0,'#ffffff18');shine.addColorStop(.4,'#ffffff03');shine.addColorStop(1,'#b8d5d000');ctx.fillStyle=shine;ctx.fillRect(-r,-r,r*2,r*2);ctx.restore();
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#e0dfd2';ctx.font=`650 ${Math.max(6.5,r*.14)}px ui-monospace,monospace`;ctx.fillText(label,0,r+9);ctx.fillStyle='#929d9b';ctx.font=`600 ${Math.max(5.5,r*.11)}px ui-monospace,monospace`;ctx.fillText(gauges[index]?.unit||'',0,r+18);
      return r;
    }
    function tickRing(r,count,majorEvery){
      for(let i=0;i<count;i++){const a=commonStart+commonSweep*i/count,major=i%majorEvery===0;ctx.save();ctx.rotate(a);ctx.strokeStyle=major?'#e0dfd1':'#858d87';ctx.lineWidth=major?1.15:.6;ctx.beginPath();ctx.moveTo(0,-r+5);ctx.lineTo(0,-r+(major?11:8));ctx.stroke();ctx.restore()}
    }
    gauges.forEach((g,i)=>{
      const x=w/2+(i-3.5)*spacing,r=radius,y=cy;faceBase(x,y,r,g.name,i);
      if(g.type==='attitude'){
        ctx.save();ctx.beginPath();ctx.arc(0,0,r-7,0,TAU);ctx.clip();ctx.rotate(-s.bank);ctx.translate(0,clamp(s.pitch*95,-r*.72,r*.72));
        const sky=ctx.createLinearGradient(0,-r,0,0);sky.addColorStop(0,'#4a7890');sky.addColorStop(1,'#8ca7aa');ctx.fillStyle=sky;ctx.fillRect(-r,-r*2,r*2,r*2);
        const earth=ctx.createLinearGradient(0,0,0,r);earth.addColorStop(0,'#806e51');earth.addColorStop(1,'#3c4641');ctx.fillStyle=earth;ctx.fillRect(-r,0,r*2,r*2);
        ctx.strokeStyle='#e0d8bd';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(-r,0);ctx.lineTo(r,0);ctx.stroke();
        for(let d=-30;d<=30;d+=10){if(d===0)continue;const yy=d*r/65;ctx.lineWidth=d%20===0?1:.6;ctx.beginPath();ctx.moveTo(-r*.22,yy);ctx.lineTo(r*.22,yy);ctx.stroke()}
        ctx.restore();ctx.strokeStyle='#e9ddb9';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-r*.55,0);ctx.lineTo(-r*.12,0);ctx.moveTo(r*.12,0);ctx.lineTo(r*.55,0);ctx.moveTo(0,-3);ctx.lineTo(0,3);ctx.stroke();
        ctx.strokeStyle='#d9d0b2';for(let i=0;i<=8;i++){const a=commonStart+commonSweep*i/8;ctx.beginPath();ctx.moveTo(Math.cos(a)*(r-4),Math.sin(a)*(r-4));ctx.lineTo(Math.cos(a)*(r-8),Math.sin(a)*(r-8));ctx.stroke()}
      }else if(g.type==='heading'){
        ctx.save();ctx.rotate(-s.heading*Math.PI/180);for(let hdg=0;hdg<360;hdg+=30){const a=hdg*Math.PI/180;ctx.save();ctx.rotate(a);ctx.fillStyle='#ded8c2';ctx.font=`600 ${r*.16}px ui-monospace,monospace`;ctx.textAlign='center';ctx.fillText(hdg%90===0?['N','E','S','W'][hdg/90]:String(hdg/10),0,-r*.62);ctx.strokeStyle='#c9c6b8';ctx.beginPath();ctx.moveTo(0,-r+7);ctx.lineTo(0,-r+13);ctx.stroke();ctx.restore()}ctx.restore();ctx.fillStyle='#df7558';ctx.beginPath();ctx.moveTo(0,-r*.75);ctx.lineTo(-4,-r*.57);ctx.lineTo(4,-r*.57);ctx.closePath();ctx.fill();ctx.fillStyle='#ddd7c3';ctx.font=`600 ${r*.14}px ui-monospace,monospace`;ctx.textAlign='center';ctx.fillText(String(Math.round(s.heading)).padStart(3,'0')+'°',0,r*.48);
      }else if(g.type==='turn'){
        ctx.strokeStyle='#b8b6a8';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(-r*.63,0);ctx.lineTo(r*.63,0);ctx.stroke();
        ctx.save();ctx.rotate(clamp(-s.turnRate*.032,-.65,.65));ctx.fillStyle='#e1d8bf';ctx.beginPath();ctx.moveTo(0,-r*.43);ctx.lineTo(-r*.44,r*.17);ctx.lineTo(-r*.15,r*.1);ctx.lineTo(0,-r*.1);ctx.lineTo(r*.15,r*.1);ctx.lineTo(r*.44,r*.17);ctx.closePath();ctx.fill();ctx.restore();
        ctx.fillStyle='#dbc98e';ctx.beginPath();ctx.arc(clamp(s.turnRate*.38,-r*.48,r*.48),r*.37,2.5,0,TAU);ctx.fill();ctx.fillStyle='#aaa899';ctx.font=`600 ${r*.11}px ui-monospace,monospace`;ctx.textAlign='center';ctx.fillText('L',-r*.65,-r*.05);ctx.fillText('R',r*.65,-r*.05);
      }else{
        tickRing(r,g.major*g.minor,g.minor);
        ctx.fillStyle='#d4d0bd';ctx.font=`600 ${Math.max(5.5,r*.14)}px ui-monospace,monospace`;ctx.textAlign='center';
        g.labels.forEach((label,j)=>{const v=j/(g.labels.length-1),a=commonStart+commonSweep*v;ctx.fillText(String(label),Math.cos(a)*(r*.68),Math.sin(a)*(r*.68))});
        if(g.name==='ALTIMETER'){
          const feet=s.y*3.28084,short=commonStart+commonSweep*(feet%1000)/1000,long=commonStart+commonSweep*((feet/1000)%10)/10;hand(short,r*.68,2.1);hand(long,r*.47,3.3,'#e5b85f');ctx.fillStyle='#dbd2b0';ctx.font=`600 ${r*.13}px ui-monospace,monospace`;ctx.fillText(String(Math.round(feet)).padStart(5,'0'),0,r*.46);
        }else{
          const ratio=g.signed?clamp((g.value+g.max)/(g.max*2),0,1):clamp(g.value/g.max,0,1),a=commonStart+commonSweep*ratio;
          hand(a,r*.77,2.4,g.name==='ENGINE RPM'&&s.rpm>2400?'#e18768':'#e5c46f');
          ctx.fillStyle='#d9d3bd';ctx.font=`600 ${Math.max(5.5,r*.135)}px ui-monospace,monospace`;const display=g.name==='ENGINE RPM'?String(Math.round(s.rpm)):g.name==='FUEL'?`${Math.round(s.fuel)}%`:g.name==='VERT SPEED'?`${Math.round(s.verticalSpeedFpm)}`:String(Math.round(s.speed));ctx.fillText(display,0,r*.44);
        }
      }
      ctx.restore();
    });
    ctx.fillStyle='#c2c5bb';ctx.font='600 7px ui-monospace,monospace';ctx.textAlign='left';ctx.fillText(`GATES ${s.gates}/3  ·  ${String(s.score).padStart(4,'0')} PTS`,16,h-7);
    ctx.textAlign='right';const dz=world.runway.z-s.z;ctx.fillText(dz>0?`${(dz*.00054).toFixed(1)} NM TO STRIP`:'STRIP PASSED',w-16,h-7);
  }
  function draw(world) {
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);const s=world.state;
    if(gl)drawLandscape(world);else{sky(world);water(world);terrain(world)}
    if(s.phase==='crashed'&&s.crashAge<.95){const shake=(1-s.crashAge/.95)*s.shake*5;ctx.translate(Math.sin(s.crashAge*73)*shake,Math.cos(s.crashAge*59)*shake*.6)}
    const activeGate=world.gates.findIndex(gate=>!gate.cleared);for(let i=0;i<world.gates.length;i++){const gate=world.gates[i];if(!gate.cleared)beacon(world,gate,'gate',i===activeGate?`GATE ${i+1}`:'')}
    beacon(world,world.runway,'runway','');reticle(world);aircraft(world);instrumentPanel(world);crashEffect(world);
    const shakeAlpha=s.phase==='crashed'?Math.max(0,.16*(1-s.crashAge/1.2)):s.shake*.14;if(shakeAlpha>0){ctx.fillStyle=`rgba(255,80,65,${shakeAlpha})`;ctx.fillRect(0,0,w,h)}
  }
  return { draw, resize };
}
