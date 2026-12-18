// app.js — King Skor arayüzü. Görünümler şablon dizgisi üretir; olaylar data-action ile delege edilir.
import {
  HAND_TYPES, TYPE_BY_ID, SUITS, PLAYER_COUNT, DEFAULT_RULES, cloneRules, handsTotal, createGame, makeHand,
  handScores, validateCounts, formatPoints, callerForHand, currentCaller, currentDealer, dealerBefore, openingCaller, turnText, gameTotals, quotaState, availableTypes,
  isFinished, withHand, withHandReplaced, withoutHand, standings, summaryText, speechText, expectedGameTotal,
  kingSeat, outcomes, withCurrentDealer, kozNeeded, gameAvans, withAvans,
} from './rules.js';
import { createStore } from './store.js';
import { analyze, MIN_RANKED_GAMES, FAIR_SHARE } from './analysis.js';
import { nameKey, resolveAlias } from './names.js';
import { toggleSeat, seatOf, addToRoster, removeFromRoster, ensureInRoster, nameKeyOf, avansExcept } from './roster.js';
import { APP_VERSION } from './version.js';
import { createGroupClient } from './group.js';
import { formatCode, inviteText } from './groupcode.js';
import { API_BASE, INVITE, BASBUG } from './config.js';

// ---------- depolama ----------
function safeStorage() {
  try {
    const k = '__king_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return { impl: localStorage, memory: false };
  } catch {
    const m = new Map();
    return {
      impl: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); } },
      memory: true,
    };
  }
}
const storage = safeStorage();
const store = createStore(storage.impl);
// Ortak grup kaydı. Geliştirmede sunucu adresi localStorage ile ezilebilir (king:v1:apiBase); yayında config.js.
const group = createGroupClient({ storage: storage.impl, fetch: (...a) => fetch(...a), apiBase: storage.impl.getItem('king:v1:apiBase') || API_BASE });

// ---------- durum ----------
const state = {
  view: 'home',               // home | new | board | finish | settings | stats
  game: store.loadCurrent(),  // devam eden oyun
  viewGame: null,             // geçmişten salt okunur açılan oyun
  finishedGame: null,         // bitiş ekranı için
  boardMode: 'simple',        // simple | detail
  sheet: null,                // { step: 'type'|'counts', type, counts, trumpSuit, editIndex }
  menuOpen: false,
  draft: { selected: [], caller: 0, adding: false, newName: '', editing: false }, // caller: ilk eli söyleyen koltuk
  settings: null,             // ayarlar ekranı taslağı
  lastTotals: null,           // { id, totals } — kaydedilen elde değişen puanları vurgulamak için
  imageUrl: null,             // paylaşım görseli önizlemesi (object URL)
};

const $app = document.getElementById('app');
const $sheetRoot = document.getElementById('sheet-root');
const $toastRoot = document.getElementById('toast-root');
const $dialogRoot = document.getElementById('dialog-root');

// ---------- yardımcılar ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cls = n => (n < 0 ? 'neg' : n > 0 ? 'pos' : 'zero');
const lower = s => String(s).trim().toLocaleLowerCase('tr-TR');
const fmtDate = iso => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
const activeGame = () => state.viewGame || state.game;
const isStandalone = () => Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true);
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const joinTr = list => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} ve ${list[list.length - 1]}`);
const outcomeTag = kind => (kind === 'king' ? '<span class="tag king">King</span>' : kind === 'out' ? '<span class="tag out">Çıktı</span>' : '<span class="tag sunk">Battı</span>');
const crownSvg = () => '<svg class="crown" viewBox="0 0 64 50" aria-hidden="true"><path d="M5 38 8 13l14 12L32 5l10 20 14-12 3 25Z"/><rect x="6" y="40" width="52" height="7" rx="2.5"/></svg>';

function mcard(typeId, extra = '') {
  const t = TYPE_BY_ID[typeId];
  const textual = typeId === 'el' || typeId === 'koz';
  return `<span class="mcard${t.red ? ' red' : ''}${typeId === 'koz' ? ' koz' : ''}${textual ? ' text' : ''} ${extra}" aria-hidden="true">${esc(t.glyph)}</span>`;
}

function rights(game, seat) {
  const q = quotaState(game);
  const r = game.rules;
  // Kalan hak: içi boş çerçeve. Kullanılan hak: tamamen dolu şekil (alışılmış King skor tablosu dili).
  const circle = used => `<svg class="ri koz${used ? ' used' : ''}" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/></svg>`;
  const tri = used => `<svg class="ri ceza${used ? ' used' : ''}" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.3 13.6H1.7Z"/></svg>`;
  const koz = Array.from({ length: r.kozPerPlayer }, (_, i) => circle(i >= q.kozLeft[seat])).join('');
  const ceza = Array.from({ length: r.cezaPerPlayer }, (_, i) => tri(i >= q.cezaLeft[seat])).join('');
  return `<span class="rights" role="img" aria-label="${q.kozLeft[seat]} koz, ${q.cezaLeft[seat]} ceza hakkı kaldı">${koz}<span></span>${ceza}</span>`;
}

function toast(msg, opts = {}) {
  $toastRoot.querySelectorAll('.toast:not(.sticky)').forEach(t => t.remove()); // aynı anda tek bildirim
  const el = document.createElement('div');
  el.className = opts.sticky ? 'toast sticky' : 'toast';
  el.innerHTML = `<span>${esc(msg)}</span>${opts.label ? `<button data-action="${esc(opts.action)}">${esc(opts.label)}</button>` : ''}`;
  $toastRoot.appendChild(el);
  setTimeout(() => el.remove(), opts.sticky ? 20000 : 2600);
}

let closeDialog = null;
function ask(message, { okLabel = 'Evet', cancelLabel = 'Vazgeç', danger = false } = {}) {
  return new Promise(resolve => {
    closeDialog = value => { $dialogRoot.innerHTML = ''; closeDialog = null; resolve(value); };
    $dialogRoot.innerHTML = `<div class="dialog-backdrop"><div class="dialog" role="alertdialog" aria-modal="true" aria-label="Onay">
      <p>${esc(message)}</p>
      <div class="actions"><button class="btn" data-dialog="no">${esc(cancelLabel)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog="yes">${esc(okLabel)}</button></div>
    </div></div>`;
    $dialogRoot.onclick = e => {
      const b = e.target.closest('[data-dialog]');
      if (b) closeDialog(b.dataset.dialog === 'yes');
      else if (e.target.classList.contains('dialog-backdrop')) closeDialog(false);
    };
    $dialogRoot.querySelector('[data-dialog="no"]').focus();
  });
}

function askText(message, { placeholder = '', okLabel = 'Tamam', value = '', maxLength = 40, autocapitalize = 'words' } = {}) {
  return new Promise(resolve => {
    closeDialog = v => { $dialogRoot.innerHTML = ''; closeDialog = null; resolve(typeof v === 'string' ? v : null); };
    $dialogRoot.innerHTML = `<div class="dialog-backdrop"><form class="dialog" role="dialog" aria-modal="true" aria-label="${esc(message)}">
      <label for="ask-text">${esc(message)}</label>
      <input class="input" id="ask-text" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${maxLength}" autocomplete="off" autocapitalize="${autocapitalize}" spellcheck="false" enterkeyhint="done">
      <div class="actions"><button class="btn" type="button" data-dialog="no">Vazgeç</button><button class="btn btn-primary" type="submit">${esc(okLabel)}</button></div>
    </form></div>`;
    const form = $dialogRoot.querySelector('form');
    const input = form.querySelector('input');
    form.onsubmit = e => { e.preventDefault(); const v = input.value.trim(); if (v) closeDialog(v); };
    $dialogRoot.onclick = e => {
      if (e.target.closest('[data-dialog="no"]') || e.target.classList.contains('dialog-backdrop')) closeDialog(null);
    };
    input.focus();
  });
}

// Oyun sırasında ekran kararmasın (iOS 16.4+ ana ekran uygulamaları ve Android destekler).
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible' && !store.loadFlag('wakeLockOff')) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
}

function choose(message, options) {
  return new Promise(resolve => {
    closeDialog = value => { $dialogRoot.innerHTML = ''; closeDialog = null; resolve(value); };
    $dialogRoot.innerHTML = `<div class="dialog-backdrop"><div class="dialog" role="dialog" aria-modal="true" aria-label="${esc(message)}">
      <p>${esc(message)}</p>
      <div class="choices">${options.map((o, i) => `<button class="btn" data-choice="${i}">${esc(o)}</button>`).join('')}</div>
      <div class="actions" style="grid-template-columns:1fr"><button class="btn btn-ghost" data-choice="-1">Vazgeç</button></div>
    </div></div>`;
    $dialogRoot.onclick = e => {
      const b = e.target.closest('[data-choice]');
      if (b) closeDialog(Number(b.dataset.choice));
      else if (e.target.classList.contains('dialog-backdrop')) closeDialog(-1);
    };
  });
}

function setView(view) {
  state.view = view;
  state.menuOpen = false;
  render();
  window.scrollTo(0, 0);
}

function render() {
  const fn = views[state.view] || views.home;
  $app.innerHTML = fn();
  $app.classList.toggle('readonly', Boolean(state.viewGame));
  renderSheet();
  keepAwake(state.view === 'board' && Boolean(state.game) && !state.viewGame);
}

function renderSheet() {
  if (!state.sheet || !state.game) {
    $sheetRoot.innerHTML = '';
    document.body.style.overflow = '';
    return;
  }
  document.body.style.overflow = 'hidden';
  const { title, inner } = sheetParts();
  // Panel bir kez oluşturulur; +/− dokunuşlarında yalnızca içerik değişir, açılış animasyonu tekrar oynamaz.
  let sheet = $sheetRoot.querySelector('.sheet');
  if (!sheet) {
    $sheetRoot.innerHTML = '<div class="sheet-backdrop" data-action="sheet-backdrop"></div><div class="sheet" role="dialog" aria-modal="true"></div>';
    sheet = $sheetRoot.querySelector('.sheet');
  }
  const scroll = sheet.querySelector('.sheet-body')?.scrollTop || 0;
  sheet.setAttribute('aria-label', title);
  sheet.innerHTML = inner;
  const body = sheet.querySelector('.sheet-body');
  if (body) body.scrollTop = scroll;
}

function persist() {
  if (state.game && !store.saveCurrent(state.game)) toast('Kaydedilemedi: depolama alanı dolu ya da kapalı olabilir');
}

function archive(game) {
  const done = { ...game, finishedAt: new Date().toISOString() };
  store.addToHistory(done);
  store.clearCurrent();
  queueGame('put', done.id);
  return done;
}

