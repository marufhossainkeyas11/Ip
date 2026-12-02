// ═══════════════════════════════════════════════════════
// STATE — 100% Auto Session Tracker + PWA Install + Daily Notes
// ═══════════════════════════════════════════════════════
let state = {
  daily: {},       // { 'YYYY-MM-DD': { s1: true, ... } }
  notes: {},       // { 'YYYY-MM-DD': 'আজকের weak topic / পড়া নোট' }
  syllabus: {},    // { m1: true, ... }
  sentNotifs: {},  // { 'YYYY-MM-DD': { 'start-s1': true, ... } }
};

let activeTab = 'today';
let syllabusFilter = 'all';
let syllabusStarFilter = 0;
let swReg = null;
let deferredInstallPrompt = null;
let wakeLockSentinel = null;
let lastSmartEngineRun = 0;
let lastLiveNotifMin = -1;
let lastRenderedBlockId = null;
let lastRenderedDayKey = null;

// ═══════════════════════════════════════════════════════
// LUCIDE ICON HELPERS
// ═══════════════════════════════════════════════════════
function ico(name, cls = 'w-4 h-4') {
  return `<i data-lucide="${name}" class="${cls} inline-block shrink-0"></i>`;
}

function renderStars(count) {
  const starCls = count === 3 ? 'star-3' : count === 2 ? 'star-2' : 'star-1';
  let out = `<span class="inline-flex items-center gap-0.5 ${starCls}">`;
  for (let i = 0; i < count; i++) out += ico('star', 'w-3 h-3 fill-current');
  return out + '</span>';
}

function refreshIcons() {
  if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
    lucide.createIcons();
  }
}

// ═══════════════════════════════════════════════════════
// STORAGE & STREAK
// ═══════════════════════════════════════════════════════
// Study-day boundary = wake-up time (SCHEDULE[0].time, e.g. 07:00 AM)
// So 12:00 AM–06:59 AM still belongs to the same night's sleep, never next day's!
function getDayStartMin() {
  return SCHEDULE.length ? toMin(SCHEDULE[0].time) : 0;
}

function getStudyDate(offsetDays = 0) {
  const d = new Date();
  const curM = d.getHours() * 60 + d.getMinutes();
  if (curM < getDayStartMin()) {
    d.setDate(d.getDate() - 1);
  }
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  return d;
}

function dateKey(offsetDays = 0) {
  const d = getStudyDate(offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayKey() {
  return dateKey(0);
}

function getTodaySchedule() {
  const k = todayKey();
  if (!state.daily[k]) state.daily[k] = {};
  return state.daily[k];
}

function getTodaySentNotifs() {
  const k = todayKey();
  if (!state.sentNotifs[k]) state.sentNotifs[k] = {};
  return state.sentNotifs[k];
}

function getStreakDays() {
  let streak = 0;
  for (let offset = 0; offset >= -30; offset--) {
    const dayMap = state.daily[dateKey(offset)] || {};
    const doneAny = Object.values(dayMap).some(Boolean);
    if (doneAny) streak++;
    else if (offset < 0) break; // Allow today to be 0 so far without breaking yesterday's streak
  }
  return streak;
}

function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem('study_state') || '{}');
    state.syllabus = raw.syllabus || {};
    state.daily = raw.daily || {};
    state.notes = raw.notes || {};
    state.sentNotifs = raw.sentNotifs || {};
    if (raw.schedule && Object.keys(raw.schedule).length && !Object.keys(state.daily).length) {
      state.daily[todayKey()] = raw.schedule;
    }
  } catch (e) {
    state = { daily: {}, notes: {}, syllabus: {}, sentNotifs: {} };
  }
}

function saveLocal() {
  try {
    const keys = Object.keys(state.daily).sort();
    if (keys.length > 35) keys.slice(0, keys.length - 35).forEach(k => delete state.daily[k]);
    const noteKeys = Object.keys(state.notes).sort();
    if (noteKeys.length > 35) noteKeys.slice(0, noteKeys.length - 35).forEach(k => delete state.notes[k]);
    const sentKeys = Object.keys(state.sentNotifs).sort();
    if (sentKeys.length > 7) sentKeys.slice(0, sentKeys.length - 7).forEach(k => delete state.sentNotifs[k]);

    localStorage.setItem('study_state', JSON.stringify(state));
    const el = document.getElementById('syncStatus');
    if (el) {
      el.innerHTML = `<span class="live-dot inline-block w-1.5 h-1.5 rounded-full bg-green-400"></span> saved`;
    }
  } catch (e) {
    const el = document.getElementById('syncStatus');
    if (el) {
      el.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-red-400"></span> error`;
    }
  }
}

function saveTodayNote(val) {
  state.notes[todayKey()] = val;
  saveLocal();
}

// ═══════════════════════════════════════════════════════
// TIME, SCHEDULE & CONTEXT HELPERS
// ═══════════════════════════════════════════════════════
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const STUDY_SUBJS = ['math', 'phys', 'chem', 'bio', 'any'];

