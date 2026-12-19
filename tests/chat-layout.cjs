const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname,'../extension');
const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
const storage = {};
const events = [];
async function open(host, live=false) {
  const handlers = {}, received = [];
  const document = {
    addEventListener(name,fn){ handlers[name]=fn; },
    dispatchEvent(e){ received.push(e); }
  };
  const ctx = {
    document, window:{top:{location:{hostname:host,pathname:live?'/VDNS123/':'/recording/'}}},
    CustomEvent:class {constructor(type,{detail}){this.type=type;this.detail=detail;}},
    chrome:{storage:{
      local:{
        async get(defaults){return {...defaults,liveEnabled:true,...storage};},
        async set(data){Object.assign(storage,structuredClone(data));events.push(data);}
      },
      onChanged:{addListener(){}}
    }}
  };
  const frame = manifest.content_scripts.find(s=>s.js.includes('state-bridge.js'));
  const main = manifest.content_scripts.find(s=>s.js.includes('player.js'));
  assert.equal(frame.world,'ISOLATED');
  assert.equal(main.world,'MAIN');
  assert.ok(frame.js.includes('chat-layout.js'));
  assert.deepEqual(main.js.filter(file=>frame.js.includes(file)), [], 'no shared script URL between execution worlds');
  vm.createContext(ctx);
  for (const file of frame.js) {
    vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),ctx);
    if(file==='state-bridge.js')break;
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(received[0].type,'vadana-plus-layout');
  assert.equal(received.at(-1).type,'vadana-plus-enabled');
  return {
    initial:JSON.parse(received[0].detail),
    save:value=>handlers['vadana-plus-save-layout']({detail:JSON.stringify(value)})
  };
}
test('default full height, cross-host recovery, independent live preferences and safe storage',async()=>{
  const recording=await open('vadavc48.ec.iau.ir');
  assert.deepEqual(recording.initial,{chat:true,columns:false});
  const side={chat:false,columns:true,membersRatio:.45,sideRatio:.33,attendeesRatio:.58,columnsRatio:.6};
  recording.save({...side,unrelated:'ignored'});
  const another=await open('vadavc01.ec.iau.ir');
  assert.deepEqual(another.initial,side);
  const live=await open('vadavc48.ec.iau.ir',true);
  assert.deepEqual(live.initial,{chat:true,columns:false});
  live.save({chat:false,columns:false,attendeesRatio:.55,membersRatio:12,sideRatio:-1});
  assert.deepEqual((await open('vadavc01.ec.iau.ir',true)).initial,{chat:false,columns:false,attendeesRatio:.55});
  assert.deepEqual((await open('vadavc48.ec.iau.ir')).initial,side);
  another.save({chat:'false',columns:true});
  another.save(null);
  assert.equal(events.length,2);
  another.save({chat:true,columns:false});
  assert.deepEqual((await open('vadavc48.ec.iau.ir')).initial,{chat:true,columns:false});
});
