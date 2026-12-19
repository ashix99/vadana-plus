const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
class Element {
  constructor(){this.listeners=new Map();this.children=[];this.hidden=true;this.isConnected=true;this.attrs={};this.selectors={};}
  setAttribute(name,value){this.attrs[name]=value;}
  hasAttribute(name){return name in this.attrs;}
  contains(child){return this===child||this.children.includes(child);}
  addEventListener(name,fn){assert.ok(!this.listeners.has(name));this.listeners.set(name,fn);}
  removeEventListener(name,fn){assert.equal(this.listeners.get(name),fn);this.listeners.delete(name);}
  append(...children){this.children.push(...children);}
  replaceChildren(){this.children=[];}
  remove(){this.isConnected=false;}
  querySelector(name){return this.selectors[name]??=new Element();}
  focus(){this.focused=true;}
  emit(name,props={}){
    const e={preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;},...props};
    this.listeners.get(name)?.(e);return e;
  }
}
const timers=new Map(),storage=new Map(),window=new Element(),document=new Element();
document.body=new Element();document.createElement=()=>new Element();document.querySelector=()=>null;
const context=vm.createContext({window,document,
  localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
  setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}
});
function advance(ms){
  assert.equal(timers.size,1);
  const [fn,wait]=timers.entries().next().value;
  assert.equal(wait,ms);timers.delete(fn);fn();
}
for(const name of ['control-ui','shortcuts']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/'+name+'.js'),'utf8'),context);
}
const ui=window.VadanaControls,a=new Element(),b=new Element(),first=new Element(),second=new Element();
let closed=0;
ui.show(a,first,()=>closed++);document.emit('click',{target:a});assert.equal(a.hidden,false);
ui.show(b,second);assert.equal(closed,1);assert.equal(a.hidden,true);assert.equal(first.attrs['aria-expanded'],'false');
assert.equal(second.attrs['aria-expanded'],'true');assert.equal(b.hidden,false);
document.emit('keydown',{key:'Escape',defaultPrevented:true});assert.equal(b.hidden,false);
document.emit('keydown',{key:'Escape'});assert.equal(b.hidden,true);assert.ok(second.focused);
for(const event of ['pointerdown','click','focusin']){
  assert.ok(ui.toggle(a,first));document.emit(event,{target:first});assert.equal(a.hidden,false);
  document.emit(event,{target:second});assert.equal(a.hidden,true);assert.equal(document.listeners.size,0);
}
ui.notify('first');ui.notify('second',3000);
const [toast]=document.body.children;
assert.equal(document.body.children.length,1);assert.equal(toast.textContent,'second');assert.equal(toast.attrs.role,'status');
advance(3000);assert.equal(toast.hidden,true);
ui.notify('new');assert.equal(toast.hidden,false);ui.show(a,first);ui.destroy();
assert.equal(toast.isConnected,false);assert.equal(timers.size,0);assert.equal(document.listeners.size,0);assert.ok(a.hidden);