function toBn(val) {
  return String(val).replace(/\d/g, d => BN_DIGITS[d]);
}

function toMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function blockDurationMin(b) {
  const s = toMin(b.time);
  const e = toMin(b.end);
  return e > s ? e - s : (1440 - s + e);
}

function isStudyBlock(b) {
  return b && STUDY_SUBJS.includes(b.subj);
}

function isSleepBlock(b) {
  return !!(b && (b.sleep || (b.title.includes('ঘুম') && blockDurationMin(b) >= 300)));
}

function fmt12(t) {
  let [h, m] = t.split(':').map(Number);
  const suf = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${suf}`;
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

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function makeTextBar(pct, size = 10) {
  const filled = Math.max(0, Math.min(size, Math.round((pct / 100) * size)));
  return '▓'.repeat(filled) + '░'.repeat(size - filled) + ` ${pct}%`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowMin() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function nowSecOfDay() {
  const d = new Date();
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

function nowStr12() {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const suf = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${suf}`;
}

function bnDay(offsetDays = 0) {
  const d = getStudyDate(offsetDays);
  return ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'][d.getDay()];
}

function bnDateStr() {
  const d = getStudyDate(0);
  const days = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
  const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  return `${days[d.getDay()]}, ${toBn(d.getDate())} ${months[d.getMonth()]}`;
}

function getWeekRow(offsetDays = 0) {
  const day = bnDay(offsetDays);
  return WEEK_DATA.find(r => r.day === day) || WEEK_DATA[0];
}

function getSmartTopicForBlock(block) {
  if (!block || !isStudyBlock(block)) return '';
  const row = getWeekRow(0);
  if (block.subj === 'any') {
    return row.friday ? 'সাপ্তাহিক রিভিশন ও বোর্ড প্রশ্ন' : `আজকের টপিক: ${row.math}, ${row.phys}`;
  }
  const weekTopic = row[block.subj] || '';
  const sub = SYLLABUS[block.subj];
  let nextHotChapter = '';
  if (sub) {
    const allTopics = Object.values(sub.sections).flat();
    const pending3 = allTopics.find(t => t.stars === 3 && !state.syllabus[t.id]);
    const pendingAny = pending3 || allTopics.find(t => !state.syllabus[t.id]);
    if (pendingAny) nextHotChapter = pendingAny.name;
  }
  if (weekTopic && nextHotChapter && !weekTopic.includes(nextHotChapter)) {
    return `${weekTopic} · বাকি টার্গেট: ${nextHotChapter}`;
  }
  return weekTopic || nextHotChapter || block.sub;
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

function getCurrentBlockElapsedSec(block) {
  if (!block) return 0;
  const nowS = nowSecOfDay();
  const s = toMin(block.time) * 60;
  const e = toMin(block.end) * 60;
  if (e > s) return Math.max(0, nowS - s);
  return nowS >= s ? (nowS - s) : (86400 - s + nowS);
}

function getCurrentBlockRemainingSec(block) {
  if (!block) return 0;
  const nowS = nowSecOfDay();
  const s = toMin(block.time) * 60;
  const e = toMin(block.end) * 60;
  if (e > s) return Math.max(0, e - nowS);
  return nowS >= s ? (86400 - nowS + e) : Math.max(0, e - nowS);
}

function getBlockProgressPct(block) {
  if (!block) return 0;
  const totalSec = blockDurationMin(block) * 60;
  if (totalSec <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((getCurrentBlockElapsedSec(block) / totalSec) * 100)));
}

function getTodayStats() {
  const todayMap = getTodaySchedule();
  const curIdx = getCurrentBlock();
  let doneC = 0, studyDoneMin = 0, studyTargetMin = 0;
  const missedPastStudy = [];

  SCHEDULE.forEach((b, i) => {
    const dur = blockDurationMin(b);
    if (isStudyBlock(b)) studyTargetMin += dur;
    if (todayMap[b.id]) {
      doneC++;
      if (isStudyBlock(b)) studyDoneMin += dur;
    } else if (isStudyBlock(b) && curIdx > i && !isSleepBlock(SCHEDULE[curIdx])) {
      missedPastStudy.push(b);
    }
  });

  return {
    doneC,
    total: SCHEDULE.length,
    pct: Math.round((doneC / SCHEDULE.length) * 100),
    studyDoneMin,
    studyTargetMin,
    missedPastStudy,
  };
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
// PWA INSTALL & NEW-DEVICE PERMISSION DETECTION
// ═══════════════════════════════════════════════════════
function isPwaInstalled() {
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.navigator && window.navigator.standalone === true) return true;
  } catch (e) {}
  return false;
}

async function triggerPwaInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try {
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        deferredInstallPrompt = null;
      }
    } catch (e) {}
    renderToday();
  } else {
    alert('Chrome মেনু (⋮) থেকে "Add to Home screen" বা "Install app" ট্যাপ করে ইনস্টল করে নাও।');
  }
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  renderToday();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  renderToday();
});