// ---------- ortak grup: gönderim sırası ----------
// Ağ hiçbir zaman beklenmez: oyun önce telefona yazılır, sıraya girer, internet olunca arka planda gider.
function queueGame(op, id) {
  if (!group.current()) return;
  group.enqueue(op, id);
  syncSoon();
}

// Kullanıcı yazıyorken ya da bir panel/diyalog açıkken ekranı yeniden çizme.
function rerenderIfIdle() {
  const busy = state.sheet || closeDialog || $dialogRoot.innerHTML || document.activeElement?.matches?.('input, textarea');
  if (!busy && ['home', 'settings', 'stats', 'player'].includes(state.view)) render();
}

let syncing = null;
function syncSoon({ refresh = false } = {}) {
  if (!group.current()) return Promise.resolve();
  if (syncing) return syncing;
  syncing = (async () => {
    await group.flush(id => store.loadHistory().find(g => g.id === id) || null);
    if (refresh || state.view === 'stats' || state.view === 'player') await group.refresh();
    rerenderIfIdle();
  })().catch(() => {}).finally(() => { syncing = null; });
  return syncing;
}

// ---------- görünümler ----------
const views = {};
const actions = {};

function installHint() {
  const text = isIOS()
    ? 'Önce kurun: Safari\'de Paylaş düğmesine basıp "Ana Ekrana Ekle" seçin. Kurulu uygulama tam ekran ve çevrimdışı çalışır; Safari\'de girilen veriler ona geçmez.'
    : 'Önce kurun: tarayıcı menüsünden "Ana ekrana ekle" ya da "Uygulamayı yükle" seçin. Tarayıcıda girilen veriler kurulu uygulamaya geçmez.';
  return `<div class="install-hint"><span>${text}</span><button class="icon-btn" data-action="dismiss-hint" aria-label="İpucunu kapat">×</button></div>`;
}

function historyItem(g) {
  const st = standings(g);
  const top = st[0];
  const o = outcomes(g);
  const outs = g.players.filter((_, i) => o.bySeat[i] === 'out').map(esc);
  const who = o.king !== null ? `${esc(g.players[o.king])} King yaptı` : outs.length ? `${joinTr(outs)} çıktı` : 'Kimse çıkamadı';
  const line = st.map(s => `${esc(g.players[s.seat])} ${formatPoints(s.total)}`).join(', ');
  return `<button class="history-item" data-action="open-history" data-id="${esc(g.id)}">
    <span><span class="date">${esc(fmtDate(g.finishedAt || g.createdAt))}, ${g.hands.length} el</span><br><span class="who">${who}</span><br><span class="date">${line}</span></span>
    <span class="total num ${cls(top.total)}" style="font-size:20px">${formatPoints(top.total)}</span>
  </button>`;
}

function groupLine() {
  const g = group.current();
  if (!g) return '';
  const n = group.pending();
  return `<p class="hint group-line">Grup: <strong>${esc(g.name)}</strong>${n ? `. ${n} oyun gönderilmeyi bekliyor.` : ''}</p>`;
}

function inviteCard() {
  if (!INVITE || !group.enabled || group.current()) return '';
  return `<div class="panel group-panel invite-card">
    <p class="group-intro"><strong>${esc(INVITE.name)}</strong> açıldı: herkesin oyunları tek sıralamada. Katılınca bu telefondaki oyunlar da eklenir.</p>
    <div class="group-actions single"><button class="btn btn-primary" data-action="invite-join">Gruba katıl</button></div>
  </div>`;
}

views.home = () => {
  const g = state.game;
  const history = store.loadHistory();
  const showHint = !isStandalone() && !store.loadFlag('hintDismissed');
  return `<div class="screen">
  <header class="topbar"><h1 class="brand">King Skor</h1><button class="icon-btn" data-action="go" data-view="settings" aria-label="Ayarlar">⚙︎</button></header>
  ${g ? `<button class="panel continue" data-action="continue">
    <span><span class="title">${esc(g.players.join(', '))}</span><span class="sub">${g.hands.length}/${handsTotal(g.rules)} el oynandı, ${esc(g.players[currentCaller(g)])} söylüyor</span></span>
    <span class="btn btn-primary" aria-hidden="true">Devam et</span></button>` : ''}
  <button class="btn ${g ? '' : 'btn-primary'} btn-block" data-action="new-game">Yeni oyun</button>
  ${inviteCard()}
  ${showHint ? installHint() : ''}
  <section class="section"><h2>Geçmiş oyunlar</h2>
    ${history.length ? `<div class="panel">${history.map(historyItem).join('')}</div>` : '<div class="panel empty">Henüz biten oyun yok. İlk oyunu başlatın, sonucu burada görün.</div>'}
  </section>
  <div class="stack"><button class="btn btn-block" data-action="go" data-view="stats">Analiz ve sıralama</button>${groupLine()}</div>
  <p class="hint" style="text-align:center;margin-top:24px">Sürüm ${esc(APP_VERSION)}</p>
</div>`;
};

views.new = () => {
  const d = state.draft;
  const roster = store.loadNames();
  const full = d.selected.length === PLAYER_COUNT;
  const rows = roster.map(n => {
    const seat = seatOf(d.selected, n);
    return `<div class="roster-row">
      <button class="roster-pick" data-action="seat-toggle" data-name="${esc(n)}" aria-pressed="${seat > 0}"${!seat && full ? ' disabled' : ''}>
        <span class="roster-name">${esc(n)}</span>
        <span class="seat${seat ? ' on' : ''}" aria-label="${seat ? `${seat}. koltuk` : 'seçili değil'}">${seat || ''}</span>
      </button>
      ${d.editing ? `<button class="icon-btn roster-remove" data-action="roster-remove" data-name="${esc(n)}" aria-label="${esc(n)} listeden çıkar">×</button>` : ''}
    </div>`;
  }).join('');
  const addRow = d.adding
    ? `<form class="roster-add" data-form="roster-add"><input class="input" id="new-name" data-field="new-name" value="${esc(d.newName)}" placeholder="İsim" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-label="Yeni oyuncu adı"><button class="btn btn-primary" type="submit">Ekle</button></form>`
    : `<button class="roster-row roster-pick add" data-action="roster-add-open"><span class="roster-name">Yeni oyuncu ekle</span><span class="seat plus" aria-hidden="true">+</span></button>`;
  // İlk eli söyleyen seçilir; ilk elin kartını kimin dağıttığı bilinmez, o yüzden sorulmaz ve yazılmaz.
  const callerPick = full ? `<div class="section"><h2>İlk eli söyleyen</h2>
    <div class="caller-pick">${d.selected.map((n, i) => `<button data-action="pick-caller" data-index="${i}" aria-pressed="${d.caller === i}">${esc(n)}</button>`).join('')}</div>
    <div class="stack" style="margin-top:10px"><button class="btn btn-ghost" data-action="random-caller">Rastgele seç</button></div>
    <p class="hint" style="margin-top:12px">Hatırlatma: ilk eli karo ikilisi olan oyuncu söyler.</p>
  </div>` : '';
  return `<div class="screen has-bar">
  <header class="topbar"><button class="icon-btn" data-action="go" data-view="home" aria-label="Geri">‹</button><h1>Yeni oyun</h1>${roster.length ? `<button class="icon-btn edit-toggle" data-action="roster-edit-toggle" aria-pressed="${d.editing}">${d.editing ? 'Bitti' : 'Düzenle'}</button>` : '<span></span>'}</header>
  <p class="hint">${roster.length ? 'Oyuncuları oturma sırasıyla, saat yönünde dokunarak seçin.' : 'Önce oyuncuları listeye ekleyin; sonraki oyunlarda listeden seçersiniz.'}</p>
  <div class="panel roster">${rows}${addRow}</div>
  ${callerPick}
</div>
<div class="bottom-bar"><div class="inner"><button class="btn btn-primary btn-block" data-action="start-game"${full ? '' : ' disabled'}>Oyunu başlat</button><span class="who">${full ? `${esc(d.selected[d.caller])} ilk eli söyleyecek` : `${d.selected.length}/4 oyuncu seçildi`}</span></div></div>`;
};

// ---------- eylemler (ana ekran, yeni oyun) ----------
Object.assign(actions, {
  go({ view }) {
    state.viewGame = null;
    if (view === 'settings') state.settings = store.loadSettings();
    setView(view);
    if (view === 'stats') syncSoon({ refresh: true });
  },
  continue() { state.viewGame = null; setView('board'); },
  'new-game'() {
    const last = state.game || store.loadHistory()[0];
    if (last) {
      const roster = store.loadNames();
      const grown = ensureInRoster(roster, last.players);
      if (grown !== roster) store.saveNames(grown);
    }
    // İlk oyunda ilk eli 1. sıradaki söyler (karo ikilisi olan en başa yazılır); sonraki oyunlarda söyleyen bir koltuk ilerler.
    state.draft = { selected: last ? [...last.players] : [], caller: openingCaller(last), adding: false, newName: '', editing: false };
    setView('new');
  },
  'seat-toggle'({ name }) {
    const d = state.draft;
    d.selected = toggleSeat(d.selected, name);
    if (d.caller >= d.selected.length) d.caller = 0;
    render();
  },
  'roster-add-open'() {
    state.draft.adding = true;
    state.draft.editing = false;
    render();
    document.getElementById('new-name')?.focus();
  },
  'roster-add'() {
    const d = state.draft;
    const res = addToRoster(store.loadNames(), d.newName);
    if (!res.added) return toast(res.error);
    store.saveNames(res.roster);
    d.newName = '';
    d.adding = false;
    d.selected = toggleSeat(d.selected, res.name); // dört kişiden azsa yeni oyuncu doğrudan seçilir
    render();
  },
  'roster-remove'({ name }) {
    store.saveNames(removeFromRoster(store.loadNames(), name));
    state.draft.selected = state.draft.selected.filter(x => nameKeyOf(x) !== nameKeyOf(name));
    if (state.draft.caller >= state.draft.selected.length) state.draft.caller = 0;
    render();
  },
  'roster-edit-toggle'() { state.draft.editing = !state.draft.editing; state.draft.adding = false; render(); },
  'pick-caller'({ index }) { state.draft.caller = Number(index); render(); },
  'random-caller'() {
    state.draft.caller = Math.floor(Math.random() * PLAYER_COUNT);
    render();
    toast(`${state.draft.selected[state.draft.caller]} ilk eli söyleyecek`);
  },
  async 'start-game'() {
    const d = state.draft;
    if (d.selected.length !== PLAYER_COUNT) return toast('Dört oyuncu seçin');
    const current = state.game;
    if (current && current.hands.length > 0 && !(await ask('Devam eden bir oyun var. Onu bitmiş sayıp geçmişe kaldıralım mı?', { okLabel: 'Geçmişe kaldır' }))) return;
    if (current) { if (current.hands.length > 0) archive(current); else store.clearCurrent(); }
    // Kayıtta firstDealer ilk eli söyleyen koltuktur (rules.js).
    state.game = createGame({ players: d.selected, firstDealer: d.caller, rules: store.loadSettings() });
    store.saveNames(ensureInRoster(store.loadNames(), d.selected));
    persist();
    state.boardMode = 'simple';
    state.viewGame = null;
    setView('board');
  },
  'dismiss-hint'() { store.setFlag('hintDismissed', true); render(); },
  reload() { location.reload(); },
});

