(function () {
  'use strict';
  // Confirm before destructive form submits.
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute && e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // Live badges, tab title, and a toast when something new arrives.
  var baseTitle = document.title;
  var toast = document.getElementById('toast');
  var lastNotifs = null;
  var timer;

  function setBadge(key, n) {
    document.querySelectorAll('[data-badge="' + key + '"]').forEach(function (el) {
      el.textContent = n;
      el.hidden = !n;
    });
  }

  function poll() {
    if (document.hidden) return;
    fetch('/admin/api/unread', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok || r.redirected) { clearInterval(timer); return null; }
        return r.json();
      })
      .then(function (d) {
        if (!d) return;
        setBadge('messages', d.messages);
        setBadge('notifications', d.notifications);
        document.title = (d.notifications ? '(' + d.notifications + ') ' : '') + baseTitle.replace(/^\(\d+\)\s*/, '');
        if (lastNotifs !== null && d.notifications > lastNotifs && d.latest && toast) {
          toast.textContent = d.latest.title + ': ' + d.latest.body;
          toast.hidden = false;
          setTimeout(function () { toast.hidden = true; }, 8000);
        }
        lastNotifs = d.notifications;
      })
      .catch(function () { /* offline: try again next tick */ });
  }

  poll();
  timer = setInterval(poll, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
})();
