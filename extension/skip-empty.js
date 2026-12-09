/* Skip confirmed empty recording intervals using the native seek operation. */
(() => {
  'use strict';
  function target(segments, time) {
    if (!Number.isFinite(time)) return null;
    const segment = segments.find(s => s.kind === 'none' && s.audio === false && s.video === false && time >= s.start && time < s.end - 0.001);
    if (!segment || !Number.isFinite(segment.end)) return null;
    return { from: time, to: segment.end, atEnd: segment.end >= segments[segments.length - 1].end - 0.001 };
  }
  function create(controller, getSegments, changed = () => {}) {
    let enabled = false, pending = null, count = 0, skippedSeconds = 0, error = '';
    function complete() {
      count++; skippedSeconds += Math.max(0, pending.to - pending.from);
      const atEnd = pending.atEnd;
      pending = null;
      if (atEnd) controller.pause(true);
      changed();
    }
    return {
      get enabled() { return enabled; },
      get status() { return { enabled, pending: !!pending, count, skippedSeconds, error }; },
      setEnabled(value) { enabled = !!value; pending = null; error = ''; changed(); },
      step(now = Date.now()) {
        if (!enabled || typeof controller.forwardByTime !== 'function') return;
        if (pending) {
          if (controller.currentTime >= pending.to - 0.01) complete();
          else if (now - pending.sent > 5000) { pending = null; enabled = false; error = 'پرش انجام نشد؛ حالت حذف خالی‌ها خاموش شد'; changed(); }
          return;
        }
        if (controller.playState !== 'play' || controller.isSeeking || controller.isSeekingWait) return;
        const plan = target(getSegments(), controller.currentTime);
        if (!plan) return;
        pending = { ...plan, sent: now };
        try {
          // true selects the native original-time path, preserving edited timelines.
          controller.forwardByTime(plan.to, true);
          if (controller.currentTime >= plan.to - 0.01) complete();
        } catch {
          pending = null; enabled = false; error = 'پرش انجام نشد؛ حالت حذف خالی‌ها خاموش شد'; changed();
        }
      },
      destroy() { enabled = false; pending = null; }
    };
  }
  window.VadanaSkipEmpty = { target, create };
})();
