const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
class Control {
  constructor(){this.items=new Map();this.dataset={};}
  setAttribute(name,value){this[name]=value;}
  addEventListener(name,fn){this['on'+name]=fn;}
  after(el){currentButton=el;}
  remove(){}
  append(el){this.child=el;}
  click(){saved.push({name:this.download,url:this.href});}
  removeAttribute(name){delete this[name];}
  focus(){this.focused=true;}
  querySelector(name){
    if(!this.items.has(name))this.items.set(name,new Control());
    return this.items.get(name);
  }
}
let panel,button,currentButton;
const notices=[],saved=[];
const document={createElement:()=>new Control(),body:{append(el){panel=el;}},querySelector(){},addEventListener(){},removeEventListener(){}};
const toolbar=new Control();toolbar.insertBefore=el=>{button=el;};
const window={parent:{location:{pathname:'/demo/'}}};
const controller={playbackMgr:{indexInfo:[]}};
const audio={exportMp3:async()=>new Blob(['audio'])},screenVideo={};
let attempts=0;
window.VadanaVideoExport={
  tracksFor:c=>c.playbackMgr.indexInfo,
  async create(options){
    attempts++;
    assert.equal(options.audio,audio);assert.equal(options.screenVideo,screenVideo);
    options.progress(.75,'video',1,1);
    if(attempts===1)return new Promise((resolve,reject)=>{
      options.signal.addEventListener('abort',()=>reject(new DOMException('Cancel','AbortError')));
    });
    return new Blob(['movie']);
  }
};
const context=vm.createContext({window,document,URL,Blob,AbortController,DOMException,TextEncoder,setTimeout:()=>{},
  location:{origin:'https://demo.ec.iau.ir'},fetch:async()=>new Response(null,{status:403})});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/control-ui.js'),'utf8'),context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/content-cuts.js'),'utf8'),context);
window.VadanaControls.notify=m=>notices.push(m);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/downloads.js'),'utf8'),context);
(async()=>{
  const cuts={status:{mode:null},exportPlan:mode=>window.VadanaContentCuts.exportPlan([{start:2,end:6,audio:true,video:false},{start:6,end:7,audio:false,video:true}],mode)};
  const ui=window.VadanaDownloads.create({controller,toolbar,getAudio:()=>audio,getScreen:()=>screenVideo,getCuts:()=>cuts});
  const el=k=>panel.querySelector('[data-'+k+']');
  ui.sync();assert.equal(currentButton.disabled,false);
  await currentButton.onclick();assert.equal(panel.hidden,true);
  assert.match(notices[0],/قابل دانلود نیست/);assert.equal(ui.busy,false);
  const model={currentContentDesc:{documentDescriptor:{theName:'slide.pdf',downloadUrl:'/source/slide.pdf'}}};
  document.querySelector=()=>({__reactFiber:{stateNode:{contentPodModel:{connectContentModel:model}}}});
  await currentButton.onclick();assert.equal(panel.hidden,true);
  assert.match(notices.at(-1),/ممکن نشد/);assert.equal(currentButton.disabled,false);
  document.querySelector=()=>null;
  button.onclick();assert.equal(el('video').disabled,true);
  await el('current').onclick();assert.equal(notices.at(-1),notices[0]);assert.equal(panel.hidden,false);
  controller.playbackMgr.indexInfo.push({});ui.sync();assert.equal(el('video').disabled,false);
  const pending=el('video').onclick();assert.equal(ui.busy,true);
  assert.equal(currentButton.disabled,true);
  assert.equal(panel.querySelector('progress').value,.75);
  assert.equal(el('mp3').disabled,true);assert.equal(el('cancel').hidden,false);
  el('cancel').onclick();await pending;
  assert.equal(ui.busy,false);assert.equal(el('video').disabled,false);
  assert.equal(el('save-video').href,undefined);assert.equal(panel.querySelector('progress').hidden,true);
  await el('video').onclick();
  assert.equal(el('save-video').download,'demo.flv');assert.equal(el('save-video').hidden,false);
  assert.equal(el('video').hidden,true);assert.equal(el('save-video').focused,true);
  const savingAudio=el('mp3').onclick();
  button.onclick();assert.equal(panel.hidden,true);
  await savingAudio;
  assert.equal(panel.hidden,true);assert.match(notices.at(-1),/فایل آماده است/);
  assert.ok(!el('save-mp3').focused);
  button.onclick();
  assert.equal(el('save-mp3').download,'demo.mp3');
  for(const [name,value] of [['video','movie'],['mp3','audio']]){
    assert.equal(await (await fetch(el('save-'+name).href)).text(),value);
  }
  const oldMovie=el('save-video').href,oldAudio=el('save-mp3').href;
  controller.playbackMgr.indexInfo[0]={start:2,end:5};
  cuts.status.mode='audio';ui.sync();
  assert.equal(el('range').value,'audio');
  await assert.rejects(fetch(oldMovie));await assert.rejects(fetch(oldAudio));
  assert.equal(el('save-video').hidden,true);
  audio.exportMp3=async options=>new Blob([String(options.plan.duration)]);
  await el('mp3').onclick();
  assert.equal(el('save-mp3').download,'demo-audio.mp3');
  assert.equal(await(await fetch(el('save-mp3').href)).text(),'4');
  el('range').value='picture';el('range').onchange();
  assert.equal(el('video').disabled,true);
  assert.equal(el('save-mp3').hidden,true);
  el('range').value='content';el('range').onchange();
  assert.equal(el('video').disabled,false);
  await el('video').onclick();await el('mp3').onclick();
  assert.equal(el('save-video').download,'demo-content.flv');
  const endMovie=el('save-video').href,endAudio=el('save-mp3').href;
  document.querySelector=()=>({__reactFiber:{stateNode:{contentPodModel:{connectContentModel:model}}}});
  controller.playbackMgr.contentMgr={getSoData:()=>model.currentContentDesc};
  context.fetch=async()=>new Response('PDF sample',{headers:{'content-type':'application/pdf'}});
  await currentButton.onclick();await el('all').onclick();
  assert.deepEqual(saved.map(item=>item.name),['slide.pdf','demo-files.zip']);
  assert.equal(await(await fetch(saved[0].url)).text(),'PDF sample');
  const zip=Buffer.from(await(await fetch(saved[1].url)).arrayBuffer());
  assert.equal(zip.readUInt32LE(0),0x04034b50);assert.ok(zip.includes('PDF sample'));
  ui.destroy();
  await assert.rejects(fetch(endMovie));
  await assert.rejects(fetch(endAudio));
  console.log('PASS missing file, denied download, background completion, cancellation, playable links and URL cleanup');
})().catch(error=>{console.error(error);process.exitCode=1;});
