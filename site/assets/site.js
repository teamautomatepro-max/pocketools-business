// Pocketools Business: source tags, lead forms and buy links. Plain JavaScript, no libraries.
(function () {
  var KEY = 'ptb_src';
  var params = new URLSearchParams(location.search);
  var src = params.get('src');
  try {
    if (src) localStorage.setItem(KEY, src.slice(0, 80));
    src = localStorage.getItem(KEY) || '';
  } catch (e) { src = src || ''; }

  // Buy links. Fill in a Gumroad link here once the product exists; until then the button goes to /book.
  var BUY = window.PTB_BUY || {};
  document.querySelectorAll('a[data-buy]').forEach(function (a) {
    var link = BUY[a.getAttribute('data-buy')];
    if (link) {
      a.href = link + (src ? (link.indexOf('?') < 0 ? '?' : '&') + 'utm_source=' + encodeURIComponent(src) : '');
    }
  });

  document.querySelectorAll('form.lead').forEach(function (form) {
    var add = function (name, value) {
      var i = form.querySelector('input[name="' + name + '"]');
      if (!i) { i = document.createElement('input'); i.type = 'hidden'; i.name = name; form.appendChild(i); }
      if (!i.value) i.value = value;
    };
    add('source', src);
    add('page', location.pathname);

    var msg = form.querySelector('.form-msg');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = String(v); });
      if (btn) btn.disabled = true;
      if (msg) { msg.className = 'form-msg'; msg.textContent = 'Sending...'; }
      fetch('/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
        .then(function (res) {
          if (res.ok) {
            form.reset();
            if (msg) { msg.className = 'form-msg ok'; msg.textContent = form.getAttribute('data-ok') || 'Thanks! Check your inbox.'; }
            var reveal = form.getAttribute('data-reveal');
            if (reveal) { var el = document.getElementById(reveal); if (el) { el.hidden = false; el.focus && el.focus(); } }
          } else {
            var t = res.error === 'bad_email' ? 'That email address doesn\u2019t look right.' : 'Something went wrong. Please try again, or book a call below.';
            if (msg) { msg.className = 'form-msg err'; msg.textContent = t; }
          }
        })
        .catch(function () { if (msg) { msg.className = 'form-msg err'; msg.textContent = 'No connection. Please try again.'; } })
        .then(function () { if (btn) btn.disabled = false; });
    });
  });
})();
