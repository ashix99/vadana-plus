/* Recording shortcuts share the same controls as the toolbar and seek buttons. */
(() => {
  'use strict';
  const storageKey='vadana-plus-shortcuts-v1';
  const actions=[
    ['back','پرش به عقب','ArrowLeft'],['forward','پرش به جلو','ArrowRight'],
    ['volumeUp','صدای بلندتر','ArrowUp'],['volumeDown','صدای کمتر','ArrowDown'],
    ['speedUp','سرعت بیشتر','KeyW'],['speedDown','سرعت کمتر','KeyS']
  ];
  const validCode=code=>typeof code==='string'&&/^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown|Space)$/.test(code);
  const keyLabel=code=>({ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Space:'Space'}[code]||code.replace(/^(Key|Digit)/,''));
  const defaultKeys=()=>Object.fromEntries(actions.map(([name,,code])=>[name,[code]]));
  const typing='input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=spinbutton], [role=separator][tabindex]';
  const dialog='[role=dialog][aria-modal=true]:has(.spectrum-Dialog.is-open):not([data-vp-passive-busy])';
  function create({panel,run}){
    let keys=defaultKeys(),capturing,capturedKey,held,delay;
    try{
      const saved=JSON.parse(localStorage.getItem(storageKey)),used=new Set();
      if(saved&&actions.every(([name])=>Array.isArray(saved[name])))keys=Object.fromEntries(actions.map(([name])=>[name,
        saved[name].filter(code=>{if(!validCode(code)||used.has(code))return false;used.add(code);return true;})]));
    }catch{}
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
          button.addEventListener('click',()=>{keys[name]=keys[name].filter(key=>key!==code);save();render();addButtons.get(name)?.focus();});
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
      const code=event.code||event.key;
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
      if(event.defaultPrevented||event.target?.closest?.(typing)||!panel.hidden)return;
      if(document.querySelector(dialog))return;
      const entry=actions.find(([name])=>keys[name].includes(code));
      if(!entry)return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.repeat)return;
      stopRepeat();
      const [name]=entry;
      const interval=name==='back'||name==='forward'?250:125;
      held=code;run(name);
      const repeat=()=>{
        if(held!==code||!panel.hidden||document.activeElement?.closest?.(typing)||document.querySelector(dialog)){stopRepeat();return;}
        run(name);delay=setTimeout(repeat,interval);
      };
      delay=setTimeout(repeat,320);
    }
    function keyup(event){
      const code=event.code||event.key;
      if(code===held)stopRepeat();
      else if(code!==capturedKey)return;
      capturedKey=undefined;event.preventDefault();event.stopImmediatePropagation();
    }
    details.addEventListener('toggle',()=>{if(!details.open)capturing=undefined;});
    details.querySelector('[data-reset-keys]').addEventListener('click',()=>{
      capturing=undefined;keys=defaultKeys();save();render();status.textContent='میان‌برهای پیش‌فرض برگشتند.';
    });
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('keyup',keyup,true);
    window.addEventListener('blur',stopRepeat);
    render();
    return {cancel,destroy(){
      stopRepeat();window.removeEventListener('keydown',keydown,true);window.removeEventListener('keyup',keyup,true);
      window.removeEventListener('blur',stopRepeat);details.remove();
    }};
  }
  window.VadanaShortcuts={create};
})();
