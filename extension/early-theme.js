/* ISOLATED, document_start: theme only the player host/frame, before its UI.
   No recording metadata or messages are read here. */
(() => {
  'use strict';
  const isFrame=/^\/common\/meetinghtml\//i.test(location.pathname);
  const isHost=/^\/[a-z\d_-]+\/$/i.test(location.pathname)&&new URLSearchParams(location.search).has('session');
  if(!isFrame&&!isHost)return;
  let isLive=false;try{isLive=/^\/VDNS[\w-]*\//i.test(window.top.location.pathname);}catch{}
  const enabledKey=isLive?'liveEnabled':'enabled',cacheKey='vadana-plus-boot-'+enabledKey;
  let enabled=false;
  const names=['bg','panel','message','fg','muted','border','accent','selected','focus'];
  // Only the live launcher has this Coral chooser. Wait for the real preference
  // before acting, since the cached theme may belong to a previous session.
  let chooser, chosen=false;
  function watchLiveChoice(on){
    if(!isHost || !isLive || chosen)return;
    chooser?.disconnect();
    if(!on)return;
    function choose(){
      if(document.getElementById('html-meeting-frame')){chooser.disconnect();return;}
      const dialog=document.querySelector('coral-dialog#launchOptionsDialog[open]:not([aria-hidden="true"])');
      const browser=dialog?.querySelector('.open-in-browser-button:not([disabled]):not([aria-disabled="true"])');
      if(!browser || !browser.getClientRects().length || getComputedStyle(browser).visibility==='hidden')return;
      chosen=true;
      chooser.disconnect();
      dialog.setAttribute('data-vp-choosing','');
      // If the site refuses the action, return the native choices to the user.
      setTimeout(()=>dialog.removeAttribute('data-vp-choosing'),1500);
      browser.click();
    }
    chooser=new MutationObserver(choose);
    chooser.observe(document,{subtree:true,childList:true,attributeFilter:['open','aria-hidden','class','style','disabled','aria-disabled','hidden']});
    choose();
  }
  function apply(){
    const root=document.documentElement;if(!root)return;
    if(!enabled){root.removeAttribute('data-vp-boot');root.removeAttribute('data-vp-live-entry');for(const name of names)root.style.removeProperty('--vp-'+name);return;}
    let settings={};try{settings=JSON.parse(localStorage.getItem('vadana-plus-v1'))||{};}catch{}
    const mode=isLive&&isHost?'dark':settings.dark===false?'light':'dark';root.setAttribute('data-vp-boot',mode);
    if(isHost&&isLive)root.setAttribute('data-vp-live-entry','');
    const palette=settings.palettes?.[mode]||{};
    for(const name of names){if(/^#[\da-f]{6}$/i.test(palette[name]||''))root.style.setProperty('--vp-'+name,palette[name]);else root.style.removeProperty('--vp-'+name);}
  }
  try{enabled=localStorage.getItem(cacheKey)==='true';}catch{}
  apply();
  const observer=new MutationObserver(()=>{if(document.documentElement){apply();observer.disconnect();}});
  if(!document.documentElement)observer.observe(document,{childList:true});
  function update(value){
    enabled=value===true;
    try{localStorage.setItem(cacheKey,String(enabled));}catch{}
    apply();
    if(isHost)document.dispatchEvent(new CustomEvent('vp-entry-ready',{detail:enabled}));
    watchLiveChoice(enabled);
  }
  let revision=0;const startRevision=revision;
  chrome.storage.local.get({enabled:true,liveEnabled:false}).then(value=>{if(revision===startRevision)update(value[enabledKey]===true);}).catch(()=>update(false));
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes[enabledKey]){revision++;update(changes[enabledKey].newValue===true);}});
  document.addEventListener('vadana-plus-theme-changed',apply);
  window.addEventListener('storage',event=>{if(event.key==='vadana-plus-v1')apply();});
})();