// ---------- olaylar ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.hasAttribute('disabled')) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  fn(el.dataset, el);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && closeDialog) { closeDialog(false); return; }
  if (e.key === 'Escape' && state.sheet) { actions['sheet-close']?.(); return; }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"][data-action]')) {
    e.preventDefault();
    actions[e.target.dataset.action]?.(e.target.dataset, e.target);
  }
});

document.addEventListener('input', e => {
  const el = e.target;
  const field = el.dataset?.field;
  if (field === 'new-name') {
    state.draft.newName = el.value;
  } else if (field === 'points' && state.settings) {
    state.settings.pointsPer[el.dataset.type] = el.value === '' ? NaN : Number(el.value);
  } else if (field === 'kingThreshold' && state.settings) {
    state.settings.kingThreshold = el.value === '' ? NaN : Number(el.value);
  }
});

// ---------- Başbuğ avansı (şaka) ----------
// Başbuğ masadaysa onun dışındaki herkese verilecek avans; masada değilse null. Grupta birleştirilmiş yazımlar da tanınır.
const basbugAvans = g => avansExcept(g.players, nameKey(BASBUG.name), BASBUG.avans, group.cached()?.aliases || {});
const hasAvans = g => gameAvans(g).some(Boolean);
const basbugFace = (size, extra = '') => `<img class="face${extra}" src="${BASBUG.icon}" alt="" width="${size}" height="${size}">`;

// Kalanlar şeridinin altındaki kart: yüz + açma kapama. Yalnızca Başbuğ'un oynadığı oyunda görünür;
// geçmişte açılan oyunda yalnızca avans açık bittiyse, dokunulamayan düğmeyle.
function avansCard(g, readOnly) {
  const on = hasAvans(g);
  if (!on && (readOnly || !basbugAvans(g))) return '';
  const name = esc(BASBUG.name);
  return `<div class="panel avans${on ? ' on' : ''}">
    ${basbugFace(44)}
    <span class="avans-text"><span class="t">${name} avansı</span><span class="d">Diğer üç oyuncuya +${BASBUG.avans}</span></span>
    <button class="switch" role="switch" aria-checked="${on}" data-action="avans-toggle" aria-label="${name} avansı"${readOnly ? ' disabled' : ''}></button>
  </div>`;
}

// ---------- oyun tablosu ----------
function lastHandLine(g, readOnly) {
  const idx = g.hands.length - 1;
  const h = g.hands[idx];
  const t = TYPE_BY_ID[h.type];
  const parts = handScores(h, g.rules).map((s, i) => (s ? `${esc(g.players[i])} ${formatPoints(s)}` : null)).filter(Boolean).join(', ');
  return `<div class="hint" style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px">
    <span>${idx + 1}. el ${esc(t.name)}: ${parts || 'puan yok'}</span>
    ${readOnly ? '' : `<button class="btn btn-ghost" style="min-height:36px;padding:0 10px;flex:none" data-action="edit-hand" data-index="${idx}">Düzenle</button>`}
  </div>`;
}

views.board = () => {
  const g = activeGame();
  if (!g) { state.view = 'home'; return views.home(); }
  const readOnly = Boolean(state.viewGame);
  const done = Boolean(g.finishedAt) || isFinished(g);
  const totals = gameTotals(g);
  const caller = currentCaller(g); // sıradaki eli söyleyen (hakkı kullanılacak olan)
  const dealer = currentDealer(g); // kartı dağıtan: bir önceki eli söyleyen; ilk elde bilinmez (null)
  const q = quotaState(g);
  const need = kozNeeded(g); // çıkmak için gereken koz eli; yazılacak bir şey yoksa 0
  const king = kingSeat(g);
  const prev = state.lastTotals && state.lastTotals.id === g.id ? state.lastTotals.totals : null;
  const changed = i => Boolean(prev && prev[i] !== totals[i]);
  state.lastTotals = { id: g.id, totals };
  const title = done
    ? (readOnly ? (king ? `King, ${g.hands.length} el` : `Bitti, ${g.hands.length} el`) : `${g.hands.length}/${handsTotal(g.rules)} el girildi`)
    : `El ${g.hands.length + 1}/${handsTotal(g.rules)}`;
  const leader = Math.max(...totals);

  const simple = `<div class="panel players">${g.players.map((name, i) => `
    <div class="player-row${!done && i === caller ? ' caller' : ''}">
      ${rights(g, i)}
      <span class="who"><span class="player-name">${esc(name)}</span>${done ? '' : i === caller ? '<span class="player-sub">söylüyor</span>' : i === dealer ? '<span class="player-sub">dağıtıyor</span>' : ''}</span>
      <span class="score"><span class="total num ${cls(totals[i])}${changed(i) ? ' pulse' : ''}"${g.hands.length && totals[i] === leader ? ' style="font-weight:800"' : ''}>${formatPoints(totals[i])}</span>${need[i] ? `<span class="total-sub">${need[i]} kozla çıkar</span>` : ''}</span>
    </div>`).join('')}</div>
    ${g.hands.length ? lastHandLine(g, readOnly) : '<p class="hint" style="text-align:center;margin-top:14px">Henüz el oynanmadı.</p>'}`;

  const rows = g.hands.map((h, idx) => {
    const sc = handScores(h, g.rules);
    const t = TYPE_BY_ID[h.type];
    const attrs = readOnly ? '' : ` role="button" tabindex="0" data-action="edit-hand" data-index="${idx}" aria-label="${idx + 1}. eli düzenle"`;
    return `<div style="display:contents"${attrs}>
      <span class="cell label">${mcard(h.type, 'sm')}<span>${idx + 1}. ${esc(t.short)}${h.trumpSuit ? ` ${SUITS[h.trumpSuit]}` : ''}</span></span>
      ${sc.map((s, i) => `<span class="cell num ${cls(s)}${i === h.dealer ? ' caller' : ''}">${s === 0 ? '–' : formatPoints(s)}</span>`).join('')}
    </div>`;
  }).join('');
  const avans = gameAvans(g);
  const avansRow = avans.some(Boolean)
    ? `<span class="cell label">${basbugFace(22, ' sm')}<span>Avans</span></span>${avans.map(a => `<span class="cell num ${cls(a)}">${a ? formatPoints(a) : '–'}</span>`).join('')}` : '';
  const needRow = need.some(Boolean)
    ? `<span class="cell label need">Çıkmak için</span>${need.map(n => `<span class="cell need">${n ? `${n} koz` : '–'}</span>`).join('')}` : '';
  const detail = `<div class="panel">
    <div class="grid">
      <span class="cell head"></span>${g.players.map(n => `<span class="cell head" title="${esc(n)}">${esc(n)}</span>`).join('')}
      ${avansRow}${rows || '<span class="cell label" style="grid-column:1/-1;justify-content:center;color:var(--muted)">Henüz el oynanmadı</span>'}
    </div>
    <div class="grid totals"><span class="cell label">Toplam</span>${totals.map(t => `<span class="cell num ${cls(t)}">${formatPoints(t)}</span>`).join('')}${needRow}</div>
  </div>`;

  const leftTypes = HAND_TYPES.filter(t => q.typeLeft[t.id] > 0);
  const remaining = `<div class="remaining" role="img" aria-label="Kalan eller" style="--types:${HAND_TYPES.length}">${leftTypes.length ? leftTypes.map(t =>
    `<span class="item">${mcard(t.id, 'lg')}<span class="count num">${q.typeLeft[t.id]}</span><span class="name">${esc(t.short)}</span></span>`).join('')
    : '<span class="done">Tüm eller oynandı</span>'}</div>`;

  const menu = state.menuOpen ? `<div class="menu-backdrop" data-action="menu-close"></div><div class="menu" role="menu">
    ${!readOnly && g.hands.length ? '<button role="menuitem" data-action="undo-last">Son eli sil</button>' : ''}
    <button role="menuitem" data-action="speak">Skoru sesli oku</button>
    <button role="menuitem" data-action="share">Metin olarak paylaş</button>
    <button role="menuitem" data-action="share-image">Tabloyu görsel paylaş</button>
    ${!readOnly && !done ? '<button role="menuitem" data-action="fix-dealer">Dağıtan sırasını düzelt</button>' : ''}
    ${!readOnly && !done && g.hands.length ? '<button role="menuitem" data-action="finish-early">Oyunu şimdi bitir</button>' : ''}
    ${readOnly
      ? `<button role="menuitem" class="danger" data-action="delete-history" data-id="${esc(g.id)}">Bu oyunu geçmişten sil</button>`
      : '<button role="menuitem" class="danger" data-action="abandon">Oyunu sil</button>'}
  </div>` : '';

  return `<div class="screen${!readOnly && !done ? ' has-bar' : ''}">
  <header class="topbar"><button class="icon-btn" data-action="exit-board" aria-label="Geri">‹</button><h1>${esc(title)}</h1><button class="icon-btn" data-action="menu-toggle" aria-label="Menü" aria-expanded="${state.menuOpen}">⋯</button>${menu}</header>
  <div style="text-align:center"><div class="segmented" role="group" aria-label="Görünüm">
    <button aria-pressed="${state.boardMode === 'simple'}" data-action="board-mode" data-mode="simple">Basit</button>
    <button aria-pressed="${state.boardMode === 'detail'}" data-action="board-mode" data-mode="detail">Detaylı</button></div></div>
  ${state.boardMode === 'simple' ? simple : detail}
  ${remaining}
  ${avansCard(g, readOnly)}
</div>
${!readOnly && !done ? `<div class="bottom-bar"><div class="inner"><button class="btn btn-primary btn-block" data-action="open-sheet">El ekle</button><span class="who">${esc(turnText(g))}</span></div></div>` : ''}`;
};

