```javascript
// ═══════════════════════════════════════════════════════
// STATE — localStorage with date-keyed daily schedule
// ═══════════════════════════════════════════════════════
let state = { daily: {}, syllabus: {} };
let activeTab = 'today';
let syllabusFilter = 'all';
let syllabusStarFilter = 0;

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getTodaySchedule() {
  const k = todayKey();
  if (!state.daily[k]) state.daily[k] = {};
  return state.daily[k];
}

function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem('study_state') || '{}');
    state.syllabus = raw.syllabus || {};
    state.daily = raw.daily || {};
    // Migrate legacy flat state.schedule into today's date key once
    if (raw.schedule && Object.keys(raw.schedule).length && !Object.keys(state.daily).length) {
      state.daily[todayKey()] = raw.schedule;
    }
  } catch (e) {
    state = { daily: {}, syllabus: {} };
  }
}

function saveLocal() {
  try {
    const keys = Object.keys(state.daily).sort();
    if (keys.length > 30) {
      keys.slice(0, keys.length - 30).forEach(k => delete state.daily[k]);
    }
    localStorage.setItem('study_state', JSON.stringify(state));
    document.getElementById('syncStatus').innerHTML =
      `<span class="live-dot inline-block w-1.5 h-1.5 rounded-full bg-green-400"></span> saved`;
  } catch (e) {
    document.getElementById('syncStatus').innerHTML =
      `<span class="inline-block w-1.5 h-1.5 rounded-full bg-red-400"></span> error`;
  }
}

// ═══════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBn(val) {
  return String(val).replace(/\d/g, d => BN_DIGITS[d]);
}

function toMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function fmtRange(s, e) {
  const [sh] = s.split(':').map(Number);
  const [eh] = e.split(':').map(Number);
  const sSuf = sh >= 12 ? 'PM' : 'AM';
  const eSuf = eh >= 12 ? 'PM' : 'AM';
  const s12 = (sh % 12 || 12) + ':' + s.split(':')[1];
  const e12 = (eh % 12 || 12) + ':' + e.split(':')[1];
  return sSuf === eSuf ? `${s12}–${e12} ${eSuf}` : `${s12} ${sSuf}–${e12} ${eSuf}`;
}

function nowMin() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function nowStr12() {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const suf = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${suf}`;
}

function bnDay() {
  return ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'][new Date().getDay()];
}

function bnDateStr() {
  const d = new Date();
  const days = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
  const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  return `${days[d.getDay()]}, ${toBn(d.getDate())} ${months[d.getMonth()]}`;
}

function getCurrentBlock() {
  const now = nowMin();
  for (let i = 0; i < SCHEDULE.length; i++) {
    const s = toMin(SCHEDULE[i].time);
    const e = toMin(SCHEDULE[i].end);
    if (e <= s) {
      if (now >= s || now < e) return i;
    } else {
      if (now >= s && now < e) return i;
    }
  }
  return -1;
}

function subjCls(s) {
  return {
    math: 'subj-math str-math',
    phys: 'subj-phys str-phys',
    chem: 'subj-chem str-chem',
    bio: 'subj-bio str-bio',
    any: 'subj-any str-any',
    break: 'subj-break str-break',
  }[s] || 'subj-break str-break';
}

function subjLabel(s) {
  return {
    math: 'Math',
    phys: 'Physics',
    chem: 'Chem',
    bio: 'Bio',
    any: 'Revision',
    break: 'Break',
  }[s] || '—';
}

// ═══════════════════════════════════════════════════════
// TOGGLE ACTIONS
// ═══════════════════════════════════════════════════════
function toggleSchedule(id) {
  const todayMap = getTodaySchedule();
  todayMap[id] = !todayMap[id];
  saveLocal();
  renderToday();
}

function toggleSyllabus(id) {
  state.syllabus[id] = !state.syllabus[id];
  saveLocal();
  renderSyllabus();
}

function resetTodayProgress() {
  if (confirm('আজকের progress রিসেট করবো?')) {
    state.daily[todayKey()] = {};
    saveLocal();
    renderToday();
  }
}

