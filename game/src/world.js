import { clamp, hash, lerp, smooth, wrapHeading } from './math.js';

const freshState = () => ({ x:0, y:255, z:0, heading:0, pitch:0, bank:0, speed:118, throttle:.64, rpm:2050, turnRate:0, verticalSpeedFpm:0, fuel:100, damage:0, score:0, gates:0, elapsed:0, phase:'title', shake:0, landing:0, message:'', messageTime:0, offCourseTime:0, warning:'', crashAge:0, crashReason:'', impact:null });
const ISLANDS = [
  { x:430, z:1560, rx:1120, rz:1390, peak:190, seed:11 },
  { x:1220, z:4520, rx:1660, rz:2180, peak:920, seed:27 },
  { x:-900, z:4720, rx:1100, rz:1500, peak:610, seed:113 },
  { x:2850, z:4650, rx:1050, rz:1500, peak:680, seed:127 },
  { x:-1480, z:6880, rx:1370, rz:1910, peak:690, seed:43 },
  { x:2300, z:8420, rx:1680, rz:2280, peak:520, seed:61 },
  { x:0, z:12900, rx:1080, rz:1880, peak:48, seed:79 },
  { x:-1450, z:13700, rx:1100, rz:1900, peak:410, seed:97 },
];

function valueNoise(x,z,seed=0){
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);
  const a=hash(ix+seed*37,iz-seed*19),b=hash(ix+1+seed*37,iz-seed*19),c=hash(ix+seed*37,iz+1-seed*19),d=hash(ix+1+seed*37,iz+1-seed*19);
  return ((a+(b-a)*sx)*(1-sz)+(c+(d-c)*sx)*sz)*2-1;
}
function terrainNoise(x,z,seed=0){
  return valueNoise(x,z,seed)*.52+valueNoise(x*2.03+7.1,z*2.03-3.7,seed)*.27+valueNoise(x*4.07-11.4,z*4.07+8.2,seed)*.14+valueNoise(x*8.11+2.6,z*8.11-17.3,seed)*.07;
}

