/* Local appearance preferences and native-pod geometry; recording data is untouched. */
(() => {
  'use strict';
  const colors = { bg: 'زمینه', panel: 'پنل و نوارها', message: 'پیام‌های چت', fg: 'متن', muted: 'متن فرعی', border: 'خط دور', accent: 'رنگ اصلی', selected: 'انتخاب‌شده', focus: 'فوکوس' };
  const validColor = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  window.VadanaAppearance = { create(settings, save, applyLayout, columnsRequested) {
    const root = document.documentElement;
    const expandedChat = () => settings.chat && !columnsRequested();
    const managed = new Set();
    let panel, button, handle, rowHandle, split, drag, dead = false;
    const gap = 14;
    function palette() { return settings.palettes?.[settings.dark ? 'dark' : 'light'] || {}; }
    function applyColors() {
      const values = palette();
      for (const name of Object.keys(colors)) {
        if (validColor(values[name])) root.style.setProperty(`--vp-${name}`, values[name]);
        else root.style.removeProperty(`--vp-${name}`);
      }
    }
    let typing, previousHint, columns = false;
    const hint = 'پیام خود را بنویسید…';
    function syncHint(next) {
      if (typing !== next) {
        if (typing && typing.getAttribute('placeholder') === hint) {
          if (previousHint === null) typing.removeAttribute('placeholder');
          else typing.setAttribute('placeholder', previousHint);
        }
        typing = next;
      }
      if (typing && typing.getAttribute('placeholder') !== hint) {
        previousHint = typing.getAttribute('placeholder');
        typing.setAttribute('placeholder',hint);
      }
    }
    function limits() {
      const width = window.innerWidth;
      return columns ? {min:366,max:Math.min(width,split.parentWidth)-152} :
        {min:Math.min(150, width * .3), max:width - Math.min(160, width * .3)};
    }
    function desiredWidth() {
      const width = window.innerWidth, range = limits();
      const requested = columns ? width * (settings.columnsRatio ?? Math.min(.60, Math.max(.39, 530 / width))) :
        Number.isFinite(settings.sideRatio) ? width * settings.sideRatio : Math.min(460, Math.max(300, width * .34));
      return Math.max(range.min, Math.min(range.max, requested));
    }
    function setWidth(px) {
      const range = limits();
      settings[columns ? "columnsRatio" : "sideRatio"] = Math.max(range.min, Math.min(range.max, px)) / window.innerWidth;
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
    // Work in the shared pod canvas, leaving the meeting toolbar and any other pods intact.
    function attendeeSplit(side, chat, video, reflow) {
      if (!chat) return;
      const users = side.find(p => p.querySelector('#attendeeVirtualGrid') ||
        p.querySelector('[id^=attendeeItemDiv-],h2[aria-label="Attendees" i]'));
      // A fixed, full-height chat has no offsetParent. Use the native sibling
      // canvas so the columns button also works from the default expanded view.
      const parent = expandedChat() ? users?.offsetParent : chat.offsetParent;
      if (!users || !parent || users.offsetParent !== parent) return;
      const rows = side.filter(p => !(settings.hideVideo && video.includes(p)))
        .sort((a,b) => nativePercent(a,'top') - nativePercent(b,'top'));
      const i = rows.indexOf(users), j = rows.indexOf(chat);
      if (i < 0 || j < 0 || Math.abs(i-j) !== 1) return;
      const first = Math.min(i,j), last = first + 1;
      const start = reflow ? first * 100 / rows.length : nativePercent(rows[first],'top');
      const end = reflow ? (last+1) * 100 / rows.length :
        nativePercent(rows[last],'top') + nativePercent(rows[last],'height');
      const top = parent.clientHeight * start / 100;
      const space = parent.clientHeight * (Math.min(100,end)-start) / 100 - gap;
      if (!(space >= (columnsRequested() && parent.clientWidth >= 520 ? 140 : 215)) || top < 0 || !Number.isFinite(space)) return;
      const min = Math.min(32, Math.max(10, Math.ceil(8500 / space)));
      const max = Math.max(37, Math.min(90, Math.floor(100 - 15500 / space)));
      const percent = Math.max(min, Math.min(max, Math.round((settings.attendeesRatio ?? .4) * 100)));
      const height = Math.round(space * percent / 100);
      return {users,chat,top,space,min,max,percent,height,usersFirst:i<j,parentWidth:parent.clientWidth};
    }
    function columnSizes(width) {
      const space = width - gap;
      const min = Math.ceil(14500 / space), max = Math.floor(100 - 18500 / space);
      const percent = Math.max(min, Math.min(max, Math.round((settings.membersRatio ?? .4) * 100)));
      return {min,max,percent,space,memberWidth:Math.round(space * percent / 100)};
    }
    function setSplit(value, persist = true) {
      if (!split) return;
      settings[columns ? 'membersRatio' : 'attendeesRatio'] = Math.max(split.min, Math.min(split.max, Math.round(value))) / 100;
      const expanded = expandedChat();
      if (expanded) settings.chat = false;
      if (persist) save();
      if (expanded) applyLayout(); else syncGeometry();
    }
    function placeRowHandle() {
      if (!rowHandle) return;
      rowHandle.hidden = !split || expandedChat();
      if (rowHandle.hidden) return;
      const {users,chat,usersFirst,min,max,percent} = split;
      rowHandle.setAttribute('aria-orientation',columns?'vertical':'horizontal');
      const label = columns ? 'تغییر عرض حاضران و چت' : 'تغییر ارتفاع حاضران و چت';
      rowHandle.setAttribute('aria-label',label);
      rowHandle.title = label + ' با کشیدن مرز';
      if (columns) {
        const rect = chat.getBoundingClientRect();
        rowHandle.style.left = `${rect.left-gap}px`;
        rowHandle.style.width = `${gap}px`;
        rowHandle.style.top = `${rect.top+4}px`;
        rowHandle.style.height = `${Math.max(0,rect.height-8)}px`;
      } else {
        rowHandle.style.height = `${gap}px`;
        const first = (usersFirst ? users : chat).getBoundingClientRect();
        const second = (usersFirst ? chat : users).getBoundingClientRect();
        rowHandle.style.left = `${second.left + 5}px`;
        rowHandle.style.width = `${Math.max(0,second.width - 10)}px`;
        rowHandle.style.top = `${(first.bottom + second.top - gap)/2}px`;
      }
      rowHandle.setAttribute('aria-valuemin',min);
      rowHandle.setAttribute('aria-valuemax',max);
      rowHandle.setAttribute('aria-valuenow',percent);
      rowHandle.setAttribute('aria-valuetext',`حاضران ${percent}%، چت ${100-percent}%`);
    }
    function syncGeometry() {
      syncHint(root.classList.contains('vp-live') && document.querySelector?.('#chatTypingArea'));
      const expanded = expandedChat();
      const pods = [...document.querySelectorAll('[id^=connectPod]')];
      const chat = pods.find(p => p.dataset.vpPod === 'chat');
      const share = pods.find(p => p.dataset.vpPod === 'share');
      const video = pods.filter(p => p.dataset.vpPod === 'video');
      const nativeLeft = chat && nativePercent(chat, 'left');
      const side = chat ? pods.filter(p => Math.abs(nativePercent(p, 'left') - nativeLeft) < 2) : [];
      const reflow = settings.hideVideo && video.some(v => side.includes(v));
      split = attendeeSplit(side,chat,video,reflow);
      const canPlace = !!(split && split.parentWidth >= 520 && share && split.users.offsetParent === share.offsetParent);
      columns = columnsRequested() && canPlace;
      const w = desiredWidth();
      const columnButton = document.querySelector?.('#vadana-plus [data-action=columns]');
      if (columnButton) {
        columnButton.disabled = !columnsRequested() && !canPlace;
        columnButton.title = !canPlace ?
          'برای نمایش کنار هم، پنجره را بزرگ‌تر کنید و چیدمان کلاس را بررسی کنید' : 'نمایش فهرست حاضران در سمت چپ چت';
      }
      const heights = new Map();
      if (reflow) {
        const remaining = side.filter(p => !video.includes(p) && !(expanded && p === chat)).sort((a,b) => nativePercent(a,'top') - nativePercent(b,'top'));
        remaining.forEach((pod,i) => heights.set(pod,[`${i * 100 / remaining.length}%`,`calc(${100 / remaining.length}% - 2px)`]));
      }
      if (columns) {
        const sizes = columnSizes(w);
        const row = [`${split.top}px`,`${split.space + gap - 2}px`];
        heights.set(split.users,row);
        heights.set(chat,row);
        Object.assign(split,sizes);
      } else if (split && !expanded) {
        const {users,usersFirst,top,space,height} = split;
        const chatHeight = space - height;
        heights.set(users,[`${usersFirst ? top : top + chatHeight + gap}px`,`${height - 2}px`]);
        heights.set(chat,[`${usersFirst ? top + height + gap : top}px`,`${chatHeight - 2}px`]);
      }
      // Reset only our overrides. Native inline dimensions stay available for restoration.
      for (const pod of [...managed]) if (!pods.includes(pod)) { clearPod(pod); managed.delete(pod); }
      for (const pod of pods) {
        const row = heights.get(pod);
        if (row) {
          pod.dataset.vpReflow = 'true';
          setVar(pod,'--vp-pod-top',row[0]);
          setVar(pod,'--vp-pod-height',row[1]);
        } else { pod.removeAttribute('data-vp-reflow'); pod.style.removeProperty('--vp-pod-top'); pod.style.removeProperty('--vp-pod-height'); }
        if (!(expanded || columns || Number.isFinite(settings.sideRatio)) || !(side.includes(pod) || pod === share)) {
          pod.removeAttribute('data-vp-resized'); pod.style.removeProperty('--vp-pod-left'); pod.style.removeProperty('--vp-pod-width');
        }
      }
      const custom = expanded || columns || Number.isFinite(settings.sideRatio);
      root.style.setProperty('--vp-chat-width', `${w}px`);
      if (custom && chat && share) {
        const parent = share.offsetParent;
        const parentWidth = parent?.clientWidth || window.innerWidth;
        const sideWidth = Math.min(parentWidth - 100, w);
        for (const pod of side) {
          pod.dataset.vpResized = 'true';
          const offset = columns && pod === chat ? split.memberWidth + gap : 0;
          const width = columns && pod === split.users ? split.memberWidth : sideWidth - offset;
          setVar(pod, '--vp-pod-left', `${parentWidth - sideWidth + offset}px`);
          setVar(pod, '--vp-pod-width', `${width - 2}px`);
        }
        share.dataset.vpResized = 'true';
        setVar(share, '--vp-pod-left', '0px');
        const shareWidth = expanded ? window.innerWidth - w - (parent?.getBoundingClientRect().left || 0) - 3 : parentWidth - sideWidth - 3;
        setVar(share, '--vp-pod-width', `${Math.max(80, shareWidth)}px`);
      }
      const bottom=share?.getBoundingClientRect().bottom;
      if(chat&&expanded&&bottom>window.innerHeight*.8&&bottom<=window.innerHeight)
        root.style.setProperty('--vp-chat-bottom',`${window.innerHeight-bottom}px`);
      else root.style.removeProperty('--vp-chat-bottom');
      const available = chat && share && chat.getBoundingClientRect().width > 0 && share.getBoundingClientRect().width > 0;
      if (handle) {
        handle.hidden = !available;
        if (available) {
          const r = (columns ? split.users : chat).getBoundingClientRect(), s = share.getBoundingClientRect();
          handle.setAttribute('aria-label',columns?'تغییر عرض فایل و دو ستون':'تغییر عرض چت و فایل');
          handle.style.left = `${r.left - 4}px`;
          handle.style.top = `${Math.min(r.top, s.top)}px`;
          handle.style.height = `${Math.max(r.bottom, s.bottom) - Math.min(r.top, s.top)}px`;
          handle.setAttribute('aria-valuenow', String(Math.round((columns?w:r.width) / window.innerWidth * 100)));
        }
      }
      placeRowHandle();
      if (panel && !panel.hidden) syncInputs();
    }
    function syncInputs() {
      const bar = root.classList.contains('vp-live') && document.querySelector('#actionBar');
      if (bar) panel.style.setProperty('--vp-live-bar-end',`${bar.getBoundingClientRect().bottom}px`);
      else panel.style.removeProperty('--vp-live-bar-end');
      const heightInput = panel.querySelector('[data-height]');
      heightInput.parentElement.hidden = !split;
      const label = columns ? 'عرض حاضران' : 'ارتفاع حاضران';
      if (heightInput.previousElementSibling.textContent !== label) heightInput.previousElementSibling.textContent = label;
      heightInput.setAttribute('aria-label',label + ' نسبت به چت');
      const sideLabel = panel.querySelector('[data-side-label]');
      const name = columns ? 'عرض دو ستون' : 'عرض چت';
      if (sideLabel.textContent !== name) sideLabel.textContent = name;
      sideLabel.nextElementSibling.setAttribute('aria-label',name);
      if (split) {
        heightInput.min = split.min; heightInput.max = split.max; heightInput.value = split.percent;
        const text = `${split.percent}%`;
        if (heightInput.nextElementSibling.textContent !== text) heightInput.nextElementSibling.textContent = text;
      }
      for (const input of panel.querySelectorAll('[data-color]')) {
        if (input !== document.activeElement) input.value = getComputedStyle(root).getPropertyValue(`--vp-${input.dataset.color}`).trim();
      }
      const ratio = Math.round((columns || Number.isFinite(settings.sideRatio) ? desiredWidth() : document.querySelector('[data-vp-pod=chat]')?.getBoundingClientRect().width || desiredWidth()) / window.innerWidth * 100);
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
      close();panel?.remove();handle?.remove();rowHandle?.remove();
      button = document.createElement('button'); button.type = 'button'; button.textContent = 'ظاهر و اندازه';
      button.setAttribute('aria-expanded','false'); button.setAttribute('aria-controls','vp-appearance');
      toolbar.insertBefore(button, toolbar.querySelector('small'));
      panel = document.createElement('section'); panel.id = 'vp-appearance'; panel.dir = 'rtl'; panel.hidden = true;
      panel.setAttribute('aria-label','تنظیم رنگ و اندازه');
      panel.innerHTML = `<div class="vp-settings-heading"><strong>رنگ و اندازهٔ دلخواه</strong><button type="button" data-close>بستن</button></div>
        <p>مرز چت و فایل را بکشید یا عرض‌ها را اینجا تنظیم کنید.</p>
        <label class="vp-width-setting"><span data-side-label>عرض چت</span> <input type="range" min="15" max="85" data-width="chat" aria-label="عرض چت"><output></output></label>
        <label class="vp-width-setting">عرض فایل <input type="range" min="15" max="85" data-width="file" aria-label="عرض فایل"><output></output></label>
        <label class="vp-width-setting" data-split-setting hidden><span>ارتفاع حاضران</span> <input type="range" data-height aria-label="ارتفاع حاضران نسبت به چت"><output></output></label>
        <button type="button" data-reset-width>اندازهٔ پیش‌فرض</button>
        <p>رنگ‌های حالت روشن و تاریک جدا ذخیره می‌شوند.</p>
        <div class="vp-color-grid">${Object.entries(colors).map(([name,label])=>`<label>${label}<input type="color" data-color="${name}" aria-label="${label.startsWith('رنگ') ? label : 'رنگ '+label}"></label>`).join('')}</div>
        <button type="button" data-reset-colors>رنگ‌های پیش‌فرض این حالت</button>`;
      document.body.append(panel);
      button.addEventListener('click',()=>{if(window.VadanaControls.toggle(panel,button))syncInputs();});
      panel.querySelector('[data-close]').addEventListener('click',close);
      panel.querySelector('[data-reset-width]').addEventListener('click',()=>{ if (columns) {delete settings.columnsRatio;delete settings.membersRatio;} else {delete settings.sideRatio; if(split)delete settings.attendeesRatio;} save(); sync(); });
      panel.querySelector('[data-reset-colors]').addEventListener('click',()=>{ if (settings.palettes) delete settings.palettes[settings.dark ? 'dark' : 'light']; save(); sync(); });
      panel.addEventListener('input', event=>{
        const el = event.target;
        if (el.dataset.color && validColor(el.value)) {
          settings.palettes ||= {}; const mode = settings.dark ? 'dark' : 'light'; settings.palettes[mode] ||= {};
          settings.palettes[mode][el.dataset.color] = el.value; save(); applyColors();
        }
        if (el.dataset.width) setWidth(window.innerWidth * (el.dataset.width === 'chat' ? +el.value : 100 - +el.value) / 100);
        if (el.hasAttribute('data-height')) setSplit(+el.value);
      });
      handle = document.createElement('div'); handle.id = 'vp-column-resizer'; handle.tabIndex = 0;
      handle.setAttribute('role','separator'); handle.setAttribute('aria-orientation','vertical');
      handle.setAttribute('aria-label','تغییر عرض چت و فایل'); handle.setAttribute('aria-valuemin','15'); handle.setAttribute('aria-valuemax','85');
      handle.title = 'برای تغییر عرض چت و فایل بکشید؛ کلیدهای چپ و راست هم کار می‌کنند.';
      document.body.append(handle);
      rowHandle = document.createElement('div'); rowHandle.id = 'vp-row-resizer'; rowHandle.tabIndex = 0; rowHandle.hidden = true;
      rowHandle.setAttribute('role','separator'); rowHandle.setAttribute('aria-orientation','horizontal');
      rowHandle.setAttribute('aria-label','تغییر ارتفاع حاضران و چت');
      rowHandle.title = 'برای تغییر ارتفاع حاضران و چت، این مرز را بالا یا پایین بکشید';
      rowHandle.style.height = `${gap}px`;
      document.body.append(rowHandle);
      rowHandle.addEventListener('keydown',event=>{
        const keys = columns ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown'];
        if (!split || ![...keys,'Home','End'].includes(event.key)) return;
        event.preventDefault();event.stopPropagation();
        const step = (event.key === keys[1] ? 1 : -1) * (columns || split.usersFirst ? 2 : -2);
        setSplit(event.key === 'Home' ? split.min : event.key === 'End' ? split.max : split.percent + step);
      });
      for (const grip of [handle,rowHandle]) {
        grip.addEventListener('pointerdown',event=>{
          if (event.button !== 0 || drag) return;
          event.preventDefault();
          drag = {id:event.pointerId,grip,x:event.clientX,y:event.clientY,percent:split?.percent};
          grip.setPointerCapture(drag.id);
          root.classList.add(grip === rowHandle && !columns ? 'vp-resizing-rows' : 'vp-resizing');
        });
        for(const name of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(name,endDrag);
      }
      window.addEventListener('pointermove',moveDrag); window.addEventListener('pointerup',endDrag); window.addEventListener('blur',endDrag);
      handle.addEventListener('keydown',event=>{ if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const current = columns ? desiredWidth() : document.querySelector('[data-vp-pod=chat]').getBoundingClientRect().width; setWidth(current + (event.key === 'ArrowLeft' ? 16 : -16)); } });
      window.addEventListener('resize',sync);
      sync();
    }
    function moveDrag(event) {
      if (!drag || drag.id !== event.pointerId) return;
      if (!(event.buttons & 1)) { endDrag(); return; }
      if (drag.grip === rowHandle) {
        if (!split || expandedChat()) return endDrag();
        const delta = columns ? (event.clientX - drag.x) * 100 / split.space : (event.clientY - drag.y) / split.space * (split.usersFirst ? 100 : -100);
        if (Math.round(drag.percent + delta) !== split.percent) setSplit(drag.percent + delta,false);
        return;
      }
      setWidth(window.innerWidth - event.clientX);
    }
    function endDrag(event) {
      if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.id)) return;
      const {id,grip} = drag; drag = undefined; root.classList.remove('vp-resizing','vp-resizing-rows');
      if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
      if (grip === rowHandle) save();
    }
    function sync() { if (!dead) { applyColors(); syncGeometry(); } }
    return { mount, sync, destroy() {
      dead = true; syncHint(null); close();button?.remove(); panel?.remove(); handle?.remove(); rowHandle?.remove();
      window.removeEventListener('resize',sync);
      endDrag(); window.removeEventListener('pointermove',moveDrag); window.removeEventListener('pointerup',endDrag); window.removeEventListener('blur',endDrag);
      for (const pod of managed) clearPod(pod);
      for (const name of Object.keys(colors)) root.style.removeProperty(`--vp-${name}`);
      root.style.removeProperty('--vp-chat-width');root.style.removeProperty('--vp-chat-bottom');root.classList.remove('vp-resizing');
    } };
  } };
})();