// ---------- El Ekle paneli ----------
function sheetParts() {
  const sh = state.sheet;
  const g = state.game;
  const editing = sh.editIndex !== null;
  const handIndex = editing ? sh.editIndex : g.hands.length;
  const caller = callerForHand(g, handIndex);
  const q = quotaState(editing ? withoutHand(g, sh.editIndex) : g);
  const who = `${esc(g.players[caller])} söylüyor`;
  const rightsLine = g.rules.enforceQuotas ? `kalan hakkı ${q.cezaLeft[caller]} ceza, ${q.kozLeft[caller]} koz` : 'haklar serbest';
  let title, body, foot, back = false;

  if (sh.step === 'type') {
    const list = availableTypes(g, caller, { handIndex, excludeIndex: editing ? sh.editIndex : null });
    const open = list.filter(a => a.enabled); // seçilemeyen türler listede görünmez (sadeleştirme)
    title = editing ? `${handIndex + 1}. eli düzenle` : `${handIndex + 1}. el`;
    body = open.length ? `<div class="type-list">${open.map(a => {
      const t = TYPE_BY_ID[a.type];
      return `<button class="type-item" data-action="pick-type" data-type="${t.id}">
        ${mcard(t.id)}<span class="name">${esc(t.name)}</span>
        <span class="left">kalan ${Math.max(0, a.left)}</span></button>`;
    }).join('')}</div>` : '<p class="hint" style="text-align:center;margin:20px 0">Bu el için seçilebilecek tür kalmadı. Gerekirse hakları Ayarlar\'dan serbest bırakın.</p>';
    foot = editing ? `<button class="btn btn-danger btn-block" data-action="delete-hand" data-index="${sh.editIndex}">Bu eli sil</button>` : '';
  } else {
    back = true;
    const t = TYPE_BY_ID[sh.type];
    const v = validateCounts(sh.type, sh.counts);
    const sum = sh.counts.reduce((a, b) => a + b, 0);
    const remaining = t.total - sum;
    const per = g.rules.pointsPer[sh.type];
    title = editing ? `${handIndex + 1}. eli düzenle: ${t.name}` : t.name;
    const suits = sh.type === 'koz' ? `<div class="suits" role="group" aria-label="Koz rengi (isteğe bağlı)">${Object.entries(SUITS).map(([k, s]) =>
      `<button class="${k === 'h' || k === 'd' ? 'red' : ''}" data-action="pick-suit" data-suit="${k}" aria-pressed="${sh.trumpSuit === k}" aria-label="${s}">${s}</button>`).join('')}</div>` : '';
    const rows = sh.type === 'rifki'
      ? `<p class="hint" style="text-align:center;margin-top:12px">Rıfkıyı (kupa papazı) kim aldı?</p><div class="pick-grid">${g.players.map((n, i) =>
          `<button data-action="pick-rifki" data-index="${i}" aria-pressed="${sh.counts[i] === 1}">${esc(n)}</button>`).join('')}</div>`
      : g.players.map((n, i) => `<div class="count-row">
          <span class="who"><span class="n">${esc(n)}${i === caller ? ' <span style="color:var(--muted);font-weight:400;font-size:13px">söyleyen</span>' : ''}</span>
            <span class="pts num ${cls(sh.counts[i] * per)}">${sh.counts[i] ? formatPoints(sh.counts[i] * per) : '–'}</span>
            <button class="fill-btn" data-action="fill" data-index="${i}"${remaining > 0 ? '' : ' style="visibility:hidden" tabindex="-1"'}>Kalanı ver (+${Math.max(remaining, 0)})</button></span>
          <span class="stepper"><button data-action="dec" data-index="${i}" aria-label="${esc(n)} azalt"${sh.counts[i] <= 0 ? ' disabled' : ''}>−</button><button class="val num" data-action="pick-count" data-index="${i}" aria-label="${esc(n)} için sayı seç" aria-expanded="${sh.pickFor === i}">${sh.counts[i]}</button><button data-action="inc" data-index="${i}" aria-label="${esc(n)} artır"${remaining <= 0 ? ' disabled' : ''}>+</button></span>
          ${sh.pickFor === i ? `<div class="numpad" role="group" aria-label="${esc(n)} için sayı">${Array.from({ length: t.total + 1 }, (_, v) => `<button class="numkey num${v === sh.counts[i] ? ' on' : ''}" data-action="set-count" data-index="${i}" data-value="${v}"${v > sh.counts[i] + remaining ? ' disabled' : ''}>${v}</button>`).join('')}</div>` : ''}
        </div>`).join('');
    body = suits + rows;
    const status = v.ok ? `<span class="status ok">Tamam, ${t.total} ${esc(t.unit)} dağıtıldı</span>` : `<span class="status${remaining < 0 ? ' err' : ''}">${esc(v.error)}</span>`;
    foot = `${status}<button class="btn btn-primary btn-block" data-action="save-hand"${v.ok ? '' : ' disabled'}>${editing ? 'Değişikliği kaydet' : 'Eli kaydet'}</button>`;
  }

  const inner = `<div class="handle"></div>
    <div class="sheet-head">${back ? '<button class="icon-btn" data-action="sheet-back" aria-label="Tür seçimine dön">‹</button>' : '<span></span>'}<h2>${esc(title)}</h2><button class="icon-btn" data-action="sheet-close" aria-label="Kapat">×</button></div>
    <p class="sheet-sub">${who}, ${rightsLine}</p>
    <div class="sheet-body">${body}</div>
    ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}`;
  return { title, inner };
}

function finishGame(game) {
  const done = archive(game);
  state.game = null;
  state.finishedGame = done;
  state.sheet = null;
  setView('finish');
}

views.finish = () => {
  const g = state.finishedGame;
  if (!g) { state.view = 'home'; return views.home(); }
  const st = standings(g);
  const totals = gameTotals(g);
  const o = outcomes(g);
  const k = kingSeat(g);
  const order = k ? [k.seat, ...st.map(x => x.seat).filter(x => x !== k.seat)] : st.map(x => x.seat);
  const rankOf = seat => st.find(x => x.seat === seat).rank;
  const outs = g.players.filter((_, i) => o.bySeat[i] === 'out');
  const sunk = g.players.filter((_, i) => o.bySeat[i] === 'sunk');
  const sum = totals.reduce((a, b) => a + b, 0);
  const avansSum = gameAvans(g).reduce((a, b) => a + b, 0);
  const expected = expectedGameTotal(g.rules) + avansSum;
  const full = g.hands.length >= handsTotal(g.rules);
  let hero;
  if (k) {
    const h = g.hands[k.handIndex];
    hero = `<div class="hero king-hero">${crownSvg()}<h2>${esc(g.players[k.seat])} King yaptı</h2>
      <p>${k.handIndex + 1}. elde ${h.counts[k.seat]} el aldı${h.trumpSuit ? `, koz ${SUITS[h.trumpSuit]}` : ''}. ${esc(joinTr(sunk))} battı.</p></div>`;
  } else {
    hero = `<div class="hero"><h2>${outs.length ? `${esc(joinTr(outs))} çıktı` : 'Kimse çıkamadı'}</h2>
      <p>${sunk.length ? `${esc(joinTr(sunk))} battı.` : 'Kimse batmadı.'}</p></div>`;
  }
  const check = k ? `${g.hands.length}. elde King ile bitti.`
    : !full ? `${g.hands.length} el oynandı, oyun erken bitirildi.`
      : sum === expected ? (avansSum ? `Toplam ${sum}: ${avansSum} puanı ${BASBUG.name} avansı, hesap tutuyor.` : `Toplam ${sum}, hesap tutuyor.`)
        : `Toplam ${sum}, beklenen ${expected}: bir el eksik ya da hatalı girilmiş olabilir.`;
  return `<div class="screen">
  <header class="topbar"><span></span><h1>${k ? 'King!' : 'Oyun bitti'}</h1><span></span></header>
  ${hero}
  <div class="panel podium">${order.map((seat, i) => `<div class="standing ${o.bySeat[seat]}" style="--i:${i}">
    <span class="rank num">${rankOf(seat)}.</span>
    <span class="name">${esc(g.players[seat])} ${outcomeTag(o.bySeat[seat])}</span>
    <span class="total num ${cls(totals[seat])}">${formatPoints(totals[seat])}</span></div>`).join('')}</div>
  <p class="check${!k && full && sum !== expected ? ' bad' : ''}">${esc(check)}</p>
  ${avansSum ? `<p class="check">${esc(BASBUG.name)} avansı şaka: sıralamaya ve karneye gerçek puanlar yazılır.</p>` : ''}
  <div class="stack">
    <button class="btn btn-primary btn-block" data-action="share-image">Tabloyu görsel paylaş</button>
    <button class="btn btn-block" data-action="share">Metin olarak paylaş</button>
    <button class="btn btn-block" data-action="rematch">Aynı oyuncularla yeni oyun</button>
    <button class="btn btn-ghost btn-block" data-action="reopen-last">Son eli düzelt</button>
    <button class="btn btn-ghost btn-block" data-action="go" data-view="home">Ana ekran</button>
  </div>
</div>`;
};