export function createWorld() {
  const state = freshState();
  const gates = [
    { x:45, y:270, z:1750, size:118 },
    { x:-55, y:315, z:3350, size:108 },
    { x:45, y:245, z:4600, size:100 },
  ];
  const runway = { x:0, z:12500, heading:0, length:1440, width:210, size:180 };
  function reset() {
    Object.assign(state, freshState(), { phase:'play' });
    gates.forEach((gate,i)=>{ gate.z=[1750,3350,4600][i]; gate.cleared=false; });
    runway.z=12500;
  }
  function rawTerrainHeight(x,z) {
    let height=0,seabed=-180;
    for(const island of ISLANDS) {
      const dx=(x-island.x)/island.rx, dz=(z-island.z)/island.rz;
      if(Math.abs(dx)>1.4||Math.abs(dz)>1.4){seabed=Math.max(seabed,-139);continue;}
      const coastWarp=terrainNoise(x*.00115+island.seed*.37,z*.00115-island.seed*.21,island.seed)*.125+terrainNoise(x*.0034,z*.0034,island.seed+5)*.035;
      const d=Math.hypot(dx,dz)+coastWarp;
      if(d>=1) {const shoal=clamp((d-1)/.19,0,1);seabed=Math.max(seabed,-4-shoal*135);continue;}
      const shoulder=1-d;
      const macro=terrainNoise(x*.0015,z*.0015,island.seed),mid=terrainNoise(x*.0048,z*.0048,island.seed+3),fine=terrainNoise(x*.014,z*.014,island.seed+7);
      const warpX=terrainNoise(dx*2.7+island.seed*.17,dz*2.7-island.seed*.11,island.seed+9)*.72,warpZ=terrainNoise(dx*2.7-island.seed*.13,dz*2.7+island.seed*.19,island.seed+15)*.72;
      const ridgeField=terrainNoise(dx*5.2+warpX,dz*5.2+warpZ,island.seed+21),fineRidge=terrainNoise(dx*10.5+warpX*1.4+2.3,dz*10.5+warpZ*1.4-1.7,island.seed+29);
      const ridge=Math.pow(1-Math.abs(ridgeField),2.15),secondary=Math.pow(1-Math.abs(fineRidge),2.7);
      const peakA=Math.exp(-(((dx-.12)**2+(dz+.08)**2)*27)),peakB=Math.exp(-(((dx+.17)**2+(dz-.04)**2)*34));
      const core=Math.exp(-d*5.4),relief=.14+ridge*.57+secondary*.18+core*.18+Math.max(peakA,peakB)*.22+macro*.13+mid*.14+fine*.065;
      const flank=clamp(relief,.08,1.2);
      height=Math.max(height,island.peak*Math.pow(shoulder,.9)*flank);
    }
    if(height>35){const riverA=300*Math.sin(z*.0008+1.2)+78*Math.sin(z*.0023+2.1),riverB=-520+210*Math.sin(z*.00068+4.4),channelA=1-smooth(22,78,Math.abs(x-riverA)),channelB=1-smooth(17,61,Math.abs(x-riverB));height=Math.max(0,height-Math.max(channelA*.22,channelB*.16)*Math.min(42,height*.58));}
    if(z>1250&&z<5500){const valleyX=70*Math.sin(z*.0009)+100*Math.sin(z*.00045+1),lateral=1-smooth(155,420,Math.abs(x-valleyX)),ends=smooth(1250,1550,z)*(1-smooth(5250,5500,z)),blend=lateral*ends;height=lerp(height,Math.min(height,132),blend);}
    if(Math.abs(x)<runway.width*.66&&z>=runway.z-200&&z<=runway.z-200+runway.length)height=26;
    return height>0?height:seabed;
  }
  // Keep the displayed static heightfield and the swept crash surface identical.
  // Heights at mesh vertices come from the detailed deterministic landscape; the
  // rendered triangles and collision queries share their exact diagonal interpolation.
  const terrainGridSpacing=100,terrainGridX=-5000,terrainGridZ=-1000,terrainGridCache=new Map();
  function gridHeight(ix,iz){const key=`${ix},${iz}`;let value=terrainGridCache.get(key);if(value===undefined){value=rawTerrainHeight(terrainGridX+ix*terrainGridSpacing,terrainGridZ+iz*terrainGridSpacing);terrainGridCache.set(key,value)}return value}
  function terrainHeight(x,z){
    const gx=(x-terrainGridX)/terrainGridSpacing,gz=(z-terrainGridZ)/terrainGridSpacing,ix=Math.floor(gx),iz=Math.floor(gz),u=gx-ix,v=gz-iz;
    if(ix<0||iz<0||ix>=110||iz>=180)return rawTerrainHeight(x,z);
    const a=gridHeight(ix,iz),b=gridHeight(ix+1,iz),c=gridHeight(ix+1,iz+1),d=gridHeight(ix,iz+1);
    return v<=u?a+(b-a)*u+(c-b)*v:a+(c-d)*u+(d-a)*v;
  }
  function approach(){
    const thresholdZ=runway.z-200,distance=thresholdZ-state.z,elevation=terrainHeight(runway.x,thresholdZ),descentDistance=thresholdZ-gates[2].z,descentStartAltitude=gates[2].y,targetAltitude=elevation+(descentStartAltitude-elevation)*clamp(distance/descentDistance,0,1),glideError=state.y-targetAltitude;
    const headingError=((state.heading-runway.heading+540)%360)-180;
    const phase=distance>4200?'DESCENT CORRIDOR':distance>1700?'RUNWAY ALIGNMENT':distance>400?'FINAL APPROACH':'FLARE & TOUCHDOWN';
    return {distance,nauticalMiles:Math.max(0,distance)*.00054,offset:state.x-runway.x,headingError,glideError,targetAltitude,runwayElevation:elevation,descentDistance,phase,glide:glideError>52?'HIGH':glideError< -38?'LOW':'ON PATH',speed:state.speed>105?'FAST':state.speed<58?'SLOW':'ON SPEED'};
  }
  function crash(reason,x=state.x,y=state.y,z=state.z) {
    if(state.phase==='crashed'||state.phase==='won') return;
    state.phase='crashed';state.crashReason=reason;state.crashAge=0;state.impact={x,y,z};state.shake=1.25;state.message=reason;state.messageTime=4;
  }
  function step(dt,keys) {
    if(state.phase!=='play') return;
    state.elapsed+=dt;
    const rollInput=(keys.has('KeyD')||keys.has('ArrowRight')?1:0)-(keys.has('KeyA')||keys.has('ArrowLeft')?1:0);
    const pitchInput=(keys.has('KeyW')||keys.has('ArrowUp')?1:0)-(keys.has('KeyS')||keys.has('ArrowDown')?1:0);
    const throttleInput=(keys.has('ShiftLeft')||keys.has('ShiftRight')?1:0)-(keys.has('ControlLeft')||keys.has('ControlRight')?1:0);
    state.throttle=clamp(state.throttle+throttleInput*dt*.38,.12,1);
    state.bank=lerp(state.bank,rollInput*.68,1-Math.exp(-dt*2.8));
    state.pitch=lerp(state.pitch,pitchInput*.34,1-Math.exp(-dt*2.3));
    const turnRate=state.bank*clamp(state.speed/125,.48,1.25)*24;
    state.turnRate=turnRate;
    state.heading=wrapHeading(state.heading+turnRate*dt);
    const accel=(state.throttle-.52)*27-Math.abs(state.bank)*4-Math.max(0,state.damage-30)*.025;
    state.speed=clamp(state.speed+accel*dt,48,190);
    const climbFpm=state.pitch*state.speed*26+(state.throttle-.5)*115;
    state.verticalSpeedFpm=climbFpm;
    const rpmTarget=720+state.throttle*2180-Math.max(0,state.damage-35)*3.8;
    state.rpm=lerp(state.rpm,rpmTarget,1-Math.exp(-dt*1.9));
    const old={x:state.x,y:state.y,z:state.z};
    state.y=clamp(state.y+climbFpm*.00508*dt,18,1180);
    const angle=state.heading*Math.PI/180, forwardSpeed=state.speed*.5144*3.2;
    state.x+=Math.sin(angle)*forwardSpeed*dt;
    state.z+=Math.cos(angle)*forwardSpeed*dt;
    state.fuel=Math.max(0,state.fuel-(.11+state.throttle*.21)*dt);
    state.shake=Math.max(0,state.shake-dt*2);state.messageTime=Math.max(0,state.messageTime-dt);
    if(state.fuel<=0) state.speed=Math.max(48,state.speed-dt*7);

    // Sweep the full frame's path so a fast dive cannot jump through a hillside.
    const span=Math.hypot(state.x-old.x,state.z-old.z),samples=Math.max(1,Math.ceil(span/24));
    const runwayDistance=runway.z-state.z;
    for(let i=1;i<=samples;i++) {
      const t=i/samples,x=lerp(old.x,state.x,t),y=lerp(old.y,state.y,t),z=lerp(old.z,state.z,t);
      const ground=terrainHeight(x,z),floor=Math.max(18,ground+18);
      const inLandingZone=Math.abs(z-runway.z)<260&&Math.abs(x-runway.x)<runway.width*.78;
      if(y<=floor&&!inLandingZone) { state.x=x;state.y=Math.max(0,y);state.z=z;crash(ground>28?'RIDGELINE IMPACT · AIRFRAME LOST':'GROUND IMPACT · AIRFRAME LOST',x,y,z);return; }
    }

    for(const gate of gates) {
      if(gate.cleared) continue;
      const dx=gate.x-state.x,dz=gate.z-state.z;
      if(dz<90&&dz>-50) {
        const clean=Math.abs(dx)<gate.size*.62&&Math.abs(state.y-gate.y)<105&&state.speed>75;
        gate.cleared=true;
        if(clean){state.gates++;state.score+=250;state.fuel=Math.min(100,state.fuel+8);state.message=`GATE ${state.gates} · CLEAN LINE  +250`;}
        else {state.damage=Math.min(100,state.damage+23);state.shake=.8;state.message='GATE MISSED · AIRFRAME HIT';}
        state.messageTime=2.8;
      }
    }

    const headingError=Math.abs(((state.heading-runway.heading+540)%360)-180);
    const facingAway=headingError>112;
    const outsideCenterline=Math.abs(state.x)>1650;
    const behindStart=state.z < -650;
    const away=facingAway||outsideCenterline||behindStart;
    state.offCourseTime=away?state.offCourseTime+dt:Math.max(0,state.offCourseTime-dt*2.2);
    if(away) {
      state.warning=facingAway?'TURN AROUND · MISSION LINE IS BEHIND YOU':behindStart?'COURSE LOST · TURN BACK TOWARD THE ISLANDS':`RETURN TO COURSE · ${Math.abs(state.x).toFixed(0)} M OFF LINE`;
    } else state.warning=state.offCourseTime>.15?'COURSE RECOVERED · KEEP THE ISLANDS AHEAD':'';
    if(state.offCourseTime>=17) { crash('MISSION ABORTED · COURSE LOST');return; }
    if(Math.abs(state.x)>9000||Math.abs(state.z)>22000) { crash('FLIGHT LIMIT · COURSE ENDED');return; }

    const dz=runway.z-state.z;
    if(dz<150&&dz>-250&&!state.landing) {
      const aligned=Math.abs(state.x-runway.x)<runway.width*.72&&headingError<24;
      const safe=aligned&&state.y<125&&state.speed<105&&Math.abs(climbFpm)<1050;
      state.landing=safe?1:-1;state.phase=safe?'won':'crashed';state.score+=safe?1200:0;
      if(!safe){state.crashReason='RUNWAY IMPACT · AIRFRAME LOST';state.crashAge=0;state.impact={x:state.x,y:state.y,z:state.z};state.shake=1.2;}
      state.message=safe?'PERFECT LANDING · SORTIE COMPLETE':'RUNWAY IMPACT · AIRFRAME LOST';state.messageTime=5;
      return;
    }
    if(state.damage>=100) crash('AIRFRAME FAILURE · SORTIE ENDED');
    else if(state.z>runway.z+250) crash('RUNWAY LOST · FLY AGAIN');
  }
  return {state,gates,runway,reset,step,terrainHeight,approach,crash};
}