// ═══════════════════════════════════════════════════════
// 100% AUTOMATIC SMART CHROME NOTIFICATION ENGINE
// ═══════════════════════════════════════════════════════
function isNotifSupported() {
  return typeof Notification !== 'undefined';
}

function getNotifPermission() {
  return isNotifSupported() ? Notification.permission : 'unsupported';
}

function isNotifReady() {
  return getNotifPermission() === 'granted';
}

function playChime(type = 'done') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = type === 'done'
      ? [523.25, 659.25, 783.99]
      : type === 'nudge'
        ? [392.00, 493.88]
        : [440, 554.37];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.35);
    });
  } catch (e) {}
}

function vibrateDevice(pattern = [200, 100, 200]) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}

function updateAppBadge() {
  if (!('setAppBadge' in navigator)) return;
  const todayMap = getTodaySchedule();
  const remaining = SCHEDULE.filter(b => isStudyBlock(b) && !todayMap[b.id]).length;
  try {
    if (remaining > 0) navigator.setAppBadge(remaining).catch(() => {});
    else if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(() => {});
  } catch (e) {}
}

async function syncWakeLock() {
  if (!('wakeLock' in navigator)) return;
  const curIdx = getCurrentBlock();
  const shouldLock = curIdx >= 0 && isStudyBlock(SCHEDULE[curIdx]) && !document.hidden;
  try {
    if (shouldLock && !wakeLockSentinel) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
    } else if (!shouldLock && wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch (e) {}
}

async function sendChromeNotification(title, opts = {}) {
  if (!isNotifReady()) return false;

  const baseOptions = {
    icon: './icon.svg',
    badge: './icon.svg',
    lang: 'bn',
    timestamp: Date.now(),
    silent: !!opts.silent,
    renotify: opts.renotify !== undefined ? opts.renotify : !opts.silent,
    requireInteraction: !!opts.requireInteraction,
    tag: opts.tag || 'study-general',
    body: opts.body || '',
    data: opts.data || {},
  };

  if (!opts.silent && opts.vibrate) {
    baseOptions.vibrate = opts.vibrate;
  }

  try {
    const reg = swReg || (navigator.serviceWorker ? await navigator.serviceWorker.ready : null);
    if (reg && typeof reg.showNotification === 'function') {
      if (Array.isArray(opts.actions) && opts.actions.length) {
        baseOptions.actions = opts.actions.slice(0, 2);
      }
      await reg.showNotification(title, baseOptions);
      return true;
    }
  } catch (e) {}

  try {
    const n = new Notification(title, {
      body: baseOptions.body,
      icon: baseOptions.icon,
      tag: baseOptions.tag,
      silent: baseOptions.silent,
      requireInteraction: baseOptions.requireInteraction,
    });
    n.onclick = () => { window.focus(); n.close(); };
    return true;
  } catch (e) {
    return false;
  }
}

async function requestAutoNotificationPermission() {
  if (!isNotifSupported()) return;
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    playChime('ping');
    vibrateDevice([150, 80, 150]);
    const row = getWeekRow(0);
    await sendChromeNotification('অটো সেশন অ্যালার্ট চালু হয়েছে', {
      body: `আজ ${bnDay(0)}বার — Math: ${row.math}, Physics: ${row.phys}। প্রতি সেশনে অটো নোটিফাই হবে।`,
      tag: 'study-welcome',
      vibrate: [150, 80, 150],
    });
    lastSmartEngineRun = 0;
    lastLiveNotifMin = -1;
    runSmartNotificationEngine();
  } else if (perm === 'denied') {
    alert('Chrome Site Settings থেকে Notifications Allow করে দাও।');
  }
  renderToday();
}

// Ongoing silent live session bar in Chrome Notification shade
function syncLiveSessionNotification(curBlock, nextBlock) {
  if (!isNotifReady() || !curBlock || isSleepBlock(curBlock)) return;
  const remMin = Math.ceil(getCurrentBlockRemainingSec(curBlock) / 60);
  if (remMin === lastLiveNotifMin) return;
  lastLiveNotifMin = remMin;

  const pct = getBlockProgressPct(curBlock);
  const nextTxt = nextBlock ? `এরপর: ${nextBlock.title} (${fmt12(nextBlock.time)})` : '';
  sendChromeNotification(`${curBlock.title} — বাকি ${toBn(remMin)} মি.`, {
    body: `${makeTextBar(pct, 10)}${nextTxt ? ' · ' + nextTxt : ''}`,
    tag: 'study-live-session',
    silent: true,
    renotify: false,
    data: { blockId: curBlock.id },
    actions: [
      { action: 'mark-done', title: 'শেষ করেছি' },
      { action: 'open', title: 'অ্যাপ খোলো' },
    ],
  });
}

