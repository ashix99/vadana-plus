const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
class El{
  constructor(){this.attrs={};this.events={};this.nodes={};this.isConnected=false;this.dataset={};this.value='';}
  setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}removeAttribute(k){delete this.attrs[k];}
  addEventListener(k,f){(this.events[k]||=[]).push(f);}removeEventListener(k,f){this.events[k]=(this.events[k]||[]).filter(x=>x!==f);}
  querySelector(k){return this.nodes[k]||=new El();}after(el){el.isConnected=true;}remove(){this.isConnected=false;}focus(){}
  fire(type,extra={}){const e={type,currentTarget:this,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};for(const fn of this.events[type]||[])fn(e);return e;}
}
const back=new El(),forward=new El(),storage=new Map();back.setAttribute('aria-label','native back');forward.setAttribute('aria-label','native forward');let panel;
const document={querySelector:k=>k==='#backward15'?back:k==='#forward15'?forward:null,createElement:()=>new El(),body:{append(el){panel=el;el.isConnected=true;}}};
let run;
const actions=[],notices=[];
const ctx={clearTimeout,document,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setInterval(){},clearInterval(){},window:{
  VadanaControls:{close(){},notify:m=>notices.push(m)},
  VadanaShortcuts:{create(options){run=options.run;return {destroy(){}};}}
}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/playback-timing.js'),'utf8'),ctx);
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/seek-controls.js'),'utf8'),ctx);const api=ctx.window.VadanaSeekControls;
for(const [v,want]of [['۵',5],['١٥',15],['0',null],['-1',null],['1.5',null],['3601',null],['foo',null],['3600',3600]])assert.equal(api.parse(v),want);
const c={currentTime:20,getRecordingStopTime:()=>60,getRecordingStartTime:()=>2},targets=[];
const shortcutActions={speedUp:s=>actions.push(s),volumeDown:s=>actions.push(s)};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/content-cuts.js'),'utf8'),ctx);
c.forwardByTime=t=>targets.push(t);c.backwardByTime=t=>targets.push(t+2);c.pause=()=>{};
const cuts=ctx.window.VadanaContentCuts.create({controller:c,button:new El(),getSegments:()=>[
  {start:2,end:20,audio:true,video:true},{start:20,end:40},{start:40,end:60,audio:true,video:true}
]});
const controls=api.create({seekBy:cuts.seekBy,shortcutActions});assert.equal(controls.seconds,15);
const speed=panel.querySelector('[data-step="speed"]'),volume=panel.querySelector('[data-step="volume"]');
run('speedUp');run('volumeDown');assert.deepEqual(actions.splice(0),[.2,5]);
let e=forward.fire('click');assert.ok(e.prevented&&e.stopped);assert.equal(targets.pop(),35);
assert.match(notices.pop(),/15 ثانیه جلو/);
speed.value='۰٫۲۵';volume.value='١٢';panel.querySelector('[data-save]').fire('click');
assert.equal(speed.getAttribute('aria-invalid'),'true');run('volumeDown');assert.equal(actions.pop(),5);
speed.value='۰٫۳';volume.value='201';panel.querySelector('[data-save]').fire('click');
assert.equal(volume.getAttribute('aria-invalid'),'true');run('speedUp');assert.equal(actions.pop(),.2);
volume.value='١٢';
panel.querySelector('input').value='۵';panel.querySelector('[data-save]').fire('click');assert.equal(controls.seconds,5);assert.equal(forward.dataset.vpSeek,'5');
back.fire('keydown',{key:'Enter'});assert.equal(targets.pop(),15);forward.fire('keydown',{key:'ArrowRight'});assert.equal(targets.length,0);
c.currentTime=59;forward.fire('click');assert.equal(targets.pop(),60);c.currentTime=3;back.fire('click');assert.equal(targets.pop(),2);
assert.match(notices.pop(),/1 ثانیه عقب/);
panel.querySelector('input').value='0';panel.querySelector('[data-save]').fire('click');assert.equal(controls.seconds,5);assert.equal(panel.querySelector('input').getAttribute('aria-invalid'),'true');
controls.destroy();assert.equal(back.getAttribute('aria-label'),'native back');assert.equal(forward.getAttribute('aria-label'),'native forward');assert.equal(back.events.click.length,0);
const again=api.create({seekBy:cuts.seekBy,shortcutActions});assert.equal(again.seconds,5);
run('speedUp');run('volumeDown');assert.deepEqual(actions.splice(0),[.3,12]);
for(const mode of ['audio','picture','content']){
  cuts.apply(mode);
  c.currentTime=40;run('back');assert.equal(targets.pop(),15);
  assert.match(notices.pop(),/5 ثانیه عقب/);
  c.currentTime=15;forward.fire('click');assert.equal(targets.pop(),40);
  assert.match(notices.pop(),/5 ثانیه جلو/);
  c.currentTime=18;run('forward');assert.equal(targets.pop(),43);
  c.currentTime=43;back.fire('click');assert.equal(targets.pop(),18);
  c.currentTime=2;run('back');assert.match(notices.pop(),/ابتدای کلاس/);
  c.currentTime=60;run('forward');assert.match(notices.pop(),/پایان کلاس/);
}
cuts.apply(null);c.currentTime=40;run('back');assert.equal(targets.pop(),35);
cuts.destroy();
panel.querySelector('[data-reset-steps]').fire('click');assert.equal(again.seconds,15);
run('speedUp');run('volumeDown');assert.deepEqual(actions.splice(0),[.2,5]);again.destroy();
console.log('PASS custom jump seconds, Persian digits, validation, exact/clamped original-time seek, native event interception, persistence and cleanup');
