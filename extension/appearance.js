/* Local appearance preferences and native-pod geometry; recording data is untouched. */
(() => {
  'use strict';
  const colors = { bg: 'زمینه', panel: 'پنل و نوارها', message: 'پیام‌های چت', fg: 'متن', muted: 'متن فرعی', border: 'خط دور', accent: 'رنگ اصلی', selected: 'انتخاب‌شده', focus: 'فوکوس' };
  const validColor = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  window.VadanaAppearance = { create(settings, save) {
    const root = document.documentElement;
    const managed = new Set();
    let panel, button, handle, drag, dead = false;
    function palette() { return settings.palettes?.[settings.dark ? 'dark' : 'light'] || {}; }
    function applyColors() {
      const values = palette();
      for (const name of Object.keys(colors)) {
        if (validColor(values[name])) root.style.setProperty(`--vp-${name}`, values[name]);
        else root.style.removeProperty(`--vp-${name}`);
      }
    }
    function limits() {
      const width = window.innerWidth;
      return { min: Math.min(150, width * .3), max: width - Math.min(160, width * .3) };
    }
    function desiredWidth() {
      const width = window.innerWidth, range = limits();
      const requested = Number.isFinite(settings.sideRatio) ? width * settings.sideRatio : Math.min(460, Math.max(300, width * .34));
      return Math.max(range.min, Math.min(range.max, requested));
    }
    function setWidth(px) {
      const range = limits();
      settings.sideRatio = Math.max(range.min, Math.min(range.max, px)) / window.innerWidth;
      save(); sync();
    }
    function setVar(pod, name, value) {
      if (pod.style.getPropertyValue(name) !== value) pod.style.setProperty(name, value);
      managed.add(pod);
    }
    function clearPod(pod) {
      for (const name of ['--vp-pod-left','--vp-pod-width','--vp-pod-top','--vp-pod-height']) pod.style.removeProperty(name);
      pod.removeAttribute('data-vp-resized'); pod.removeAttribute('data-vp-reflow');
    }
    function nativePercent(pod, name) { return parseFloat(pod.style[name]?.replace(/^calc\(/, '')); }
    function syncGeometry() {
      const pods = [...document.querySelectorAll('[id^=connectPod]')];
      const chat = pods.find(p => p.dataset.vpPod === 'chat');
      const share = pods.find(p => p.dataset.vpPod === 'share');
      const video = pods.filter(p => p.dataset.vpPod === 'video');
      const nativeLeft = chat && nativePercent(chat, 'left');
      const side = chat ? pods.filter(p => Math.abs(nativePercent(p, 'left') - nativeLeft) < 2) : [];
      // Reset only our overrides. Native inline dimensions stay available for restoration.
      for (const pod of [...managed]) if (!pods.includes(pod)) { clearPod(pod); managed.delete(pod); }
      for (const pod of pods) {
        const reflow = settings.hideVideo && side.includes(pod) && !video.includes(pod) && !(settings.chat && pod === chat);
        if (!reflow) { pod.removeAttribute('data-vp-reflow'); pod.style.removeProperty('--vp-pod-top'); pod.style.removeProperty('--vp-pod-height'); }
        if (!(settings.chat || Number.isFinite(settings.sideRatio)) || !(side.includes(pod) || pod === share)) {
          pod.removeAttribute('data-vp-resized'); pod.style.removeProperty('--vp-pod-left'); pod.style.removeProperty('--vp-pod-width');
        }
      }
      if (settings.hideVideo && video.some(v => side.includes(v))) {
        const remaining = side.filter(p => !video.includes(p) && !(settings.chat && p === chat)).sort((a,b) => nativePercent(a,'top') - nativePercent(b,'top'));
        remaining.forEach((pod, i) => {
          pod.dataset.vpReflow = 'true';
          setVar(pod, '--vp-pod-top', `${i * 100 / remaining.length}%`);
          setVar(pod, '--vp-pod-height', `calc(${100 / remaining.length}% - 2px)`);
        });
      }
      const custom = settings.chat || Number.isFinite(settings.sideRatio);
      const w = desiredWidth();
      root.style.setProperty('--vp-chat-width', `${w}px`);
      if (custom && chat && share) {
        const parent = share.offsetParent;
        const parentWidth = parent?.clientWidth || window.innerWidth;
        const sideWidth = Math.min(parentWidth - 100, w);
        for (const pod of side) {
          pod.dataset.vpResized = 'true';
          setVar(pod, '--vp-pod-left', `${parentWidth - sideWidth}px`);
          setVar(pod, '--vp-pod-width', `${sideWidth - 2}px`);
        }
        share.dataset.vpResized = 'true';
        setVar(share, '--vp-pod-left', '0px');
        const shareWidth = settings.chat ? window.innerWidth - w - (parent?.getBoundingClientRect().left || 0) - 3 : parentWidth - sideWidth - 3;
        setVar(share, '--vp-pod-width', `${Math.max(80, shareWidth)}px`);
      }
      const bottom=share?.getBoundingClientRect().bottom;
      if(chat&&settings.chat&&bottom>window.innerHeight*.8&&bottom<=window.innerHeight)
        root.style.setProperty('--vp-chat-bottom',`${window.innerHeight-bottom}px`);
      else root.style.removeProperty('--vp-chat-bottom');
      const available = chat && share && chat.getBoundingClientRect().width > 0 && share.getBoundingClientRect().width > 0;
      if (handle) {
        handle.hidden = !available;
        if (available) {
          const r = chat.getBoundingClientRect(), s = share.getBoundingClientRect();
          handle.style.left = `${r.left - 4}px`;
          handle.style.top = `${Math.min(r.top, s.top)}px`;
          handle.style.height = `${Math.max(r.bottom, s.bottom) - Math.min(r.top, s.top)}px`;
          handle.setAttribute('aria-valuenow', String(Math.round(r.width / window.innerWidth * 100)));
        }
      }
      if (panel && !panel.hidden) syncInputs();
    }
    function syncInputs() {
      for (const input of panel.querySelectorAll('[data-color]')) {
        if (input !== document.activeElement) input.value = getComputedStyle(root).getPropertyValue(`--vp-${input.dataset.color}`).trim();
      }
      const ratio = Math.round((Number.isFinite(settings.sideRatio) ? desiredWidth() : document.querySelector('[data-vp-pod=chat]')?.getBoundingClientRect().width || desiredWidth()) / window.innerWidth * 100);
      const range = limits(), low = Math.ceil(range.min / window.innerWidth * 100), high = Math.floor(range.max / window.innerWidth * 100);
      for (const input of panel.querySelectorAll('[data-width]')) {
        input.min = String(input.dataset.width === 'chat' ? low : 100 - high);
        input.max = String(input.dataset.width === 'chat' ? high : 100 - low);
        input.value = String(input.dataset.width === 'chat' ? ratio : 100 - ratio);
        const text = `${input.value}%`;
        if (input.nextElementSibling.textContent !== text) input.nextElementSibling.textContent = text;
      }
    }
    function close() { window.VadanaControls.close(panel); }
    function mount(toolbar) {
      if (button?.isConnected) return;
      close();panel?.remove();handle?.remove();
      button = document.createElement('button'); button.type = 'button'; button.textContent = 'ظاهر و اندازه';
      button.setAttribute('aria-expanded','false'); button.setAttribute('aria-controls','vp-appearance');
      toolbar.insertBefore(button, toolbar.querySelector('small'));
      panel = document.createElement('section'); panel.id = 'vp-appearance'; panel.dir = 'rtl'; panel.hidden = true;
      panel.setAttribute('aria-label','تنظیم رنگ و اندازه');
      panel.innerHTML = `<div class="vp-settings-heading"><strong>رنگ و اندازهٔ دلخواه</strong><button type="button" data-close>بستن</button></div>
        <p>مرز چت و فایل را بکشید یا عرض‌ها را اینجا تنظیم کنید.</p>
        <label class="vp-width-setting">عرض چت <input type="range" min="15" max="85" data-width="chat" aria-label="عرض چت"><output></output></label>
        <label class="vp-width-setting">عرض فایل <input type="range" min="15" max="85" data-width="file" aria-label="عرض فایل"><output></output></label>
        <button type="button" data-reset-width>اندازهٔ پیش‌فرض</button>
        <p>رنگ‌های حالت روشن و تاریک جدا ذخیره می‌شوند.</p>
        <div class="vp-color-grid">${Object.entries(colors).map(([name,label])=>`<label>${label}<input type="color" data-color="${name}" aria-label="${label.startsWith('رنگ') ? label : 'رنگ '+label}"></label>`).join('')}</div>
        <button type="button" data-reset-colors>رنگ‌های پیش‌فرض این حالت</button>`;
      document.body.append(panel);
      button.addEventListener('click',()=>{if(window.VadanaControls.toggle(panel,button))syncInputs();});
      panel.querySelector('[data-close]').addEventListener('click',close);
      panel.querySelector('[data-reset-width]').addEventListener('click',()=>{ delete settings.sideRatio; save(); sync(); });
      panel.querySelector('[data-reset-colors]').addEventListener('click',()=>{ if (settings.palettes) delete settings.palettes[settings.dark ? 'dark' : 'light']; save(); sync(); });
      panel.addEventListener('input', event=>{
        const el = event.target;
        if (el.dataset.color && validColor(el.value)) {
          settings.palettes ||= {}; const mode = settings.dark ? 'dark' : 'light'; settings.palettes[mode] ||= {};
          settings.palettes[mode][el.dataset.color] = el.value; save(); applyColors();
        }
        if (el.dataset.width) setWidth(window.innerWidth * (el.dataset.width === 'chat' ? +el.value : 100 - +el.value) / 100);
      });
      handle = document.createElement('div'); handle.id = 'vp-column-resizer'; handle.tabIndex = 0;
      handle.setAttribute('role','separator'); handle.setAttribute('aria-orientation','vertical');
      handle.setAttribute('aria-label','تغییر عرض چت و فایل'); handle.setAttribute('aria-valuemin','15'); handle.setAttribute('aria-valuemax','85');
      handle.title = 'برای تغییر عرض چت و فایل بکشید؛ کلیدهای چپ و راست هم کار می‌کنند.';
      document.body.append(handle);
      handle.addEventListener('pointerdown', event=>{ if (event.button !== 0) return; event.preventDefault(); drag = event.pointerId; handle.setPointerCapture(drag); root.classList.add('vp-resizing'); });
      const end = endDrag;
      handle.addEventListener('pointerup',end); handle.addEventListener('pointercancel',end); handle.addEventListener('lostpointercapture',end);
      window.addEventListener('pointermove',moveDrag); window.addEventListener('pointerup',endDrag); window.addEventListener('blur',endDrag);
      handle.addEventListener('keydown',event=>{ if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const current = document.querySelector('[data-vp-pod=chat]').getBoundingClientRect().width; setWidth(current + (event.key === 'ArrowLeft' ? 16 : -16)); } });
      window.addEventListener('resize',sync);
      sync();
    }
    function moveDrag(event) {
      if (drag !== event.pointerId) return;
      if (!(event.buttons & 1)) { endDrag(); return; }
      setWidth(window.innerWidth - event.clientX);
    }
    function endDrag() {
      const id = drag; drag = undefined; root.classList.remove('vp-resizing');
      if (id !== undefined && handle?.hasPointerCapture(id)) handle.releasePointerCapture(id);
    }
    function sync() { if (!dead) { applyColors(); syncGeometry(); } }
    return { mount, sync, destroy() {
      dead = true; close();button?.remove(); panel?.remove(); handle?.remove();
      window.removeEventListener('resize',sync);
      endDrag(); window.removeEventListener('pointermove',moveDrag); window.removeEventListener('pointerup',endDrag); window.removeEventListener('blur',endDrag);
      for (const pod of managed) clearPod(pod);
      for (const name of Object.keys(colors)) root.style.removeProperty(`--vp-${name}`);
      root.style.removeProperty('--vp-chat-width');root.style.removeProperty('--vp-chat-bottom');root.classList.remove('vp-resizing');
    } };
  } };
})();