function runSmartNotificationEngine() {
  if (!isNotifReady()) return;
  const nowMs = Date.now();
  if (nowMs - lastSmartEngineRun < 15000) return;
  lastSmartEngineRun = nowMs;

  const curIdx = getCurrentBlock();
  if (curIdx < 0) return;
  const curBlock = SCHEDULE[curIdx];
  const nextBlock = SCHEDULE[(curIdx + 1) % SCHEDULE.length];

  // Auto DND during sleep block
  if (isSleepBlock(curBlock)) return;

  // Keep Chrome notification shade synced with current live session countdown
  syncLiveSessionNotification(curBlock, nextBlock);

  const sent = getTodaySentNotifs();
  const todayMap = getTodaySchedule();
  const stats = getTodayStats();
  const elapsedMin = Math.floor(getCurrentBlockElapsedSec(curBlock) / 60);
  const remMin = Math.ceil(getCurrentBlockRemainingSec(curBlock) / 60);
  const durMin = blockDurationMin(curBlock);

  // 1. Morning Briefing
  if (curIdx === 0 && !sent['brief-morning']) {
    sent['brief-morning'] = true;
    saveLocal();
    const row = getWeekRow(0);
    const hrs = (stats.studyTargetMin / 60).toFixed(1);
    sendChromeNotification(`সুপ্রভাত! আজকের টার্গেট ${toBn(hrs)} ঘণ্টা`, {
      body: row.friday
        ? 'আজ শুক্রবার — নতুন কিছু না, শুধু রিভিশন ও বোর্ড প্রশ্ন সলভ।'
        : `Math: ${row.math} · Phys: ${row.phys} · Chem: ${row.chem}`,
      tag: 'study-morning-brief',
      vibrate: [150, 80, 150],
      actions: [{ action: 'open', title: 'রুটিন দেখো' }],
    });
    return;
  }

  // 2. Night Summary & Tomorrow Preview
  if (curBlock.title.includes('Plan') && !sent['brief-night']) {
    sent['brief-night'] = true;
    saveLocal();
    const doneHrs = (stats.studyDoneMin / 60).toFixed(1);
    const targetHrs = (stats.studyTargetMin / 60).toFixed(1);
    const tmr = getWeekRow(1);
    const backlogNote = stats.missedPastStudy.length
      ? `বাকি ছিল ${toBn(stats.missedPastStudy.length)}টি সেশন। `
      : 'সব সেশন কমপ্লিট! ';
    sendChromeNotification(`আজকের সামারি: ${toBn(doneHrs)}/${toBn(targetHrs)} ঘণ্টা`, {
      body: `${backlogNote}আগামীকাল (${tmr.day}বার): ${tmr.math}, ${tmr.phys}।`,
      tag: 'study-night-brief',
      requireInteraction: true,
      vibrate: [150, 100, 150],
      actions: [{ action: 'open', title: 'নোট লেখো' }],
    });
    return;
  }

  // 3. Session Start Alert (0–10 min catch-up window)
  if (elapsedMin >= 0 && elapsedMin <= 10 && !todayMap[curBlock.id] && !sent['start-' + curBlock.id]) {
    sent['start-' + curBlock.id] = true;
    saveLocal();
    const smartTopic = getSmartTopicForBlock(curBlock);
    const isStudy = isStudyBlock(curBlock);
    playChime('ping');
    vibrateDevice([200, 100, 200]);

    sendChromeNotification(
      isStudy ? `শুরু হলো: ${curBlock.title}` : `ব্রেক: ${curBlock.title}`,
      {
        body: isStudy
          ? `${fmtRange(curBlock.time, curBlock.end)} · ${smartTopic}`
          : `${fmtRange(curBlock.time, curBlock.end)} · ${curBlock.sub}`,
        tag: `study-start-${curBlock.id}`,
        requireInteraction: isStudy,
        vibrate: [200, 100, 200],
        data: { blockId: curBlock.id },
        actions: [
          { action: 'mark-done', title: 'শেষ করেছি' },
          { action: 'open', title: 'অ্যাপ খোলো' },
        ],
      }
    );
    return;
  }

  // 4. Smart Pre-Alert (5 min before next session, or 2 min before short break ends)
  if (nextBlock && !isSleepBlock(nextBlock)) {
    const preThreshold = (!isStudyBlock(curBlock) && durMin <= 15) ? 2 : 5;
    if (remMin <= preThreshold && remMin > 0 && !sent['pre-' + nextBlock.id]) {
      sent['pre-' + nextBlock.id] = true;
      saveLocal();
      const nextTopic = getSmartTopicForBlock(nextBlock);
      playChime('ping');
      sendChromeNotification(
        isStudyBlock(nextBlock)
          ? `${toBn(remMin)} মি. পর শুরু: ${nextBlock.title}`
          : `${toBn(remMin)} মি. পর ব্রেক: ${nextBlock.title}`,
        {
          body: nextTopic || `${fmtRange(nextBlock.time, nextBlock.end)} · ${nextBlock.sub}`,
          tag: `study-pre-${nextBlock.id}`,
          vibrate: [140, 80, 140],
          data: { blockId: nextBlock.id },
          actions: [{ action: 'open', title: 'প্রস্তুত হও' }],
        }
      );
      return;
    }
  }

  // 5. Previous Study Session Check-in
  const prevIdx = curIdx > 0 ? curIdx - 1 : -1;
  if (prevIdx >= 0) {
    const prevBlock = SCHEDULE[prevIdx];
    if (isStudyBlock(prevBlock) && !todayMap[prevBlock.id] && elapsedMin <= 8 && !sent['end-' + prevBlock.id]) {
      sent['end-' + prevBlock.id] = true;
      saveLocal();
      playChime('done');
      sendChromeNotification(`শেষ হয়েছে কি? ${prevBlock.title}`, {
        body: 'সেশনটা কমপ্লিট হয়ে থাকলে নিচে ট্যাপ করে মার্ক করে দাও।',
        tag: `study-end-${prevBlock.id}`,
        requireInteraction: true,
        vibrate: [220, 100, 220],
        data: { blockId: prevBlock.id },
        actions: [
          { action: 'mark-done', title: 'শেষ করেছি' },
          { action: 'open', title: 'রুটিন দেখো' },
        ],
      });
      return;
    }
  }

  // 6. Halfway Silent Check-in for long sessions (>= 90 min)
  if (
    isStudyBlock(curBlock) &&
    !todayMap[curBlock.id] &&
    durMin >= 90 &&
    elapsedMin >= Math.floor(durMin / 2) &&
    elapsedMin <= Math.floor(durMin / 2) + 5 &&
    !sent['half-' + curBlock.id]
  ) {
    sent['half-' + curBlock.id] = true;
    saveLocal();
    sendChromeNotification(`অর্ধেক শেষ: ${curBlock.title}`, {
      body: `আর মাত্র ${toBn(remMin)} মিনিট বাকি — খাতায় প্র্যাকটিস চালিয়ে যাও।`,
      tag: `study-half-${curBlock.id}`,
      silent: true,
      renotify: false,
    });
    return;
  }

  // 7. Smart Backlog Alert during Revision Session
  if (curBlock.subj === 'any' && stats.missedPastStudy.length >= 2 && !sent['backlog-revision']) {
    sent['backlog-revision'] = true;
    saveLocal();
    const names = stats.missedPastStudy.slice(0, 3).map(b => b.title).join(', ');
    sendChromeNotification(`ব্যাকলগ রিমাইন্ডার (${toBn(stats.missedPastStudy.length)}টি সেশন)`, {
      body: `আজকের বাকি থাকা সেশন: ${names}। এই রিভিশন সেশনে এগুলো কাভার করো।`,
      tag: 'study-backlog',
      requireInteraction: true,
      vibrate: [180, 90, 180],
      actions: [{ action: 'open', title: 'তালিকা দেখো' }],
    });
  }
}

