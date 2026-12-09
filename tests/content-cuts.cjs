const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ctx={window:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../extension/content-cuts.js'),'utf8'),ctx);
const {build,virtual,original,destination,toNativeBackwardTime}=ctx.window.VadanaContentCuts;
assert.equal(toNativeBackwardTime({getRecordingStartTime:()=>.25},10.25),10);
assert.equal(toNativeBackwardTime({editMgr:{virtualCurrentTimeUnopt:t=>t-4}},10.25),6.25);
const raw=[{start:0,end:10,kind:'none',audio:false,video:false},{start:10,end:20,kind:'audio',audio:true,video:false},{start:20,end:30,kind:'both',audio:true,video:true},{start:30,end:40,kind:'video',audio:false,video:true},{start:40,end:50,kind:'none',audio:false,video:false}];
const all=build(raw,'content');assert.equal(all.duration,30);assert.equal(all.segments.length,3);
assert.equal(build(raw,'audio').duration,20);assert.equal(build(raw,'picture').duration,20);
assert.equal(virtual(all,5),0);assert.equal(virtual(all,25),15);assert.equal(virtual(all,49),30);
assert.equal(original(all,0),10);assert.equal(original(all,10),20);assert.equal(original(all,29),39);assert.equal(original(all,30),40);
assert.equal(build([{...raw[0],kind:'unknown'}],'audio').ready,false);
const edited=build(raw,'content',[{editBegin:15,editEnd:25}]);assert.equal(edited.duration,20);assert.equal(original(edited,5),25);
const empty=build(raw.slice(0,1),'content');assert.equal(empty.duration,0);assert.equal(original(empty,0),undefined);
console.log('PASS compact union/audio/picture modes include overlap, round-trip seek mapping, deleted recording intervals, unknown and empty safeguards');
for(const mode of ['content','audio','picture']){
 const plan=build(raw,mode),first=mode==='picture'?20:10;
 assert.equal(destination(plan,mode,5).target,first);assert.equal(destination(plan,mode,5).adjusted,true);
 assert.equal(destination(plan,mode,25).target,25);assert.equal(destination(plan,mode,25).adjusted,false);
 const tail=destination(plan,mode,49);assert.equal(tail.ended,true);assert.equal(tail.target,mode==='audio'?30:40);
}
assert.equal(destination(all,null,5).target,5);
console.log('PASS shared message/compact-bar destinations keep filters and pause beyond the last allowed interval');
