/* Ask Maria. Self-mounting: add <script src="/chat.js" defer></script> and this
   draws its own button, panel and styles. It never touches the page's own markup. */
(function () {
  'use strict';
  if (window.__maiChatLoaded) return;
  window.__maiChatLoaded = true;

  var CSS = '/chat.css';
  var MARK = '<span class="mai-mark" aria-hidden="true"><svg viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="22" y="22" width="212" height="212" rx="64" stroke="currentColor" stroke-width="12"/><path d="M92 90h72l-72 76h72" stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/><circle cx="192" cy="70" r="13" fill="currentColor"/></svg></span>';
  var history = [];
  var busy = false;
  var ready = null;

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

    var launch = el('button', '', MARK + '<span>Ask Maria</span>');
    launch.id = 'mai-launch';
    launch.type = 'button';
    launch.setAttribute('aria-label', 'Open the chat assistant');

    var wrap = el('div');
    wrap.id = 'mai-wrap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'Ask Maria');
    wrap.innerHTML =
      '<header>' + MARK +
      '<span><span class="t">Ask Maria</span><br><span class="s">Built by Mohammed Zahir Siddiqui</span></span>' +
      '<button class="x" type="button" aria-label="Close the chat">&times;</button></header>' +
      '<div id="mai-log" role="log" aria-live="polite"></div>' +
      '<form id="mai-form"><input id="mai-in" type="text" autocomplete="off" placeholder="Ask anything about the builds" aria-label="Your message"><button id="mai-send" type="submit">Send</button></form>';

    document.body.appendChild(launch);
    document.body.appendChild(wrap);

    var log = wrap.querySelector('#mai-log');
    var form = wrap.querySelector('#mai-form');
    var input = wrap.querySelector('#mai-in');
    var send = wrap.querySelector('#mai-send');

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
    }

    function greet() {
      add('ai', 'Hi. Ask me about Maria, the free build, or Sukhvaan. I am built by Mohammed Zahir Siddiqui, and he owns this whole site.');
      if (ready === false) {
        add('note', 'The assistant is not switched on yet. Zahir turns it on from his admin area by pasting his own Gemini key, which is kept on a server and never in this page. Until then, message him on WhatsApp.');
      }
    }

    fetch('/api/state', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) { ready = !!(d && d.chatReady); if (wrap.classList.contains('on') && ready === false && history.length === 0) greet(); })
      .catch(function () { ready = false; });

    launch.addEventListener('click', open);
    wrap.querySelector('.x').addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text || busy) return;
      input.value = '';
      add('me', text);
      history.push({ role: 'user', text: text });
      busy = true;
      send.disabled = true;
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
            history.push({ role: 'assistant', text: res.d.reply });
          } else if (res.status === 503) {
            pending.className = 'mai-msg note';
            pending.textContent = 'The assistant is not switched on yet. Zahir turns it on from his admin area, and until then you can message him on WhatsApp.';
          } else {
            pending.className = 'mai-msg note';
            pending.textContent = 'That did not go through. Try again in a moment.';
          }
        })
        .catch(function () {
          pending.className = 'mai-msg note';
          pending.textContent = 'That did not go through. Check the connection and try again.';
        })
        .then(function () {
          busy = false;
          send.disabled = false;
          log.scrollTop = log.scrollHeight;
          input.focus();
        });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