// ═══════════════════════════════════════════════════════
// LIVE 1-SECOND AUTO SESSION COUNTDOWN TICK
// ═══════════════════════════════════════════════════════
function tickLiveSession() {
  const idx = getCurrentBlock();
  const block = idx >= 0 ? SCHEDULE[idx] : null;

  // Re-render cleanly when session transitions or Study Day rolls over at wake-up time
  const curDayKey = todayKey();
  if ((block && lastRenderedBlockId && lastRenderedBlockId !== block.id) || (lastRenderedDayKey && lastRenderedDayKey !== curDayKey)) {
    lastLiveNotifMin = -1;
    renderActive();
    updateAppBadge();
    syncWakeLock();
  }

  if (block) {
    const remSec = getCurrentBlockRemainingSec(block);
    const pct = getBlockProgressPct(block);
    const clockEl = document.getElementById('sessionCountdownClock');
    const barEl = document.getElementById('sessionProgressBar');
    const nowTimeEl = document.getElementById('liveNowClock');

    if (clockEl) clockEl.textContent = fmtClock(remSec);
    if (barEl) barEl.style.width = `${pct}%`;
    if (nowTimeEl) nowTimeEl.textContent = nowStr12();
  }

  runSmartNotificationEngine();
}

function handleNotificationAction(action, data = {}) {
  if (action === 'mark-done' && data.blockId) {
    const todayMap = getTodaySchedule();
    todayMap[data.blockId] = true;
    saveLocal();
    updateAppBadge();
    renderToday();
  }
}

// ═══════════════════════════════════════════════════════
// ACTIONS
// ═══════════════════════════════════════════════════════
function toggleSchedule(id) {
  const todayMap = getTodaySchedule();
  todayMap[id] = !todayMap[id];
  saveLocal();
  updateAppBadge();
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
    updateAppBadge();
    renderToday();
  }
}