// ═══════════════════════════════════════════════════════
// RENDER TODAY
// ═══════════════════════════════════════════════════════
function renderToday() {
  const todayMap = getTodaySchedule();
  const nowIdx = getCurrentBlock();
  let doneC = 0;
  let studyMin = 0;
  let targetMin = 0;
  const studySubjs = ['math', 'phys', 'chem', 'bio', 'any'];

  SCHEDULE.forEach(b => {
    const dur = toMin(b.end) > toMin(b.time)
      ? toMin(b.end) - toMin(b.time)
      : (1440 - toMin(b.time) + toMin(b.end));
    if (studySubjs.includes(b.subj)) targetMin += dur;
    if (todayMap[b.id]) {
      doneC++;
      if (studySubjs.includes(b.subj)) studyMin += dur;
    }
  });

  const total = SCHEDULE.length;
  const pct = Math.round((doneC / total) * 100);

  let html = `
  <div class="grid grid-cols-3 gap-2 mb-3">
    <div class="bg-gray-900 rounded-xl p-3 text-center border border-gray-800/80">
      <div class="text-2xl font-bold text-violet-400">${doneC}</div>
      <div class="text-xs text-gray-400 mt-0.5">শেষ</div>
    </div>
    <div class="bg-gray-900 rounded-xl p-3 text-center border border-gray-800/80">
      <div class="text-2xl font-bold text-amber-400">${total - doneC}</div>
      <div class="text-xs text-gray-400 mt-0.5">বাকি</div>
    </div>
    <div class="bg-gray-900 rounded-xl p-3 text-center border border-gray-800/80">
      <div class="text-xl font-bold text-green-400">${(studyMin / 60).toFixed(1)}<span class="text-xs text-gray-500 font-normal">/${(targetMin / 60).toFixed(1)}h</span></div>
      <div class="text-xs text-gray-400 mt-0.5">পড়াশোনা</div>
    </div>
  </div>
  <div class="bg-gray-900 rounded-xl px-4 py-3 mb-3 border border-gray-800/80">
    <div class="flex justify-between text-xs mb-2">
      <span class="text-gray-300 font-medium">${bnDateStr()}</span>
      <span class="text-violet-400 font-bold">${pct}%</span>
    </div>
    <div class="h-1.5 bg-gray-800 rounded-full overflow-hidden">
      <div class="h-full bg-violet-500 rounded-full transition-all duration-500" style="width:${pct}%"></div>
    </div>
    <div class="flex items-center justify-between mt-2 text-xs text-gray-400">
      <div class="flex items-center gap-1.5">
        <span class="live-dot inline-block w-1.5 h-1.5 rounded-full bg-green-400"></span>
        <span>এখন ${nowStr12()}</span>
      </div>
      <span class="text-gray-500">${APP_CONFIG.sunriseNote}</span>
    </div>
  </div>
  <div class="space-y-2">`;

  SCHEDULE.forEach((b, i) => {
    const done = !!todayMap[b.id];
    const isNow = i === nowIdx;
    const [badgeCls, strCls] = subjCls(b.subj).split(' ');
    const detailsHtml = Array.isArray(b.details) && b.details.length
      ? `<ul class="mt-1.5 space-y-0.5 text-[11px] text-gray-400 list-disc list-inside">${b.details.map(item => `<li>${item}</li>`).join('')}</ul>`
      : '';

    html += `
    <div onclick="toggleSchedule('${b.id}')" class="str-left ${strCls} bg-gray-900 rounded-xl p-3 flex items-start gap-3 cursor-pointer transition-all ${done ? 'check-done' : ''} ${isNow ? 'block-now' : ''}">
      <div class="w-6 h-6 mt-0.5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-all ${done ? 'bg-green-500 border-green-500' : 'border-gray-600'}">
        ${done ? `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><polyline points="2,6 5,9 10,3" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ''}
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-1.5 flex-wrap">
          <span class="text-sm font-semibold title-txt leading-tight">${b.title}</span>
          ${isNow ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-violet-600 text-white font-semibold">চলছে</span>` : ''}
        </div>
        ${b.sub !== '—' ? `<div class="text-xs text-gray-400 mt-0.5 leading-snug">${b.sub}</div>` : ''}
        ${detailsHtml}
      </div>
      <div class="text-right flex-shrink-0">
        <div class="text-[11px] text-gray-400 whitespace-nowrap">${fmtRange(b.time, b.end)}</div>
        <span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${badgeCls}">${subjLabel(b.subj)}</span>
      </div>
    </div>`;
  });

  html += `</div>
  <button onclick="resetTodayProgress()" class="mt-3 w-full py-2.5 bg-gray-900 border border-gray-800 rounded-xl text-xs text-gray-400 hover:border-gray-700 transition-all">↺ আজকের progress রিসেট</button>`;

  document.getElementById('page-today').innerHTML = html;
}

// ═══════════════════════════════════════════════════════
// RENDER SYLLABUS
// ═══════════════════════════════════════════════════════
function renderSyllabus() {
  const subjects = Object.keys(SYLLABUS);
  const overview = subjects.map(sk => {
    const sub = SYLLABUS[sk];
    let total = 0;
    let done = 0;
    Object.values(sub.sections).forEach(arr => arr.forEach(t => {
      total++;
      if (state.syllabus[t.id]) done++;
    }));
    return { sk, label: sub.label, icon: sub.icon, total, done, pct: total ? Math.round((done / total) * 100) : 0 };
  });

  const colorMap = { math: 'text-amber-400', phys: 'text-blue-400', chem: 'text-green-400', bio: 'text-pink-400' };
  const bgMap = { math: 'bg-[#2d1f00]', phys: 'bg-[#001d35]', chem: 'bg-[#002215]', bio: 'bg-[#2a0d1e]' };
  const borderMap = { math: 'border-amber-400/30', phys: 'border-blue-400/30', chem: 'border-green-400/30', bio: 'border-pink-400/30' };

  let html = `
  <div class="flex gap-1.5 mb-3 overflow-x-auto pb-1">
    <button onclick="syllabusFilter='all';renderSyllabus()" class="flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${syllabusFilter === 'all' ? 'bg-violet-600 text-white' : 'bg-gray-800 text-gray-400'}">সব</button>
    ${subjects.map(sk => `<button onclick="syllabusFilter='${sk}';renderSyllabus()" class="flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${syllabusFilter === sk ? bgMap[sk] + ' ' + colorMap[sk] : 'bg-gray-800 text-gray-400'}">${SYLLABUS[sk].icon} ${SYLLABUS[sk].label}</button>`).join('')}
  </div>
  <div class="flex gap-1.5 mb-3 overflow-x-auto">
    ${[0, 3, 2, 1].map(n => `<button onclick="syllabusStarFilter=${n};renderSyllabus()" class="flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold transition-all ${syllabusStarFilter === n ? 'bg-amber-500/20 text-amber-400 border border-amber-400/40' : 'bg-gray-800 text-gray-400'}">${n === 0 ? 'সব priority' : n === 3 ? '⭐⭐⭐' : n === 2 ? '⭐⭐' : '⭐'}</button>`).join('')}
  </div>`;

  if (syllabusFilter === 'all' && syllabusStarFilter === 0) {
    html += `<div class="grid grid-cols-2 gap-2 mb-3">`;
    overview.forEach(o => {
      html += `
      <div class="bg-gray-900 rounded-xl p-3 border ${borderMap[o.sk]} cursor-pointer" onclick="syllabusFilter='${o.sk}';renderSyllabus()">
        <div class="text-lg mb-1">${o.icon}</div>
        <div class="text-sm font-semibold ${colorMap[o.sk]}">${o.label}</div>
        <div class="text-xs text-gray-400 mt-0.5">${o.done}/${o.total} অধ্যায়</div>
        <div class="h-1 bg-gray-800 rounded-full mt-2 overflow-hidden">
          <div class="h-full rounded-full transition-all ${colorMap[o.sk].replace('text-', 'bg-')}" style="width:${o.pct}%"></div>
        </div>
        <div class="text-xs mt-1 ${colorMap[o.sk]}">${o.pct}%</div>
      </div>`;
    });
    html += `</div>`;
  }

  subjects.forEach(sk => {
    if (syllabusFilter !== 'all' && syllabusFilter !== sk) return;
    const sub = SYLLABUS[sk];
    Object.entries(sub.sections).forEach(([secName, topics]) => {
      const filtered = topics.filter(t => syllabusStarFilter === 0 || t.stars === syllabusStarFilter);
      if (!filtered.length) return;
      const secDone = filtered.filter(t => state.syllabus[t.id]).length;
      html += `<div class="mb-3">
        <div class="flex items-center justify-between text-xs font-bold text-gray-400 tracking-wide mb-2 px-1">
          <span>${sub.icon} ${secName}</span>
          <span class="text-gray-500">${secDone}/${filtered.length}</span>
        </div>
        <div class="space-y-1.5">`;
      filtered.forEach(t => {
        const done = !!state.syllabus[t.id];
        const starCls = t.stars === 3 ? 'star-3' : t.stars === 2 ? 'star-2' : 'star-1';
        html += `
        <div onclick="toggleSyllabus('${t.id}')" class="bg-gray-900 rounded-xl p-3 cursor-pointer transition-all border border-transparent ${done ? 'topic-done' : ''}">
          <div class="flex items-start gap-2.5">
            <input type="checkbox" ${done ? 'checked' : ''} onclick="event.stopPropagation();toggleSyllabus('${t.id}')" class="mt-0.5">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-sm font-semibold title-txt">${t.name}</span>
                <span class="${starCls} text-xs">${'⭐'.repeat(t.stars)}</span>
              </div>
              <div class="text-xs text-gray-400 mt-1">Basic: ${t.basic}</div>
              ${t.adv !== '—' ? `<div class="text-xs text-gray-500 mt-0.5">Adv: ${t.adv}</div>` : ''}
            </div>
          </div>
        </div>`;
      });
      html += `</div></div>`;
    });
  });

  document.getElementById('page-syllabus').innerHTML = html;
}

// ═══════════════════════════════════════════════════════
// RENDER WEEK
// ═══════════════════════════════════════════════════════
function renderWeek() {
  const today = bnDay();
  let html = `<div class="space-y-2 mb-3">`;
  WEEK_DATA.forEach(r => {
    const isToday = r.day === today;
    html += `<div class="bg-gray-900 rounded-xl p-3 border ${isToday ? 'border-violet-500 bg-[#1e1535]/60' : 'border-gray-800/80'}">
      <div class="flex items-center justify-between mb-2">
        <span class="text-sm font-bold ${r.friday ? 'text-amber-400' : isToday ? 'text-green-400' : 'text-gray-100'}">${r.day}বার${r.friday ? ' (রিভিশন ডে)' : ''}</span>
        ${isToday ? '<span class="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-300 font-semibold">আজ</span>' : ''}
      </div>
      <div class="grid grid-cols-2 gap-1.5 text-xs">
        <div class="bg-gray-800/60 rounded-lg px-2.5 py-1.5"><span class="text-amber-400 font-semibold">Math:</span> <span class="text-gray-300">${r.math}</span></div>
        <div class="bg-gray-800/60 rounded-lg px-2.5 py-1.5"><span class="text-blue-400 font-semibold">Phys:</span> <span class="text-gray-300">${r.phys}</span></div>
        <div class="bg-gray-800/60 rounded-lg px-2.5 py-1.5"><span class="text-green-400 font-semibold">Chem:</span> <span class="text-gray-300">${r.chem}</span></div>
        <div class="bg-gray-800/60 rounded-lg px-2.5 py-1.5"><span class="text-pink-400 font-semibold">Bio:</span> <span class="text-gray-300">${r.bio}</span></div>
      </div>
    </div>`;
  });
  html += `</div>`;
  document.getElementById('page-week').innerHTML = html;
}

// ═══════════════════════════════════════════════════════
// RENDER PHASE
// ═══════════════════════════════════════════════════════
function renderPhase() {
  const now = new Date();
  const d = now.getDate();
  const mo = now.getMonth();
  let activeP = 1;
  if (mo === 11 && d >= 16) activeP = 2;
  if (mo === 0) activeP = 3;

  const [sy, sm, sd] = APP_CONFIG.phaseStartDate;
  const start = new Date(sy, sm, sd);
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const totalDays = APP_CONFIG.totalPlanDays;
  const elapsed = Math.max(1, Math.min(totalDays, Math.floor((todayMidnight - start) / (1000 * 60 * 60 * 24)) + 1));
  const pct = Math.round((elapsed / totalDays) * 100);

  let html = `
  <div class="bg-gray-900 rounded-xl p-3 mb-3 border border-gray-800/80">
    <div class="flex justify-between text-xs mb-2">
      <span class="text-gray-400">Overall progress (দিন ${toBn(elapsed)} / ${toBn(totalDays)})</span>
      <span class="text-violet-400 font-bold">${pct}%</span>
    </div>
    <div class="h-2 bg-gray-800 rounded-full overflow-hidden">
      <div class="h-full rounded-full transition-all" style="width:${pct}%;background:linear-gradient(90deg,#7c3aed,#3b82f6)"></div>
    </div>
  </div>`;

  PHASES.forEach(p => {
    const isActive = p.num === activeP;
    html += `
    <div class="bg-gray-900 rounded-xl p-4 mb-2.5 border ${isActive ? 'border-violet-500' : 'border-gray-800/80'}">
      <div class="flex items-center gap-2 mb-1">
        <span style="color:${p.col}" class="text-lg">●</span>
        <span class="font-bold text-sm">${p.title}</span>
        ${isActive ? '<span class="text-xs bg-violet-500/20 text-violet-300 px-2 py-0.5 rounded-full">এখন</span>' : ''}
      </div>
      <div class="text-xs text-gray-400 mb-3">${p.dates}</div>
      <div class="space-y-1.5">
        ${p.items.map(it => `<div class="flex gap-2 text-sm text-gray-200"><span style="color:${p.col}" class="mt-0.5 flex-shrink-0">●</span><span>${it}</span></div>`).join('')}
      </div>
    </div>`;
  });

  document.getElementById('page-phase').innerHTML = html;
}

// ═══════════════════════════════════════════════════════
// RENDER RULES
// ═══════════════════════════════════════════════════════
function renderRules() {
  document.getElementById('page-rules').innerHTML = RULES.map(r => `
    <div class="bg-gray-900 rounded-xl p-4 mb-2.5 flex gap-3 border border-gray-800/80">
      <div class="text-2xl font-black text-violet-500 leading-none mt-0.5">${toBn(r.n)}</div>
      <div class="text-sm leading-relaxed text-gray-200"><span class="text-amber-400 font-semibold">${r.em}</span>${r.rest}</div>
    </div>`).join('');
}

// ═══════════════════════════════════════════════════════
// TAB — hash routing for PWA shortcuts
// ═══════════════════════════════════════════════════════
function setTab(t) {
  activeTab = t;
  if (location.hash !== '#' + t) location.hash = t;
  document.querySelectorAll('.page').forEach(el => el.classList.add('hidden'));
  document.getElementById('page-' + t).classList.remove('hidden');
  document.querySelectorAll('[id^=tab-]').forEach(el => el.classList.remove('tab-active'));
  document.getElementById('tab-' + t).classList.add('tab-active');
}

function renderActive() {
  renderToday();
  renderSyllabus();
  renderWeek();
  renderPhase();
  renderRules();
}

// ═══════════════════════════════════════════════════════
// SERVICE WORKER REGISTRATION
// ═══════════════════════════════════════════════════════
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(r => console.log('SW registered:', r.scope))
      .catch(e => console.log('SW error:', e));
  });
}

// ═══════════════════════════════════════════════════════
// BOOT
// ═══════════════════════════════════════════════════════
loadLocal();
renderActive();

const validTabs = ['today', 'syllabus', 'week', 'phase', 'rules'];
const hashTab = location.hash.replace('#', '');
if (validTabs.includes(hashTab)) setTab(hashTab);
else setTab('today');

window.addEventListener('hashchange', () => {
  const t = location.hash.replace('#', '');
  if (validTabs.includes(t)) setTab(t);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderToday();
});

setInterval(() => { renderToday(); }, 60000);
```
