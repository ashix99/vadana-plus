/* Vadana Class Plus. All processing stays in the current recording page. */
(() => {
  'use strict';
  if (window.__vadanaPlusLoaded) return;
  window.__vadanaPlusLoaded = true;
  const rates=window.VadanaPlaybackTiming.rates;
  const key = 'vadana-plus-v1';
  let settings = { rate: 1, dark: true, chat: true, hideVideo: true };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    for (const k of ['dark', 'chat', 'hideVideo']) if (typeof saved?.[k] === 'boolean') settings[k] = saved[k];
    if (rates.valid(saved?.rate)) settings.rate = saved.rate;
    if (Number.isFinite(saved?.sideRatio) && saved.sideRatio > 0 && saved.sideRatio < 1) settings.sideRatio = saved.sideRatio;
    if (saved?.palettes && typeof saved.palettes === 'object') settings.palettes = saved.palettes;
  } catch { /* Storage can be disabled. */ }
  let requireModule, controller, controllerView, speakerControl, audio, toolbar;
  let stopped = false, observer, pending = false, activeRate = 1;
  let initialLive=false;try{initialLive=/^\/VDNS[\w-]*\//i.test(window.top.location.pathname||'');}catch{}
  let extensionEnabled = false, audioMode='memory', liveMode=initialLive;
  let mapCollector, mapBar, mapOverlay, mapCursor, mapHelp, mapButton, mapSignature, mapSegments = [];
  let originalBarTitle;
  let chatSearch, recordingChat, recordingUI, seekControls, cuts, downloads, rawMapSegments = [];
  let appearance;
  const mapLabels = {
    audio: 'فقط صدا / میکروفن فعال', video: 'فقط تصویرِ تخته، اسلاید یا اشتراک صفحه',
    both: 'صدا و تصویر با هم', none: 'بدون صدا و تصویر', unknown: 'دادهٔ ناکامل؛ وضعیت نامشخص'
  };
  const mapKey = 'قرمز: فقط صدا؛ سیاه: فقط تصویر؛ بنفش: هر دو؛ خاکستری: هیچ‌کدام؛ هاشور: دادهٔ ناکامل';
  const wrapped = new WeakSet();

  // The legacy Adobe client has no public recording-speed API. Capture its own
  // webpack loader when a lazy module runs, without fixed vendor module IDs.
  function wrapJsonp(original) {
    if (typeof original !== 'function' || wrapped.has(original)) return original;
    function jsonp(chunks, modules, ...rest) {
      if (modules) for (const id of Object.keys(modules)) {
        const factory = modules[id];
        if (typeof factory !== 'function') continue;
        modules[id] = function (module, exports, req) {
          requireModule ||= req;
          return Reflect.apply(factory, this, arguments);
        };
      }
      return Reflect.apply(original, this, [chunks, modules, ...rest]);
    }
    wrapped.add(jsonp);
    return jsonp;
  }
  let jsonpOriginal = window.webpackJsonp;
  let jsonpValue = wrapJsonp(jsonpOriginal);
  if(!initialLive)Object.defineProperty(window, 'webpackJsonp', {
    configurable: true,
    get: () => jsonpValue,
    set: value => { jsonpOriginal = value; jsonpValue = wrapJsonp(value); }
  });

  function save() {
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* optional */ }
    document.dispatchEvent(new CustomEvent('vadana-plus-theme-changed'));
  }
  function findController() {
    const el = document.querySelector('#playBar');
    if (!el) return;
    const prop = Object.keys(el).find(k => /^__react(InternalInstance|Fiber)\$/.test(k));
    let fiber = el[prop];
    for (let n = 0; fiber && n < 50; n++, fiber = fiber.return) {
      const c = fiber.stateNode?.playbackController || fiber.memoizedProps?.controller;
      if (c && typeof c.updateTimeDisplay === 'function' && c.connectAudioMgr && c.playbackMgr) { controllerView=fiber.stateNode; return c; }
    }
  }
  function findAudio() {
    if (!requireModule?.c) return;
    for (const module of Object.values(requireModule.c)) {
      const C = module.exports?.default || module.exports;
      if (C?.PLAY_MODE_ONDEMAND === 'ondemand' && typeof C.getNewInstance === 'function') {
        const p = C.getNewInstance(C.PLAY_MODE_ONDEMAND).player;
        if (p?.audioMixer?._worker && p.audioContext) return p;
      }
    }
  }
  let audioEngine,screenVideo;
  let mediaSession, previousMediaState;
  const wantsPlay=()=>audioEngine?.status.wantsPlay??controller?.playState==='play';
  function syncPlayButton(playing=wantsPlay()){
    const view=getPlaybackView(),icon=playing?'pause':'play';
    if(view&&typeof view.setState==='function'){
      if(view.isCompleted&&controller.currentTime<controller.getRecordingStopTime()-.05){
        view.isCompleted=false;
        view.setState({iconState:icon});
      }else if(!view.isCompleted&&['play','pause'].includes(view.state?.iconState)&&view.state.iconState!==icon){
        view.setState({iconState:icon});
      }
    }
    if(mediaSession)mediaSession.playbackState=playing?'playing':'paused';
  }
  function onNativePlaybackChange(){syncPlayButton();}
  function mediaPlayback(playing){
    if(stopped||!controller)return;
    const view=getPlaybackView();
    if(playing&&view?.isCompleted&&typeof view.replay==='function')view.replay();
    else if(playing!==wantsPlay())controller.pause(!playing);
    syncPlayButton();
  }
  function mountMediaSession(){
    if(mediaSession||(!controller.playClicked&&controller.playState!=='play'))return;
    const session=window.navigator?.mediaSession;
    if(!session)return;
    const registered=[];
    try{
      for(const action of ['play','pause']){
        session.setActionHandler(action,()=>mediaPlayback(action==='play'));
        registered.push(action);
      }
    }catch{
      for(const action of registered)session.setActionHandler(action,null);
      return;
    }
    previousMediaState=session.playbackState;mediaSession=session;
    if(controller.EVENTS?.PLAY_STATE_CHANGED)controller.addListener?.(controller.EVENTS.PLAY_STATE_CHANGED,onNativePlaybackChange);
    syncPlayButton();
  }
  function destroyMediaSession(){
    if(!mediaSession)return;
    if(controller.EVENTS?.PLAY_STATE_CHANGED)controller.removeListener?.(controller.EVENTS.PLAY_STATE_CHANGED,onNativePlaybackChange);
    for(const action of ['play','pause'])mediaSession.setActionHandler(action,null);
    mediaSession.playbackState=previousMediaState;
    mediaSession=undefined;
  }
  function engineChanged() {
    if (!audioEngine) return;
    activeRate = audioEngine.status.rate;
    if (audioEngine.status.state === 'error') { settings.rate = 1; save(); }
    updateControls();
  }
  function setRate(rate) {
    if (!rates.valid(rate) || !audioEngine || !controller) return;
    if(audioEngine.status.wantedRate===rate)return;
    settings.rate = rate;
    save();
    audioEngine.setRate(rate).catch(error => updateControls(error.message));
    updateControls();
  }
  function stepRate(direction,input=toolbar?.querySelector('[data-speed]'),current=audioEngine?.status.wantedRate??activeRate){
    if(!input||!audioEngine)return;
    const value=Math.max(rates.min,Math.min(rates.max,(Math.round(current*10)+direction)/10));
    input.removeAttribute('aria-invalid');input.value=String(value);setRate(value);
  }
  function getPlaybackView(){
    const element=document.querySelector('#playPause, #replay');
    if(controllerView?.onTogglePlayPause&&(!element||controllerView.playBar?.contains(element)))return controllerView;
    const key=element&&Object.keys(element).find(name=>/^__react(InternalInstance|Fiber)\$/.test(name));
    let fiber=key?element[key]:undefined;
    for(let i=0;fiber&&i<50;i++,fiber=fiber.return){
      if(typeof fiber.stateNode?.onTogglePlayPause==='function')return controllerView=fiber.stateNode;
    }
    return controllerView;
  }
  function adjustVolume(direction){
    // The mounted native speaker control updates both recording media and the
    // site's volume indicator, including when its slider is closed.
    const view=getPlaybackView();
    const model=view?.recordingSpeakerComponentModel;
    if(model&&speakerControl?.props?.model!==model){
      const owner=view._reactInternalFiber??view._reactInternals;
      const fibers=owner?.child?[owner.child]:[];
      while(fibers.length){
        const fiber=fibers.pop(),component=fiber.stateNode;
        if(component?.props?.model===model&&typeof component.getVolumeLevel==='function'){speakerControl=component;break;}
        if(fiber.sibling)fibers.push(fiber.sibling);
        if(fiber.child)fibers.push(fiber.child);
      }
    }
    const speaker=model&&speakerControl?.props?.model===model?speakerControl:null;
    const previous=speaker?.soundManager?.getVolumeLevel?.()??(Number.isFinite(audio?.lastVolumeLevel)?audio.lastVolumeLevel*100:view?.state?.lastVolumeLevel??100);
    const volume=Math.max(0,Math.min(100,Math.round(previous)+5*direction));
    if(volume===previous)return;
    speaker?.getVolumeLevel(volume);
    if(audio?.lastVolumeLevel!==volume/100)audio?.setVolume?.(volume);
    view?.volumeChangedSync?.(volume);
  }
  function statusText() {
    const s = audioEngine?.status;
    if (!s) return 'در انتظار موتور صدا…';
    if (s.error) return s.error + '؛ پخش مکث شد';
    if (s.state === 'preparing') return ({download:'دریافت صوت',decode:'رمزگشایی صوت',assemble:'ساخت فایل صوتی',metadata:'آماده‌کردن پخش'}[s.stage]||'آماده‌سازی صوت')+': '+Math.round((s.progress||0)*100)+'٪';
    if (s.state === 'buffering') return 'در حال تکمیل بافر صوت…';
    if (s.state === 'seeking') return 'در حال تنظیم زمان صوت…';
    if (s.state === 'reconnecting') return 'اتصال دوباره؛ زمان پخش حفظ شده است';
    if (s.visualWaiting) return 'در حال همگام‌سازی تصویر…';
    if (s.mediaWaiting) return 'در انتظار رسانه در زمان انتخاب‌شده…';
    return s.rate !== 1 ? (audioMode==='streaming'?'پخش تکه‌ای؛ حافظه کمتر':audioMode==='opus'?'پخش کم‌حافظه؛ آماده‌سازی سریع':'پخش از فایل کامل؛ حفظ زیر و بمی') : 'پخش عادی';
  }
  function updateControls(message) {
    if (!toolbar) return;
    const speedInput=toolbar.querySelector('[data-speed]'),chosen=audioEngine?.status.wantedRate||activeRate;
    if(!speedInput){
      for(const [action,value]of [['dark',settings.dark],['chat',settings.chat],['video',settings.hideVideo]])toolbar.querySelector('[data-action='+action+']')?.setAttribute('aria-pressed',String(value));
      const status=toolbar.querySelector('[role=status]');if(status)status.textContent=message||'ظاهر کلاس آنلاین؛ بدون تغییر صدا';return;
    }
    if(document.activeElement!==speedInput&&speedInput.getAttribute('aria-invalid')!=='true')speedInput.value=String(chosen);
    speedInput.disabled=!audioEngine;speedInput.setAttribute('aria-valuenow',String(chosen));
    toolbar.querySelector('[data-speed-down]').disabled=!audioEngine||chosen<=rates.min;
    toolbar.querySelector('[data-speed-up]').disabled=!audioEngine||chosen>=rates.max;
    toolbar.querySelector('[data-speed-reset]').disabled=!audioEngine;
    toolbar.querySelector('[data-action=dark]').setAttribute('aria-pressed', String(settings.dark));
    toolbar.querySelector('[data-action=chat]').setAttribute('aria-pressed', String(settings.chat));
    toolbar.querySelector('[data-action=video]').setAttribute('aria-pressed', String(settings.hideVideo));
    const cutButton = toolbar.querySelector('[data-action=skip-empty]');
    if (cutButton) cutButton.disabled = !cuts;
    const status = toolbar.querySelector('[role=status]');
    status.classList.toggle('vp-audio-preparing',audioEngine?.status.state==='preparing');
    const text = message || statusText();
    if (status.textContent !== text) status.textContent = text;
  }
  function applyLayout() {
    const root = document.documentElement;
    root.classList.toggle('vp-live', liveMode);
    root.classList.toggle('vp-dark', settings.dark);
    root.classList.toggle('vp-chat-expanded', settings.chat);
    root.classList.toggle('vp-hide-video', settings.hideVideo);
    for (const pod of document.querySelectorAll('[id^=connectPod]')) {
      const label = pod.querySelector('h2')?.getAttribute('aria-label')?.toLowerCase();
      let type = pod.querySelector('#chatPod') ? 'chat' : pod.querySelector('[class*=videoLayout]') || /^(video|ویدئو|ویدیو)$/.test(label || '') ? 'video' : pod.querySelector('[class*=shareContent]') || /^(share|اشتراک.*)$/.test(label || '') ? 'share' : '';
      if (pod.dataset.vpPod !== type) pod.dataset.vpPod = type;
    }
    updateControls();
    chatSearch?.sync();
    appearance?.sync();
  }
  function jumpChat(end) {
    const el = document.querySelector('#chatContentArea');
    if (!el) return;
    el.scrollTo({ top: end ? el.scrollHeight : 0, behavior: 'smooth' });
  }
  function mapHover(event) {
    if (!mapBar || !mapSegments.length) return;
    const r = mapBar.getBoundingClientRect(), ratio = Math.max(0, Math.min(1, (event.clientX - r.left) / r.width));
    const segment = mapSegments.find(s => ratio >= s.left && ratio <= s.right);
    mapBar.title = segment ? mapLabels[segment.kind] + '\n' + mapKey : mapKey;
  }
  function mountMap(bar) {
    mapBar?.removeEventListener('pointermove', mapHover);
    mapBar?.classList.remove('vp-map-enabled');
    if (mapBar) { if (originalBarTitle === null) mapBar.removeAttribute('title'); else mapBar.setAttribute('title', originalBarTitle); }
    mapOverlay?.remove(); mapCursor?.remove();
    mapBar = bar;
    originalBarTitle = bar.getAttribute('title');
    bar.classList.add('vp-map-enabled');
    bar.title = mapKey;
    bar.addEventListener('pointermove', mapHover);
    mapOverlay = document.createElement('div');
    mapOverlay.className = 'vp-recording-map';
    mapOverlay.setAttribute('role', 'img');
    mapOverlay.setAttribute('aria-label', 'نقشهٔ محتوای ضبط. ' + mapKey);
    mapCursor = document.createElement('span');
    mapCursor.className = 'vp-map-cursor';
    mapCursor.setAttribute('aria-hidden', 'true');
    bar.append(mapOverlay, mapCursor);
    if (!mapButton?.isConnected) {
      mapHelp?.remove();
      mapButton = document.createElement('button');
      mapButton.type = 'button'; mapButton.textContent = 'رنگ‌ها';
      mapButton.setAttribute('aria-expanded', 'false');
      mapButton.setAttribute('aria-controls', 'vp-map-help');
      mapButton.title = 'راهنمای رنگ‌های نوار پیشرفت';
      mapButton.addEventListener('click', () => {
        mapHelp.hidden = !mapHelp.hidden;
        mapButton.setAttribute('aria-expanded', String(!mapHelp.hidden));
      });
      toolbar.insertBefore(mapButton, toolbar.querySelector('small'));
      mapHelp = document.createElement('aside');
      mapHelp.id = 'vp-map-help'; mapHelp.dir = 'rtl'; mapHelp.hidden = true;
      mapHelp.setAttribute('aria-label', 'راهنمای رنگ‌های نوار ضبط');
      mapHelp.innerHTML = `<strong>نقشهٔ محتوای ضبط</strong>${Object.entries(mapLabels).map(([kind, text]) => `<div><i class="vp-map-swatch vp-map-${kind}"></i><span>${text}</span></div>`).join('')}<p>ملاک صدا، رویداد ترک صوتی و میکروفن است؛ سکوت واقعی گفتار تحلیل نمی‌شود. دوربین جزو تصویر این نقشه نیست.</p>`;
      document.body.append(mapHelp);
    }
    mapSignature = undefined;
  }
  function updateMap() {
    const api = window.VadanaTimeline;
    if (!api || !controller || !toolbar) return;
    const bar = document.querySelector('#playBar [class^="progressBar--"]');
    if (!bar) return;
    if (bar !== mapBar || !mapOverlay?.isConnected) mountMap(bar);
    mapCollector ||= api.createCollector();
    const input = mapCollector(controller);
    const signature = [input.start, input.end, input.ready, input.broken, input.index.length,
      controller.playbackEditedStartTime, controller.playbackEditedEndTime, cuts?.status.mode,
      ...Object.entries(input.pods).map(([id, p]) => `${id}:${p.events.length}:${p.complete}`)].join('|');
    if (signature !== mapSignature) {
      let segments, raw = [];
      try {
        raw = api.build(input);
        const edit = controller.editMgr;
        segments = api.project(raw, input.start, input.end, typeof edit?.virtualCurrentTime === 'function' ? t => edit.virtualCurrentTime(t) : t => t);
      } catch { segments = []; raw = []; }
      if (!segments.length) { segments = [{ left: 0, right: 1, kind: 'unknown' }]; raw = []; }
      rawMapSegments = raw;
      cuts?.update();
      if (cuts?.active) segments = cuts.project();
      mapSegments = segments;
      mapOverlay.replaceChildren();
      for (const segment of segments) {
        const span = document.createElement('span');
        span.className = `vp-map-segment vp-map-${segment.kind}`;
        span.style.left = `${segment.left * 100}%`;
        span.style.width = `${(segment.right - segment.left) * 100}%`;
        mapOverlay.append(span);
      }
      mapOverlay.dataset.complete = String(segments.every(s => s.kind !== 'unknown'));
      mapSignature = signature;
    }
    let ratio;
    try {
      const start = controller.playbackEditedStartTime, end = controller.playbackEditedEndTime;
      ratio = (controller.currentEditedTime() - start) / (end - start);
    } catch { ratio = controller.currentTime / input.end; }
    if (cuts?.active) ratio = cuts.ratio();
    if (Number.isFinite(ratio)) mapCursor.style.left = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
  }
  function closeMapHelp(event) {
    if (event.key === 'Escape' && mapHelp && !mapHelp.hidden) {
      mapHelp.hidden = true; mapButton.setAttribute('aria-expanded', 'false'); mapButton.focus();
    }
  }
  function mount() {
    if (toolbar?.isConnected) return;
    toolbar = document.createElement('nav');
    toolbar.id = 'vadana-plus';
    toolbar.dir = 'rtl';
    toolbar.setAttribute('aria-label', 'ابزارهای وادانا پلاس');
    toolbar.innerHTML = `<strong>وادانا<span>پلاس</span></strong>${liveMode?'<em class="vp-live-badge">کلاس آنلاین</em>':`
      <div class="vp-speed-control" role="group" aria-label="سرعت پخش">
        <span>سرعت</span><button type="button" data-speed-down aria-label="کاهش سرعت به اندازهٔ ۰٫۱" disabled>−</button>
        <span class="vp-speed-entry"><input data-speed type="text" inputmode="decimal" role="spinbutton" aria-label="سرعت پخش" aria-valuemin="${rates.min}" aria-valuemax="${rates.max}" aria-valuenow="1" value="1" title="سرعت ۰٫۱ تا ۵؛ با گام ۰٫۱. عدد را تایپ کنید و Enter بزنید." disabled><button type="button" data-speed-reset aria-label="بازگشت سرعت به ۱×" title="بازگشت سرعت به ۱×" disabled>×</button></span><button type="button" data-speed-up aria-label="افزایش سرعت به اندازهٔ ۰٫۱" disabled>+</button>
      </div>
      <button type="button" data-action="skip-empty" aria-pressed="false" disabled>حذف بخش های خالی</button>`}
      <button type="button" data-action="dark" title="روشن یا خاموش کردن تم تاریک">☾ تاریک</button>
      <button type="button" data-action="chat" title="باز و بسته کردن چت تمام‌ارتفاع">↕ چت</button>
      ${liveMode?'':`<button type="button" data-action="start" title="اولین پیام چت">↑ اول</button>
      <button type="button" data-action="end" title="آخرین پیام چت">↓ آخر</button>`}
      <button type="button" data-action="video" title="پنهان کردن پنل دوربین VIDEO؛ محتوای SHARE باقی می‌ماند">بدون VIDEO</button>
      <a class="vp-author" href="https://t.me/Ashix99" target="_blank" rel="noopener noreferrer" title="ساخته‌شده توسط @Ashix99؛ ارسال پیشنهاد در تلگرام" aria-label="ساخته‌شده توسط Ashix99؛ ارسال پیشنهاد در تلگرام"><span class="vp-author-copy"><span class="vp-author-prefix">ساخته‌شده توسط </span><bdi dir="ltr">@Ashix99</bdi><span class="vp-author-feedback"> — پیشنهاد یا بازخورد داری؟ در تلگرام پیام بده.</span></span></a>
      <small role="status" aria-live="polite"></small>`;
    const speedInput=toolbar.querySelector('[data-speed]');
    function parseSpeed(text){
      const normalized=text.trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[٫,]/g,'.');
      const plain=normalized.replace(/[x×]/ig,'');
      if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(plain))return null;
      const value=Number(plain);return rates.valid(value)?Math.round(value*10)/10:null;
    }
    function commitSpeed(){
      const value=parseSpeed(speedInput.value);
      if(value===null){speedInput.setAttribute('aria-invalid','true');updateControls('سرعت را بین ۰٫۱ تا ۵ و با گام ۰٫۱ وارد کنید.');return;}
      speedInput.removeAttribute('aria-invalid');speedInput.value=String(value);setRate(value);
    }
    function stepSpeed(direction){
      const current=parseSpeed(speedInput.value)??audioEngine?.status.wantedRate??activeRate;
      stepRate(direction,speedInput,current);
    }
    if(speedInput) speedInput.addEventListener('change',commitSpeed);
    if(speedInput) speedInput.addEventListener('keydown',event=>{
      if(event.key==='Enter'){event.preventDefault();commitSpeed();}
      if(event.key==='Escape'){speedInput.removeAttribute('aria-invalid');speedInput.value=String(audioEngine?.status.wantedRate||activeRate);updateControls();}
      if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();stepSpeed(event.key==='ArrowUp'?1:-1);}
    });
    toolbar.querySelector('[data-speed-down]')?.addEventListener('click',()=>stepSpeed(-1));
    toolbar.querySelector('[data-speed-up]')?.addEventListener('click',()=>stepSpeed(1));
    toolbar.querySelector('[data-speed-reset]')?.addEventListener('click',()=>{speedInput.removeAttribute('aria-invalid');speedInput.value='1';setRate(1);});
    toolbar.addEventListener('click', e => {
      const action = e.target.closest('button')?.dataset.action;
      if (action === 'start' || action === 'end') return recordingChat?recordingChat.scrollEdge(action==='end'):jumpChat(action === 'end');
      const field = { dark: 'dark', chat: 'chat', video: 'hideVideo' }[action];
      if (field) { settings[field] = !settings[field]; save(); applyLayout(); }
    });
    document.body.append(toolbar);
    appearance ||= window.VadanaAppearance?.create(settings, save);
    appearance?.mount(toolbar);
    document.documentElement.classList.add('vp-active');
    applyLayout();
    updateMap();
  }
  function tick() {
    if (stopped || !extensionEnabled) return;
    controller ||= findController();
    if (!controller) {
      liveMode = initialLive || !!document.querySelector('#actionBar, #chatTypingArea, #meetingAreaCanvas');
      if(liveMode){
        mount(); applyLayout();
        if(!chatSearch&&window.VadanaChatSearch)chatSearch=window.VadanaChatSearch.create(()=>settings.chat);
        chatSearch?.sync();
      }
      return;
    }
    liveMode=false;
    recordingUI ||= window.VadanaRecordingUI?.create({visualWaiting:()=>audioEngine?.status.visualWaiting===true});
    mount();
    if (!cuts && window.VadanaContentCuts) cuts = window.VadanaContentCuts.create({controller, getSegments: () => rawMapSegments,
      button: toolbar.querySelector('[data-action=skip-empty]'), changed: () => { mapSignature = undefined; updateMap(); }});
    if (mapBar) cuts?.bind(mapBar);
    if(!seekControls&&cuts&&window.VadanaSeekControls)seekControls=window.VadanaSeekControls.create({
      controller,getTime:()=>audioEngine?.status.time??controller.currentTime,seek:time=>cuts.seekOriginal(time),
      shortcutActions:{
        speedUp:()=>stepRate(1),speedDown:()=>stepRate(-1),
        volumeUp:()=>adjustVolume(1),volumeDown:()=>adjustVolume(-1)
      }
    });
    seekControls?.sync();
    if (!downloads && window.VadanaDownloads) downloads = window.VadanaDownloads.create({controller, getAudio: () => audioEngine, toolbar});
    downloads?.sync();
    if(!recordingChat&&window.VadanaRecordingChat&&cuts)recordingChat=window.VadanaRecordingChat.create({controller,seek:time=>cuts.seekOriginal(time)});
    recordingChat?.sync();
    if (!chatSearch && window.VadanaChatSearch) chatSearch = window.VadanaChatSearch.create(() => settings.chat,recordingChat?{
      getArea:()=>recordingChat.getArea(),onNavigate:()=>recordingChat.pauseFollowing(),messageSelector:'[data-vp-chat-message]',scopeLabel:'جست‌وجو در تمام پیام‌های ضبط'
    }:{});
    chatSearch?.sync();
    if (!audioEngine) {
      audio ||= findAudio();
      if (audio?.audioScheduler && audio.isAudioPlayerInitialized && window.VadanaFastAudio) {
        const engineFactory=audioMode==='streaming'?window.VadanaStreamingAudio:audioMode==='opus'?window.VadanaOpusAudio:window.VadanaFastAudio;
        screenVideo ||= window.VadanaScreenVideo?.create(controller);
        audioEngine = engineFactory.create({ controller, player: audio, requireModule,screenVideo,onChange: engineChanged,
          onPlaybackState:syncPlayButton });
        setRate(settings.rate);
      }
    }
    mountMediaSession();
    applyLayout();
    updateMap();
  }
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; tick(); });
  }
  function start() {
    if (stopped) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    tick();
  }
  const timer = setInterval(tick, 1500);
  document.addEventListener('keydown', closeMapHelp);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
  // Read-only, non-personal counters for diagnostics; no audio or chat retained.
  window.VadanaPlus = {
    get diagnostics() { return { ready: !!audioEngine, rate: activeRate, audio: audioEngine?.status || null,
      timeline: mapSegments.map(s => ({ ...s })), cuts: cuts?.status || null,chat:recordingChat?.status||null,screenVideo:screenVideo?.status||null }; },
    destroy() {
      if (stopped) return;
      stopped = true;
      if (controller?.playState === 'play') controller.updateTimeDisplay();
      activeRate = 1;
      destroyMediaSession();
      audioEngine?.destroy();
      screenVideo?.destroy();
      clearInterval(timer); observer?.disconnect();
      document.removeEventListener('DOMContentLoaded', start);
      cuts?.destroy(); downloads?.destroy();
      toolbar?.remove();
      chatSearch?.destroy();
      recordingChat?.destroy();
      recordingUI?.destroy();
      seekControls?.destroy();
      appearance?.destroy();
      mapBar?.removeEventListener('pointermove', mapHover);
      mapBar?.classList.remove('vp-map-enabled');
      if (mapBar) { if (originalBarTitle === null) mapBar.removeAttribute('title'); else mapBar.setAttribute('title', originalBarTitle); }
      mapOverlay?.remove(); mapCursor?.remove(); mapHelp?.remove();
      document.removeEventListener('keydown', closeMapHelp);
      Object.defineProperty(window, 'webpackJsonp', { configurable: true, enumerable: true, writable: true, value: jsonpOriginal });
      window.__vadanaPlusLoaded = false;
      for (const name of ['vp-active', 'vp-dark', 'vp-chat-expanded', 'vp-hide-video','vp-live']) document.documentElement.classList.remove(name);
      for (const media of document.querySelectorAll('video,audio')) media.playbackRate = 1;
    }
  };
  function receiveEnabled(event) {
    if (typeof event.detail !== 'boolean') return;
    extensionEnabled = event.detail;
    if (!extensionEnabled) { if(liveMode) disableLive(); else window.VadanaPlus.destroy(); }
    else if (!stopped) schedule();
  }
  function disableLive(){
    toolbar?.remove(); toolbar=undefined; chatSearch?.destroy(); chatSearch=undefined; appearance?.destroy(); appearance=undefined;
    for(const name of ['vp-active','vp-dark','vp-chat-expanded','vp-hide-video','vp-live'])document.documentElement.classList.remove(name);
  }
  document.addEventListener('vadana-plus-audio-mode',event=>{if(['memory','streaming','opus'].includes(event.detail))audioMode=event.detail;});
  document.addEventListener('vadana-plus-enabled', receiveEnabled);
  document.dispatchEvent(new CustomEvent('vadana-plus-state-request'));
})();
