/* One original-time seek path for native jump buttons and content filters. */
(() => {
  'use strict';
  const key='vadana-plus-seek-seconds-v1';
  function parse(value){
    const text=String(value).trim().replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632));
    const n=/^\d+$/.test(text)?Number(text):NaN;return Number.isSafeInteger(n)&&n>=1&&n<=3600?n:null;
  }
  function create({controller:c,seek,getTime=()=>c.currentTime,shortcutActions}){
    let seconds=15,back,forward,button,panel,input,result,originals=new Map();
    try{seconds=parse(localStorage.getItem(key))||15;}catch{}
    function labels(){
      for(const [el,direction]of [[back,-1],[forward,1]])if(el){
        const label=(direction<0?'عقب':'جلو')+' رفتن '+seconds+' ثانیه';
        if(el.dataset.vpSeek!==String(seconds)||el.getAttribute('aria-label')!==label){
          el.setAttribute('aria-label',label);el.dataset.vpSeek=String(seconds);
        }
        if(el.hasAttribute?.('title'))el.removeAttribute('title');
      }
    }
    function jumpBy(direction){
      const time=getTime(),target=Math.max(c.getRecordingStartTime?.()||0,Math.min(c.getRecordingStopTime(),time+seconds*direction));
      if(target!==time)seek(target);
    }
    function jump(e){
      if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      jumpBy(e.currentTarget===back?-1:1);
    }
    function unbind(el){
      if(!el)return;for(const event of ['click','keydown'])el.removeEventListener(event,jump,true);
      const attrs=originals.get(el);if(attrs)for(const [k,v]of Object.entries(attrs))v===null?el.removeAttribute(k):el.setAttribute(k,v);
      el.removeAttribute('data-vp-seek');originals.delete(el);
    }
    function bind(el){if(!el)return;originals.set(el,{'aria-label':el.getAttribute('aria-label'),title:el.getAttribute('title')});for(const event of ['click','keydown'])el.addEventListener(event,jump,true);}
    function close(){if(panel)panel.hidden=true;shortcuts?.cancel();button?.setAttribute('aria-expanded','false');}
    function apply(){
      const n=parse(input.value);if(n===null){input.setAttribute('aria-invalid','true');result.textContent='عدد صحیح بین ۱ تا ۳۶۰۰ ثانیه وارد کنید.';return;}
      seconds=n;input.removeAttribute('aria-invalid');input.value=String(n);try{localStorage.setItem(key,String(n));}catch{}
      result.textContent='پرش هر دو دکمه: '+n+' ثانیه؛ ذخیره شد.';labels();
    }
    function sync(){
      const nextBack=document.querySelector('#backward15'),nextForward=document.querySelector('#forward15');if(!nextBack||!nextForward)return;
      if(nextBack!==back){unbind(back);back=nextBack;bind(back);}if(nextForward!==forward){unbind(forward);forward=nextForward;bind(forward);}
      if(!button?.isConnected){
        button?.remove();button=document.createElement('button');button.id='vp-seek-settings-toggle';button.type='button';button.textContent='⚙';button.setAttribute('aria-label','تنظیم پرش و میان‌برهای پخش');button.setAttribute('aria-controls','vp-seek-settings');button.setAttribute('aria-expanded','false');
        button.addEventListener('click',()=>{
          if(!panel.hidden){close();return;}
          panel.hidden=false;button.setAttribute('aria-expanded','true');input.value=String(seconds);input.focus();
        });forward.after(button);
      }
      labels();
    }
    panel=document.createElement('section');panel.id='vp-seek-settings';panel.dir='rtl';panel.hidden=true;panel.setAttribute('aria-label','تنظیم زمان پرش');
    panel.innerHTML='<strong>مقدار پرش عقب و جلو</strong><label>ثانیه <input type="text" inputmode="numeric" aria-label="تعداد ثانیهٔ پرش" value="15"></label><p>برای هر دو دکمه؛ از ۱ تا ۳۶۰۰ ثانیه. انتخاب شما ذخیره می‌شود.</p><div><button type="button" data-save>ذخیره</button><button type="button" data-close>بستن</button></div><p role="status" aria-live="polite"></p>';
    document.body.append(panel);input=panel.querySelector('input');result=panel.querySelector('[role=status]');panel.querySelector('[data-save]').addEventListener('click',apply);panel.querySelector('[data-close]').addEventListener('click',()=>{close();button?.focus();});
    panel.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target===input){e.preventDefault();apply();}if(e.key==='Escape'){e.preventDefault();close();button?.focus();}});
    const shortcuts=window.VadanaShortcuts?.create({panel,run(action){
      if(action==='back'||action==='forward')jumpBy(action==='back'?-1:1);
      else shortcutActions?.[action]?.();
    }});
    sync();return {sync,get seconds(){return seconds;},destroy(){shortcuts?.destroy();close();unbind(back);unbind(forward);button?.remove();panel.remove();}};
  }
  window.VadanaSeekControls={create,parse};
})();
