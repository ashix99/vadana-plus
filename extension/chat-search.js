/* Search the shared recording list, or received native messages in live rooms. */
(() => {
  'use strict';
  function normalize(text) {
    return String(text).normalize('NFKC').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
      .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u0640\u200c\u200d\u200e\u200f]/g, '')
      .replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa');
  }
  function create(isExpanded, options={}) {
    const canSearch = () => !!options.getArea || isExpanded();
    let pod, area, button, panel, input, count, previous, next, observer, timer;
    let open = false, queryText = '', matches = [], current = -1;
    const digits = number => number.toLocaleString('en-US');
    function clearMarks() {
      for (const el of matches) el.classList.remove('vp-chat-hit', 'vp-chat-current');
      matches = []; current = -1;
    }
    function status() {
      const text = !normalize(input.value) ? (options.scopeLabel||'جست‌وجو در پیام‌های دریافت‌شده') : matches.length ? `${digits(current + 1)} از ${digits(matches.length)} پیام` : 'نتیجه‌ای پیدا نشد';
      if (count.textContent !== text) count.textContent = text;
      previous.disabled = next.disabled = matches.length === 0;
    }
    function move(delta, scroll = true) {
      if (!matches.length) return;
      matches[current]?.classList.remove('vp-chat-current');
      current = (current + delta + matches.length) % matches.length;
      const el = matches[current];
      el.classList.add('vp-chat-current');
      if (scroll && el.isConnected) {
        const r = el.getBoundingClientRect(), bounds = area.getBoundingClientRect();
        area.scrollTo({ top: Math.max(0, area.scrollTop + r.top - bounds.top - (area.clientHeight - r.height) / 2), behavior: 'smooth' });
      }
      status();
    }
    function refresh(scroll = false) {
      if (!input) return;
      const selected = matches[current];
      clearMarks();
      const query = normalize(input.value);
      if (open && canSearch() && query) {
        matches = [...area.querySelectorAll(options.messageSelector||'[id=chatIndividualMessage]')].filter(el => normalize(el.textContent).includes(query));
        for (const el of matches) el.classList.add('vp-chat-hit');
        current = matches.indexOf(selected);
        if (current < 0) current = 0;
        if (matches.length) move(0, scroll);
      }
      status();
    }
    function closed(){
      clearTimeout(timer);
      open = false;
      clearMarks();
    }
    function close(focus = true) {
      window.VadanaControls.close(panel,focus&&canSearch());
    }
    function toggle() {
      if (open) return close();
      open = true;window.VadanaControls.show(panel,button,closed);
      input.focus(); refresh(true);
    }
    function detach() {
      close(false);
      clearTimeout(timer); observer?.disconnect(); clearMarks();
      button?.remove(); panel?.remove();
      button = panel = input = count = previous = next = undefined;
      area = pod = undefined;
      open=false;
    }
    function mount(nextArea) {
      const reopen = open && canSearch();
      detach();
      area = nextArea;
      pod = area.closest('[id^=connectPod]');
      const recording = area.closest('#vp-recording-chat');
      const controls = recording?.querySelector('.vp-chat-follow-tools') || pod?.querySelector('[class^=podControls--]');
      const content = pod?.querySelector(':scope > [class^=podContent--]');
      if (!controls || (!recording && !content)) return;
      button = document.createElement('button');
      button.type = 'button'; button.className = 'vp-chat-search-toggle';
      if (recording) button.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l5 5"/></svg>';
      else button.textContent = 'جست‌وجو';
      button.setAttribute('aria-label', 'جست‌وجو در چت');
      button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-controls', 'vp-chat-search-panel');
      button.addEventListener('click', toggle); controls.append(button);
      panel = document.createElement('div'); panel.id = 'vp-chat-search-panel'; panel.dir = 'rtl'; panel.hidden = true;
      panel.setAttribute('role', 'search'); panel.setAttribute('aria-label', 'جست‌وجوی پیام‌های چت');
      panel.innerHTML = `<div class="vp-chat-search-row"><input type="search" aria-label="متن جست‌وجوی چت" placeholder="متن یا نام فرستنده…" autocomplete="off" spellcheck="false"><button type="button" data-search="close" aria-label="بستن جست‌وجوی چت" title="بستن جست‌وجو">بستن</button></div><div class="vp-chat-search-row"><span role="status" aria-live="polite"></span><button type="button" data-search="previous" aria-label="نتیجهٔ قبلی">↑ قبلی</button><button type="button" data-search="next" aria-label="نتیجهٔ بعدی">↓ بعدی</button></div>`;
      if (recording) recording.insertBefore(panel, area);
      else pod.insertBefore(panel, content);
      input = panel.querySelector('input'); count = panel.querySelector('[role=status]');
      input.value = queryText;
      previous = panel.querySelector('[data-search=previous]'); next = panel.querySelector('[data-search=next]');
      previous.addEventListener('click', () => move(-1)); next.addEventListener('click', () => move(1));
      panel.querySelector('[data-search=close]').addEventListener('click', () => close());
      input.addEventListener('input', () => { queryText = input.value; clearTimeout(timer); timer = setTimeout(() => refresh(true), 120); });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
      });
      observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => refresh(false), 120); });
      observer.observe(area, { childList: true, subtree: true, characterData: true });
      open=reopen;
      if(open)window.VadanaControls.show(panel,button,closed);
      refresh(false);
    }
    return {
      sync() {
        if (!canSearch() && open) close(false);
        const nextArea = options.getArea?.() || (!options.getArea&&document.querySelector('#chatContentArea'));
        if (!nextArea) { if (button) detach(); area = undefined; return; }
        if (nextArea !== area || !button?.isConnected || !panel?.isConnected) mount(nextArea);
        if (!button) return;
        button.hidden = !canSearch();
        if (!canSearch() && open) close(false);
      },
      destroy() { detach(); }
    };
  }
  window.VadanaChatSearch = { create, normalize };
})();
