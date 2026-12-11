/* watch: klasör izleme — seçilen klasöre bırakılan kitaplar rafa kendiliğinden eklenir. */
(() => {
  const { h, $ } = App;
  let st = { path: null, display: '', exists: false, count: 0, lastScan: null, scanning: false };
  let pop = null, busy = false;

  const btn = h('button', { id: 'btn-watch', title: 'İzlenen klasör: içine bırakılan kitaplar rafa eklenir', onclick: e => { e.stopPropagation(); toggle(); } },
    h('span', { class: 'watch-mark' }), 'Klasör izle');
  const head = $('.head-btns');
  if (!head) return;
  head.insertBefore(btn, $('#btn-open'));

  function mark() {
    btn.classList.toggle('watching', !!st.path);
    btn.classList.toggle('missing', !!st.path && !st.exists);
    btn.classList.toggle('on', !!pop);
  }

  function when(t) {
    if (!t) return 'henüz taranmadı';
    const d = new Date(t * 1000), now = new Date();
    const hm = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return 'bugün ' + hm;
    return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }) + ' ' + hm;
  }

  // Uzun yolu baştan kısalt: klasörün adı her zaman görünsün.
  function shorten(p, max = 40) {
    if (p.length <= max) return p;
    const tail = p.slice(-(max - 1)), i = tail.indexOf('/');
    return '…' + (i > 0 && i < 16 ? tail.slice(i) : tail);
  }

  function apply(s) {
    if (!s || typeof s !== 'object') return;
    st = { ...st, ...s };
    mark();
    if (pop) render();
  }

  async function call(cmd, args) {
    if (busy) return null;
    busy = true;
    if (pop) render();
    try {
      const r = await App.api(cmd, args || {});
      busy = false;
      apply(r);
      return r;
    } catch (e) {
      busy = false;
      if (pop) render();
      App.toast(String((e && e.message) || e || 'Klasör izlenemedi'));
      return null;
    }
  }

  async function pick() {
    const before = st.path;
    const r = await call('watchPick');
    if (r && r.path && r.path !== before && !r.added) App.toast('Klasör izleniyor: ' + r.display);
  }
  async function scanNow() {
    const r = await call('watchScan');
    if (!r) return;
    if (!r.exists) App.toast('Klasör bulunamadı');
    else if (!r.added) App.toast('Yeni kitap yok');
  }
  async function stop() {
    const r = await call('watchSet', { path: '' });
    if (r) App.toast('Klasör izleme bırakıldı; raftaki kitaplar duruyor');
  }

  function render() {
    if (!pop) return;
    const kids = [h('div', { class: 'watch-kicker' }, 'İzlenen klasör')];
    if (!st.path) {
      kids.push(
        h('p', { class: 'watch-note' }, 'Bir klasör seç; içine bıraktığın EPUB, PDF, TXT ve MD dosyaları rafa kendiliğinden eklensin.'),
        h('div', { class: 'watch-btns' }, h('button', { disabled: busy, onclick: pick }, 'Klasör seç…')));
    } else {
      kids.push(
        h('div', { class: 'watch-path', title: st.path }, shorten(st.display || st.path)),
        st.exists
          ? h('div', { class: 'watch-info' },
              h('span', null, st.count ? `${st.count} kitap bu klasörden geldi` : 'Bu klasörden henüz kitap gelmedi'),
              h('span', null, busy || st.scanning ? 'Taranıyor…' : 'Son tarama: ' + when(st.lastScan)))
          : h('div', { class: 'watch-info watch-missing' },
              h('span', null, '! Klasör bulunamadı (silinmiş ya da bağlı değil).'),
              h('span', null, 'Geri geldiğinde izleme kendiliğinden sürer.')),
        h('div', { class: 'watch-btns' },
          h('button', { disabled: busy, onclick: pick }, 'Klasör seç…'),
          h('button', { disabled: busy || !st.exists, onclick: scanNow }, 'Şimdi tara'),
          h('button', { disabled: busy, onclick: stop }, 'İzlemeyi bırak')));
    }
    pop.replaceChildren(...kids);
  }

  function place() {
    if (!pop) return;
    const r = btn.getBoundingClientRect();
    const w = Math.min(380, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.top = Math.round(r.bottom + 8) + 'px';
    pop.style.left = Math.round(App.clamp(r.right - w, 12, innerWidth - w - 12)) + 'px';
  }

  function open() {
    if (pop) return;
    pop = h('div', { id: 'watch-pop', onclick: e => e.stopPropagation() });
    document.body.append(pop);
    render(); place(); mark();
    App.api('watchStatus').then(apply).catch(() => {});
  }
  function close() {
    if (!pop) return;
    pop.remove(); pop = null; mark();
  }
  function toggle() { if (pop) close(); else open(); }

  document.addEventListener('click', close);
  addEventListener('resize', place);
  App.on('open', close);
  App.on('key', e => {
    if (pop && e.key === 'Escape') { close(); return true; }
  });
  App.on('cmd', name => {
    if (name !== 'watch') return;
    if (App.cur) App.toast('İzlenen klasör ayarı kitap rafında: “Klasör izle” düğmesi (⌘L ile rafa dön)');
    else toggle();
    return true;
  });
  App.on('native', msg => {
    if (msg.type !== 'watch') return;
    apply(msg);
    // Kitap açıkken çekirdek 'added' için bildirim gösterir; rafta sessizce yeniler — orada biz haber verelim.
    if (msg.added > 0 && !App.cur && !busy) {
      App.toast(msg.added === 1 ? 'İzlenen klasörden 1 kitap rafa eklendi' : `İzlenen klasörden ${msg.added} kitap rafa eklendi`);
    }
  });

  App.watch = { open, close, toggle, get status() { return st; } };
  App.api('watchStatus').then(apply).catch(() => {});
})();