// ---------- eylemler (tablo, panel) ----------
Object.assign(actions, {
  'board-mode'({ mode }) { state.boardMode = mode; render(); },
  'open-sheet'() { state.menuOpen = false; state.sheet = { step: 'type', type: null, counts: null, trumpSuit: null, editIndex: null }; render(); },
  'sheet-close'() { state.sheet = null; render(); },
  'sheet-backdrop'() {
    const sh = state.sheet;
    if (sh && sh.step === 'counts' && sh.counts.some(c => c > 0)) return toast('Girilen sayılar duruyor; kapatmak için sağ üstteki × düğmesi');
    state.sheet = null;
    render();
  },
  'undo-save'() {
    const g = state.game;
    if (!g || !g.hands.length || state.view !== 'board' || state.viewGame) return;
    state.game = withoutHand(g, g.hands.length - 1);
    persist();
    render();
    toast('Son el geri alındı');
  },
  'sheet-back'() { state.sheet.step = 'type'; render(); },
  'pick-type'({ type }) {
    const sh = state.sheet;
    const prev = sh.editIndex !== null ? state.game.hands[sh.editIndex] : null;
    const keep = prev && TYPE_BY_ID[prev.type].total === TYPE_BY_ID[type].total && type !== 'rifki';
    sh.type = type;
    sh.counts = keep ? [...prev.counts] : new Array(PLAYER_COUNT).fill(0);
    sh.trumpSuit = keep && type === 'koz' ? prev.trumpSuit || null : null;
    sh.pickFor = null;
    sh.step = 'counts';
    render();
  },
  inc({ index }) {
    const sh = state.sheet;
    const sum = sh.counts.reduce((a, b) => a + b, 0);
    if (sum < TYPE_BY_ID[sh.type].total) { sh.counts[Number(index)] += 1; sh.pickFor = null; renderSheet(); }
  },
  dec({ index }) {
    const sh = state.sheet;
    if (sh.counts[Number(index)] > 0) { sh.counts[Number(index)] -= 1; sh.pickFor = null; renderSheet(); }
  },
  fill({ index }) {
    const sh = state.sheet;
    const sum = sh.counts.reduce((a, b) => a + b, 0);
    sh.counts[Number(index)] += Math.max(0, TYPE_BY_ID[sh.type].total - sum);
    sh.pickFor = null;
    renderSheet();
  },
  'pick-count'({ index }) {
    const sh = state.sheet;
    sh.pickFor = sh.pickFor === Number(index) ? null : Number(index);
    renderSheet();
  },
  'set-count'({ index, value }) {
    const sh = state.sheet;
    const i = Number(index);
    const others = sh.counts.reduce((a, b, k) => (k === i ? a : a + b), 0);
    sh.counts[i] = Math.max(0, Math.min(Number(value), TYPE_BY_ID[sh.type].total - others));
    sh.pickFor = null;
    renderSheet();
  },
  'avans-toggle'() {
    const g = state.game;
    if (!g || state.viewGame) return;
    const next = hasAvans(g) ? null : basbugAvans(g);
    if (!next && !hasAvans(g)) return;
    state.game = withAvans(g, next);
    persist();
    render();
    toast(next ? `${BASBUG.name} avansı açık: diğer üç oyuncuya +${BASBUG.avans}` : `${BASBUG.name} avansı kapatıldı`);
  },
  async 'fix-dealer'() {
    state.menuOpen = false;
    render();
    const g = state.game;
    // İlk elin dağıtanı bilinmez: ilk el girilmeden önce doğrudan eli söyleyen sorulur.
    const first = g.hands.length === 0;
    const seat = await choose(first ? 'İlk eli kim söylüyor?' : 'Şu an kim dağıtıyor?', g.players);
    if (seat < 0) return;
    const next = withCurrentDealer(g, first ? dealerBefore(seat) : seat);
    if (next.firstDealer === g.firstDealer) return toast('Sıra zaten böyle');
    state.game = next;
    persist();
    render();
    toast(`Sıra düzeltildi: ${turnText(next)}`);
  },
  'pick-rifki'({ index }) { state.sheet.counts = state.sheet.counts.map((_, i) => (i === Number(index) ? 1 : 0)); renderSheet(); },
  'pick-suit'({ suit }) { state.sheet.trumpSuit = state.sheet.trumpSuit === suit ? null : suit; renderSheet(); },
  'save-hand'() {
    const sh = state.sheet;
    const g = state.game;
    if (!sh || !g) return;
    const v = validateCounts(sh.type, sh.counts);
    if (!v.ok) return toast(v.error);
    const editing = sh.editIndex !== null;
    const handIndex = editing ? sh.editIndex : g.hands.length;
    const hand = makeHand(sh.type, callerForHand(g, handIndex), sh.counts, sh.trumpSuit);
    const next = editing ? withHandReplaced(g, sh.editIndex, hand) : withHand(g, hand);
    state.game = next;
    state.sheet = null;
    persist();
    if (isFinished(next)) return finishGame(next);
    render();
    if (editing) toast('El güncellendi');
    else toast(`${handIndex + 1}. el kaydedildi`, { label: 'Geri al', action: 'undo-save' });
  },
  'edit-hand'({ index }) {
    if (state.viewGame) return;
    const h = state.game?.hands[Number(index)];
    if (!h) return;
    state.menuOpen = false;
    state.sheet = { step: 'counts', type: h.type, counts: [...h.counts], trumpSuit: h.trumpSuit || null, editIndex: Number(index) };
    render();
  },
  async 'delete-hand'({ index }) {
    if (!(await ask(`${Number(index) + 1}. el silinsin mi? Sonraki eller bir sıra öne kayar.`, { okLabel: 'Eli sil', danger: true }))) return;
    state.game = withoutHand(state.game, Number(index));
    state.sheet = null;
    persist();
    render();
    toast('El silindi');
  },
  async 'undo-last'() {
    state.menuOpen = false;
    render();
    const n = state.game.hands.length;
    if (!n || !(await ask(`Son el (${n}.) silinsin mi?`, { okLabel: 'Son eli sil', danger: true }))) return;
    state.game = withoutHand(state.game, n - 1);
    persist();
    render();
    toast('Son el silindi');
  },
  'menu-toggle'() { state.menuOpen = !state.menuOpen; render(); },
  'menu-close'() { state.menuOpen = false; render(); },
  async 'finish-early'() {
    state.menuOpen = false;
    render();
    if (!(await ask('Oyun şimdi bitirilsin mi? Kalan eller oynanmamış sayılır.', { okLabel: 'Oyunu bitir' }))) return;
    finishGame(state.game);
  },
  async abandon() {
    state.menuOpen = false;
    render();
    if (!(await ask('Bu oyun tamamen silinsin mi? Skorlar geçmişe kaydedilmez.', { okLabel: 'Oyunu sil', danger: true }))) return;
    const abandoned = state.game?.id;
    state.game = null;
    store.clearCurrent();
    // "Son eli düzelt" ile yeniden açılmış bir oyun ortak kayıtta olabilir; orada da silinir (hiç gönderilmediyse zararsız).
    if (abandoned) queueGame('delete', abandoned);
    setView('home');
    toast('Oyun silindi');
  },
  'exit-board'() { state.viewGame = null; setView('home'); },
  'open-history'({ id }) {
    const g = store.loadHistory().find(x => x.id === id);
    if (!g) return;
    state.viewGame = g;
    state.boardMode = 'detail';
    setView('board');
  },
  async 'delete-history'({ id }) {
    state.menuOpen = false;
    render();
    const where = group.current() ? 'geçmişten ve grubun ortak kaydından' : 'geçmişten';
    if (!(await ask(`Bu oyun ${where} silinsin mi?`, { okLabel: 'Sil', danger: true }))) return;
    store.removeFromHistory(id);
    queueGame('delete', id);
    state.viewGame = null;
    setView('home');
    toast(group.current() ? 'Oyun geçmişten ve grubun ortak kaydından silindi' : 'Oyun geçmişten silindi');
  },
  rematch() {
    const g = state.finishedGame;
    state.draft = { selected: [...g.players], caller: openingCaller(g), adding: false, newName: '', editing: false };
    setView('new');
  },
  'reopen-last'() {
    const g = state.finishedGame;
    if (!g || !g.hands.length) return;
    store.removeFromHistory(g.id);
    state.game = { ...g, finishedAt: null };
    state.finishedGame = null;
    persist();
    state.viewGame = null;
    state.boardMode = 'detail';
    const idx = state.game.hands.length - 1;
    const h = state.game.hands[idx];
    state.sheet = { step: 'counts', type: h.type, counts: [...h.counts], trumpSuit: h.trumpSuit || null, editIndex: idx };
    setView('board');
  },
});

// ---------- ayarlar ve istatistik ----------
// Grup yönetici tarafından bir kez kurulur; uygulamada yalnızca katılım var (tek topluluk, yanlışlıkla ikinci grup açılmasın).
function joinButtons() {
  return INVITE
    ? `<div class="group-actions"><button class="btn btn-primary" data-action="invite-join">${esc(INVITE.name)} grubuna katıl</button><button class="btn btn-ghost" data-action="group-join">Kodla katıl</button></div>`
    : '<div class="group-actions single"><button class="btn btn-primary" data-action="group-join">Gruba katıl</button></div>';
}

function groupSection() {
  if (!group.enabled) return '';
  const g = group.current();
  if (!g) {
    return `<div class="section" style="margin-top:8px"><h2>Grup</h2><div class="panel group-panel">
      <p class="group-intro">Grubun bütün telefonlarındaki oyunlar tek yerde toplanır. Sıralama ve kişisel karne herkesin oyunlarından çıkar. Katılınca bu telefondaki oyunlar da eklenir.</p>
      ${joinButtons()}
    </div></div>`;
  }
  const n = group.pending();
  return `<div class="section" style="margin-top:8px"><h2>Grup</h2><div class="panel group-panel">
    <div class="group-head"><span class="group-name">${esc(g.name)}</span><span class="group-code num" aria-label="Grup kodu">${esc(formatCode(g.code))}</span></div>
    <p class="group-status${n ? ' wait' : ''}">${n ? `${n} oyun gönderilmeyi bekliyor; internet olunca kendiliğinden gider.` : 'Bütün oyunlar ortak kayıtta.'}</p>
    <div class="group-actions"><button class="btn btn-primary" data-action="group-invite">Davet et</button><button class="btn btn-ghost" data-action="group-leave">Gruptan çık</button></div>
    ${group.isAdmin()
    ? '<div class="group-admin"><span>Bu telefon grubun yöneticisi.</span><button class="btn btn-ghost" data-action="admin-logout">Yönetici çıkışı</button></div>'
    : '<div class="group-admin"><span></span><button class="btn btn-ghost" data-action="admin-login">Yönetici girişi</button></div>'}
  </div></div>`;
}

