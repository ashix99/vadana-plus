const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/vendor/lame.min.js'),'utf8'),ctx);
const sr=48000,encoder=new ctx.lamejs.Mp3Encoder(1,sr,128),parts=[];
for(let at=0;at<sr*3;at+=1152){const n=Math.min(1152,sr*3-at),samples=new Int16Array(n);for(let i=0;i<n;i++)samples[i]=Math.round(12000*Math.sin(2*Math.PI*440*(at+i)/sr));const b=encoder.encodeBuffer(samples);if(b.length)parts.push(Buffer.from(b));}
parts.push(Buffer.from(encoder.flush()));const mp3=Buffer.concat(parts);assert.ok(mp3.length>47000&&mp3.length<51000);assert.equal(mp3[0],255);assert.equal(mp3[1]&0xe0,0xe0);
console.log('PASS bundled MP3 encoder produces actual MPEG frames at expected CBR duration/size');
