import { clamp } from './math.js';
import { createWorld } from './world.js';
import { createRenderer } from './render.js';

const canvas=document.querySelector('#flight');
const landscape=document.querySelector('#landscape');
const world=createWorld();
const renderer=createRenderer(canvas,landscape,world);
const keys=new Set(),mouseKeys=new Set();
const panel=document.querySelector('#panel'),launch=document.querySelector('#launch'),status=document.querySelector('#status');
const hint=document.querySelector('#hint'),courseWarning=document.querySelector('#course-warning');
const bigAltitude=document.querySelector('#big-altitude'),bigSpeed=document.querySelector('#big-speed'),bigVspeed=document.querySelector('#big-vspeed');
const approachGuidance=document.querySelector('#approach-guidance'),approachPhase=document.querySelector('#approach-phase'),approachDistance=document.querySelector('#approach-distance'),localizerText=document.querySelector('#localizer-text'),localizerMarker=document.querySelector('#localizer-marker'),glideText=document.querySelector('#glide-text'),glideMarker=document.querySelector('#glide-marker'),approachSpeed=document.querySelector('#approach-speed'),landingAdvice=document.querySelector('#landing-advice');
const ids={
  altitude:document.querySelector('#altitude'),vertical:document.querySelector('#vertical'),speed:document.querySelector('#speed'),heading:document.querySelector('#heading'),
  altBar:document.querySelector('#altBar'),speedBar:document.querySelector('#speedBar'),stage:document.querySelector('#stage'),mission:document.querySelector('#mission'),
  missionSub:document.querySelector('#missionSub'),toast:document.querySelector('#toast'),
};
hint.textContent='W / S PITCH  ·  A / D BANK  ·  SHIFT / CTRL POWER  ·  MOUSE DRAG STEERS  ·  P PAUSE';
document.querySelector('.foot').textContent='A / D BANK   W / S PITCH   SHIFT / CTRL POWER   MOUSE DRAG TO STEER';

const STEP=1/60;
let last=performance.now(),accumulator=0,paused=false,mouseSteering=false,mousePoint={x:innerWidth/2,y:innerHeight/2},crashSoundPlayed=false,lastAnnounced='';
let audioContext=null;
function prepareAudio(){
  if(audioContext||!window.AudioContext)return;
  try{audioContext=new AudioContext();audioContext.resume()}catch{audioContext=null}
}
function playCrashSound(){
  if(!audioContext)return;
  try{
    const now=audioContext.currentTime,osc=audioContext.createOscillator(),filter=audioContext.createBiquadFilter(),gain=audioContext.createGain();
    osc.type='triangle';osc.frequency.setValueAtTime(118,now);osc.frequency.exponentialRampToValueAtTime(42,now+.62);
    filter.type='lowpass';filter.frequency.setValueAtTime(360,now);filter.frequency.exponentialRampToValueAtTime(105,now+.65);
    gain.gain.setValueAtTime(.001,now);gain.gain.linearRampToValueAtTime(.19,now+.035);gain.gain.exponentialRampToValueAtTime(.001,now+.72);
    osc.connect(filter);filter.connect(gain);gain.connect(audioContext.destination);osc.start(now);osc.stop(now+.74);
    const tick=audioContext.createOscillator(),tickGain=audioContext.createGain();tick.type='sine';tick.frequency.setValueAtTime(520,now);tick.frequency.exponentialRampToValueAtTime(130,now+.13);tickGain.gain.setValueAtTime(.045,now);tickGain.gain.exponentialRampToValueAtTime(.001,now+.14);tick.connect(tickGain);tickGain.connect(audioContext.destination);tick.start(now);tick.stop(now+.15);
  }catch{}
}
function begin(){
  prepareAudio();world.reset();keys.clear();mouseKeys.clear();mouseSteering=false;paused=false;accumulator=0;crashSoundPlayed=false;lastAnnounced='';
  panel.classList.add('hidden');hint.style.opacity='0';courseWarning.classList.remove('active');courseWarning.textContent='';
  status.textContent='Flight started. Clear three wind gates, keep the island ridgelines clear, then land on the strip.';
}
launch.addEventListener('click',begin);

