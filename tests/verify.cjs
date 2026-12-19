const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..', 'extension');
const vendor = fs.readFileSync(path.join(root, 'vendor/soundtouch.js'), 'utf8');
const source = fs.readFileSync(path.join(root,'player.js'),'utf8');
const timing = fs.readFileSync(path.join(root, 'playback-timing.js'), 'utf8');

function harness(live = false, storageDisabled = false, enabled = true, audioMode='memory', withEngine=false, liveRoom=false, layout={chat:true,columns:false}) {
  let now = 100000, pulls = 0, originalPackets = 0, mounted = false;
  const listeners = {}, intervals = [], layouts=[];
  const elements = new Map();
  const element = () => ({
    classList:{toggle(){}}, value: '1', disabled: false, textContent: '', isConnected: false,
    style:{},offsetWidth:224,getBoundingClientRect:()=>({left:370,width:48,top:650}),
    blur(){if(document.activeElement===this)document.activeElement=null;},
    contains(target){return target===this;},
    removeEventListener(k,cb){if(this[k]===cb)delete this[k];},
    attrs:{},hasAttribute(k){return k in this.attrs;},setAttribute(k,v){this.attrs[k]=v;},getAttribute(k){return this.attrs[k]??null;},removeAttribute(k){delete this.attrs[k];}, addEventListener(k, cb) { this[k] = cb; },
    querySelector(k) { if (!elements.has(k)) elements.set(k, element()); return elements.get(k); },
    remove() { this.isConnected = false; }
  });
  const bar = element();
  const rootClasses = new Set();
  const mediaHandlers=new Map(),controllerEvents=new Map();
  const mediaSession={playbackState:'none',setActionHandler(action,handler){if(handler)mediaHandlers.set(action,handler);else mediaHandlers.delete(action);}};
  const c = {
    mainStreamBaseTime: now, currentTime: 0, playState: 'play',
    connectAudioMgr: {}, playbackMgr: {},
    EVENTS:{PLAY_STATE_CHANGED:'playStateChanged'},
    addListener(event,handler){controllerEvents.set(event,handler);},
    removeListener(event,handler){if(controllerEvents.get(event)===handler)controllerEvents.delete(event);},
    updateTimeDisplay(time) {
      if (time !== undefined) this.mainStreamBaseTime = now - time * 1000;
      this.currentTime = (now - this.mainStreamBaseTime) / 1000;
    },
    pause(paused) {
      if (paused) this.updateTimeDisplay();
      this.playState = paused ? 'pause' : 'play';
      if (!paused) this.updateTimeDisplay(this.currentTime);
      controllerEvents.get(this.EVENTS.PLAY_STATE_CHANGED)?.();
    }
  };
  const originalClock = c.updateTimeDisplay;
  const originalPull = () => { pulls++; };
  const p = { lastVolumeLevel:1,setVolume(value){this.lastVolumeLevel=value/100;}, audioContext: { sampleRate: 22050 }, audioMixer: {
    pull: originalPull, clear() {}, _worker: { onmessage() { originalPackets++; } }
  } };
  const factories=[];if(withEngine){p.audioScheduler={};p.isAudioPlayerInitialized=true;}
  const destination={},outputs=new Set([destination]);
  p.gainNode={connect:node=>outputs.add(node),disconnect:node=>outputs.delete(node)};
  p.audioContext.destination=destination;
  p.audioContext.createGain=()=>p.booster={gain:{value:1},connect(){},disconnect(){}};
  p.audioContext.createWaveShaper=()=>p.limiter={connect(){},disconnect(){}};
  p.nativeRoute=()=>outputs.size===1&&outputs.has(destination);
  const fakeFactory=name=>({create(){factories.push(name);return {status:{rate:1,wantedRate:1,state:'native'},setRate(value){this.status.rate=this.status.wantedRate=value;return Promise.resolve();},destroy(){}};}});
  const volumeView={playbackController:c,state:{lastVolumeLevel:100,iconState:'play'},onTogglePlayPause(){},setState(next){Object.assign(this.state,next);},volumeChangedSync(value){this.state.lastVolumeLevel=value;}};
  bar.__reactInternalInstance$fixture = { stateNode: volumeView };
  const toolbar = element(), icons=element(), gear=element();
  let moves=0;
  icons.querySelector=k=>k==='#vp-seek-settings-toggle'?gear:null;
  gear.after=group=>{gear.nextElementSibling=group;group.parentElement=icons;group.isConnected=true;moves++;};
  const presets=toolbar.querySelector('#vp-speed-presets');
  presets.hidden=true;
  const document = {
    readyState: 'loading', documentElement: { clientWidth:460,classList: {
      toggle(k, b) { b ? rootClasses.add(k) : rootClasses.delete(k); },
      add(k) { rootClasses.add(k); }, remove(k) { rootClasses.delete(k); }
    } },
    body: { append(el) { el.isConnected = true; mounted = true; } },
    querySelector(k) { if(k==='#playBarIcons'&&!live)return icons; if(k === '#playBar' && !live) return bar; if(liveRoom&&k.includes('#actionBar')) return toolbar; return null; },
    querySelectorAll() { return []; },
    createElement(tag) { return tag==='div'?element():toolbar; },
    addEventListener(k, cb) { listeners[k] = cb; }
    , removeEventListener(k,cb) { if(listeners[k]===cb)delete listeners[k]; }
    , dispatchEvent(e) { if(e.type==='vadana-plus-save-layout') layouts.push(JSON.parse(e.detail)); }
  };
  const context = { window: {innerHeight:700,navigator:{mediaSession},addEventListener(){},removeEventListener(){}}, document, Float32Array, Date: { now: () => now },
    localStorage: { getItem() { if (storageDisabled) throw Error('blocked'); return null; }, setItem() { if (storageDisabled) throw Error('blocked'); } },
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval(cb) { intervals.push(cb); return 1; }, clearInterval() {},setTimeout(){return 1;},clearTimeout(){},
    requestAnimationFrame(cb) { cb(); }, CustomEvent: class {constructor(type,options){this.type=type;this.detail=options?.detail;}}, console
  };
  vm.createContext(context); vm.runInContext(vendor, context); vm.runInContext(timing, context);
  vm.runInContext(fs.readFileSync(path.join(root,'control-ui.js'),'utf8'),context);
  vm.runInContext(fs.readFileSync(path.join(root,'volume.js'),'utf8'),context);vm.runInContext(source, context);
  context.window.VadanaFastAudio=fakeFactory('memory');context.window.VadanaStreamingAudio=fakeFactory('streaming');context.window.VadanaOpusAudio=fakeFactory('opus');
  let shortcutActions;
  if(withEngine){
    context.window.VadanaContentCuts={create:()=>({destroy(){}})};
    context.window.VadanaSeekControls={create(options){shortcutActions=options.shortcutActions;return {sync(){},destroy(){}};}};
  }
  listeners['vadana-plus-layout']({detail:JSON.stringify(layout)});
  listeners['vadana-plus-audio-mode']({detail:audioMode});
  listeners['vadana-plus-enabled']({detail:enabled});
  function C() {}
  C.PLAY_MODE_ONDEMAND = 'ondemand'; C.getNewInstance = () => ({ player: p });
  const req = function () {};
  req.c = { fixture: { exports: { default: C } } };
  context.window.webpackJsonp = function (_, modules) { modules.fixture({}, {}, req); };
  context.window.webpackJsonp([], { fixture() {} });
  listeners.DOMContentLoaded?.();
  function rate(value) {const input=toolbar.querySelector('[data-speed]');document.activeElement=input;input.value=String(value);input.change();}
  return { c, p, layouts, factories, rate,mediaHandlers,mediaSession,get playIcon(){return volumeView.state.iconState;},
    shortcut:(action,step=action.startsWith('speed')?0.2:5)=>shortcutActions[action](step),get volumeIcon(){return volumeView.state.lastVolumeLevel;},input:toolbar.querySelector('[data-speed]'),reset:()=>toolbar.querySelector('[data-speed-reset]').click(), step:direction=>toolbar.querySelector(direction>0?'[data-speed-up]':'[data-speed-down]').click(),pulse:()=>intervals[0](), tick: delta => { now += delta; c.updateTimeDisplay(); },
    presets,toolbar,gear,get moves(){return moves;},preset:value=>toolbar.querySelector(`[data-speed-preset="${value}"]`),
    outside:()=>listeners.pointerdown?.({target:bar}),
    advance: delta => { now += delta; },
    diagnostics: () => context.window.VadanaPlus.diagnostics,
    get pulls() { return pulls; }, get packets() { return originalPackets; },
    get mounted() { return mounted; }, get connected(){return toolbar.isConnected;}, originalClock, originalPull,
    destroy: () => context.window.VadanaPlus.destroy(),
    SoundTouch: context.window.VadanaSoundTouch.SoundTouch };
}