views.settings = () => {
  const s = state.settings || (state.settings = store.loadSettings());
  const row = (key, label, desc) => `<div class="toggle-row"><span><span class="t">${label}</span><br><span class="d">${desc}</span></span><button class="switch" role="switch" aria-checked="${Boolean(s[key])}" data-action="toggle" data-key="${key}" aria-label="${label}"></button></div>`;
  return `<div class="screen">
  <header class="topbar"><button class="icon-btn" data-action="go" data-view="home" aria-label="Geri">‹</button><h1>Ayarlar</h1><span></span></header>
  ${groupSection()}
  <p class="hint"${group.enabled ? ' style="margin-top:24px"' : ''}>Değişiklikler yeni oyunlarda geçerli olur; devam eden oyun kendi kurallarıyla sürer.</p>
  <div class="section"><h2>Puanlar (birim başına)</h2><div class="panel" style="padding:8px 14px"><div class="points-grid">
    ${HAND_TYPES.map(t => `${mcard(t.id)}<label for="pt-${t.id}">${esc(t.name)} <span style="color:var(--muted);font-size:13px">/ ${esc(t.unit)}</span></label><input class="input num" id="pt-${t.id}" type="number" inputmode="numeric" step="10" data-field="points" data-type="${t.id}" value="${Number.isFinite(s.pointsPer[t.id]) ? s.pointsPer[t.id] : ''}">`).join('')}
  </div></div></div>
  <div class="section"><h2>Kurallar</h2><div class="panel" style="padding:0 14px">
    ${row('enforceQuotas', 'Hakları zorunlu tut', 'Oyuncu başına 3 ceza, 2 koz; her ceza en fazla 2 kez')}
    ${row('noKozFirstRound', 'İlk 4 elde koz yok', 'Ev kuralı: ilk turda koz seçilemez')}
    ${row('kingEndsGame', 'King oyunu bitirir', 'Koz elinde eşiği aşan oyuncu King yapar: o çıkar, diğer üçü batar, oyun o anda biter')}
    <div class="toggle-row"><span><span class="t">Oyun sırasında ekran açık kalsın</span><br><span class="d">Tablo açıkken telefon kararmaz; bu cihaza özel</span></span><button class="switch" role="switch" aria-checked="${!store.loadFlag('wakeLockOff')}" data-action="wake-toggle" aria-label="Oyun sırasında ekran açık kalsın"></button></div>
    <div class="toggle-row" style="border-bottom:0"><span><span class="t">King eşiği</span><br><span class="d">Koz elinde en az bu kadar el alan King yapar</span></span><input class="input num" type="number" inputmode="numeric" min="1" max="13" style="width:76px;text-align:right" aria-label="King eşiği" data-field="kingThreshold" value="${Number.isFinite(s.kingThreshold) ? s.kingThreshold : ''}"></div>
  </div></div>
  <div class="stack"><button class="btn btn-primary btn-block" data-action="settings-save">Ayarları kaydet</button><button class="btn btn-ghost" data-action="settings-reset">Varsayılanlara dön</button></div>
  <div class="section"><h2>Veriler</h2><div class="stack" style="margin-top:0">
    <button class="btn btn-block" data-action="export">Yedek al</button>
    <label class="btn btn-block" for="import-file">Yedekten geri yükle</label><input id="import-file" type="file" accept="application/json,.json" data-field="import-file" hidden>
    <button class="btn btn-danger btn-block" data-action="wipe">Tüm verileri sil</button>
  </div></div>
  <p class="hint" style="text-align:center;margin-top:24px">King Skor ${esc(APP_VERSION)}. ${group.current()
    ? `Veriler bu cihazda saklanır; biten oyunlar ${esc(group.current().name)} grubunun ortak kaydına da gönderilir.`
    : 'Veriler yalnızca bu cihazda saklanır.'}</p>
</div>`;
};

// ---------- analiz: sıralama ve kişisel karne ----------
const pct = x => `%${Math.round(x * 100)}`;
const fmtWhen = iso => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `bugün ${time}` : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} ${time}`;
};

// Gruptaysa sunucudaki analizin son kopyası (internetsiz de görünür); değilse telefondaki geçmiş.
function analysisSource() {
  const g = group.current();
  const cached = g ? group.cached() : null;
  if (cached) {
    const waiting = group.pending();
    const note = `${g.name} grubunun ${cached.analysis.games} oyunu, ${fmtWhen(cached.at)} itibarıyla.`
      + (waiting ? ` Bu telefondan gönderilmeyi bekleyen ${waiting} oyun henüz analizde yok.` : '');
    return { analysis: cached.analysis, aliases: cached.aliases || {}, grouped: true, note };
  }
  const analysis = analyze(store.loadHistory());
  const note = g ? 'Grubun analizi henüz gelmedi; şimdilik bu telefondaki oyunlar gösteriliyor.' : `Bu telefondaki ${analysis.games} oyun.`;
  return { analysis, aliases: {}, grouped: false, note };
}

function joinCard() {
  if (!group.enabled || group.current()) return '';
  return `<div class="panel group-panel" style="margin-top:16px">
    <p class="group-intro">Grubun bütün telefonlarındaki oyunlarla sıralama için gruba katılın. Katılınca bu telefondaki oyunlar da eklenir.</p>
    ${joinButtons()}
  </div>`;
}

const isAdmin = () => Boolean(group.current()) && group.isAdmin();

function leaderRow(p, admin) {
  const ranked = p.rank !== null;
  const waiting = p.games === 0;
  const flag = admin && !p.member ? ' <span class="tag warn">Listede yok</span>' : '';
  const sub = waiting ? 'Henüz oyun yok' : ranked ? `${p.games} oyunda ${p.wins} kez çıktı` : `${p.games} oyun, sıralamaya ${MIN_RANKED_GAMES} oyunla girer`;
  const cls = `leader-row${p.rank === 1 ? ' first' : ''}${ranked ? '' : ' unranked'}${waiting ? ' waiting' : ''}`;
  const inner = `<span class="rank num">${ranked ? p.rank : '–'}</span>
      <span class="who"><span class="n">${esc(p.name)}${flag}</span><span class="s">${sub}</span></span>
      <span class="rate num">${waiting ? '' : pct(p.winRate)}</span>`;
  // Oyunu olmayanın karnesi boştur: yalnızca yönetici açar (listeden çıkarmak için).
  return waiting && !admin ? `<div class="${cls}">${inner}</div>` : `<button class="${cls}" data-action="open-player" data-key="${esc(p.key)}">${inner}</button>`;
}

views.stats = () => {
  const { analysis, note } = analysisSource();
  const admin = isAdmin();
  return `<div class="screen">
  <header class="topbar"><button class="icon-btn" data-action="go" data-view="home" aria-label="Geri">‹</button><h1>Analiz</h1><span></span></header>
  <p class="source">${esc(note)}</p>
  ${analysis.players.length ? `<div class="panel">${analysis.players.map(p => leaderRow(p, admin)).join('')}</div>
  <p class="hint" style="margin-top:12px">Kazanma yüzdesi: oyunu çıkarak ya da King yaparak bitirdiği oyunların oranı. Ceza karnesi için oyuncuya dokunun.</p>`
    : '<div class="panel empty">Henüz biten oyun yok. İlk oyun bitince sıralama burada görünür.</div>'}
  ${joinCard()}
</div>`;
};

// Cezada adil paydan az almak iyi, kozda çok almak iyi. ±1,5 puan fark "dengede" sayılır.
function shareTone(typeId, share) {
  const d = share - FAIR_SHARE;
  if (Math.abs(d) < 0.015) return 'even';
  return (TYPE_BY_ID[typeId].ceza ? d > 0 : d < 0) ? 'bad' : 'good';
}

function shareBar(typeId, share) {
  const width = Math.min(100, (share / (FAIR_SHARE * 2)) * 100); // çubuğun ortası = adil pay
  return `<span class="bar" aria-hidden="true"><span class="fill ${shareTone(typeId, share)}" style="width:${width.toFixed(1)}%"></span><span class="fair"></span></span>`;
}

function shareRow(t, s) {
  if (!s.hands) {
    return `<div class="share-row none">${mcard(t.id)}<span><span class="n">${esc(t.name)}</span><span class="s">oynanmadı</span></span><span></span><span class="pct num">–</span></div>`;
  }
  return `<div class="share-row" role="img" aria-label="${esc(t.name)}: ${s.hands} elde payı ${pct(s.share)}, adil pay %25">
    ${mcard(t.id)}
    <span><span class="n">${esc(t.name)}</span><span class="s">${s.hands} el</span></span>
    ${shareBar(t.id, s.share)}
    <span class="pct num ${shareTone(t.id, s.share)}">${pct(s.share)}</span>
  </div>`;
}

// Gidişat: son 5 oyunun kazanma yüzdesi, genel yüzdeye göre (6. oyundan sonra).
function trendSection(p) {
  if (!p.recent) return '';
  const d = p.recent.winRate - p.winRate;
  const tone = d > 0.05 ? 'good' : d < -0.05 ? 'bad' : 'even';
  const word = { good: 'Yükselişte', bad: 'Düşüşte', even: 'Aynı çizgide' }[tone];
  return `<div class="section"><h2>Gidişat</h2><p class="insight ${tone}" style="margin-top:0"><strong>${word}.</strong> Son 5 oyunda ${p.recent.wins} kez çıktı (${pct(p.recent.winRate)}), genelde ${pct(p.winRate)}.</p></div>`;
}

// Eli söyleyen oynanacak eli seçer: kendi seçtiği ellerdeki payı, başkalarının seçtiklerine göre.
function choiceSection(p) {
  const c = p.choice;
  if (!c.ceza.own.hands && !c.koz.own.hands) return '';
  const row = (label, typeId, s) => (s.hands
    ? `<div class="choice-row" role="img" aria-label="${label}: ${s.hands} elde payı ${pct(s.share)}, adil pay %25">
        <span><span class="n">${label}</span><span class="s">${s.hands} el</span></span>${shareBar(typeId, s.share)}<span class="pct num ${shareTone(typeId, s.share)}">${pct(s.share)}</span></div>`
    : `<div class="choice-row none"><span><span class="n">${label}</span><span class="s">el yok</span></span><span></span><span class="pct num">–</span></div>`);
  const notes = [];
  const cmp = (own, other) => (own.hands && other.hands ? own.share - other.share : 0);
  const dc = cmp(c.ceza.own, c.ceza.other);
  if (dc > 0.03) notes.push('Kendi seçtiği cezalarda başkalarının seçtiklerinden daha çok alıyor.');
  else if (dc < -0.03) notes.push('Kendi seçtiği cezaları başkalarınınkinden iyi oynuyor.');
  const dk = cmp(c.koz.own, c.koz.other);
  if (dk > 0.03) notes.push('Kendi seçtiği kozda daha çok el alıyor.');
  else if (dk < -0.03) notes.push('Kendi seçtiği kozda başkalarınınkinden az el alıyor.');
  return `<div class="section"><h2>Kendi seçtiği eller</h2>
    <div class="panel">${row('Kendi seçtiği cezalar', 'el', c.ceza.own)}${row('Başkalarının seçtiği cezalar', 'el', c.ceza.other)}${row('Kendi seçtiği kozlar', 'koz', c.koz.own)}${row('Başkalarının seçtiği kozlar', 'koz', c.koz.other)}</div>
    <p class="hint" style="margin-top:10px">${notes.length ? `${notes.join(' ')} ` : ''}Eli söyleyen, oynanacak eli kendisi seçer.</p>
  </div>`;
}

function currentPlayer() {
  const src = analysisSource();
  const key = resolveAlias(state.playerKey, src.aliases);
  const p = src.analysis.players.find(x => x.key === key) || src.analysis.players.find(x => x.keys.includes(state.playerKey));
  return { ...src, p };
}

// İsim birleştirme, ayırma ve resmi listeden çıkarma yalnızca yöneticide görünür (sunucu da anahtarı denetler).
function adminSection(p, aliases, analysis) {
  if (!isAdmin()) return '';
  const linked = Object.keys(aliases).filter(from => resolveAlias(from, aliases) === p.key)
    .map(from => ({ from, label: p.spellings.filter(n => nameKey(n) === from).join(', ') || from }));
  const canMerge = p.games > 0 && analysis.players.length > 1;
  return `<div class="section"><h2>Yönetici</h2>
    ${!p.member && p.games ? '<p class="insight bad" style="margin-top:0">Bu isim resmi listede yok. Doğru kişiye bağlamak için "Başka bir isimle birleştir".</p>' : ''}
    ${linked.length ? `<div class="panel" style="padding:0 14px;margin-top:10px">${linked.map(l => `<div class="toggle-row"><span><span class="t">${esc(l.label)}</span><br><span class="d">bu oyuncuyla birleştirildi</span></span><button class="btn btn-ghost" data-action="player-split" data-from="${esc(l.from)}">Ayır</button></div>`).join('')}</div>` : ''}
    <div class="stack">
      ${canMerge ? '<button class="btn btn-block" data-action="player-merge">Başka bir isimle birleştir</button>' : ''}
      ${p.member ? '<button class="btn btn-ghost btn-block" data-action="member-remove">Resmi listeden çıkar</button>' : ''}
    </div>
  </div>`;
}

views.player = () => {
  const { p, aliases, analysis } = currentPlayer();
  if (!p) { state.view = 'stats'; return views.stats(); }
  state.playerKey = p.key;
  const head = `<header class="topbar"><button class="icon-btn" data-action="go" data-view="stats" aria-label="Sıralamaya dön">‹</button><h1>${esc(p.name)}</h1><span></span></header>`;
  if (p.games === 0) {
    return `<div class="screen">${head}<div class="panel empty">Henüz oyunu yok. İlk oyundan sonra karnesi burada görünür.</div>${adminSection(p, aliases, analysis)}</div>`;
  }
  const weak = p.weakest && TYPE_BY_ID[p.weakest];
  const strong = p.strongest && TYPE_BY_ID[p.strongest];
  const rankLine = p.rank !== null ? `Sıralamada ${p.rank}.` : `Sıralamaya girmek için ${MIN_RANKED_GAMES - p.games} oyun daha gerekiyor.`;
  return `<div class="screen">
  ${head}
  <div class="karne-hero"><span class="rate num">${pct(p.winRate)}</span><p>${p.games} oyunda ${p.wins} kez çıktı. ${rankLine}</p></div>
  <div class="panel stat-grid">
    <div><span class="v num ${cls(p.avgTotal)}">${formatPoints(p.avgTotal)}</span><span class="l">Ortalama</span></div>
    <div><span class="v num ${cls(p.best)}">${formatPoints(p.best)}</span><span class="l">En iyi</span></div>
    <div><span class="v num ${cls(p.worst)}">${formatPoints(p.worst)}</span><span class="l">En kötü</span></div>
    <div><span class="v num">${p.kings}</span><span class="l">King</span></div>
  </div>
  ${weak ? `<p class="insight bad">En çok zorlandığı ceza <strong>${esc(weak.name)}</strong>: payı ${pct(p.types[weak.id].share)}, adil pay %25.</p>` : ''}
  ${strong ? `<p class="insight good">En iyi olduğu ceza <strong>${esc(strong.name)}</strong>: payı ${pct(p.types[strong.id].share)}, adil pay %25.</p>` : ''}
  ${trendSection(p)}
  <div class="section"><h2>Ceza karnesi</h2>
    <div class="panel">${HAND_TYPES.map(t => shareRow(t, p.types[t.id])).join('')}</div>
    <p class="hint" style="margin-top:10px">Pay: o elde dağıtılanların yüzde kaçını aldığı. Dört kişide adil pay %25, çubuktaki çizgi onu gösterir. Cezada azı, kozda çoğu iyidir.</p>
  </div>
  ${choiceSection(p)}
  ${p.spellings.length > 1 ? `<p class="hint">Kayıtlardaki yazımlar: ${esc(p.spellings.join(', '))}</p>` : ''}
  ${adminSection(p, aliases, analysis)}