canvas.addEventListener('pointerdown',event=>{
  if(world.state.phase!=='play')return;mouseSteering=true;mousePoint={x:event.clientX,y:event.clientY};canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove',event=>{mousePoint={x:event.clientX,y:event.clientY}});
canvas.addEventListener('pointerup',()=>{mouseSteering=false;mouseKeys.clear()});
canvas.addEventListener('pointercancel',()=>{mouseSteering=false;mouseKeys.clear()});
function updateMouseKeys(){
  mouseKeys.clear();if(!mouseSteering)return;
  const dx=(mousePoint.x-innerWidth/2)/(innerWidth*.38),dy=(innerHeight*.48-mousePoint.y)/(innerHeight*.34);
  if(dx>.12)mouseKeys.add('KeyD');if(dx<-.12)mouseKeys.add('KeyA');if(dy>.12)mouseKeys.add('KeyW');if(dy<-.12)mouseKeys.add('KeyS');
}
window.addEventListener('keydown',event=>{
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(event.code))event.preventDefault();
  if(event.code==='Enter'&&world.state.phase!=='play'){begin();return}
  if(event.code==='KeyP'&&!event.repeat&&world.state.phase==='play'){paused=!paused;status.textContent=paused?'Paused. Press P to resume.':'Flight resumed.'}
  keys.add(event.code);
});
window.addEventListener('keyup',event=>keys.delete(event.code));
window.addEventListener('blur',()=>{keys.clear();if(world.state.phase==='play')paused=true});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&world.state.phase==='play')paused=true});

