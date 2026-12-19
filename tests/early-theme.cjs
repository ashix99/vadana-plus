const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../extension/early-theme.js'),'utf8');
async function run({enabled=true,dark=true,live=false,frame=false,cached,readFail=false}={}){
  let callback;const attrs={},props={},listeners={},cache=new Map([['vadana-plus-v1',JSON.stringify({dark,palettes:{dark:{bg:'#123456'},light:{bg:'#fedcba'}}})]]);
  if(cached!==undefined)cache.set('vadana-plus-boot-'+(live?'liveEnabled':'enabled'),String(cached));
  const root={setAttribute:(k,v)=>attrs[k]=v,removeAttribute:k=>delete attrs[k],style:{setProperty:(k,v)=>props[k]=v,removeProperty:k=>delete props[k]}};
  const ctx={document:{documentElement:root,addEventListener:(k,fn)=>listeners[k]=fn},window:{top:{location:{pathname:live?'/VDNS123/':'/recording/'}},addEventListener:(k,fn)=>listeners[k]=fn},location:{pathname:frame?'/common/meetinghtml/index.html':'/recording/',search:'?session=fixture'},URLSearchParams,MutationObserver:class{observe(){}disconnect(){}},localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},chrome:{storage:{local:{get:async()=>{if(readFail)throw Error();return{enabled,liveEnabled:enabled};}},onChanged:{addListener:fn=>callback=fn}}}};
  ctx.CustomEvent=class {constructor(type,{detail}){this.type=type;this.detail=detail;}};
  ctx.document.getElementById=()=>null;
  ctx.document.querySelector=()=>null;
  let browserEntry;
  ctx.document.dispatchEvent=e=>{if(e.type==='vp-entry-ready')browserEntry=e.detail;};
  vm.runInNewContext(source,ctx);const initial=attrs['data-vp-boot'];await new Promise(r=>setImmediate(r));
  assert.equal(browserEntry,frame?undefined:enabled&&!readFail);
  return {attrs,props,initial,toggle(v){callback({[live?'liveEnabled':'enabled']:{newValue:v}},'local');},theme(value){cache.set('vadana-plus-v1',JSON.stringify(value));listeners['vadana-plus-theme-changed']();}};
}
(async()=>{
 for(const frame of [false,true])for(const dark of [false,true]){const h=await run({dark,frame});assert.equal(h.attrs['data-vp-boot'],dark?'dark':'light');assert.equal(h.props['--vp-bg'],dark?'#123456':'#fedcba');h.toggle(false);assert.equal(h.attrs['data-vp-boot'],undefined);assert.equal(Object.keys(h.props).length,0);h.toggle(true);assert.ok(h.attrs['data-vp-boot']);}
 const remembered=await run({cached:true});assert.equal(remembered.initial,'dark','cached preference applied before async storage');
 const off=await run({enabled:false,cached:false});assert.equal(off.initial,undefined);assert.equal(off.attrs['data-vp-boot'],undefined);
 const failure=await run({cached:true,readFail:true});assert.equal(failure.attrs['data-vp-boot'],undefined,'storage failure restores original background');
 const live=await run({live:true});live.toggle(false);assert.equal(live.attrs['data-vp-boot'],undefined);
 const custom=await run();custom.theme({dark:false,palettes:{light:{bg:'#abcdef',fg:'url(bad)'}}});assert.equal(custom.props['--vp-bg'],'#abcdef');assert.equal(custom.props['--vp-fg'],undefined);
 console.log('PASS early host/iframe theme, remembered startup, independent live preference, off/failed storage restoration and validated custom palette');
})().catch(e=>{console.error(e);process.exitCode=1;});