</div>`;
};

Object.assign(actions, {
  'open-player'({ key }) { state.playerKey = key; setView('player'); },
  async 'player-merge'() {
    const { p, analysis } = currentPlayer();
    if (!p) return;
    // Resmi listedekiler önce: listede olmayan bir yazım çoğunlukla onlardan birine bağlanır.
    const others = analysis.players.filter(x => x.key !== p.key)
      .sort((a, b) => Number(b.member) - Number(a.member) || b.games - a.games || a.name.localeCompare(b.name, 'tr-TR'));
    const i = await choose(`${p.name} aslında kim?`, others.map(o => (o.games ? `${o.name} (${o.games} oyun)` : `${o.name} (henüz oyun yok)`)));
    if (i < 0) return;
    const target = others[i];
    if (!(await ask(`${p.name} ile ${target.name} aynı kişi sayılsın mı? Bütün telefonlarda tek oyuncu olarak görünür; sonra ayırabilirsiniz.`, { okLabel: 'Birleştir' }))) return;
    const r = await group.merge(p.key, target.key);
    if (!r.ok) return toast(r.error);
    state.playerKey = target.key;
    await syncSoon({ refresh: true });
    render();
    toast(`${p.name} ve ${target.name} birleştirildi`);
  },
  async 'player-split'({ from }) {
    const { p } = currentPlayer();
    const label = p?.spellings.filter(n => nameKey(n) === from).join(', ') || from;
    if (!(await ask(`${label} yeniden ayrı oyuncu sayılsın mı?`, { okLabel: 'Ayır' }))) return;
    const r = await group.split(from);
    if (!r.ok) return toast(r.error);
    await syncSoon({ refresh: true });
    render();
    toast(`${label} ayrıldı`);
  },
  async 'member-remove'() {
    const { p } = currentPlayer();
    if (!p) return;
    if (!(await ask(`${p.name} resmi listeden çıkarılsın mı? Oyunları silinmez.`, { okLabel: 'Listeden çıkar', danger: true }))) return;
    for (const key of new Set([p.key, ...p.keys])) {
      const r = await group.removeMember(key);
      if (!r.ok) return toast(r.error);
    }
    await syncSoon({ refresh: true });
    if (p.games === 0) setView('stats'); else render();
    toast(`${p.name} resmi listeden çıkarıldı`);
  },
  'admin-login'() {
    return groupTask(async () => {
      const v = await askText('Yönetici anahtarı', { placeholder: 'ABCD-2345-EFGH-6789', okLabel: 'Giriş', autocapitalize: 'characters', maxLength: 40 });
      if (!v) return;
      const r = await group.adminLogin(v);
      if (!r.ok) return toast(r.error);
      render();
      toast('Yönetici olarak giriş yapıldı');
    });
  },
  async 'admin-logout'() {
    if (!(await ask('Bu telefonda yönetici çıkışı yapılsın mı? Anahtarı yeniden girerek dönebilirsiniz.', { okLabel: 'Çıkış yap' }))) return;
    group.adminLogout();
    render();
    toast('Yönetici çıkışı yapıldı');
  },
});

// ---------- skor tablosu görseli ----------
function renderScoreCanvas(g) {
  const W = 760;
  const rowH = 46;
  const top = 168;
  const rows = g.hands.length;
  const avans = gameAvans(g);
  const lead = avans.some(Boolean) ? 1 : 0; // ellerden önce bir avans satırı
  const H = top + rowH * (rows + lead + 1) + 96;
  const scale = 2;
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const x = c.getContext('2d');
  x.scale(scale, scale);
  const font = (w, px) => `${w} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const NAVY = '#1B2236', INK = '#F2EFE6', MUTED = '#A0A8C2', GOLD = '#E9B949', RED = '#FF7A7F', GREEN = '#55D08A', LINE = 'rgba(255,255,255,.1)';
  x.fillStyle = NAVY; x.fillRect(0, 0, W, H);
  x.fillStyle = INK; x.font = font(800, 30); x.fillText('King Skor', 32, 54);
  x.fillStyle = MUTED; x.font = font(400, 16); x.fillText(`${fmtDate(g.finishedAt || g.createdAt)}, ${rows} el`, 32, 80);
  const o = outcomes(g);
  const names = kind => g.players.filter((_, i) => o.bySeat[i] === kind);
  const outs = names('out'), sunk = names('sunk');
  // Sonuç cümlesi parça parça boyanır: çıkan yeşil, batan kırmızı, King altın.
  const verdict = o.king !== null ? [[`${g.players[o.king]} King yaptı.`, GOLD], [`${joinTr(sunk)} battı.`, RED]]
    : g.finishedAt ? [[outs.length ? `${joinTr(outs)} çıktı.` : 'Kimse çıkamadı.', outs.length ? GREEN : INK], [sunk.length ? `${joinTr(sunk)} battı.` : '', RED]]
      : [['Oyun sürüyor', INK]];
  x.font = font(600, 18);
  let vx = 32;
  verdict.filter(([text]) => text).forEach(([text, color]) => { x.fillStyle = color; x.fillText(text, vx, 112); vx += x.measureText(`${text} `).width; });
  const colW = 128, firstCol = W - 32 - colW * 4;
  const colRight = i => firstCol + colW * (i + 1);
  x.fillStyle = MUTED; x.font = font(600, 15); x.textAlign = 'right';
  g.players.forEach((n, i) => x.fillText(n.length > 12 ? `${n.slice(0, 11)}…` : n, colRight(i), top - 14));
  x.textAlign = 'left';
  const totals = gameTotals(g);
  if (lead) {
    x.fillStyle = 'rgba(255,255,255,.035)'; x.fillRect(24, top, W - 48, rowH);
    x.fillStyle = INK; x.font = font(500, 15); x.fillText(`${BASBUG.name} avansı`, 32, top + 29);
    x.textAlign = 'right'; x.font = font(700, 17);
    avans.forEach((a, i) => { x.fillStyle = a > 0 ? GREEN : MUTED; x.fillText(a ? String(a) : '–', colRight(i) - 10, top + 30); });
    x.textAlign = 'left';
  }
  g.hands.forEach((h, idx) => {
    const y = top + (idx + lead) * rowH;
    if ((idx + lead) % 2 === 0) { x.fillStyle = 'rgba(255,255,255,.035)'; x.fillRect(24, y, W - 48, rowH); }
    x.fillStyle = 'rgba(233,185,73,.10)'; x.fillRect(colRight(h.dealer) - colW + 8, y, colW - 8, rowH);
    x.fillStyle = INK; x.font = font(500, 15);
    x.fillText(`${idx + 1}. ${TYPE_BY_ID[h.type].short}${h.trumpSuit ? ` ${SUITS[h.trumpSuit]}` : ''}`, 32, y + 29);
    x.textAlign = 'right'; x.font = font(700, 17);
    handScores(h, g.rules).forEach((sc, i) => {
      x.fillStyle = sc < 0 ? RED : sc > 0 ? GREEN : MUTED;
      x.fillText(sc === 0 ? '–' : String(sc), colRight(i) - 10, y + 30);
    });
    x.textAlign = 'left';
  });
  const ty = top + (rows + lead) * rowH;
  x.fillStyle = LINE; x.fillRect(24, ty, W - 48, 2);
  x.fillStyle = INK; x.font = font(700, 17); x.fillText('Toplam', 32, ty + 31);
  x.textAlign = 'right'; x.font = font(800, 20);
  totals.forEach((t, i) => { x.fillStyle = t < 0 ? RED : t > 0 ? GREEN : MUTED; x.fillText(String(t), colRight(i) - 10, ty + 32); });
  x.textAlign = 'left';
  x.fillStyle = MUTED; x.font = font(400, 13); x.fillText('okavak.github.io/king-skor', 32, H - 28);
  return c;
}

