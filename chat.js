/* The site assistant. Self-mounting: add <script src="/chat.js" defer></script>
   and this draws its own button, panel and styles. It never touches the page. */
(function () {
  'use strict';
  if (window.__maiChatLoaded) return;
  window.__maiChatLoaded = true;

  /* One place for the name. Change this line to rename the assistant everywhere. */
  var NAME = 'Personal AI';

  var CSS = '/chat.css';
  var MARK = '<span class="mai-mark" aria-hidden="true"><svg viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg">'
    + '<rect x="22" y="22" width="212" height="212" rx="64" stroke="currentColor" stroke-width="12"/>'
    + '<path d="M92 90h72l-72 76h72" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<circle cx="192" cy="70" r="13" fill="currentColor"/></svg></span>';
  var MIC = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">'
    + '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>';

  var history = [];
  var busy = false;
  var ready = null;
  var recorder = null;
  var chunks = [];

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function mount() {
    if (!document.querySelector('link[data-mai-chat]')) {
      var link = el('link');
      link.rel = 'stylesheet';
      link.href = CSS;
      link.setAttribute('data-mai-chat', '');
      document.head.appendChild(link);
    }

    var launch = el('button', '', MARK + '<span>' + NAME + '</span>');
    launch.id = 'mai-launch';
    launch.type = 'button';
    launch.setAttribute('aria-label', 'Open ' + NAME);

    var wrap = el('div');
    wrap.id = 'mai-wrap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', NAME);
    wrap.innerHTML =
      '<header>' + MARK +
      '<span><span class="t">' + NAME + '</span><br><span class="s">Built by Mohammed Zahir Siddiqui</span></span>' +
      '<button class="x" type="button" aria-label="Close the chat">&times;</button></header>' +
      '<div id="mai-log" role="log" aria-live="polite"></div>' +
      '<div id="mai-foot">' +
        '<form id="mai-form">' +
          '<input id="mai-in" type="text" autocomplete="off" placeholder="Or type your question" aria-label="Your message">' +
          '<button id="mai-send" type="submit">Send</button>' +
        '</form>' +
        '<div id="mai-switch">' +
          '<button id="mai-mic" type="button" aria-pressed="false" aria-label="Talk to ' + NAME + '">' + MIC + '</button>' +
          '<span id="mai-state" aria-live="polite">Tap to speak</span>' +
        '</div>' +
      '</div>';

    document.body.appendChild(launch);
    document.body.appendChild(wrap);

    var log = wrap.querySelector('#mai-log');
    var form = wrap.querySelector('#mai-form');
    var input = wrap.querySelector('#mai-in');
    var send = wrap.querySelector('#mai-send');
    var mic = wrap.querySelector('#mai-mic');
    var stateLabel = wrap.querySelector('#mai-state');
    var greetedAloud = false;
    var speakWarned = false;

    function setState(text, mode) {
      stateLabel.textContent = text;
      stateLabel.className = mode || '';
      mic.setAttribute('data-mode', mode || 'idle');
    }

    /* Speech comes from the server: Gemini's own voice, not the phone's robot voice.
       The browser voice is kept only as a fallback and is never mentioned. */
    var player = new Audio();
    player.preload = 'auto';
    var playerUrl = null;
    var unlocked = false;

    var SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';

    function unlockAudio() {
      if (unlocked) return;
      unlocked = true;
      try { player.src = SILENCE; player.play().catch(function () {}); } catch (e) {}
    }

    function stopSpeech() {
      try { player.pause(); } catch (e) {}
      try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    }

    function browserVoice(text, done) {
      if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') { if (done) done(); return; }
      try {
        var u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-IN';
        u.rate = 1.02;
        u.onend = function () { if (done) done(); };
        u.onerror = function () { if (done) done(); };
        window.speechSynthesis.speak(u);
      } catch (e) { if (done) done(); }
    }

    function splitSentences(text) {
      var parts = String(text).replace(/\s+/g, ' ').match(/[^.!?\u0964]+[.!?\u0964]*/g) || [String(text)];
      var out = [], buf = '';
      for (var i = 0; i < parts.length; i++) {
        buf += parts[i];
        if (buf.trim().length > 70) { out.push(buf.trim()); buf = ''; }
      }
      if (buf.trim()) out.push(buf.trim());
      return out.length ? out : [String(text)];
    }

    function clipFor(sentence) {
      return fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ text: sentence })
      }).then(function (r) { if (!r.ok) throw new Error('tts ' + r.status); return r.blob(); });
    }

    /* Speak the first sentence as soon as it is ready, then play the rest back to
       back while the next clip is already being fetched. */
    function splitSentences(text) {
      var parts = String(text).replace(/\s+/g, ' ').match(/[^.!?\u0964]+[.!?\u0964]*/g) || [String(text)];
      var out = [], buf = '';
      for (var i = 0; i < parts.length; i++) {
        buf += parts[i];
        if (buf.trim().length > 70) { out.push(buf.trim()); buf = ''; }
      }
      if (buf.trim()) out.push(buf.trim());
      return out.length ? out : [String(text)];
    }

    function clipFor(sentence) {
      return fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ text: sentence })
      }).then(function (r) { if (!r.ok) throw new Error('tts ' + r.status); return r.blob(); });
    }

    /* Speak the first sentence as soon as it lands, then the rest back to back
       while the next clip is already being fetched. */
    function speak(text, done) {
      stopSpeech();
      var list = splitSentences(text);
      var i = 0, finished = false, started = false;
      function finish() { if (!finished) { finished = true; if (done) done(); } }
      var pending = clipFor(list[0]);
      function playNext() {
        if (i >= list.length) return finish();
        var current = pending;
        i++;
        pending = i < list.length ? clipFor(list[i]) : null;
        current.then(function (blob) {
          if (playerUrl) { try { URL.revokeObjectURL(playerUrl); } catch (e) {} }
          playerUrl = URL.createObjectURL(blob);
          player.src = playerUrl;
          player.onended = playNext;
          player.onerror = function () { browserVoice(list.slice(i - 1).join(' '), finish); };
          if (!started) { started = true; if (window.__timing) window.__timing.audio = Date.now(); }
          var pr = player.play();
          if (pr && pr.catch) pr.catch(function () { browserVoice(list.slice(i - 1).join(' '), finish); });
        }).catch(function () { browserVoice(text, finish); });
      }
      playNext();
      setTimeout(finish, 45000);
    }

    function add(kind, text) {
      var m = el('div', 'mai-msg ' + kind, null);
      m.textContent = text;
      log.appendChild(m);
      log.scrollTop = log.scrollHeight;
      return m;
    }

    function open() {
      wrap.classList.add('on');
      launch.style.display = 'none';
      input.focus();
      if (!history.length) greet();
    }
    function close() {
      wrap.classList.remove('on');
      launch.style.display = '';
      stopRecording(true);
      stopSpeech();
    }

    function greet() {
      add('ai', 'Hi. Ask me about Maria, the free build, or Sukhvaan. Tap the mic to talk, or type. I am built by Mohammed Zahir Siddiqui, and he owns this whole site.');
      if (ready === false) {
        add('note', 'The assistant is not switched on yet. Zahir turns it on from his admin area by pasting his own Gemini key, which is kept on a server and never in this page. Until then, message him on WhatsApp.');
      }
    }

    fetch('/api/state', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) { ready = !!(d && d.chatReady); })
      .catch(function () { ready = false; });

    launch.addEventListener('click', open);
    wrap.querySelector('.x').addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });

    function sendText(text, fromVoice) {
      if (!text || busy) return;
      add('me', text);
      history.push({ role: 'user', text: text });
      busy = true;
      send.disabled = true;
      mic.disabled = true;
      var pending = add('ai', '…');

      fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ messages: history.slice(-12) })
      })
        .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
        .then(function (res) {
          if (res.status === 200 && res.d && res.d.ok) {
            pending.textContent = res.d.reply;
            if (window.__timing && !window.__timing.reply) window.__timing.reply = Date.now();
            history.push({ role: 'assistant', text: res.d.reply });
            if (fromVoice) { setState('Answering…', 'speaking'); speak(res.d.reply, function () { setState('Tap to speak', 'idle'); }); }
          } else if (res.status === 503) {
            pending.className = 'mai-msg note';
            pending.textContent = 'The assistant is not switched on yet. Zahir turns it on from his admin area, and until then you can message him on WhatsApp.';
          } else {
            pending.className = 'mai-msg note';
            var why = String((res.d && res.d.error) || '');
            pending.textContent = /quota|exceeded|rate limit/i.test(why)
              ? 'The assistant has used up its free allowance for today. It comes back tomorrow. You can message Zahir on WhatsApp in the meantime.'
              : 'That did not go through. Try again in a moment.';
          }
        })
        .catch(function () {
          pending.className = 'mai-msg note';
          pending.textContent = 'That did not go through. Check the connection and try again.';
        })
        .then(function () {
          busy = false;
          send.disabled = false;
          mic.disabled = false;
          log.scrollTop = log.scrollHeight;
          if (!fromVoice) input.focus();
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text || busy) return;
      input.value = '';
      sendText(text, false);
    });

    /* ---- the mic ---- */

    function micMessage(text) { add('note', text); }

    function stopRecording(silent) {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      mic.classList.remove('rec');
      mic.setAttribute('aria-pressed', 'false');
      if (!silent) setState('Sending…', 'sending');
      else setState('Tap to speak', 'idle');
      if (silent) chunks = [];
    }

    function startRecording() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        micMessage('This browser cannot record. Type instead, or use Chrome or Safari on your phone.');
        return;
      }
      navigator.mediaDevices.getUserMedia({ audio: true })
        .then(function (stream) {
          var type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].filter(function (t) {
            return window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(t);
          })[0];
          chunks = [];
          recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
          recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
          recorder.onstop = function () {
            stream.getTracks().forEach(function (t) { t.stop(); });
            if (!chunks.length) return;
            var blob = new Blob(chunks, { type: chunks[0].type || 'audio/webm' });
            chunks = [];
            transcribe(blob);
          };
          recorder.start();
          mic.classList.add('rec');
          mic.setAttribute('aria-pressed', 'true');
          setState('Listening… tap to stop', 'listening');
          var hint = add('note', 'Listening… tap the mic again when you have finished.');
          hint.id = 'mai-listening';
          setTimeout(function () { if (recorder && recorder.state === 'recording') stopRecording(false); }, 20000);
        })
        .catch(function (err) {
          var name = err && err.name ? err.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') {
            micMessage('The microphone is blocked. Allow the mic for this site in your browser settings, then tap the mic again. You can always type instead.');
          } else if (name === 'NotFoundError') {
            micMessage('No microphone found on this device. You can type instead.');
          } else {
            micMessage('The microphone did not start. You can type instead.');
          }
          mic.classList.remove('rec');
          setState('Tap to speak', 'idle');
        });
    }

    function transcribe(blob) {
      var listening = document.getElementById('mai-listening');
      if (listening) listening.remove();
      var thinking = add('note', 'Hearing you…');
      fetch('/api/voice', { method: 'POST', headers: { 'content-type': blob.type || 'audio/webm' }, body: blob })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          thinking.remove();
          if (d && d.ok && d.transcript) { if (window.__timing) window.__timing.transcript = Date.now(); sendText(d.transcript, true); }
          else micMessage((d && d.error) || 'I did not catch that. Try again.');
        })
        .catch(function () {
          thinking.remove();
          micMessage('The recording did not reach the server. Try again.');
          setState('Tap to speak', 'idle');
        });
    }

    mic.addEventListener('click', function () {
      if (busy) return;
      if (recorder && recorder.state === 'recording') { stopRecording(false); return; }
      stopSpeech();
      unlockAudio();
      if (!window.__timing) window.__timing = { tap: Date.now() };
      if (!greetedAloud) {
        greetedAloud = true;
        setState('One moment…', 'speaking');
        var started = false;
        function afterGreeting() { if (!started) { started = true; startRecording(); } }
        speak('Welcome to Mohammed Zahir Siddiqui\u2019s website. I am his assistant. Just speak, and I will answer.', afterGreeting);
        setTimeout(afterGreeting, 7000);
        return;
      }
      startRecording();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