// Audio timing/queue/seek regressions live in fast-audio.cjs. These checks
// exercise the bundled DSP independently; they do not certify a real recording.
for (const rate of [1, 1.2, 1.5, 2, 3]) {
  const context = { window: {}, Float32Array };
  vm.createContext(context); vm.runInContext(vendor, context);
  const sr = 22050, output = [], st = new context.window.VadanaSoundTouch.SoundTouch();
  st.stretch.setParameters(sr, 0, 0, 8); st.tempo = rate;
  for (let pos = 0; pos < 12 * sr; pos += 4096) {
    const n = Math.min(4096, 12 * sr - pos), stereo = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) stereo[2*i] = stereo[2*i+1] = .5 * Math.sin(2*Math.PI*440*(pos+i)/sr);
    st.inputBuffer.putSamples(stereo, 0, n); st.process();
    const frames = st.outputBuffer.frameCount, data = new Float32Array(frames * 2);
    st.outputBuffer.receiveSamples(data, frames);
    for (let i = 0; i < frames; i++) output.push(data[2*i]);
  }
  let crossings = 0;
  for (let i = sr/2|0; i < output.length-1; i++) if (output[i] <= 0 && output[i+1] > 0) crossings++;
  const hz = crossings / ((output.length-(sr/2|0))/sr);
  assert.ok(Math.abs(hz-440)<8);
  assert.ok(Math.abs(output.length/sr-12/rate)<.3);
  console.log(`PASS isolated DSP ${rate}x: duration and pitch ${hz.toFixed(2)}Hz`);
}
assert.equal(harness(true).mounted, false, 'live meeting untouched');
const liveUi=harness(true,false,true,'memory',false,true);
assert.equal(liveUi.mounted,true,'live meeting mounts style toolbar without playback controller');
assert.equal(liveUi.connected,true,'live toolbar stays connected');
assert.doesNotMatch(liveUi.toolbar.innerHTML,/data-speed-preset/);
assert.equal(liveUi.mediaHandlers.size,0,'online rooms do not claim hardware play and pause');
liveUi.destroy();
assert.equal(liveUi.connected,false,'live toolbar can be removed without a page reload');
assert.deepEqual(harness(false,false,true,'memory',true).factories,['memory'],'default complete-memory engine');
assert.deepEqual(harness(false,false,true,'streaming',true).factories,['streaming'],'saved mode selects the actual streaming engine');
assert.deepEqual(harness(false,false,true,'opus',true).factories,['opus'],'saved mode selects the low-memory Opus engine');
for(const mode of ['memory','streaming','opus']){
  const h=harness(false,false,true,mode,true);
  const options=[.5,1,1.5,2];
  assert.doesNotMatch(h.toolbar.innerHTML,/data-speed-preset/);
  const control=h.gear.nextElementSibling;
  assert.equal(control.id,'vp-speed-control');
  h.pulse(); assert.equal(h.moves,1,'no remount on each player tick');
  h.gear.nextElementSibling=null; h.pulse();
  assert.equal(h.gear.nextElementSibling,control,'reinsert same controls after native render');
  assert.deepEqual([...control.innerHTML.matchAll(/data-speed-preset="([^"]+)"/g)].map(m=>Number(m[1])),options);
  assert.equal(h.presets.hidden,true);
  for(const value of options){
    h.input.click();
    assert.equal(h.presets.hidden,false);
    assert.equal(h.input.getAttribute('aria-expanded'),'true');
    assert.equal(h.presets.style.bottom,'59px','open above playback controls');
    assert.equal(h.presets.style.left,'228px','keep choices inside a narrow viewport');
    h.preset(value).click();
    assert.equal(h.diagnostics().audio.rate,value);
    assert.equal(h.input.value,String(value));
    assert.equal(h.presets.hidden,true);
    assert.equal(h.input.getAttribute('aria-expanded'),'false');
    for(const n of options)assert.equal(h.preset(n).getAttribute('aria-pressed'),String(value===n));
  }
  h.input.click();h.outside();assert.equal(h.presets.hidden,true);
  h.input.click();h.input.value='3.';h.input.keydown({key:'Escape'});
  assert.equal(h.presets.hidden,true);assert.equal(h.input.value,'2');
  h.rate('2.5');assert.ok(options.every(v=>h.preset(v).getAttribute('aria-pressed')==='false'));
  h.input.click();h.input.value='۲٫۸';h.input.keydown({key:'Enter',preventDefault(){}});
  assert.equal(h.presets.hidden,true);assert.equal(h.diagnostics().audio.rate,2.8);
  h.input.click();h.destroy();assert.equal(h.presets.hidden,true);assert.equal(control.isConnected,false);
}
console.log('PASS speed presets, selected states, custom values, narrow viewport and dismissal in all audio modes');
const speed=harness(false,false,true,'memory',true);speed.rate('۲٫۵');assert.equal(speed.diagnostics().audio.rate,2.5);speed.step(1);assert.equal(speed.diagnostics().audio.rate,2.6);speed.step(-1);assert.equal(speed.diagnostics().audio.rate,2.5);speed.rate('2.55');assert.equal(speed.diagnostics().audio.rate,2.5);assert.equal(speed.input.getAttribute('aria-invalid'),'true');speed.rate('5');speed.step(1);assert.equal(speed.diagnostics().audio.rate,5);speed.rate('1');speed.step(-1);assert.equal(speed.diagnostics().audio.rate,.9);speed.rate('۰٫۵');assert.equal(speed.diagnostics().audio.rate,.5);speed.rate('.1');speed.step(-1);assert.equal(speed.diagnostics().audio.rate,.1);speed.rate('0');assert.equal(speed.diagnostics().audio.rate,.1);speed.input.value='2.';speed.pulse();assert.equal(speed.input.value,'2.','polling must not overwrite focused typing');speed.rate('٢,٥');assert.equal(speed.diagnostics().audio.rate,2.5);console.log('PASS decimal speed typing, Persian/Arabic digits, exact tenth buttons, bounds, invalid input and focused editing');
speed.rate('5');speed.reset();assert.equal(speed.diagnostics().audio.rate,1);assert.equal(speed.input.value,'1');assert.notEqual(speed.input.getAttribute('aria-invalid'),'true');console.log('PASS multiplication button resets playback and edited input to 1x');
speed.shortcut('speedUp',.2);assert.equal(speed.diagnostics().audio.rate,1.2);speed.shortcut('speedDown',.2);assert.equal(speed.diagnostics().audio.rate,1);
speed.shortcut('speedUp',.3);assert.equal(speed.diagnostics().audio.rate,1.3);speed.shortcut('speedDown',.3);assert.equal(speed.diagnostics().audio.rate,1);
speed.shortcut('volumeDown',12);assert.equal(speed.diagnostics().volume,88);speed.shortcut('volumeUp',12);
speed.shortcut('volumeDown');assert.equal(speed.p.lastVolumeLevel,.95);assert.equal(speed.volumeIcon,95);
speed.shortcut('volumeUp');speed.shortcut('volumeUp');assert.equal(speed.p.lastVolumeLevel,1);assert.equal(speed.volumeIcon,100);
assert.equal(speed.diagnostics().volume,105);assert.equal(speed.p.nativeRoute(),false);
for(let i=0;i<30;i++)speed.shortcut('volumeUp');
assert.equal(speed.diagnostics().volume,200);
assert.equal(speed.p.lastVolumeLevel,1,'never pass >100% to the site HTML players');
assert.equal(speed.p.limiter.curve[2304],.25,'quiet input of 0.125 reaches 0.25');
assert.ok(speed.p.limiter.curve[4096]<=1,'loud peaks stay within full scale');
for(let i=0;i<45;i++)speed.shortcut('volumeDown');
assert.equal(speed.diagnostics().volume,0);assert.equal(speed.p.booster.gain.value,0);
assert.equal(speed.volumeIcon,0);assert.equal(speed.p.lastVolumeLevel,0);
speed.shortcut('volumeUp');assert.equal(speed.p.lastVolumeLevel,.05);
assert.equal(speed.p.booster.gain.value,1);assert.equal(speed.p.limiter.curve,null);
speed.destroy();assert.ok(speed.p.nativeRoute(),'disabling restores the original output without a second path');
console.log('PASS 0–200% volume, quiet signal gain, peak limiting, mute, unmute and native graph restoration');
console.log('PASS keyboard speed and volume dispatch through playback controls with percent meter updates');
const noLayout=harness(false,false,true,'memory',false,false,null);
assert.ok(noLayout.connected,'missing layout must not prevent the player from mounting');
assert.equal(noLayout.toolbar.querySelector('[data-action=chat]').getAttribute('aria-pressed'),'true');
noLayout.destroy();
const restored=harness(false,false,true,'memory',false,false,{
  chat:false,columns:false,membersRatio:.45,attendeesRatio:.55,sideRatio:2,columnsRatio:'0.3',rate:5
});
restored.toolbar.click({target:{closest:()=>({dataset:{action:'columns'}})}});
assert.deepEqual(restored.layouts.at(-1),{chat:false,columns:true,membersRatio:.45,attendeesRatio:.55});
restored.destroy();
console.log('PASS standalone player startup, missing layout and filtered split ratios');
const recording=harness(false);
assert.match(recording.toolbar.innerHTML,/data-action="columns"/);
const layoutClick = action => recording.toolbar.click({target:{closest:()=>({dataset:{action}})}});
const pressed = action => recording.toolbar.querySelector('[data-action='+action+']').getAttribute('aria-pressed');
assert.equal(pressed('chat'),'true','first visit starts in full-height mode');
layoutClick('columns');
assert.deepEqual(recording.layouts.at(-1),{chat:true,columns:true});
const reopened=harness(false,false,true,'memory',false,false,recording.layouts.at(-1));
assert.equal(reopened.toolbar.querySelector('[data-action=columns]').getAttribute('aria-pressed'),'true');
reopened.destroy();
assert.equal(pressed('columns'),'true');
assert.equal(pressed('chat'),'false');
layoutClick('chat');
assert.equal(pressed('columns'),'false');
assert.equal(pressed('chat'),'true');
layoutClick('chat');
layoutClick('columns');
layoutClick('columns');
assert.equal(pressed('chat'),'false','restore stacked layout');
assert.deepEqual(recording.layouts.at(-1),{chat:false,columns:false});
const stacked=harness(false,false,true,'memory',false,false,recording.layouts.at(-1));
assert.equal(stacked.toolbar.querySelector('[data-action=chat]').getAttribute('aria-pressed'),'false');
stacked.destroy();
const count=recording.layouts.length;
layoutClick('dark');
assert.equal(recording.layouts.length,count,'unrelated controls never overwrite newer chat preferences');
assert.equal(recording.playIcon,'pause');
assert.equal(recording.mediaSession.playbackState,'playing');
recording.mediaHandlers.get('pause')();
assert.equal(recording.c.playState,'pause');assert.equal(recording.playIcon,'play');assert.equal(recording.mediaSession.playbackState,'paused');
recording.mediaHandlers.get('play')();
assert.equal(recording.c.playState,'play');assert.equal(recording.playIcon,'pause');assert.equal(recording.mediaSession.playbackState,'playing');
recording.c.pause(true);
assert.equal(recording.playIcon,'play');assert.equal(recording.mediaSession.playbackState,'paused');
recording.destroy();assert.equal(recording.mediaHandlers.size,0);assert.equal(recording.mediaSession.playbackState,'none');
console.log('PASS browser media actions, native play/pause icon updates and Media Session cleanup');
const disabled=harness(false,false,false);
assert.equal(disabled.mounted,false,'disabled extension leaves recording UI untouched');
assert.equal(disabled.c.updateTimeDisplay,disabled.originalClock,'disabled extension keeps native clock');
assert.equal(disabled.p.audioMixer.pull,disabled.originalPull,'disabled extension keeps native audio');
assert.equal(harness(false, true).mounted, true, 'toolbar can mount with disabled storage');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['storage']);
assert.equal(manifest.action.default_popup, 'popup.html');
for (const script of manifest.content_scripts) for (const file of [...(script.js||[]), ...(script.css||[])]) assert.ok(fs.existsSync(path.join(root, file)));
console.log('PASS live-meeting guard, disabled storage, manifest and packaged assets');