function updateHUD(){
  const s=world.state;
  const altitudeFeet=Math.round(s.y*3.28084),fpm=Math.round(s.verticalSpeedFpm),altitudeText=String(altitudeFeet).padStart(4,'0');
  bigAltitude.textContent=altitudeText;bigSpeed.textContent=String(Math.round(s.speed));bigVspeed.textContent=`${fpm>=0?'+':'−'}${String(Math.abs(fpm)).padStart(3,'0')}`;
  canvas.dataset.airspeed=String(Math.round(s.speed));canvas.dataset.pitch=String(s.pitch);canvas.dataset.bank=String(s.bank);
  canvas.dataset.altitude=String(Math.round(s.y*3.28084));canvas.dataset.heading=String(Math.round(s.heading));
  canvas.dataset.verticalSpeed=String(Math.round(s.verticalSpeedFpm));canvas.dataset.turnRate=String(s.turnRate);
  canvas.dataset.rpm=String(Math.round(s.rpm));canvas.dataset.fuel=String(Math.round(s.fuel));
  ids.altitude.textContent=altitudeText;
  ids.vertical.textContent=`${fpm>=0?'+':'−'}${String(Math.abs(fpm)).padStart(3,'0')}`;
  ids.speed.textContent=String(Math.round(s.speed)).padStart(3,'0');
  ids.heading.textContent=String(Math.round(s.heading)).padStart(3,'0');
  ids.altBar.style.width=`${clamp(s.y/850*100,0,100)}%`;
  ids.speedBar.style.width=`${clamp((s.speed-40)/150*100,0,100)}%`;
  ids.speedBar.parentElement.className='bar'+(s.speed<65?' danger':s.speed>170?' warning':'');
  if(s.gates<3){ids.stage.textContent=`GATE ${s.gates+1} / 3`;ids.mission.textContent=`Thread wind gate ${Math.min(s.gates+1,3)}`;ids.missionSub.textContent=`${s.gates} of 3 gates cleared · maintain speed above 75 kts`;}
  else{ids.stage.textContent='RETURN & LAND';ids.mission.textContent='Bring her home';ids.missionSub.textContent='Follow PAPI · centerline · below 400 ft · under 105 kts';}
  let approach=null;
  if(s.gates>=3){
    approach=world.approach();ids.stage.textContent=approach.phase;
    if(approach.phase==='DESCENT CORRIDOR'){ids.mission.textContent='Begin a gradual descent';ids.missionSub.textContent=`${approach.nauticalMiles.toFixed(1)} NM to runway · follow the glide cue · keep the valley ahead`;}
    else if(approach.phase==='RUNWAY ALIGNMENT'){ids.mission.textContent='Line up with runway 36';ids.missionSub.textContent='Use the centerline cue · adjust heading early · manage speed';}
    else if(approach.phase==='FINAL APPROACH'){ids.mission.textContent='Stabilize the final approach';ids.missionSub.textContent='Follow PAPI · hold centerline · aim for 70–100 kts';}
    else{ids.mission.textContent='Flare & touch down';ids.missionSub.textContent='Ease back gently · keep wings level · land on the runway';}
  }
  const landing=s.gates>=3&&s.phase==='play';approachGuidance.classList.toggle('hidden',!landing);
  if(landing){
    const a=approach,offsetFeet=Math.round(Math.abs(a.offset)*3.28084),glideFeet=Math.round(a.glideError*3.28084),offsetLimit=world.runway.width*.45;approachPhase.textContent=a.phase;
    approachDistance.textContent=a.distance>0?`${a.nauticalMiles.toFixed(1)} NM`:'THRESHOLD';
    let alignment='ON CENTERLINE',steer='';
    if(Math.abs(a.offset)>offsetLimit){alignment=`${a.offset>0?'RIGHT':'LEFT'} ${offsetFeet} FT`;steer=a.offset>0?'STEER LEFT':'STEER RIGHT'}
    else if(Math.abs(a.headingError)>12){alignment=`${Math.round(Math.abs(a.headingError))}° OFF`;steer=a.headingError>0?'ALIGN LEFT':'ALIGN RIGHT'}
    localizerText.textContent=alignment;localizerMarker.style.left=`${50+clamp(a.offset/(world.runway.width*.9),-1,1)*45}%`;
    glideText.textContent=`${a.glide}${a.glide==='ON PATH'?'':` · ${Math.abs(glideFeet)} FT`}`;glideMarker.style.left=`${50+clamp(a.glideError/95,-1,1)*45}%`;
    approachSpeed.textContent=`${a.speed} · ${Math.round(s.speed)} KT`;
    const cues=[steer];if(a.glide==='HIGH')cues.push('DESCEND');if(a.glide==='LOW')cues.push('CLIMB GENTLY');if(a.speed==='FAST')cues.push('REDUCE POWER');if(a.speed==='SLOW')cues.push('ADD POWER');
    landingAdvice.textContent=cues.length?cues.join('  ·  '):'ON THE PAPI · HOLD THIS APPROACH';
  }
  courseWarning.textContent=s.warning||'';courseWarning.classList.toggle('active',Boolean(s.warning));
  ids.toast.textContent=s.message||'';ids.toast.style.opacity=s.messageTime>0?'1':'0';
  if((s.phase==='won'||s.phase==='crashed')&&(s.phase==='won'||s.crashAge>2.05)){
    panel.classList.remove('hidden');
    const title=panel.querySelector('h1'),copy=panel.querySelector('p'),kicker=panel.querySelector('.kicker'),button=panel.querySelector('.launch span');
    if(s.phase==='won'){
      kicker.textContent='FLIGHT TRIALS / SORTIE COMPLETE';title.innerHTML='Wheels down.<br>Beautifully flown.';
      copy.textContent=`Safe landing · ${s.gates} gates · ${s.score.toLocaleString()} points · ${Math.round(s.fuel)}% fuel remaining.`;button.textContent='FLY AGAIN';
      if(lastAnnounced!=='won'){status.textContent='Safe landing. Sortie complete. Press Enter or Fly Again to restart.';lastAnnounced='won';}
    }else{
      const courseLost=s.crashReason.includes('COURSE')||s.crashReason.includes('LIMIT');
      kicker.textContent=courseLost?'FLIGHT TRIALS / COURSE LOST':'FLIGHT TRIALS / AIRFRAME LOST';
      title.innerHTML=courseLost?'Course lost.<br>Reset and try again.':s.crashReason.includes('RUNWAY')?'Short approach.<br>Fly it again.':'Impact.<br>The island waits.';
      copy.textContent=`${s.crashReason} · ${s.gates} gates cleared · ${s.score.toLocaleString()} points. Press Enter or restart the sortie.`;button.textContent='RESTART FLIGHT';
      if(lastAnnounced!=='crashed'){status.textContent=`Flight ended. ${s.crashReason}. Press Enter or Restart Flight.`;lastAnnounced='crashed';}
    }
  }
}
function frame(now){
  requestAnimationFrame(frame);
  const elapsed=Math.min((now-last)/1000,.1);last=now;updateMouseKeys();
  if(world.state.phase==='play'&&!paused){
    accumulator+=elapsed;
    while(accumulator>=STEP&&world.state.phase==='play'){world.step(STEP,new Set([...keys,...mouseKeys]));accumulator-=STEP;}
  }else accumulator=0;
  if(world.state.phase==='crashed'){
    world.state.crashAge+=elapsed;
    if(!crashSoundPlayed){playCrashSound();crashSoundPlayed=true;}
  }
  renderer.draw(world);updateHUD();
}
requestAnimationFrame(frame);
