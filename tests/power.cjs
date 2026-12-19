const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../extension');
const settle=()=>new Promise(r=>setImmediate(r));
async function bridge({saved=true,fail=false,mode='memory',live=false,liveSaved=false}={}){
  let storageCb,reloads=0,resolveRead;const events=[],listeners={};
  const read=new Promise(resolve=>{resolveRead=resolve;});
  const document={addEventListener:(name,cb)=>{listeners[name]=cb;},dispatchEvent:e=>{events.push(e);}};
  const ctx={document,window:{top:{location:{pathname:live?'/VDNS123/':'/recording/',reload(){reloads++;}}}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},chrome:{storage:{onChanged:{addListener(cb){storageCb=cb;}},local:{get:()=>fail?Promise.reject(Error('storage')):read}}}};
  vm.runInNewContext(['chat-layout.js','state-bridge.js'].map(name=>fs.readFileSync(path.join(root,name),'utf8')).join('\n'),ctx);
  resolveRead({enabled:saved,liveEnabled:liveSaved,audioMode:mode});await settle();
  return {events,get reloads(){return reloads;},change(value,area='local'){storageCb({enabled:{newValue:value}},area);},changeLive(value){storageCb({liveEnabled:{newValue:value}},'local');},changeMode(value){storageCb({audioMode:{newValue:value}},'local');},request(){listeners['vadana-plus-state-request']();}};
}
function popup(initial=true,{readFail=false,setFail=false}={}){
  const nodes={};let cb,writes=0;
  for(const key of ['#power','#power-label','#live-power','#live-power-label','#status','#version','#audio-mode'])nodes[key]={textContent:'',disabled:true,attrs:{},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,v){this[k]=v;}};
  const context={document:{querySelector:k=>nodes[k]},chrome:{runtime:{getManifest:()=>({version:'1.5.0'})},storage:{onChanged:{addListener(fn){cb=fn;}},local:{get:async()=>{if(readFail)throw Error('read');return{enabled:initial};},set:async value=>{writes++;if(setFail)throw Error('write');cb(Object.fromEntries(Object.entries(value).map(([k,v])=>[k,{newValue:v}])),'local');}}}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'popup.js'),'utf8'),context);
  return {nodes,mode:value=>{nodes['#audio-mode'].value=value;return nodes['#audio-mode'].change();},get writes(){return writes;},click:()=>nodes['#power'].click(),external:value=>cb({enabled:{newValue:value}},'local')};
}
(async()=>{
  const on=await bridge();assert.equal(on.events.at(-1).detail,true);assert.equal(on.reloads,0);on.request();assert.equal(on.events.at(-1).detail,true);
  on.change(false);assert.equal(on.reloads,1);assert.equal(on.events.at(-1).detail,false);on.change(false);assert.equal(on.reloads,1);on.change(true);assert.equal(on.reloads,2);on.change(false,'sync');assert.equal(on.reloads,2);
  const off=await bridge({saved:false});assert.equal(off.events.at(-1).detail,false);assert.equal(off.reloads,0);
  const streaming=await bridge({mode:'streaming'});assert.equal(streaming.events.at(-2).detail,'streaming');streaming.changeMode('memory');assert.equal(streaming.reloads,1);assert.equal(streaming.events.at(-2).detail,'memory');streaming.changeMode('memory');assert.equal(streaming.reloads,1);
  const opus=await bridge({mode:'opus'});assert.equal(opus.events.at(-2).detail,'opus');opus.changeMode('memory');assert.equal(opus.reloads,1);
  const liveBridge=await bridge({live:true});assert.equal(liveBridge.events.at(-1).detail,false);liveBridge.changeLive(true);assert.equal(liveBridge.events.at(-1).detail,true);liveBridge.change(false);assert.equal(liveBridge.events.at(-1).detail,true);liveBridge.changeLive(false);assert.equal(liveBridge.reloads,0,'live toggle must not reload the class');liveBridge.change(true);assert.equal(liveBridge.reloads,0,'live re-enable must not reload the class');
  const failed=await bridge({fail:true});assert.equal(failed.events.at(-1).detail,false);
  const p=popup();await settle();assert.equal(p.nodes['#power'].attrs['aria-checked'],'true');assert.equal(p.nodes['#power'].disabled,false);await p.click();assert.equal(p.nodes['#power'].attrs['aria-checked'],'false');await p.click();assert.equal(p.nodes['#power'].attrs['aria-checked'],'true');assert.equal(p.writes,2);p.external(false);assert.equal(p.nodes['#power'].attrs['aria-checked'],'false');
  const online=popup();await settle();assert.equal(online.nodes['#live-power'].attrs['aria-checked'],'false');await online.nodes['#live-power'].click();assert.equal(online.nodes['#live-power'].attrs['aria-checked'],'true');assert.equal(online.nodes['#power'].attrs['aria-checked'],'true');
  const remembered=popup(false);await settle();assert.equal(remembered.nodes['#power'].attrs['aria-checked'],'false');
  const noRead=popup(true,{readFail:true});await settle();assert.equal(noRead.nodes['#power'].disabled,true);assert.ok(noRead.nodes['#status'].textContent);
  const noWrite=popup(true,{setFail:true});await settle();await noWrite.click();assert.equal(noWrite.nodes['#power'].attrs['aria-checked'],'true');assert.equal(noWrite.nodes['#power'].disabled,false);
  const modePopup=popup();await settle();assert.equal(modePopup.nodes['#audio-mode'].value,'memory');await modePopup.mode('streaming');assert.equal(modePopup.nodes['#audio-mode'].value,'streaming');await modePopup.mode('memory');assert.equal(modePopup.nodes['#audio-mode'].value,'memory');const failedMode=popup(true,{setFail:true});await settle();await failedMode.mode('streaming');assert.equal(failedMode.nodes['#audio-mode'].value,'memory');assert.equal(failedMode.nodes['#audio-mode'].disabled,false);
  console.log('PASS saved audio mode selection and failure rollback');
  console.log('PASS popup persistent switch, synchronized storage state, read/write failures and retry');
  console.log('PASS isolated boolean handshake, initially-disabled state, only real preference changes reload recording pages, no unrelated storage events');
})().catch(e=>{console.error(e);process.exitCode=1;});
