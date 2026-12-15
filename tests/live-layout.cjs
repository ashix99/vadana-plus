const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const parent = {clientWidth:804, clientHeight:715,getBoundingClientRect:()=>({left:4})};
const style = () => ({
  setProperty(k,v){this[k]=v}, getPropertyValue(k){return this[k]}, removeProperty(k){delete this[k]}
});
let live = true;
const root = {style:style(),classList:{contains:k=>live && k==='vp-live',remove(){}}};
function pod(type,top,height) {
  return {
    dataset:{vpPod:type},offsetParent:parent,
    style:Object.assign(style(),{left:'75.283%',top:top+'%',height:'calc('+height+'% - 2px)'}),
    querySelector:k=>k==='#attendeeVirtualGrid' && type==='users',
    removeAttribute(k){if(k==='data-vp-reflow')delete this.dataset.vpReflow}
  };
}
const users=pod('users',31.7629,40.5775), chat=pod('chat',73.1003,26.8997), video=pod('video',0,31.003);
const pods=[chat,video,users];
const document={documentElement:root, querySelectorAll:()=>pods};
const window={innerWidth:812,innerHeight:823,removeEventListener(){},VadanaControls:{close(){}}};
vm.runInNewContext(fs.readFileSync(require.resolve('../extension/appearance.js'),'utf8'),{window,document});
const settings={chat:false,hideVideo:true};
const requested=()=>!!settings[live?'liveColumns':'recordingColumns'];
const ui=window.VadanaAppearance.create(settings,()=>{},null,requested);
const bounds=p=>{
  const y=parseFloat(p.style['--vp-pod-top']);
  const h=parseFloat(p.style['--vp-pod-height'])+2;
  return {y,h,end:y+h};
};
for(const ratio of [.05,.4,.55,.99]){
  settings.attendeesRatio=ratio;
  ui.sync();
  const u=bounds(users), c=bounds(chat);
  assert.equal(u.y,0);
  assert.ok(u.h>=85 && c.h>=155);
  assert.equal(c.y-u.end,14);
  assert.equal(c.end,parent.clientHeight);
}
settings.attendeesRatio=.4;
settings.chat=true;
ui.sync();
assert.equal(chat.dataset.vpReflow,undefined);
settings.chat=false;
settings.hideVideo=false;
ui.sync();
assert.ok(bounds(users).y>parent.clientHeight*.31);
assert.equal(bounds(chat).end,parent.clientHeight);
parent.clientHeight=300;
ui.sync();
assert.equal(chat.dataset.vpReflow,undefined);
assert.equal(users.dataset.vpReflow,undefined);
parent.clientHeight=715;
live=false;
ui.sync();
assert.equal(bounds(chat).y-bounds(users).end,14);
live=true;
ui.sync();
const share=pod('share',0,100);
share.style.left='0%';
share.getBoundingClientRect=()=>({bottom:819});
chat.getBoundingClientRect=()=>({width:300});
pods.push(share);
const compose={placeholder:'Type here',value:'draft',getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v}};
document.querySelector=k=>k==='#chatTypingArea'?compose:null;
settings.liveColumns=true;
settings.chat=true;
settings.hideVideo=true;
const combined=window.VadanaAppearance.create(settings,()=>{},null,requested);
const column=p=>({left:parseFloat(p.style['--vp-pod-left']),width:parseFloat(p.style['--vp-pod-width'])+2});
for(const mode of [false,true]){
  live=mode;
  settings.recordingColumns=!mode;
  for(const w of [520,812,1280,1920]){
    window.innerWidth=w;
    parent.clientWidth=w-8;
    for(const ratio of [.1,.45,.95]){
      settings.membersRatio=ratio;
      combined.sync();
      if(w===520){
        assert.equal(bounds(chat).y-bounds(users).end,14);
        continue;
      }
      assert.deepEqual(bounds(users),bounds(chat));
      assert.ok(column(share).width>=145);
      assert.ok(column(users).width>=145 && column(chat).width>=185);
      assert.ok(column(share).width<=column(users).left);
      assert.ok(Math.abs(column(chat).left-column(users).left-column(users).width-14)<.01);
      assert.ok(Math.abs(column(chat).left+column(chat).width-parent.clientWidth)<.01);
    }
  }
}
assert.equal(compose.placeholder,'پیام خود را بنویسید…');
assert.equal(compose.value,'draft');
settings.hideVideo=false;
combined.sync();
assert.ok(bounds(chat).y>parent.clientHeight*.31);
assert.deepEqual(bounds(users),bounds(chat));
live=false;
const toggle={};
document.querySelector=k=>k.includes('data-action=columns')?toggle:null;
chat.offsetParent=null;
combined.sync();
assert.equal(toggle.disabled,false,'fixed recording chat can switch directly to columns');
assert.equal(chat.dataset.vpReflow,undefined);
settings.recordingColumns=true;
chat.offsetParent=parent;
combined.sync();
assert.deepEqual(bounds(users),bounds(chat));
assert.equal(compose.placeholder,'Type here');
assert.ok(column(users).left<column(chat).left);
combined.destroy();
assert.equal(compose.placeholder,'Type here');
assert.equal(compose.value,'draft');
assert.equal(share.style['--vp-pod-width'],undefined);
ui.destroy();
assert.equal(chat.style['--vp-pod-height'],undefined);
assert.equal(users.style.top,'31.7629%');
console.log('PASS live split, toolbar bounds, camera, small viewport, recording columns and fixed chat and cleanup');
