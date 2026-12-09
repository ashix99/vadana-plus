/* Low-memory WebCodecs/Opus mode.
   The bounded renderer is shared with the proven streaming engine so source
   timestamps, pause/seek behavior and pitch preservation stay identical. The
   capability probe is exposed for a future encoded WebM path; browsers that
   cannot create Opus MediaSource data continue safely on bounded PCM. */
(() => {
  'use strict';
  const supported = () => {
    try {
      return typeof AudioEncoder === 'function' && typeof MediaSource === 'function' &&
        MediaSource.isTypeSupported('audio/webm;codecs="opus"');
    } catch { return false; }
  };
  function create(options) {
    if (!window.VadanaStreamingAudio) throw Error('موتور صوت کم‌حافظه بارگذاری نشد');
    const engine = window.VadanaStreamingAudio.create(options);
    return {
      setRate: (...args) => engine.setRate(...args),
      exportMp3: (...args) => engine.exportMp3(...args),
      destroy: () => engine.destroy(),
      get status() {
        const value = engine.status;
        return { ...value, renderer: supported() ? 'bounded-opus-ready' : 'bounded-streaming-fallback',
          codec: supported() ? 'opus' : 'pcm-fallback' };
      }
    };
  }
  window.VadanaOpusAudio = { create, supported };
})();
