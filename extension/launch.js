// Isolated world. Keep the original browser action and React-owned nodes intact.
(() => {
  'use strict';
  const frame = /^\/common\/meetinghtml\//i.test(location.pathname);
  if (!frame && !(/^\/[\w-]+\/$/.test(location.pathname) && new URLSearchParams(location.search).has('session'))) return;
  const curtain = '[class*="connectCurtain--"]';
  const titleFields = '#launchMeetingPage .meeting-name, #launchMeetingOptionsPage .message-1';
  const loading = 'کلاس شما در حال بارگذاری است';
  // Pass one explicit entry request to the same-origin recording frame only.
  // A reload, a live meeting or a later pause must never start playback.
  const startSelector = 'button#play-recording-shim-button';
  function requestStart(event) {
    if (!event.isTrusted || /^\/VDNS/i.test(location.pathname)) return;
    document.documentElement.dataset.vpEnterUntil = String(Date.now()+60000);
  }
  function directEntry() {
    if (!frame || window.frameElement?.id !== 'html-meeting-frame') return;
    const host = window.top.document.documentElement;
    const deadline = Number(host.dataset.vpEnterUntil);
    if (!(deadline > Date.now()) || !host.hasAttribute('data-vp-boot')) return;
    delete host.dataset.vpEnterUntil;
    const watcher = new MutationObserver(check);
    const timeout = setTimeout(finish, deadline-Date.now());
    let view;
    function clearView(){
      view?.box.remove();
      view = undefined;
      document.documentElement?.removeAttribute('data-vp-entering');
    }
    function render(panel,bar) {
      if (!view) {
        const box = element('section','vp-entry-loader');
        box.dir = 'rtl';
        box.lang = 'fa';
        const title = element('div','vp-entry-title',findName(panel) || 'در حال آماده‌سازی کلاس');
        const status = element('div','vp-entry-status','پخش کلاس پس از بارگذاری خودکار شروع می‌شود.');
        status.setAttribute('role','status');
        const track = element('div','vp-entry-track');
        track.setAttribute('role','progressbar');
        track.setAttribute('aria-label','بارگذاری کلاس');
        const number = element('span','vp-entry-number');
        number.dir = 'ltr';
        number.setAttribute('aria-hidden','true');
        box.append(element('div','vp-brand','وادانا پلاس'),title,status,track,number);
        view = {box,track,number};
        document.body.append(box);
      }
      const percent = progressPercent(bar);
      if (view.percent === percent) return;
      view.percent = percent;
      view.number.textContent = percent === null ? '' : percent+'%';
      if (percent === null) view.track.removeAttribute('aria-valuenow');
      else {
        view.track.setAttribute('aria-valuenow',String(percent));
        view.track.style.setProperty('--vp-progress',percent+'%');
      }
    }
    function finish() {
      watcher.disconnect();
      clearTimeout(timeout);
      document.removeEventListener('click',manual,true);
      clearView();
    }
    function manual(event) {
      if (event.target.closest?.(startSelector)) finish();
    }
    function check() {
      const root = document.documentElement;
      if (!host.hasAttribute('data-vp-boot') || Date.now() >= deadline) return finish();
      if (!root?.hasAttribute('data-vp-boot')) return clearView();
      const start = document.querySelector(startSelector);
      const panel = document.querySelector(curtain);
      if (!start && panel?.querySelector('[class*=preparingMessage--]') &&
          panel.getClientRects().length && !document.querySelector('[role=alert],[role=dialog],'+curtain+' :is(button,input)')) {
        render(panel,panel.querySelector('[role=progressbar],progress'));
        root.setAttribute('data-vp-entering','');
      } else if (view) clearView();
      if (!start || start.disabled || start.getAttribute('aria-disabled') === 'true') return;
      finish();
      start.click();
    }
    document.addEventListener('click',manual,true);
    watcher.observe(document,{subtree:true,childList:true,attributeFilter:['data-vp-boot','disabled','aria-disabled','value','max','aria-valuenow','aria-valuemax','aria-valuemin','style','hidden','class']});
    watcher.observe(host,{attributeFilter:['data-vp-boot']});
    check();
  }
  directEntry();
  function progressPercent(bar) {
    if (!bar) return null;
    const native = bar.tagName === 'PROGRESS';
    const raw = bar.getAttribute(native?'value':'aria-valuenow');
    const min = native ? 0 : Number(bar.getAttribute('aria-valuemin') ?? 0);
    const max = Number(bar.getAttribute(native?'max':'aria-valuemax') ?? (native?1:100));
    if (!raw?.trim() || !Number.isFinite(Number(raw)) || !Number.isFinite(max-min) || max<=min) return null;
    return Math.round(100*Math.max(0,Math.min(1,(Number(raw)-min)/(max-min))));
  }
  function courseName(value) {
    const name = (value || '').trim().replace(/\s+/g,' ').replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)%16))
      .replace(/^(?:Adobe Connect)\s*[-|:]\s*|\s*[-|:]\s*Adobe Connect$/ig,'').trim();
    if (!name || name.length > 200 || /vdns\d|https?:|^(?:adobe connect.*|meeting|loading.*|recording|classroom|room|undefined|null|[\d_-]+)$/i.test(name)
      || (/^[\w-]{10,}$/.test(name) && /\d{4}|\d.*\d.*\d/.test(name))) return '';
    return name;
  }
  function findName(panel) {
    const sources = [panel.querySelector('[class*="meetingName--"]')?.textContent];
    try {
      const host = window.top.document;
      for (const field of host.querySelectorAll(titleFields)) sources.push(field.textContent);
      sources.push(host.title);
    } catch { /* Cross-origin embedding: use only the room label. */ }
    return sources.map(courseName).find(Boolean) || '';
  }
  function element(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function link(label, url) {
    const a = element('a','vp-resource',label);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function footer() {
    const box = element('footer','vp-launch-footer');
    const help = element('div','vp-launch-help','اگر مشکلی دارید، در تلگرام پیام بدهید ');
    const contact = link('@Ashix99','https://t.me/Ashix99');
    contact.dir = 'ltr';
    help.append(contact);
    box.append(link('گیت‌هاب','https://github.com/ashix99/vadana-plus'),
      link('صفحهٔ افزونه در کروم','https://chromewebstore.google.com/detail/lmnpaidmggpiekcofagnhdfbffldacof'),help);
    return box;
  }
  let restore = () => {};
  function decorate(page, action) {
    const intro = element('section','vp-intro');
    intro.dir = 'rtl';
    intro.lang = 'fa';
    const brand = element('div','vp-brand','وادانا پلاس');
    const title = element('h1','vp-course');
    title.dir = 'auto';
    intro.append(brand,title);
    if (!action) {
      intro.append(element('div','vp-progress','لطفاً کمی صبر کنید'));
      page.append(intro);
      return;
    }
    intro.append(element('div','vp-instruction','برای ادامه روی دکمهٔ زیر کلیک کنید'),
      element('div','vp-credit','تقویت‌شده با وادانا پلاس'));
    const row = action.parentElement;
    const links = footer();
    const attrs = ['tabindex','role','aria-label'].map(key=>[key,action.getAttribute(key)]);
    const original = action.textContent;
    action.textContent = 'ورود به کلاس';
    action.setAttribute('aria-label',action.textContent);
    action.tabIndex = 0;
    action.setAttribute('role','button');
    function activate(event) {
      if (!['Enter',' '].includes(event.key) || event.defaultPrevented) return;
      event.preventDefault();
      if (!event.repeat) {
        requestStart(event);
        action.click();
      }
    }
    action.addEventListener('click',requestStart,true);
    action.addEventListener('keydown',activate);
    row.before(intro);
    row.after(links);
    restore = () => {
      action.removeEventListener('click',requestStart,true);
      action.removeEventListener('keydown',activate);
      if (action.textContent === 'ورود به کلاس') action.textContent = original;
      for (const [key,value] of attrs) {
        if (value === null) action.removeAttribute(key);
        else action.setAttribute(key,value);
      }
      intro.remove();
      links.remove();
    };
  }
  let current;
  function refresh() {
    const enabled = document.documentElement?.hasAttribute('data-vp-boot');
    if (frame) {
      for (const panel of document.querySelectorAll(curtain)) {
        const label = panel.querySelector('[class*="meetingName--"]');
        if (label && enabled) label.dataset.vpCourse = findName(panel) || loading;
        else if (label) delete label.dataset.vpCourse;
      }
      return;
    }
    const options = document.getElementById('launchMeetingOptionsPage');
    const wait = document.getElementById('launchMeetingPage');
    const action = enabled && options?.querySelector(':scope > .button-div > a.anchor-link:not([aria-disabled="true"])');
    if (current && (action !== current || !options?.querySelector('.vp-intro'))) {
      restore();
      current = null;
    }
    if (!enabled) {
      if (document.documentElement) delete document.documentElement.dataset.vpEnterUntil;
      wait?.querySelector('.vp-intro')?.remove();
      return;
    }
    if (action && !current) { decorate(options,action); current = action; }
    if (wait && !wait.querySelector('.vp-intro')) decorate(wait);
    if (!wait && !options) return;
    const name = findName(document);
    for (const page of [wait,options]) {
      const heading = page?.querySelector('.vp-course');
      const text = name || (page === wait ? loading : '');
      if (heading && heading.textContent !== text) heading.textContent = text;
    }
  }
  // Ignore normal playback and chat mutations outside the launch screens.
  const region = frame ? curtain : '#launchMeetingPage, #launchMeetingOptionsPage, title';
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (record.attributeName === 'data-vp-boot' || node?.closest(region) ||
          [...record.addedNodes].some(n=>n.nodeType===1 && (n.matches(region) || n.querySelector(region)))) {
        refresh();
        break;
      }
    }
  });
  observer.observe(document,{subtree:true,childList:true,characterData:true,attributeFilter:['data-vp-boot']});
  refresh();
})();