function scrollToCurrentBlock() {
  const el = document.querySelector('.block-now');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ═══════════════════════════════════════════════════════
// RENDER TODAY — Sleek Auto-Session Hero + Onboarding + Notes
// ═══════════════════════════════════════════════════════
function renderToday() {
  const todayMap = getTodaySchedule();
  const nowIdx = getCurrentBlock();
  const curBlock = nowIdx >= 0 ? SCHEDULE[nowIdx] : null;
  const nextBlock = nowIdx >= 0 ? SCHEDULE[(nowIdx + 1) % SCHEDULE.length] : null;
  lastRenderedBlockId = curBlock ? curBlock.id : null;
  lastRenderedDayKey = todayKey();

  const stats = getTodayStats();
  const streak = getStreakDays();
  const perm = getNotifPermission();
  const needsNotifSetup = isNotifSupported() && perm !== 'granted';
  const showInstallBanner = !isPwaInstalled();
  const curDone = curBlock ? !!todayMap[curBlock.id] : false;
  const curSmartTopic = curBlock && isStudyBlock(curBlock) ? getSmartTopicForBlock(curBlock) : '';
  const curPct = curBlock ? getBlockProgressPct(curBlock) : 0;
  const todayNote = state.notes[todayKey()] || '';

  let html = '';

  // 1. Smart Onboarding Bar (only appears on fresh device if Notification permission or PWA Install is pending)
  if (needsNotifSetup || showInstallBanner) {
    html += `<div class="flex flex-wrap gap-2 mb-3">`;
    if (needsNotifSetup) {
      html += `
      <button onclick="requestAutoNotificationPermission()" class="flex-1 min-w-[160px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-violet-600/20 border border-violet-500/40 text-left hover:bg-violet-600/30 transition-all">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-8 h-8 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">${ico('bell-ring', 'w-4 h-4')}</span>
          <div class="min-w-0">
            <div class="text-xs font-bold text-white truncate">অটো নোটিফিকেশন চালু</div>
            <div class="text-[10px] text-violet-200/80 truncate">${perm === 'denied' ? 'Site Settings থেকে Allow করো' : 'প্রতি সেশনে অটো অ্যালার্ট পাবে'}</div>
          </div>
        </div>
        ${ico('chevron-right', 'w-4 h-4 text-violet-300 shrink-0')}
      </button>`;
    }
    if (showInstallBanner) {
      html += `
      <button onclick="triggerPwaInstall()" class="flex-1 min-w-[150px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-left hover:bg-emerald-500/25 transition-all">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">${ico('download', 'w-4 h-4')}</span>
          <div class="min-w-0">
            <div class="text-xs font-bold text-white truncate">অ্যাপ ইনস্টল করুন</div>
            <div class="text-[10px] text-emerald-200/80 truncate">অফলাইন PWA হিসেবে ব্যবহার</div>
          </div>
        </div>
        ${ico('chevron-right', 'w-4 h-4 text-emerald-300 shrink-0')}
      </button>`;
    }
    html += `</div>`;
  }

  // 2. Hero Live Session-to-Session Auto Countdown Card (Zero manual timer!)
  if (curBlock) {
    const [badgeCls] = subjCls(curBlock.subj).split(' ');
    html += `
    <div class="rounded-2xl p-4 mb-3 border border-violet-500/30 bg-gradient-to-br from-[#17112b] via-gray-900 to-gray-950 shadow-lg shadow-black/40">
      <div class="flex items-center justify-between gap-2 mb-2.5">
        <div class="flex items-center gap-2 text-xs text-gray-300">
          <span class="live-dot inline-block w-2 h-2 rounded-full bg-emerald-400"></span>
          <span class="font-medium">${bnDateStr()}</span>
          <span class="text-gray-500">·</span>
          <span id="liveNowClock" class="text-gray-400 tabular-nums">${nowStr12()}</span>
        </div>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeCls}">${subjLabel(curBlock.subj)}</span>
      </div>

      <!-- Current Session & Big Auto Countdown -->
      <div class="flex items-end justify-between gap-3 my-2">
        <div class="min-w-0">
          <div class="text-[11px] text-violet-300/90 font-medium">এখন চলছে (${fmtRange(curBlock.time, curBlock.end)})</div>
          <div class="text-lg font-extrabold text-white leading-snug truncate mt-0.5">${curBlock.title}</div>
          <div class="text-xs text-gray-400 mt-0.5 truncate">${curSmartTopic || curBlock.sub}</div>
        </div>
        <div class="text-right shrink-0">
          <div class="text-[10px] text-gray-400 uppercase tracking-wider">বাকি সময়</div>
          <div id="sessionCountdownClock" class="text-3xl font-black tracking-tight text-white tabular-nums leading-none mt-1">${fmtClock(getCurrentBlockRemainingSec(curBlock))}</div>
        </div>
      </div>

      <!-- Live Session Progress Bar -->
      <div class="h-1.5 bg-gray-800/90 rounded-full overflow-hidden my-3">
        <div id="sessionProgressBar" class="h-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-emerald-400 rounded-full transition-all duration-500" style="width:${curPct}%"></div>
      </div>

      <!-- Next Session Preview + Quick Complete Button -->
      <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
        <div class="min-w-0 flex items-center gap-1.5 text-xs text-gray-300">
          ${ico('arrow-right-circle', 'w-3.5 h-3.5 text-violet-400 shrink-0')}
          <span class="truncate">${isSleepBlock(curBlock) ? 'আগামীকাল শুরু:' : 'এরপর:'} <strong class="text-white font-semibold">${nextBlock ? nextBlock.title : '—'}</strong> <span class="text-gray-400 tabular-nums">${nextBlock ? fmt12(nextBlock.time) : ''}</span></span>
        </div>
        <button onclick="toggleSchedule('${curBlock.id}')" class="shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all inline-flex items-center gap-1 ${curDone ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-violet-600 hover:bg-violet-500 text-white'}">
          ${ico(curDone ? 'check-circle-2' : 'check', 'w-3.5 h-3.5')}${curDone ? 'সম্পন্ন' : 'মার্ক করো'}
        </button>
      </div>
    </div>`;
  }

  // 3. Compact Effectiveness Stats Row (Done, Study Hours, Streak, Daily %)
  html += `
  <div class="grid grid-cols-4 gap-1.5 mb-3">
    <div class="bg-gray-900/90 rounded-xl p-2.5 text-center border border-gray-800/80">
      <div class="text-lg font-bold text-violet-400 tabular-nums">${stats.pct}%</div>
      <div class="text-[10px] text-gray-400 mt-0.5">প্রগতি</div>
    </div>
    <div class="bg-gray-900/90 rounded-xl p-2.5 text-center border border-gray-800/80">
      <div class="text-lg font-bold text-emerald-400 tabular-nums">${(stats.studyDoneMin / 60).toFixed(1)}<span class="text-[10px] text-gray-500">/${(stats.studyTargetMin / 60).toFixed(0)}h</span></div>
      <div class="text-[10px] text-gray-400 mt-0.5">পড়াশোনা</div>
    </div>
    <div class="bg-gray-900/90 rounded-xl p-2.5 text-center border border-gray-800/80">
      <div class="text-lg font-bold text-amber-400 tabular-nums">${stats.total - stats.doneC}</div>
      <div class="text-[10px] text-gray-400 mt-0.5">বাকি</div>
    </div>
    <div class="bg-gray-900/90 rounded-xl p-2.5 text-center border border-gray-800/80">
      <div class="text-lg font-bold text-orange-400 tabular-nums inline-flex items-center justify-center gap-0.5">${ico('flame', 'w-3.5 h-3.5')}${toBn(streak)}</div>
      <div class="text-[10px] text-gray-400 mt-0.5">স্ট্রিক</div>
    </div>
  </div>

  <!-- Quick Daily Weak-Topic / Plan Note -->
  <div class="bg-gray-900/90 rounded-xl px-3 py-2.5 mb-3 border border-gray-800/80 flex items-center gap-2">
    ${ico('pen-line', 'w-4 h-4 text-violet-400 shrink-0')}
    <input type="text" value="${escapeHtml(todayNote)}" oninput="saveTodayNote(this.value)" placeholder="আজকের টার্গেট বা weak topic নোট করে রাখো..." class="w-full bg-transparent text-xs text-gray-200 placeholder-gray-500 focus:outline-none">
  </div>

  <!-- Routine Section Header -->
  <div class="flex items-center justify-between px-1 mb-2">
    <span class="text-xs font-bold text-gray-400 flex items-center gap-1.5">${ico('list-checks', 'w-3.5 h-3.5 text-violet-400')}আজকের পূর্ণাঙ্গ রুটিন</span>
    <button onclick="scrollToCurrentBlock()" class="text-[11px] text-violet-400 font-medium inline-flex items-center gap-1">${ico('crosshair', 'w-3 h-3')}চলমান সেশন</button>
  </div>

  <!-- Routine List -->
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
        ${done ? ico('check', 'w-3.5 h-3.5 text-white stroke-[3]') : ''}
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
        <div class="text-[11px] text-gray-400 whitespace-nowrap tabular-nums">${fmtRange(b.time, b.end)}</div>
        <span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${badgeCls}">${subjLabel(b.subj)}</span>
      </div>
    </div>`;
  });

  html += `</div>
  <button onclick="resetTodayProgress()" class="mt-3 w-full py-2.5 bg-gray-900 border border-gray-800 rounded-xl text-xs text-gray-400 hover:border-gray-700 transition-all inline-flex items-center justify-center gap-1.5">
    ${ico('rotate-ccw', 'w-3.5 h-3.5')}আজকের progress রিসেট
  </button>`;

  document.getElementById('page-today').innerHTML = html;
  refreshIcons();
}

