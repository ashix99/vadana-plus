/* Non-modal recording loading status. Never suppress errors or reconnect logic. */
(() => {
  'use strict';
  const loaderSelector='#smart-pause-loader,#convert-pause-loader,#reconnect-loader,.reconnectionLoadingText--1nyRbYAE373Qxwb-QOD7SH';
  const openDialog='[role=dialog][aria-modal=true]:has(.spectrum-Dialog.is-open)';
  function create({visualWaiting=()=>false}={}){
    let badge,previousFocus=document.activeElement;
    // Close only the paired Classic View notice, including any re-mounted copy.
    const dismissed = new WeakSet();
    function dismissClassicTip(){
      const close = document.getElementById('switch-to-classic-view-notifier_0');
      if (!close || dismissed.has(close) || close.disabled) return;
      const alert = close.closest('[role=alert]');
      if (!alert?.querySelector('#switch-to-classic-view-notifier_1')) return;
      dismissed.add(close);
      close.click();
    }
    const managed=new Map(),background=new Map();
    const remember=e=>{if(!e.target.closest?.('[role=dialog]'))previousFocus=e.target;};
    document.addEventListener('focusin',remember,true);
    function restoreDialog(dialog,attrs){
      dialog.removeAttribute('data-vp-passive-busy');
      for(const [name,value]of Object.entries(attrs)){
        if(value===null)dialog.removeAttribute(name);else dialog.setAttribute(name,value);
      }
      managed.delete(dialog);
    }
    function restoreBackground(el){
      if(el.isConnected&&el.getAttribute('aria-hidden')===null)el.setAttribute('aria-hidden','true');
      background.delete(el);
    }
    function sync(){
      dismissClassicTip();
      const active=new Set();let reconnect=false;
      for(const loader of document.querySelectorAll(loaderSelector)){
        const dialog=loader.closest('[role=dialog]');
        if(!dialog||dialog.style.display==='none'||!dialog.querySelector('.spectrum-Dialog.is-open'))continue;
        active.add(dialog);reconnect ||= loader.matches('#reconnect-loader,.reconnectionLoadingText--1nyRbYAE373Qxwb-QOD7SH');
        if(!managed.has(dialog))managed.set(dialog,{'aria-modal':dialog.getAttribute('aria-modal'),'aria-hidden':dialog.getAttribute('aria-hidden')});
        if(!dialog.hasAttribute('data-vp-passive-busy'))dialog.dataset.vpPassiveBusy='';
        if(dialog.getAttribute('aria-modal')!=='false')dialog.setAttribute('aria-modal','false');
        if(dialog.getAttribute('aria-hidden')!=='true')dialog.setAttribute('aria-hidden','true');
      }
      for(const [dialog,attrs]of managed)if(!active.has(dialog))restoreDialog(dialog,attrs);
      const blockingDialog=[...document.querySelectorAll(openDialog)].some(dialog=>dialog.style.display!=='none'&&!active.has(dialog));
      if(blockingDialog)for(const el of background.keys())restoreBackground(el);
      if(!active.size){
        background.clear();
      }
      const waitingForPicture=visualWaiting();
      if(!active.size&&!waitingForPicture){
        badge?.remove();badge=undefined;return;
      }
      for(const dialog of active){
        if(blockingDialog)break;
        // The native modal manager hides the main recording from accessibility.
        for(const child of dialog.parentElement?.children||[]){
          if(child===dialog||child.matches?.('[role=dialog]')||child.getAttribute('aria-hidden')!=='true')continue;
          background.set(child,true);
          child.removeAttribute('aria-hidden');
        }
        if(dialog.contains(document.activeElement)){
          const target=previousFocus?.isConnected&&!dialog.contains(previousFocus)?previousFocus:document.querySelector('#playPause');target?.focus({preventScroll:true});
        }
      }
      if(!badge?.isConnected){badge=document.createElement('div');badge.id='vp-busy-status';badge.setAttribute('role','status');badge.setAttribute('aria-live','polite');document.body.append(badge);}
      const text=reconnect?'اتصال دوباره…':waitingForPicture?'همگام‌سازی تصویر…':'در حال بارگذاری…';if(badge.textContent!==text)badge.textContent=text;
    }
    const timer=setInterval(sync,200);sync();
    return {sync,destroy(){
      clearInterval(timer);document.removeEventListener('focusin',remember,true);badge?.remove();
      for(const [dialog,attrs]of managed)restoreDialog(dialog,attrs);
      for(const el of background.keys())restoreBackground(el);
    }};
  }
  window.VadanaRecordingUI={create};
})();
