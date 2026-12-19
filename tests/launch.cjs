const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync(__dirname+'/../extension/browser-entry.js','utf8');
const launcher = fs.readFileSync(__dirname+'/../extension/launch.js','utf8');
test('recording entry uses the actual native or ARIA range and never invents missing progress',()=>{
  const percent=vm.runInNewContext('('+launcher.slice(launcher.indexOf('function progressPercent('),launcher.indexOf('function courseName(')).trim()+')');
  const bar=(attrs,tagName='DIV')=>({tagName,getAttribute:key=>attrs[key]??null});
  assert.equal(percent(null),null);
  assert.equal(percent(bar({})),null);
  assert.equal(percent(bar({value:'7',max:'8'},'PROGRESS')),88);
  assert.equal(percent(bar({'aria-valuenow':'0'})),0);
  assert.equal(percent(bar({'aria-valuenow':'3','aria-valuemin':'1','aria-valuemax':'5'})),50);
  assert.equal(percent(bar({'aria-valuenow':'NaN'})),null);
});
test('live chooser waits for enabled state, uses only visible browser action once, and restores on disable',async()=>{
  const source=fs.readFileSync(__dirname+'/../extension/early-theme.js','utf8');
  const attrs={}, flags={}, timers=[];
  let visible=false, clicks=0, change, observe;
  const browser={getClientRects:()=>visible?[{}]:[],click(){clicks++;}};
  const dialog={
    querySelector:s=>s.startsWith('.open-in-browser-button:')?browser:null,
    setAttribute:k=>flags[k]=true,removeAttribute:k=>delete flags[k]
  };
  const location={pathname:'/VDNS123/',search:'?session=fixture'};
  const root={setAttribute:(k,v)=>attrs[k]=v,removeAttribute:k=>delete attrs[k],style:{removeProperty(){}}};
  vm.runInNewContext(source,{
    window:{top:{location},addEventListener(){}},location,URLSearchParams,
    document:{documentElement:root,addEventListener(){},dispatchEvent(){},getElementById:()=>null,
      querySelector:s=>s.startsWith('coral-dialog#launchOptionsDialog[open]')?dialog:null},
    chrome:{storage:{local:{get:async()=>({enabled:true,liveEnabled:false})},onChanged:{addListener:fn=>change=fn}}},
    CustomEvent:class{},getComputedStyle:()=>({visibility:'visible'}),
    setTimeout:fn=>timers.push(fn),MutationObserver:class{
      constructor(fn){this.fn=fn;}observe(){observe=this.fn;}disconnect(){observe=null;}
    }
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(clicks,0);
  change({liveEnabled:{newValue:true}},'local');
  assert.equal(attrs['data-vp-boot'],'dark');
  assert.equal(clicks,0);
  visible=true;observe();
  assert.equal(clicks,1);
  assert.equal(observe,null);
  assert.ok(flags['data-vp-choosing']);
  timers[0]();
  assert.equal(flags['data-vp-choosing'],undefined);
  change({liveEnabled:{newValue:false}},'local');
  assert.deepEqual(attrs,{});
  change({liveEnabled:{newValue:true}},'local');
  assert.equal(clicks,1);
});
test('one entry starts only the first ready recording shim and leaves manual pauses alone',()=>{
  const host={dataset:{vpEnterUntil:String(Date.now()+60000)},hasAttribute:()=>true};
  let clicks=0, enabled=true;
  const start={disabled:true,getAttribute:()=>null,click(){clicks++;}};
  function load(){
    const observers=new Set();
    const document={
      documentElement:{hasAttribute:key=>key==='data-vp-boot'&&enabled,setAttribute(){},removeAttribute(){}},
      addEventListener(){},removeEventListener(){},querySelectorAll:()=>[],
      querySelector:selector=>selector==='button#play-recording-shim-button'?start:null
    };
    vm.runInNewContext(launcher,{
      location:{pathname:'/common/meetinghtml/index.html'},document,
      window:{frameElement:{id:'html-meeting-frame'},top:{document:{documentElement:host}}},
      setTimeout(){},clearTimeout(){},
      MutationObserver:class{
        constructor(fn){this.fn=fn;}
        observe(){observers.add(this);}
        disconnect(){observers.delete(this);}
      }
    });
    return ()=>{for(const observer of observers)observer.fn([]);};
  }
  const update=load();
  assert.equal(clicks,0);
  start.disabled=false;
  update();update();load();
  assert.equal(clicks,1);
  host.dataset.vpEnterUntil=String(Date.now()-100);
  load();
  assert.equal(clicks,1);
});
test('only the automatic Adobe desktop request is suppressed while enabled',()=>{
  class Frame {
    constructor(id) {this.id=id;this.requests=[];}
    set src(value){this.requests.push(value);}
    setAttribute(name,value){this.requests.push([name,value]);}
  }
  const window={}; window.top=window;
  let ready;
  vm.runInNewContext(script,{window,HTMLIFrameElement:Frame,URLSearchParams,
    location:{pathname:'/room/',search:'?session=test'},setTimeout(){},
    document:{addEventListener(key,fn){if(key==='vp-entry-ready')ready=detail=>fn({detail});}}});
  const hidden=new Frame('hiddenIFrame'),player=new Frame('html-meeting-frame');
  hidden.src='connectpro://app';
  assert.equal(hidden.requests.length,0);
  ready(true);
  hidden.setAttribute('SRC','ConnectPro://app');
  hidden.src='connectpro://app';
  hidden.src='https://example.org/';
  player.src='https://example.org/meeting';
  assert.deepEqual(hidden.requests,['https://example.org/']);
  assert.deepEqual(player.requests,['https://example.org/meeting']);
  ready(false);
  hidden.src='connectpro://app';
  assert.equal(hidden.requests.length,2);
  ready(true);
  hidden.setAttribute('src','connectpro://app');
  assert.equal(hidden.requests.length,2);
  const detached=new Frame('');
  detached.src='connectpro://app';
  assert.equal(detached.requests.length,0);
});