// ═══════════════════════════════════════════════════════
// RENDER SYLLABUS
// ═══════════════════════════════════════════════════════
function renderSyllabus() {
  const subjects = Object.keys(SYLLABUS);
  const overview = subjects.map(sk => {
    const sub = SYLLABUS[sk];
    let total = 0, done = 0;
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
    ${subjects.map(sk => `<button onclick="syllabusFilter='${sk}';renderSyllabus()" class="flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${syllabusFilter === sk ? bgMap[sk] + ' ' + colorMap[sk] : 'bg-gray-800 text-gray-400'}">${ico(SYLLABUS[sk].icon, 'w-3.5 h-3.5')} ${SYLLABUS[sk].label}</button>`).join('')}
  </div>
  <div class="flex gap-1.5 mb-3 overflow-x-auto">
    ${[0, 3, 2, 1].map(n => `<button onclick="syllabusStarFilter=${n};renderSyllabus()" class="flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold transition-all inline-flex items-center gap-1 ${syllabusStarFilter === n ? 'bg-amber-500/20 text-amber-400 border border-amber-400/40' : 'bg-gray-800 text-gray-400'}">${n === 0 ? 'সব priority' : renderStars(n)}</button>`).join('')}
  </div>`;

  if (syllabusFilter === 'all' && syllabusStarFilter === 0) {
    html += `<div class="grid grid-cols-2 gap-2 mb-3">`;
    overview.forEach(o => {
      html += `
      <div class="bg-gray-900 rounded-xl p-3 border ${borderMap[o.sk]} cursor-pointer" onclick="syllabusFilter='${o.sk}';renderSyllabus()">
        <div class="mb-2 ${colorMap[o.sk]}">${ico(o.icon, 'w-5 h-5')}</div>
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
          <span class="inline-flex items-center gap-1.5">${ico(sub.icon, 'w-3.5 h-3.5 ' + colorMap[sk])} ${secName}</span>
          <span class="text-gray-500">${secDone}/${filtered.length}</span>
        </div>
        <div class="space-y-1.5">`;
      filtered.forEach(t => {
        const done = !!state.syllabus[t.id];
        html += `
        <div onclick="toggleSyllabus('${t.id}')" class="bg-gray-900 rounded-xl p-3 cursor-pointer transition-all border border-transparent ${done ? 'topic-done' : ''}">
          <div class="flex items-start gap-2.5">
            <input type="checkbox" ${done ? 'checked' : ''} onclick="event.stopPropagation();toggleSyllabus('${t.id}')" class="mt-0.5">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-sm font-semibold title-txt">${t.name}</span>
                ${renderStars(t.stars)}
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
  refreshIcons();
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
  const now = getStudyDate(0);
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
        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${p.col}"></span>
        <span class="font-bold text-sm">${p.title}</span>
        ${isActive ? '<span class="text-xs bg-violet-500/20 text-violet-300 px-2 py-0.5 rounded-full">এখন</span>' : ''}
      </div>
      <div class="text-xs text-gray-400 mb-3">${p.dates}</div>
      <div class="space-y-1.5">
        ${p.items.map(it => `<div class="flex items-start gap-2 text-sm text-gray-200"><span class="w-1.5 h-1.5 rounded-full mt-2 shrink-0" style="background:${p.col}"></span><span>${it}</span></div>`).join('')}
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
  refreshIcons();
}

// ═══════════════════════════════════════════════════════
// SERVICE WORKER REGISTRATION & ACTION LISTENER
// ═══════════════════════════════════════════════════════
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(r => {
        swReg = r;
        console.log('SW registered:', r.scope);
      })
      .catch(e => console.log('SW error:', e));
  });

  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'NOTIF_ACTION') {
      handleNotificationAction(e.data.action, e.data.data);
    }
  });
}

// ═══════════════════════════════════════════════════════
// BOOT
// ═══════════════════════════════════════════════════════
loadLocal();

try {
  const urlParams = new URLSearchParams(location.search);
  const notifAction = urlParams.get('notifAction');
  const blockId = urlParams.get('blockId');
  if (notifAction) {
    handleNotificationAction(notifAction, { blockId });
    history.replaceState(null, '', location.pathname + location.hash);
  }
} catch (e) {}

renderActive();
updateAppBadge();
syncWakeLock();

const validTabs = ['today', 'syllabus', 'week', 'phase', 'rules'];
const hashTab = location.hash.replace('#', '');
if (validTabs.includes(hashTab)) setTab(hashTab);
else setTab('today');

window.addEventListener('hashchange', () => {
  const t = location.hash.replace('#', '');
  if (validTabs.includes(t)) setTab(t);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    lastSmartEngineRun = 0;
    tickLiveSession();
    renderToday();
    syncWakeLock();
  }
});

setInterval(tickLiveSession, 1000);
setInterval(() => { renderToday(); }, 60000);