const api=window.VadanaShortcuts,old='vadana-plus-shortcuts-v1';
const legacy={back:['ArrowLeft'],forward:['ArrowRight'],speedUp:['KeyW'],speedDown:['KeyS'],volumeUp:['ArrowUp'],volumeDown:['ArrowDown']};
storage.set(old,JSON.stringify(legacy));assert.equal(api.loadKeys().volumeUp[0],'KeyI');
storage.set(old,JSON.stringify({...legacy,volumeUp:['KeyQ']}));assert.equal(api.loadKeys().volumeUp[0],'KeyQ');
assert.deepEqual([...api.loadKeys().playPause],['Space']);
storage.set(old,JSON.stringify({...legacy,forward:['Space']}));assert.equal(api.loadKeys().playPause.length,0);
storage.delete(old);
const v2='vadana-plus-shortcuts-v2';
storage.set(v2,JSON.stringify({...legacy,speedUp:['KeyA'],volumeUp:['KeyI']}));
assert.deepEqual([...api.loadKeys().back],['ArrowLeft']);assert.deepEqual([...api.loadKeys().speedUp],['KeyA']);
assert.deepEqual([...api.loadKeys().forward],['ArrowRight','KeyD']);assert.deepEqual([...api.loadKeys().playPause],['Space']);
storage.delete(v2);
const v3='vadana-plus-shortcuts-v3';
storage.set(v3,JSON.stringify({...legacy,playPause:['Space'],volumeUp:['KeyP']}));
assert.deepEqual([...api.loadKeys().volumeUp],['KeyP']);
assert.deepEqual([...api.loadKeys().followChat],[]);
storage.set(v3,JSON.stringify({...legacy,playPause:['Space'],volumeUp:['KeyQ']}));
assert.deepEqual([...api.loadKeys().followChat],['KeyP']);
assert.deepEqual([...api.loadKeys().volumeUp],['KeyQ']);
storage.delete(v3);
function frame(){
  const child=new Element();child.defaultView=new Element();child.defaultView.document=child;
  return child;
}
const host=frame(),viewer=frame(),nested=frame(),replacement=frame();
window.parent=host.defaultView;window.frameElement={id:'html-meeting-frame'};
const slot={contentDocument:viewer,matches:()=>true};
document.getElementsByTagName=tag=>tag==='iframe'?[slot]:[];
viewer.getElementsByTagName=tag=>tag==='iframe'?[{contentDocument:nested}]:[];
const actions=[],panel=new Element(),controls=api.create({panel,run:name=>actions.push(name)});
const down=(code,extra)=>window.emit('keydown',{code,...extra}),up=code=>window.emit('keyup',{code});
for(const view of [window,host.defaultView,viewer.defaultView,nested.defaultView]){
  assert.ok(view.emit('keydown',{code:'KeyP'}).stopped);
  view.emit('keydown',{code:'KeyP',repeat:true});assert.equal(timers.size,0);
  view.emit('keyup',{code:'KeyP'});
  assert.deepEqual(actions.splice(0),['followChat']);
  assert.ok(!view.emit('keydown',{code:'KeyP',target:{isContentEditable:true}}).stopped);
  assert.ok(view.emit('keydown',{code:'Space'}).stopped);
  view.emit('keydown',{code:'Space',repeat:true});assert.equal(timers.size,0);
  assert.ok(view.emit('keyup',{code:'Space'}).stopped);
  assert.deepEqual(actions.splice(0),['playPause']);
  view.emit('keydown',{code:'ArrowRight'});view.emit('keyup',{code:'ArrowRight'});
  assert.deepEqual(actions.splice(0),['forward']);
  assert.ok(!view.emit('keydown',{code:'Space',target:{isContentEditable:true}}).stopped);
}
slot.contentDocument=replacement;document.emit('load',{target:slot});
assert.equal(viewer.defaultView.listeners.size,0);assert.equal(nested.defaultView.listeners.size,0);
replacement.defaultView.emit('keydown',{key:' '});replacement.defaultView.emit('keyup',{key:' '});
assert.deepEqual(actions.splice(0),['playPause']);
for(const [code,name] of Object.entries({ArrowUp:'speedUp',ArrowDown:'speedDown',KeyW:'speedUp',KeyS:'speedDown',KeyI:'volumeUp',KeyK:'volumeDown',KeyA:'back',KeyD:'forward',ArrowLeft:'back',ArrowRight:'forward'})){
  assert.ok(down(code).stopped);down(code,{repeat:true});advance(320);advance(name==='back'||name==='forward'?250:125);
  assert.ok(up(code).stopped);assert.equal(timers.size,0);
  assert.deepEqual(actions.splice(0),[name,name,name]);
}
for(const skip of [{ctrlKey:true},{metaKey:true},{isComposing:true},{target:{closest:()=>true}}]){
  assert.ok(!down('KeyI',skip).defaultPrevented);
}
assert.equal(actions.length,0);
down('KeyI');window.emit('blur');assert.equal(timers.size,0);actions.length=0;
panel.hidden=false;
const [details]=panel.children;details.open=true;
const addSpeed=details.querySelector('[data-keys]').children[2].children[1].children.at(-1);
addSpeed.emit('click');down('KeyI');up('KeyI');
assert.match(details.querySelector('[role=status]').textContent,/قبلاً/);
down('KeyR');up('KeyR');assert.ok(api.loadKeys().speedUp.includes('KeyR'));panel.hidden=true;
down('KeyR');up('KeyR');assert.deepEqual(actions,['speedUp']);
details.querySelector('[data-reset-keys]').emit('click');assert.ok(!api.loadKeys().speedUp.includes('KeyR'));
details.querySelector('[data-keys]').children[0].children[1].children[1].emit('click');
assert.deepEqual([...api.loadKeys().back],['ArrowLeft'],'explicit removal of A survives reload');
down('ArrowRight');controls.destroy();assert.equal(window.listeners.size,0);assert.equal(timers.size,0);
assert.equal(replacement.defaultView.listeners.size,0);assert.equal(host.defaultView.listeners.size,0);
console.log('PASS exclusive panels, dismissal, toast lifecycle, key migration, rebinding, repeat, guards and cleanup');
