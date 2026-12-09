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
const ctx={window:{},document,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/seek-controls.js'),'utf8'),ctx);const api=ctx.window.VadanaSeekControls;
for(const [v,want]of [['۵',5],['١٥',15],['0',null],['-1',null],['1.5',null],['3601',null],['foo',null],['3600',3600]])assert.equal(api.parse(v),want);
const c={currentTime:20,getRecordingStopTime:()=>60,getRecordingStartTime:()=>2},targets=[];
const controls=api.create({controller:c,seek:t=>targets.push(t)});assert.equal(controls.seconds,15);
let e=forward.fire('click');assert.ok(e.prevented&&e.stopped);assert.equal(targets.pop(),35);
panel.querySelector('input').value='۵';panel.querySelector('[data-save]').fire('click');assert.equal(controls.seconds,5);assert.equal(forward.dataset.vpSeek,'5');
back.fire('keydown',{key:'Enter'});assert.equal(targets.pop(),15);forward.fire('keydown',{key:'ArrowRight'});assert.equal(targets.length,0);
c.currentTime=59;forward.fire('click');assert.equal(targets.pop(),60);c.currentTime=3;back.fire('click');assert.equal(targets.pop(),2);
panel.querySelector('input').value='0';panel.querySelector('[data-save]').fire('click');assert.equal(controls.seconds,5);assert.equal(panel.querySelector('input').getAttribute('aria-invalid'),'true');
controls.destroy();assert.equal(back.getAttribute('aria-label'),'native back');assert.equal(forward.getAttribute('aria-label'),'native forward');assert.equal(back.events.click.length,0);
const again=api.create({controller:c,seek:()=>{}});assert.equal(again.seconds,5);again.destroy();
console.log('PASS custom jump seconds, Persian digits, validation, exact/clamped original-time seek, native event interception, persistence and cleanup');
