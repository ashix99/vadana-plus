/* Recording shortcuts share the same controls as the toolbar and seek buttons. */
(() => {
  'use strict';
  const storageKey='vadana-plus-shortcuts-v3';
  const actions=[
    ['back','پرش به عقب',['ArrowLeft','KeyA']],['forward','پرش به جلو',['ArrowRight','KeyD']],
    ['speedUp','سرعت بیشتر',['ArrowUp','KeyW']],['speedDown','سرعت کمتر',['ArrowDown','KeyS']],
    ['volumeUp','صدای بلندتر',['KeyI']],['volumeDown','صدای کمتر',['KeyK']],
    ['playPause','پخش و مکث',['Space']],
    ['followChat','برگشت به پیام جاری',['KeyP']]
  ];
  const validCode=code=>typeof code==='string'&&/^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown|Space)$/.test(code);
  const keyLabel=code=>({ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Space:'Space'}[code]||code.replace(/^(Key|Digit)/,''));
  const defaultKeys=()=>Object.fromEntries(actions.map(([name,,codes])=>[name,[...codes]]));
  function loadKeys(){
    try{
      let saved=JSON.parse(localStorage.getItem(storageKey));
      const migrating=!saved;
      if(migrating)saved=JSON.parse(localStorage.getItem('vadana-plus-shortcuts-v2'));
      if(!saved){
        saved=JSON.parse(localStorage.getItem('vadana-plus-shortcuts-v1'));
        const old={back:'ArrowLeft',forward:'ArrowRight',speedUp:'KeyW',speedDown:'KeyS',volumeUp:'ArrowUp',volumeDown:'ArrowDown'};
        if(Object.entries(old).every(([name,code])=>saved?.[name]?.length===1&&saved[name][0]===code))return defaultKeys();
      }
      if(migrating&&saved&&typeof saved==='object'){
        const assigned=new Set(Object.values(saved).filter(Array.isArray).flat());
        if(saved.playPause===undefined)saved.playPause=assigned.has('Space')?[]:['Space'];
        for(const [name,,[arrow,letter]] of actions.slice(0,2)){
          if(saved[name]?.length===1&&saved[name][0]===arrow&&!assigned.has(letter))saved[name].push(letter);
        }
      }
      if(saved && typeof saved==='object' && saved.followChat===undefined){
        const taken=Object.values(saved).some(keys=>Array.isArray(keys)&&keys.includes('KeyP'));
        saved.followChat=taken?[]:defaultKeys().followChat;
      }
      if(saved&&actions.every(([name])=>Array.isArray(saved[name]))){
        const used=new Set();
        return Object.fromEntries(actions.map(([name])=>[name,saved[name].filter(code=>{
          if(!validCode(code)||used.has(code))return false;
          used.add(code);return true;
        })]));
      }
    }catch{/* Storage is optional. */}
    return defaultKeys();
  }
  const typing='input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=spinbutton], [role=separator][tabindex]';
  const dialog='[role=dialog][aria-modal=true]:has(.spectrum-Dialog.is-open):not([data-vp-passive-busy])';
  const codeOf=e=>e.code||(e.key===' '?'Space':e.key);
  const editing=el=>el?.isContentEditable||el?.closest?.(typing);

  // Keyboard events stay in the document that owns focus. Listen on the
  // recording host and each same-origin viewer, including after a file swap.
  function bindFrames(keydown,keyup,stopRepeat){
    const bound=new Map();
    function bind(doc,view){
      view.addEventListener('keydown',keydown,true);
      view.addEventListener('keyup',keyup,true);
      view.addEventListener('blur',stopRepeat);
      doc.addEventListener?.('load',onLoad,true);
      bound.set(doc,view);
    }
    function unbind(doc,view){
      doc.removeEventListener?.('load',onLoad,true);
      // A frame may now host a different origin.
      try{
        view.removeEventListener('keydown',keydown,true);
        view.removeEventListener('keyup',keyup,true);
        view.removeEventListener('blur',stopRepeat);
      }catch{}
      bound.delete(doc);
    }
    function sync(){
      const current=new Map([[document,window]]);
      try{
        if(window.parent&&window.parent!==window&&window.frameElement?.id==='html-meeting-frame')
          current.set(window.parent.document,window.parent);
      }catch{}
      function visit(doc){
        for(const tag of ['iframe','frame','object']){
          for(const el of doc.getElementsByTagName?.(tag)||[]){
            try{
              const child=el.contentDocument;
              if(!child?.defaultView||current.has(child))continue;
              current.set(child,child.defaultView);visit(child);
            }catch{/* External documents keep their own keyboard handling. */}
          }
        }
      }
      visit(document);
      for(const [doc,view] of bound)if(!current.has(doc))unbind(doc,view);
      for(const [doc,view] of current)if(!bound.has(doc))bind(doc,view);
    }
    function onLoad(e){if(e.target?.matches?.('iframe,frame,object'))sync();}
    sync();
    return {sync,destroy(){for(const [doc,view] of bound)unbind(doc,view);}};
  }
  function create({panel,run}){
    let keys=loadKeys(),capturing,capturedKey,held,delay;
    const details=document.createElement('details');
    details.className='vp-shortcuts';
    details.innerHTML='<summary>میان‌برهای صفحه‌کلید</summary><div data-keys></div><button type="button" data-reset-keys>بازگردانی میان‌برهای پیش‌فرض</button><p role="status" aria-live="polite"></p>';
    panel.append(details);
    const list=details.querySelector('[data-keys]'),status=details.querySelector('[role=status]');
    const addButtons=new Map();
    function save(){try{localStorage.setItem(storageKey,JSON.stringify(keys));}catch{}}
    function stopRepeat(){clearTimeout(delay);held=undefined;}
    function cancel(){capturing=undefined;stopRepeat();status.textContent='';}
    function render(){
      list.replaceChildren();addButtons.clear();
      for(const [name,label]of actions){
        const row=document.createElement('div'),title=document.createElement('span'),controls=document.createElement('span');
        title.textContent=label;controls.className='vp-shortcut-keys';
        for(const code of keys[name]){
          const button=document.createElement('button');button.type='button';button.textContent=keyLabel(code)+' ×';
          button.setAttribute('aria-label','حذف کلید '+keyLabel(code)+' برای '+label);
          button.dir='ltr';
          button.addEventListener('click',()=>{cancel();keys[name]=keys[name].filter(key=>key!==code);save();render();addButtons.get(name)?.focus();});
          controls.append(button);
        }
        const button=document.createElement('button');button.type='button';button.textContent='افزودن';
        button.setAttribute('aria-label','افزودن میان‌بر برای '+label);
        button.addEventListener('click',()=>{stopRepeat();capturing=name;status.textContent='کلید دلخواه را بزنید. برای انصراف Escape را بزنید.';});
        addButtons.set(name,button);controls.append(button);
        row.append(title,controls);list.append(row);
      }
    }
    function keydown(event){
      if(event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      const code=codeOf(event);
      const target=event.composedPath?.()[0]||event.target;
      if(capturing&&editing(target))cancel();
      if(capturing&&details.open&&!panel.hidden){
        event.preventDefault();event.stopImmediatePropagation();
        if(event.repeat)return;
        capturedKey=code;
        if(code==='Escape'){capturing=undefined;status.textContent='';return;}
        if(!validCode(code)){status.textContent='یک حرف، عدد، جهت یا کلید پیمایش را انتخاب کنید.';return;}
        if(Object.values(keys).some(values=>values.includes(code))){status.textContent='این کلید قبلاً ثبت شده است.';return;}
        const name=capturing;capturing=undefined;
        keys[name].push(code);save();render();addButtons.get(name)?.focus();status.textContent='میان‌بر ذخیره شد.';
        return;
      }
      if(panel.hidden||!details.open)capturing=undefined;
      if(event.defaultPrevented||editing(target)||!panel.hidden)return;
      if(code==='Space'&&target?.closest?.('.vp-chat-follow-tools button'))return;
      if(code==='Space'&&target?.closest?.('a, summary, button, [role=button]')&&
        !target.closest('#playBar, #vadana-plus, .vp-chat-search-toggle, #vp-recording-chat, [data-vp-pod=share], #play-recording-shim-button'))return;
      const entry=actions.find(([name])=>keys[name].includes(code));
      if(!entry)return;
      const [name]=entry;
      if(document.querySelector(dialog)&&!(name==='playPause'&&document.querySelector('#play-recording-shim-button')))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.repeat)return;
      stopRepeat();
      if(name==='playPause'||name==='followChat'){capturedKey=code;run(name);return;}
      const owner=target?.ownerDocument||document;
      const interval=name==='back'||name==='forward'?250:125;
      held=code;run(name);
      const repeat=()=>{
        if(held!==code||!panel.hidden||editing(owner.activeElement)||document.querySelector(dialog)){stopRepeat();return;}
        run(name);delay=setTimeout(repeat,interval);
      };
      delay=setTimeout(repeat,320);
    }
    function keyup(event){
      const code=codeOf(event);
      if(code===held)stopRepeat();
      else if(code!==capturedKey)return;
      capturedKey=undefined;event.preventDefault();event.stopImmediatePropagation();
    }
    details.addEventListener('toggle',()=>{if(!details.open)cancel();});
    details.querySelector('[data-reset-keys]').addEventListener('click',()=>{
      capturing=undefined;keys=defaultKeys();save();render();status.textContent='میان‌برهای پیش‌فرض برگشتند.';
    });
    const frames=bindFrames(keydown,keyup,stopRepeat);
    render();
    return {cancel,sync:frames.sync,destroy(){
      stopRepeat();frames.destroy();details.remove();
    }};
  }
  window.VadanaShortcuts={create,loadKeys};
})();
