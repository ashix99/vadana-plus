/* Recording and live-view panels share one open menu per document. */
(() => {
  'use strict';
  let active,toast,timer;
  const outsideEvents=['pointerdown','click','focusin'];
  function outside(event){
    if(!active)return;
    // Saving a background export must not dismiss a different menu.
    if(event.type==='click'&&event.target.closest?.('#vp-downloads a[hidden][download]'))return;
    const {panel,button}=active;
    if(!panel.contains(event.target)&&!button.contains(event.target))close(panel);
  }
  function escape(event){
    if(active&&event.key==='Escape'&&!event.defaultPrevented){
      event.preventDefault();
      close(active.panel,true);
    }
  }
  function close(panel,restoreFocus=false){
    if(!active||active.panel!==panel)return;
    const {button,onClose}=active;
    active=undefined;
    for(const name of outsideEvents)document.removeEventListener(name,outside,true);
    document.removeEventListener('keydown',escape);
    if(panel.isConnected&&panel.hasAttribute('popover'))panel.hidePopover?.();
    panel.hidden=true;
    button.setAttribute('aria-expanded','false');
    onClose?.();
    if(restoreFocus&&button.isConnected)button.focus({preventScroll:true});
  }
  function show(panel,button,onClose){
    if(active?.panel===panel)return;
    if(active)close(active.panel);
    active={panel,button,onClose};
    panel.hidden=false;
    if(panel.hasAttribute?.('popover'))panel.showPopover?.();
    button.setAttribute('aria-expanded','true');
    for(const name of outsideEvents)document.addEventListener(name,outside,true);
    document.addEventListener('keydown',escape);
  }
  function toggle(panel,button,onClose){
    if(active?.panel===panel){close(panel);return false;}
    show(panel,button,onClose);return true;
  }
  // One non-interactive status, updated in place while a key is held.
  function notify(message,ms=1200){
    if(!toast){
      toast=document.createElement('div');
      toast.id='vp-action-notice';toast.dir='rtl';
      toast.setAttribute('role','status');
      toast.setAttribute('aria-live','polite');
      toast.setAttribute('aria-atomic','true');
      document.body.append(toast);
    }
    if(toast.textContent!==message)toast.textContent=message;
    toast.hidden=false;
    clearTimeout(timer);
    timer=setTimeout(()=>{toast.hidden=true;},ms);
  }
  function destroy(){
    if(active)close(active.panel);
    clearTimeout(timer);toast?.remove();toast=undefined;
  }
  window.VadanaControls={show,close,toggle,notify,destroy};
})();