async function openImageSheet(g) {
  const canvas = renderScoreCanvas(g);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return toast('Görsel oluşturulamadı');
  if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
  state.imageUrl = URL.createObjectURL(blob);
  state.imageBlob = blob;
  state.imageName = `king-skor-${(g.finishedAt || g.createdAt).slice(0, 10)}.png`;
  $dialogRoot.innerHTML = `<div class="dialog-backdrop"><div class="dialog image-dialog" role="dialog" aria-modal="true" aria-label="Skor tablosu görseli">
    <img src="${state.imageUrl}" alt="Skor tablosu" class="image-preview">
    <div class="actions"><button class="btn" data-action="image-close">Kapat</button><button class="btn btn-primary" data-action="image-share">Paylaş</button></div>
  </div></div>`;
}

async function shareImageFile() {
  const file = new File([state.imageBlob], state.imageName, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'King skoru' }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = state.imageUrl;
  a.download = state.imageName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('Görsel indirildi');
}

function speak(text) {
  if (!('speechSynthesis' in window)) return toast('Bu cihazda sesli okuma desteklenmiyor');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'tr-TR';
  const voice = speechSynthesis.getVoices().find(v => v.lang?.toLowerCase().startsWith('tr'));
  if (voice) u.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

async function share(text) {
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) {
    if (e?.name === 'AbortError') return;
  }
  try { await navigator.clipboard.writeText(text); toast('Sonuç panoya kopyalandı'); }
  catch { toast('Paylaşım bu tarayıcıda desteklenmiyor'); }
}

function exportBackup() {
  const json = store.exportAll();
  const name = `king-skor-yedek-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([json], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file], title: 'King Skor yedeği' }).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

Object.assign(actions, {
  speak() { state.menuOpen = false; render(); speak(speechText(activeGame())); },
  share() {
    state.menuOpen = false;
    render();
    const g = state.view === 'finish' ? state.finishedGame : activeGame();
    if (g) share(summaryText(g) + (hasAvans(g) ? `\n${BASBUG.name} avansı dahil: ${BASBUG.name} dışındaki herkese +${BASBUG.avans}` : ''));
  },
  'share-image'() {
    state.menuOpen = false;
    render();
    const g = state.view === 'finish' ? state.finishedGame : activeGame();
    if (!g) return;
    if (!g.hands.length) return toast('Henüz el oynanmadı');
    openImageSheet(g);
  },
  'image-share'() { shareImageFile(); },
  'image-close'() { $dialogRoot.innerHTML = ''; },
  'wake-toggle'() { store.setFlag('wakeLockOff', !store.loadFlag('wakeLockOff')); render(); keepAwake(false); },
  toggle({ key }) { state.settings[key] = !state.settings[key]; render(); },
  'settings-save'() {
    const s = state.settings;
    const bad = HAND_TYPES.find(t => !Number.isInteger(s.pointsPer[t.id]));
    if (bad) return toast(`${bad.name} puanı tam sayı olmalı`);
    if (!Number.isInteger(s.kingThreshold) || s.kingThreshold < 1 || s.kingThreshold > 13) return toast('King eşiği 1 ile 13 arasında olmalı');
    store.saveSettings(s);
    toast('Ayarlar kaydedildi');
  },
  'settings-reset'() { state.settings = cloneRules(DEFAULT_RULES); render(); toast('Varsayılanlar yüklendi, kaydetmeyi unutmayın'); },
  export() { exportBackup(); },
  async wipe() {
    const shared = group.current() ? ' Bu telefon gruptan da çıkar; grubun ortak kaydı silinmez.' : '';
    if (!(await ask(`Tüm oyunlar, geçmiş ve ayarlar silinsin mi? Bu işlem geri alınamaz.${shared}`, { okLabel: 'Hepsini sil', danger: true }))) return;
    store.wipeAll();
    group.leave();
    state.game = null;
    state.settings = null;
    setView('home');
    toast('Tüm veriler silindi');
  },
});

// ---------- grup kurma, katılma, davet ----------
let groupBusy = false; // çift dokunuş iki grup kurmasın
async function groupTask(fn) {
  if (groupBusy) return;
  groupBusy = true;
  try { await fn(); } finally { groupBusy = false; }
}

function addHistoryToGroup() {
  for (const g of store.loadHistory().slice().reverse()) group.enqueue('put', g.id); // eskiden yeniye
}

Object.assign(actions, {
  'invite-join'() {
    if (!INVITE) return;
    return groupTask(async () => {
      toast('Gruba katılınıyor…');
      const r = await group.lookup(INVITE.code);
      if (!r.ok) return toast(r.error);
      group.join(r.group);
      addHistoryToGroup(); // davet metni oyunların ekleneceğini söyler; ikinci soru yok
      setView('stats'); // sıralama hemen görünsün
      syncSoon({ refresh: true });
      toast(`${r.group.name} grubuna katıldınız`);
    });
  },
  'group-join'() {
    return groupTask(async () => {
      const input = await askText('Grup kodunu yazın', { placeholder: 'ABCD-2345', okLabel: 'Devam', autocapitalize: 'characters', maxLength: 300 });
      if (!input) return;
      toast('Grup aranıyor…');
      const r = await group.lookup(input);
      if (!r.ok) return toast(r.error);
      const n = store.loadHistory().length;
      const title = `${r.group.name} grubuna katılınsın mı? Grupta şu an ${r.group.games} oyun var.`;
      const pick = n
        ? await choose(`${title} Bu telefondaki ${n} oyun da eklensin mi?`, ['Katıl ve oyunları ekle', 'Katıl, sadece yeni oyunlar'])
        : ((await ask(title, { okLabel: 'Katıl' })) ? 1 : -1);
      if (pick < 0) return;
      group.join(r.group);
      if (pick === 0) addHistoryToGroup();
      syncSoon({ refresh: true });
      render();
      toast(`${r.group.name} grubuna katıldınız`);
    });
  },
  'group-invite'() {
    const g = group.current();
    if (!g) return;
    share(inviteText(g));
  },
  async 'group-leave'() {
    const g = group.current();
    if (!g) return;
    const n = group.pending();
    const lost = n ? ` Gönderilmeyi bekleyen ${n} oyun gönderilmeyecek.` : '';
    if (!(await ask(`${g.name} grubundan çıkılsın mı? Bu telefondaki oyunlar ve grubun ortak kaydı silinmez.${lost}`, { okLabel: 'Gruptan çık', danger: true }))) return;
    group.leave();
    render();
    toast('Gruptan çıkıldı');
  },
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset?.field !== 'import-file') return;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  const text = await file.text();
  if (!(await ask('Bu cihazdaki tüm veriler yedektekilerle değiştirilecek. Devam edilsin mi?', { okLabel: 'Geri yükle', danger: true }))) return;
  const r = store.importAll(text);
  if (!r.ok) return toast(r.error);
  state.game = store.loadCurrent();
  // Yedekteki oyunlar gruba yalnızca onayla gider (katılırken "sadece yeni oyunlar" seçilmiş olabilir). Aynı kimlik güncellenir.
  const g = group.current();
  const n = store.loadHistory().length;
  if (g && n && (await choose(`Yedekteki ${n} oyun ${g.name} grubuna da eklensin mi?`, ['Evet, gruba ekle', 'Hayır, sadece bu telefonda kalsın'])) === 0) {
    addHistoryToGroup();
    syncSoon();
  }
  state.settings = null;
  setView('home');
  toast('Yedek geri yüklendi');
});

document.addEventListener('submit', e => {
  if (e.target.dataset?.form !== 'roster-add') return;
  e.preventDefault();
  actions['roster-add']();
});

// ---------- başlat ----------
if ('serviceWorker' in navigator && !window.__KING_BUNDLE__) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      const announce = () => toast('Yeni sürüm hazır', { label: 'Yenile', action: 'reload', sticky: true });
      if (reg.waiting && navigator.serviceWorker.controller) announce();
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) announce();
        });
      });
      // iOS ana ekran uygulamaları yeniden başlatılmaz, öne alınır: görünür olunca güncelleme kontrolü.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  keepAwake(state.view === 'board' && Boolean(state.game) && !state.viewGame);
  syncSoon();
});
window.addEventListener('online', () => syncSoon());
if (storage.memory) toast('Tarayıcı depolamayı engelliyor: uygulama kapanınca oyun kaybolur.', { sticky: true });
render();
// İlk çizimden sonra: ağ cevabı beklenmez, açılışı geciktirmez.
setTimeout(() => syncSoon(), 0);

const INVITE_SNOOZE = 'king:v1:inviteSnooze';
function maybeInvite() {
  if (!INVITE || !group.enabled || group.current() || state.view !== 'home' || closeDialog) return;
  if (state.game && state.game.hands.length) return; // oyun sürerken araya girme; ana ekrandaki kart yeter
  let until = 0;
  try { until = Number(storage.impl.getItem(INVITE_SNOOZE)) || 0; } catch { /* depolama kapalı */ }
  if (Date.now() < until) return;
  const n = store.loadHistory().length;
  const text = `${INVITE.name} grubu açıldı! Bütün oyunlar tek sıralamada: kim kaç kez çıkıyor, kim hangi cezada zorlanıyor.`
    + (n ? ` Bu telefondaki ${n} oyun da sıralamaya eklenir.` : '');
  ask(text, { okLabel: 'Katıl', cancelLabel: 'Şimdi değil' }).then(yes => {
    if (yes) return actions['invite-join']();
    try { storage.impl.setItem(INVITE_SNOOZE, String(Date.now() + 3 * 24 * 3600 * 1000)); } catch { /* yok say */ }
    return undefined;
  });
}
setTimeout(maybeInvite, 600);
