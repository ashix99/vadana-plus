// Adobe tries to open its desktop client via hiddenIFrame on the launch page.
// Only suppress that navigation. Keep the web player and normal links unchanged.
(() => {
  'use strict';
  if (window !== window.top || !/^\/[\w-]+\/$/.test(location.pathname) ||
      !new URLSearchParams(location.search).has('session')) return;
  const proto = HTMLIFrameElement.prototype;
  const src = Object.getOwnPropertyDescriptor(proto,'src');
  const set = proto.setAttribute;
  const originalAttribute = Object.getOwnPropertyDescriptor(proto,'setAttribute');
  let enabled, pending;
  function guard(target, value, apply) {
    if (!/^\s*connectpro:/i.test(value)) return false;
    // Some releases assign the URL before setting the new frame's ID.
    if (target.id !== 'hiddenIFrame' && (target.id || target.isConnected)) return false;
    if (enabled === undefined) pending = apply;
    return enabled !== false;
  }
  function assign(value) {
    const apply = () => src.set.call(this,value);
    if (!guard(this,value,apply)) apply();
  }
  function attribute(name,value) {
    const apply = () => set.call(this,name,value);
    if (String(name).toLowerCase() !== 'src' || !guard(this,value,apply)) apply();
  }
  function install() {
    if (Object.getOwnPropertyDescriptor(proto,'src')?.set === src.set)
      Object.defineProperty(proto,'src',{...src,set:assign});
    if (proto.setAttribute === set)
      Object.defineProperty(proto,'setAttribute',{value:attribute,configurable:true,writable:true});
  }
  install();
  function ready(state) {
    enabled = state;
    if (state) install();
    else {
      if (Object.getOwnPropertyDescriptor(proto,'src')?.set === assign)
        Object.defineProperty(proto,'src',src);
      if (proto.setAttribute === attribute) {
        if (originalAttribute) Object.defineProperty(proto,'setAttribute',originalAttribute);
        else delete proto.setAttribute;
      }
    }
    const resume = pending;
    pending = null;
    if (!state) resume?.();
  }
  document.addEventListener('vp-entry-ready',event=>ready(event.detail===true));
  // Also cover a storage response arriving before this script.
  if (document.documentElement?.hasAttribute('data-vp-boot')) ready(true);
  setTimeout(()=>{if(enabled===undefined) ready(!!document.documentElement?.hasAttribute('data-vp-boot'));},1500);
})();
