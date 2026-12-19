const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx={window:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/recording-chat.js'),'utf8'),ctx);
const {collect,stateAt,format}=ctx.window.VadanaRecordingChat;
const event=(id,time,text='same')=>({id,time,eventName:'sendMessage6',params:{0:{fromName:'Sender',text,when:1800000000000}}});
const a=event(1,1000),b=event(2,2000),c=event(3,2000),invalid=event(4,'wall time');
const h={podStreamName:'FtChat0',psc:{eventQ:[a,a,b,c,invalid,event(5,8000)],eventQBuffering:false}};
const controller={podStreamHandlerFactory:{podPlaybackTable:{2:h,3:{podStreamName:'FtContent',psc:{eventQ:[]}}}}};
const model=collect(controller);assert.equal(model.messages.length,5,'same queue event deduplicated, genuine equal text retained');assert.equal(model.loading,false);
assert.equal(model.messages.filter(m=>m.time===2).length,2);assert.equal(model.messages.find(m=>m.time===null).text,'same','invalid time remains readable');
assert.deepEqual(Array.from(stateAt(model.messages,2)),['unknown','past','current','current','future']);
assert.deepEqual(Array.from(stateAt(model.messages,.5)),['unknown','future','future','future','future']);
assert.deepEqual(Array.from(stateAt(model.messages,9)),['unknown','past','past','past','current']);
assert.equal(format(2112),'00:35:12');assert.equal(format(-10),'00:00:00');
h.psc.eventQBuffering=true;assert.equal(collect(controller).loading,true);h.psc.eventQBuffering=false;
h.psc.eventQ.unshift({id:0,time:11,eventName:'setHistory6',params:{0:[{fromName:'Old',text:'history',when:1790000000000}]}});
assert.equal(collect(controller).messages.find(m=>m.text==='history').time,null,'history wall clock cannot become a seek target');
assert.equal(collect({}).loading,true);
console.log('PASS complete queue extraction, event identity, repeated text, simultaneous messages, future/backward state and invalid wall time');

// Simulate browser scroll delivery after a slow seek, and real chat gestures.
class ChatElement extends EventTarget {
  constructor(){super();this.children=[];this.dataset={};this.style={};this.clientHeight=200;this.clientWidth=240;this.clientLeft=0;this.scrollTop=0;this.isConnected=true;}
  append(...children){this.children.push(...children);}
  replaceChildren(fragment){this.children=fragment.children;}
  setAttribute(){}
  closest(){return null;}
  querySelector(){return null;}
  querySelectorAll(){return this.children.filter(el=>el.className==='vp-chat-pad');}
  getBoundingClientRect(){return {left:0,top:100,bottom:150,height:50};}
  scrollTo({top}){this.scrollTop=top;}
  remove(){this.isConnected=false;}
}
const pod=new ChatElement();
let clock=0;
Object.assign(ctx,{document:{querySelector:()=>pod,createElement:()=>new ChatElement(),createDocumentFragment:()=>new ChatElement()},
  performance:{now:()=>clock},setInterval:()=>1,clearInterval(){}});
ctx.window.addEventListener=ctx.window.removeEventListener=()=>{};
const chat=ctx.window.VadanaRecordingChat.create({controller,seek:time=>{controller.currentTime=time;}});
chat.sync();
const list=chat.getArea();
const emit=(type,props={})=>list.dispatchEvent(Object.assign(new Event(type),props));
for(let i=0;i<100;i++){
  controller.currentTime=i%2?1:8;chat.sync();clock+=900;emit('scroll');
  assert.equal(chat.status.following,true,'delayed seek scroll must not stop tracking');
}
emit('pointerdown',{clientX:80});emit('touchstart');emit('scroll');
assert.equal(chat.status.following,true);
for(const [type,props] of [['wheel',{deltaY:30}],['touchmove',{}],['keydown',{key:'PageDown'}],['pointerdown',{clientX:244}]]){
  emit(type,props);emit('scroll');assert.equal(chat.status.following,true);
  list.scrollTop+=20;emit('scroll');assert.equal(chat.status.following,false);
  controller.currentTime=2;chat.sync();assert.equal(chat.status.following,false);
  chat.resumeFollowing();assert.equal(chat.status.following,true);
}
chat.destroy();
