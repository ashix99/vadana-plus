const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const MediaSource=class{};MediaSource.isTypeSupported=m=>m==='audio/webm;codecs="opus"';const AudioEncoder=class{};
const ctx={window:{VadanaStreamingAudio:{create(){return {status:{rate:2,state:'playing',renderer:'bounded-streaming'},setRate(){},exportMp3(){},destroy(){}};}},MediaSource,AudioEncoder},MediaSource,AudioEncoder};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/opus-audio.js'),'utf8'),ctx);
assert.equal(ctx.window.VadanaOpusAudio.supported(),true);
const engine=ctx.window.VadanaOpusAudio.create({});assert.equal(engine.status.renderer,'bounded-opus-ready');assert.equal(engine.status.codec,'opus');engine.destroy();
ctx.AudioEncoder=undefined;ctx.window.AudioEncoder=undefined;const fallback=ctx.window.VadanaOpusAudio.create({});assert.equal(fallback.status.renderer,'bounded-streaming-fallback');assert.equal(fallback.status.codec,'pcm-fallback');
console.log('PASS Opus capability detection, bounded engine routing and PCM fallback');
