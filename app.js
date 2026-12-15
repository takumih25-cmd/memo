// ふせんボード メイン処理（ホーム・管理メニュー・カレンダー・予定・タスク）
import { auth } from "./firebase-config.js";
import { onAuthStateChanged, signOut, updateProfile } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
    getUserProfile, saveProfile, saveTimetable, toggleReaction, subscribeBoards, createSharedBoard, joinBoardByCode,
    leaveBoard, deleteBoard, subscribeEvents, saveEvent, removeEvent, saveProgress, saveOrder
} from "./db.js";
import {
    WEEK, dateKey, parseKey, addDays, formatJa, formatShort, daysUntil, esc, makeId,
    COLORS, CATEGORIES, TEMPLATES, AVATAR_EMOJIS, AVATAR_COLORS, avatarHTML, calcStreak, REACTIONS, reactionsOf, TT_DAYS, TT_PERIODS, DEFAULT_PERIOD_TIMES, emptyTimetable, classesOn, categoryLabel, REPEATS, eventsOn, upcoming, tasksOf, doneIdsOf, isAllDone
} from "./utils.js";

const $ = id => document.getElementById(id);
const LONG_PRESS_MS = 500;

const state = {
    user: null,
    name: "",
    profile: { emoji: "", color: "", photo: "", bio: "" },
    personalBoardId: null,
    boards: [],
    boardId: null,
    events: [],
    todayKey: dateKey(),
    calMonth: dateKey().slice(0, 7),   // "2026-12"
    calSelected: dateKey(),
    editingId: null,
    taskTarget: null,                  // { ev, key }
    timetable: emptyTimetable(),
    celebrateUntil: 0,
    teamRange: "today",                // みんなの進み具合：today / week
    unsubBoards: null,
    unsubEvents: null
};

const board = () => state.boards.find(b => b.id === state.boardId) || null;
const memberName = (b, uid) => (b && b.memberNames && b.memberNames[uid]) || "";
// メンバーのアイコン・自己紹介（自分は最新の手元データを優先）
const profileOf = (b, uid) => (state.user && uid === state.user.uid)
    ? state.profile
    : ((b && b.memberProfiles && b.memberProfiles[uid]) || {});
const avatarOf = (b, uid, cls) => avatarHTML(profileOf(b, uid), memberName(b, uid) || (uid === (state.user && state.user.uid) ? state.name : ""), cls);

/* ============ 共通：トースト・モーダル ============ */
let toastTimer = null;
function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
}

function openModal(id) { $(id).classList.add("open"); document.body.classList.add("no-scroll"); }
function closeModal(id) {
    $(id).classList.remove("open");
    if (!document.querySelector(".modal.open") && !$("drawer").classList.contains("open")) {
        document.body.classList.remove("no-scroll");
    }
}
document.querySelectorAll("[data-close]").forEach(btn =>
    btn.addEventListener("click", () => closeModal(btn.dataset.close)));
document.querySelectorAll(".modal").forEach(m =>
    m.addEventListener("click", e => { if (e.target === m) closeModal(m.id); }));

function openDrawer() {
    renderDrawer();
    $("drawer").classList.add("open");
    $("drawerOverlay").classList.add("open");
    document.body.classList.add("no-scroll");
}
function closeDrawer() {
    $("drawer").classList.remove("open");
    $("drawerOverlay").classList.remove("open");
    if (!document.querySelector(".modal.open")) document.body.classList.remove("no-scroll");
}
$("btnMenu").addEventListener("click", openDrawer);
$("boardChip").addEventListener("click", openDrawer);
$("drawerClose").addEventListener("click", closeDrawer);
$("drawerOverlay").addEventListener("click", closeDrawer);

document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    const opened = [...document.querySelectorAll(".modal.open")];
    if (opened.length) closeModal(opened[opened.length - 1].id);
    else if ($("drawer").classList.contains("open")) closeDrawer();
});

function errText(e) {
    if (e && e.code === "permission-denied") return "この操作は許可されていません。";
    return (e && e.message) ? e.message : "うまくいきませんでした。もう一度お試しください。";
}

/* ============ ログイン状態 ============ */
onAuthStateChanged(auth, async user => {
    if (!user) { location.replace("login.html"); return; }
    state.user = user;

    let profile = null;
    for (let i = 0; i < 5 && !profile; i++) {          // 登録直後は少し待つことがある
        try { profile = await getUserProfile(user.uid); } catch (e) { break; }
        if (!profile) await new Promise(r => setTimeout(r, 500));
    }
    state.name = (profile && profile.name) || user.displayName || "ゲスト";
    if (profile && profile.timetable && profile.timetable.cells) {
        state.timetable = {
            times: (profile.timetable.times && profile.timetable.times.length === TT_PERIODS)
                ? profile.timetable.times.map(t => (typeof t === "string" ? t.split("-") : t))
                : DEFAULT_PERIOD_TIMES.map(t => [...t]),
            cells: profile.timetable.cells
        };
    }
    loadTimer();
    if (profile) state.profile = { emoji: profile.emoji || "", color: profile.color || "", photo: profile.photo || "", bio: profile.bio || "" };
    state.personalBoardId = profile && profile.personalBoardId;

    state.unsubBoards = subscribeBoards(user.uid, boards => {
        state.boards = boards.sort((a, b) =>
            (a.type === "personal" ? -1 : 0) - (b.type === "personal" ? -1 : 0) ||
            String(a.name).localeCompare(String(b.name), "ja"));
        pickBoard();
        renderAll();
    }, e => toast(errText(e)));
});

function pickBoard() {
    const saved = localStorage.getItem("memo_board_" + state.user.uid);
    const exists = id => state.boards.some(b => b.id === id);
    let next = state.boardId;
    if (!exists(next)) next = exists(saved) ? saved : null;
    if (!next) {
        const personal = state.boards.find(b => b.type === "personal" || b.id === state.personalBoardId);
        next = personal ? personal.id : (state.boards[0] && state.boards[0].id) || null;
    }
    if (next !== state.boardId) selectBoard(next, true);
}

function selectBoard(id, silent) {
    state.boardId = id;
    if (id) localStorage.setItem("memo_board_" + state.user.uid, id);
    if (state.unsubEvents) { state.unsubEvents(); state.unsubEvents = null; }
    state.events = [];
    if (id) {
        state.unsubEvents = subscribeEvents(id, evs => { state.events = evs; renderAll(); }, e => toast(errText(e)));
    }
    if (!silent) renderAll();
}

function renderAll() {
    renderTop();
    renderHome();
    if ($("drawer").classList.contains("open")) renderDrawer();
    if ($("calendarModal").classList.contains("open")) renderCalendar();
    if ($("taskModal").classList.contains("open")) renderReactBar();
}


/* ============ 付加価値③：みんなの進み具合 ============ */
function rangeKeys() {
    if (state.teamRange === "today") return [state.todayKey];
    const dow = parseKey(state.todayKey).getDay();            // 日曜はじまり（カレンダーと同じ）
    const start = addDays(state.todayKey, -dow);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

function teamStats(b) {
    const stats = {};
    b.memberIds.forEach(uid => { stats[uid] = { total: 0, done: 0 }; });
    rangeKeys().forEach(key => {
        eventsOn(state.events, key).forEach(ev => {
            const st = stats[ev.assigneeId];
            if (!st) return;
            const tasks = tasksOf(ev);
            const done = doneIdsOf(ev, key);
            st.total += tasks.length;
            st.done += tasks.filter(t => done.includes(t.id)).length;
        });
    });
    return stats;
}

function renderTeam() {
    const b = board();
    const show = !!b && b.type !== "personal" && b.memberIds.length >= 2;
    $("teamBlock").style.display = show ? "" : "none";
    if (!show) return;
    $("teamToday").classList.toggle("active", state.teamRange === "today");
    $("teamWeek").classList.toggle("active", state.teamRange === "week");

    const stats = teamStats(b);
    $("teamList").innerHTML = b.memberIds.map(uid => {
        const st = stats[uid];
        const name = memberName(b, uid) || "メンバー";
        const pct = st.total ? Math.round(st.done / st.total * 100) : 0;
        const cls = !st.total ? "none" : (st.done === st.total ? "all" : "");
        const label = !st.total ? "予定なし" : (st.done === st.total ? "ぜんぶ完了" : `${st.done}/${st.total}`);
        return `<li class="team-row ${cls}">
            ${avatarOf(b, uid, "sm")}
            <div class="team-main">
                <div class="team-top"><b>${esc(name)}${uid === state.user.uid ? "（自分）" : ""}</b><span class="team-num">${label}</span></div>
                <div class="bar"><i style="width:${pct}%"></i></div>
            </div>
        </li>`;
    }).join("");
}
$("teamToday").addEventListener("click", () => { state.teamRange = "today"; renderTeam(); });
$("teamWeek").addEventListener("click", () => { state.teamRange = "week"; renderTeam(); });

/* ============ 上のバー ============ */
function renderTop() {
    const b = board();
    $("boardName").textContent = b ? b.name : "ボードなし";
    $("boardCount").textContent = b ? `${b.memberIds.length}人` : "";
    const d = parseKey(state.todayKey);
    $("dateText").textContent = `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
}

/* ============ ホーム：本日の予定（付箋） ============ */
function noteHTML(ev, key) {
    const tasks = tasksOf(ev);
    const done = doneIdsOf(ev, key).filter(id => tasks.some(t => t.id === id)).length;
    const all = isAllDone(ev, key);
    const b = board();
    const color = COLORS.some(c => c.id === ev.color) ? ev.color : "yellow";
    const cat = ev.category ? categoryLabel(ev.category) : "";
    const who = ev.assigneeName || memberName(b, ev.assigneeId) || "未定";
    const progress = (ev.tasks && ev.tasks.length) ? `${done}/${tasks.length}` : (all ? "完了" : "未完了");
    return `
        <article class="note c-${color}${all ? " is-done" : ""}" data-id="${esc(ev.id)}" tabindex="0">
            <span class="pin"></span>
            ${cat ? `<span class="note-cat">${esc(cat)}</span>` : ""}
            <h3 class="note-title">${esc(ev.title)}</h3>
            <p class="note-line who">${avatarOf(b, ev.assigneeId, "xs")}<b>${esc(who)}</b></p>
            <p class="note-line">追加：${esc(ev.createdByName || "不明")}</p>
            ${reactChips(ev, key)}
            <p class="note-progress">${esc(progress)}</p>
            ${all ? `<span class="stamp">済</span>` : ""}
        </article>`;
}

function renderHome() {
    renderStats();
    renderClasses();
    renderTeam();
    const list = eventsOn(state.events, state.todayKey);
    $("todayCount").textContent = list.length ? `${list.length}件` : "";
    $("reorderHint").style.display = list.length > 1 ? "" : "none";

    $("todayList").innerHTML = list.length
        ? list.map(ev => noteHTML(ev, state.todayKey)).join("")
        : `<div class="empty"><p>今日の予定はありません</p><small>右上の「＋ 追加」から予定を入れてみましょう</small></div>`;

    maybeCelebrate();

    const up = upcoming(state.events, state.todayKey, 4);
    $("upcomingList").innerHTML = up.length
        ? up.map(({ key, ev }) => {
            const left = daysUntil(key, state.todayKey);
            const urgent = left <= 3 && (ev.category === "task" || ev.category === "test");
            const color = COLORS.some(c => c.id === ev.color) ? ev.color : "yellow";
            const cat = ev.category ? categoryLabel(ev.category) : "";
            return `
            <li class="up-item${urgent ? " urgent" : ""}">
                <span class="up-dot c-${color}"></span>
                <div class="up-main">
                    <strong>${esc(ev.title)}</strong>
                    <small>${esc(formatShort(key))}${cat ? "・" + esc(cat) : ""}・担当 ${esc(ev.assigneeName || "未定")}</small>
                </div>
                <span class="up-left">あと${left}日</span>
            </li>`;
        }).join("")
        : `<li class="up-empty">今後の予定はまだありません</li>`;
}

/* ---------- 付箋のタップ → タスク選択 ---------- */
let suppressClick = false;
$("todayList").addEventListener("click", e => {
    if (suppressClick) return;
    const note = e.target.closest(".note");
    if (!note) return;
    const ev = state.events.find(x => x.id === note.dataset.id);
    if (ev) openTaskModal(ev, state.todayKey);
});
$("todayList").addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    const note = e.target.closest(".note");
    if (note) note.click();
});

function openTaskModal(ev, key) {
    state.taskTarget = { ev, key };
    const b = board();
    const done = doneIdsOf(ev, key);
    $("taskDate").textContent = formatJa(key);
    $("taskTitle").textContent = ev.title;
    $("taskMeta").innerHTML = `
        <span>担当：<b>${esc(ev.assigneeName || memberName(b, ev.assigneeId) || "未定")}</b></span>
        <span>追加：${esc(ev.createdByName || "不明")}</span>`;
    $("taskList").innerHTML = tasksOf(ev).map(t => `
        <li><label class="task-row">
            <input type="checkbox" value="${esc(t.id)}"${done.includes(t.id) ? " checked" : ""}>
            <span>${esc(t.text)}</span>
        </label></li>`).join("");
    renderReactBar();
    refreshTimerUI();
    openModal("taskModal");
}

$("taskSave").addEventListener("click", async () => {
    const t = state.taskTarget;
    if (!t) return;
    const ids = [...$("taskList").querySelectorAll("input:checked")].map(i => i.value);
    $("taskSave").disabled = true;
    state.celebrateUntil = Date.now() + 5000;       // 保存直後だけ「ぜんぶ済」のごほうびを出す
    try {
        await saveProgress(state.boardId, t.ev.id, t.key, ids);
        closeModal("taskModal");
        const all = tasksOf(t.ev).every(x => ids.includes(x.id));
        toast(all ? "ぜんぶ完了！「済」になりました" : "保存しました");
    } catch (e) { toast(errText(e)); }
    $("taskSave").disabled = false;
});

/* ---------- 長押しで並べ替え（掴んだ付箋が指に付いてくる） ---------- */
(function setupReorder() {
    const list = $("todayList");
    let timer = null, pending = null, drag = null, scrollTimer = null;
    let startX = 0, startY = 0, lastX = 0, lastY = 0;

    const cancelPending = () => { clearTimeout(timer); timer = null; pending = null; };

    list.addEventListener("pointerdown", e => {
        const note = e.target.closest(".note");
        if (!note || (e.pointerType === "mouse" && e.button !== 0)) return;
        startX = lastX = e.clientX; startY = lastY = e.clientY;
        pending = { note, pointerId: e.pointerId };
        timer = setTimeout(() => startDrag(), LONG_PRESS_MS);
    });

    // 0.5秒たったら「掴む」：付箋を浮かせて、元の場所には点線の枠（置き場所）を残す
    function startDrag() {
        if (!pending) return;
        const { note, pointerId } = pending;
        pending = null;
        const r = note.getBoundingClientRect();
        const ph = document.createElement("div");
        ph.className = "note-placeholder";
        ph.style.height = r.height + "px";
        note.after(ph);

        drag = { note, ph, pointerId, offX: startX - r.left, offY: startY - r.top };
        note.classList.add("dragging");
        Object.assign(note.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
        list.classList.add("sorting");
        document.body.classList.add("is-sorting");
        try { note.setPointerCapture(pointerId); } catch (_) {}
        if (navigator.vibrate) navigator.vibrate(15);
        scrollTimer = setInterval(autoScroll, 16);
    }

    // 画面の上端・下端に近づいたら、自動でスクロール
    function autoScroll() {
        if (!drag) return;
        const edge = 90;
        if (lastY < edge) window.scrollBy(0, -Math.ceil((edge - lastY) / 6));
        else if (lastY > window.innerHeight - edge) window.scrollBy(0, Math.ceil((lastY - (window.innerHeight - edge)) / 6));
        updatePlace();
    }

    // いま指がある場所の付箋と、置き場所の枠を入れ替える
    function updatePlace() {
        if (!drag) return;
        const { note, ph } = drag;
        const hit = [...list.querySelectorAll(".note")].find(n => {
            if (n === note) return false;
            const r = n.getBoundingClientRect();
            return lastX >= r.left && lastX <= r.right && lastY >= r.top && lastY <= r.bottom;
        });
        if (!hit) return;
        if (ph.compareDocumentPosition(hit) & Node.DOCUMENT_POSITION_FOLLOWING) hit.after(ph);
        else hit.before(ph);
    }

    list.addEventListener("pointermove", e => {
        if (pending && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancelPending();
        if (!drag) return;
        lastX = e.clientX; lastY = e.clientY;
        drag.note.style.left = (lastX - drag.offX) + "px";
        drag.note.style.top = (lastY - drag.offY) + "px";
        updatePlace();
    });

    // 並べ替え中は画面がスクロールしないようにする
    list.addEventListener("touchmove", e => { if (drag) e.preventDefault(); }, { passive: false });
    list.addEventListener("contextmenu", e => { if (drag || pending) e.preventDefault(); });

    async function finish() {
        cancelPending();
        if (!drag) return;
        const { note, ph } = drag;
        drag = null;
        clearInterval(scrollTimer); scrollTimer = null;
        ph.replaceWith(note);                       // 枠の場所に付箋を置く
        note.classList.remove("dragging");
        note.removeAttribute("style");
        list.classList.remove("sorting");
        document.body.classList.remove("is-sorting");
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 350);

        const ids = [...list.querySelectorAll(".note")].map(n => n.dataset.id);
        const before = eventsOn(state.events, state.todayKey);
        if (before.map(x => x.id).join() === ids.join()) return;

        // いま使っている order の値を、新しい並び順に割り当て直す
        let values = before.map(x => x.order || 0).sort((a, b) => a - b);
        if (new Set(values).size !== values.length) values = ids.map((_, i) => (i + 1) * 10);
        const updates = ids.map((id, i) => ({ id, order: values[i] }));
        updates.forEach(u => { const ev = state.events.find(x => x.id === u.id); if (ev) ev.order = u.order; });
        try { await saveOrder(state.boardId, updates); toast("並べ替えました"); }
        catch (e) { toast(errText(e)); }
        renderHome();
    }
    list.addEventListener("pointerup", finish);
    list.addEventListener("pointercancel", finish);
})();


/* ============ 付加価値：連続達成・ごほうび・集中タイマー・時間割・リアクション ============ */

/* ---------- ① 連続達成 ＋ 今日の集中時間 ---------- */
const focusKey = () => "memo_focus_" + state.user.uid;
function focusMinutes(key) {
    try { return (JSON.parse(localStorage.getItem(focusKey()) || "{}")[key]) || 0; } catch (_) { return 0; }
}
function addFocus(min) {
    let log = {};
    try { log = JSON.parse(localStorage.getItem(focusKey()) || "{}"); } catch (_) {}
    log[state.todayKey] = (log[state.todayKey] || 0) + min;
    localStorage.setItem(focusKey(), JSON.stringify(log));
}

function renderStats() {
    if (!state.user || !board()) { $("statRow").innerHTML = ""; return; }
    const st = calcStreak(state.events, state.user.uid, state.todayKey);
    const chips = [];
    if (st.current > 0) {
        const note = st.todayTotal && !st.todayDone ? "（今日ぜんぶ済で更新）" : "";
        chips.push(`<span class="stat-chip fire">🔥 ${st.current}日連続<small>${st.best > st.current ? "最長 " + st.best + "日" : (st.best === st.current && st.current > 1 ? "自己ベスト！" : "")}${note}</small></span>`);
    } else {
        chips.push(`<span class="stat-chip muted">🔥 自分の予定をぜんぶ済にして、連続記録をつくろう</span>`);
    }
    const f = focusMinutes(state.todayKey);
    chips.push(f > 0
        ? `<span class="stat-chip">⏱ 今日の集中 <b>${f}</b>分</span>`
        : `<span class="stat-chip muted">⏱ 付箋の「集中タイマー」で勉強時間を計れます</span>`);
    $("statRow").innerHTML = chips.join("");
}

/* ---------- ② ごほうび（紙吹雪） ---------- */
function maybeCelebrate() {
    if (Date.now() > state.celebrateUntil || !state.user || !board()) return;
    const mine = eventsOn(state.events, state.todayKey).filter(ev => ev.assigneeId === state.user.uid);
    if (!mine.length || !mine.every(ev => isAllDone(ev, state.todayKey))) return;
    const mark = `memo_cele_${state.user.uid}_${state.boardId}_${state.todayKey}`;
    if (localStorage.getItem(mark)) return;
    localStorage.setItem(mark, "1");
    state.celebrateUntil = 0;
    const st = calcStreak(state.events, state.user.uid, state.todayKey);
    $("celeText").textContent = st.current > 1
        ? `🔥 ${st.current}日連続！ この調子でいこう`
        : "今日もおつかれさま。明日も続けると「連続記録」になります";
    $("celebrate").style.display = "grid";
    closeModal("taskModal");
    shootConfetti();
}
function shootConfetti() {
    const colors = ["#ffd54a", "#ff7a93", "#5b5bf0", "#3fb67a", "#59b6ff", "#ff9f43"];
    for (let i = 0; i < 70; i++) {
        const c = document.createElement("i");
        c.className = "confetti";
        c.style.left = Math.random() * 100 + "vw";
        c.style.background = colors[i % colors.length];
        c.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
        c.style.setProperty("--rot", (Math.random() * 900 - 450) + "deg");
        c.style.animationDuration = (2.2 + Math.random() * 1.8) + "s";
        c.style.animationDelay = (Math.random() * .5) + "s";
        document.body.appendChild(c);
        setTimeout(() => c.remove(), 5000);
    }
}
$("celeClose").addEventListener("click", () => { $("celebrate").style.display = "none"; });
$("celebrate").addEventListener("click", e => { if (e.target === $("celebrate")) $("celebrate").style.display = "none"; });

/* ---------- ③ 集中タイマー（時間は自分で決める） ---------- */
let timer = null;          // { endsAt, total, label }
let timerTick = null;
const timerKey = () => "memo_timer_" + state.user.uid;
const TIMER_PRESETS = [15, 25, 45, 60];

function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}
function loadTimer() {
    try { timer = JSON.parse(localStorage.getItem(timerKey()) || "null"); } catch (_) { timer = null; }
    if (timer && timer.endsAt <= Date.now()) { finishTimer(true); return; }   // 閉じている間に終わっていた
    startTick();
}
function startTick() {
    clearInterval(timerTick);
    timerTick = timer ? setInterval(tickTimer, 1000) : null;
    tickTimer();
}
function tickTimer() {
    if (!timer) { $("timerPill").style.display = "none"; return; }
    const left = (timer.endsAt - Date.now()) / 1000;
    if (left <= 0) { finishTimer(false); return; }
    $("timerPill").style.display = "flex";
    $("pillTime").textContent = fmtTime(left);
    $("pillLabel").textContent = timer.label || "集中タイム";
    $("timerBig").textContent = fmtTime(left);
}
function beep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        [0, .35, .7].forEach(t => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
            g.gain.setValueAtTime(.15, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + t + .25);
            o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .26);
        });
    } catch (_) {}
}
function finishTimer(wasClosed) {
    if (!timer) return;
    const total = timer.total;
    timer = null;
    localStorage.removeItem(timerKey());
    clearInterval(timerTick); timerTick = null;
    $("timerPill").style.display = "none";
    addFocus(total);
    if (!wasClosed) { beep(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
    toast(`おつかれさま！ ${total}分 集中できました`);
    renderStats();
    refreshTimerUI();
}
function stopTimer() {
    if (!timer) return;
    timer = null;
    localStorage.removeItem(timerKey());
    clearInterval(timerTick); timerTick = null;
    $("timerPill").style.display = "none";
    toast("タイマーをやめました");
    refreshTimerUI();
}
function startTimer(min, label) {
    min = Math.round(min);
    if (!(min >= 1 && min <= 180)) { toast("1〜180分で入れてください"); return; }
    timer = { endsAt: Date.now() + min * 60000, total: min, label };
    localStorage.setItem(timerKey(), JSON.stringify(timer));
    localStorage.setItem("memo_timer_min", String(min));
    startTick();
    refreshTimerUI();
    toast(`${min}分のタイマーをはじめました`);
}
function refreshTimerUI() {
    const running = !!timer;
    $("timerSet").style.display = running ? "none" : "";
    $("timerRun").style.display = running ? "flex" : "none";
    if (!running) {
        const last = Number(localStorage.getItem("memo_timer_min")) || 25;
        if (!$("timerMin").value) $("timerMin").value = last;
        renderTimerChips();
    } else tickTimer();
}
function renderTimerChips() {
    const cur = Number($("timerMin").value);
    $("timerChips").innerHTML = TIMER_PRESETS.map(m =>
        `<button type="button" class="chip-btn${cur === m ? " on" : ""}" data-min="${m}">${m}分</button>`).join("");
}
$("timerChips").addEventListener("click", e => {
    const b = e.target.closest("[data-min]");
    if (!b) return;
    $("timerMin").value = b.dataset.min;
    renderTimerChips();
});
$("timerMin").addEventListener("input", renderTimerChips);
$("timerStart").addEventListener("click", () => {
    const t = state.taskTarget;
    startTimer(Number($("timerMin").value), t ? t.ev.title : "");
});
$("timerStop").addEventListener("click", stopTimer);
$("pillStop").addEventListener("click", () => { if (confirm("集中タイマーをやめますか？")) stopTimer(); });

/* ---------- ④ 時間割（自分で設定） ---------- */
function renderClasses() {
    if (!state.user) return;
    const dow = parseKey(state.todayKey).getDay();
    const hasAny = Object.values(state.timetable.cells).some(v => (v || "").trim());
    const list = classesOn(state.timetable, dow);
    const now = new Date();
    const nowStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const nextIdx = list.findIndex(c => c.start > nowStr);
    $("btnTimetable").textContent = hasAny ? "時間割を編集" : "＋ 時間割を設定";
    if (!hasAny) {
        $("classList").innerHTML = `<p class="class-empty">時間割を登録すると、今日の授業がここに出ます。</p>`;
    } else if (!list.length) {
        $("classList").innerHTML = `<p class="class-empty">${dow === 0 ? "日曜日" : "今日"}は授業なし。ゆっくり過ごそう 🌿</p>`;
    } else {
        $("classList").innerHTML = list.map((c, i) => {
            const isNow = c.start <= nowStr && nowStr < c.end;
            const cls = isNow ? "now" : (c.end <= nowStr ? "past" : (i === nextIdx && !list.some(x => x.start <= nowStr && nowStr < x.end) ? "next" : ""));
            return `<div class="class-item ${cls}"><span class="cl-p">${c.period}限</span><b>${esc(c.name)}</b><small>${esc(c.start)}〜${esc(c.end)}</small></div>`;
        }).join("");
    }
}

let ttDraft = null, ttDow = 1;
function readTtInputs() {
    $("ttRows").querySelectorAll("input[data-p]").forEach(i => { ttDraft.cells[`${ttDow}-${i.dataset.p}`] = i.value.trim(); });
}
function renderTtEditor() {
    $("ttTabs").innerHTML = TT_DAYS.map(d =>
        `<button type="button" class="seg-btn${d.dow === ttDow ? " active" : ""}" data-dow="${d.dow}">${d.label}</button>`).join("");
    let rows = "";
    for (let p = 1; p <= TT_PERIODS; p++) {
        const t = ttDraft.times[p - 1];
        rows += `<div class="tt-row"><label><b>${p}限</b>${esc(t[0])}〜${esc(t[1])}</label>
            <input type="text" data-p="${p}" maxlength="20" placeholder="授業名（なければ空）" value="${esc(ttDraft.cells[`${ttDow}-${p}`] || "")}"></div>`;
    }
    $("ttRows").innerHTML = rows;
    $("ttTimes").innerHTML = ttDraft.times.map((t, i) =>
        `<div class="tt-time-row"><b>${i + 1}限</b><input type="time" data-ts="${i}" value="${esc(t[0])}"><span>〜</span><input type="time" data-te="${i}" value="${esc(t[1])}"></div>`).join("");
}
function openTimetable() {
    ttDraft = { times: state.timetable.times.map(t => [...t]), cells: { ...state.timetable.cells } };
    const dow = parseKey(state.todayKey).getDay();
    ttDow = dow >= 1 && dow <= 6 ? dow : 1;
    $("ttError").textContent = "";
    renderTtEditor();
    openModal("ttModal");
}
$("btnTimetable").addEventListener("click", openTimetable);
$("ttTabs").addEventListener("click", e => {
    const b = e.target.closest("[data-dow]");
    if (!b) return;
    readTtInputs();
    ttDow = Number(b.dataset.dow);
    renderTtEditor();
});
$("ttTimes").addEventListener("change", e => {
    const i = e.target.dataset.ts ?? e.target.dataset.te;
    if (i === undefined) return;
    const idx = Number(i);
    if (e.target.dataset.ts !== undefined) ttDraft.times[idx][0] = e.target.value || ttDraft.times[idx][0];
    else ttDraft.times[idx][1] = e.target.value || ttDraft.times[idx][1];
    readTtInputs(); renderTtEditor();
    $("ttTimes").closest("details").open = true;
});
$("ttSave").addEventListener("click", async () => {
    readTtInputs();
    const cells = {};
    Object.entries(ttDraft.cells).forEach(([k, v]) => { if (v) cells[k] = v; });
    const tt = { times: ttDraft.times, cells };
    $("ttSave").disabled = true;
    try {
        await saveTimetable(state.user.uid, tt);
        state.timetable = tt;
        closeModal("ttModal");
        toast("時間割を保存しました");
        renderClasses();
    } catch (err) { $("ttError").textContent = errText(err); }
    $("ttSave").disabled = false;
});

/* ---------- ⑤ リアクション（人の付箋に反応） ---------- */
function reactChips(ev, key) {
    const r = reactionsOf(ev, key);
    const chips = REACTIONS.filter(x => (r[x.id] || []).length)
        .map(x => `<span>${x.emoji}${(r[x.id] || []).length}</span>`).join("");
    return chips ? `<div class="note-react">${chips}</div>` : "";
}
function renderReactBar() {
    const t = state.taskTarget;
    if (!t) return;
    const ev = state.events.find(x => x.id === t.ev.id) || t.ev;
    const r = reactionsOf(ev, t.key);
    const me = state.user.uid;
    $("reactBar").innerHTML = REACTIONS.map(x => {
        const list = r[x.id] || [];
        return `<button type="button" class="react-btn${list.includes(me) ? " on" : ""}" data-react="${x.id}" title="${x.label}">${x.emoji}<b>${list.length || ""}</b></button>`;
    }).join("");
}
$("reactBar").addEventListener("click", async e => {
    const b = e.target.closest("[data-react]");
    const t = state.taskTarget;
    if (!b || !t) return;
    const ev = state.events.find(x => x.id === t.ev.id) || t.ev;
    const on = !(reactionsOf(ev, t.key)[b.dataset.react] || []).includes(state.user.uid);
    try { await toggleReaction(state.boardId, ev.id, t.key, b.dataset.react, state.user.uid, on); }
    catch (err) { toast(errText(err)); }
});

/* ============ カレンダー ============ */
$("btnDate").addEventListener("click", () => {
    state.calMonth = state.todayKey.slice(0, 7);
    state.calSelected = state.todayKey;
    renderCalendar();
    openModal("calendarModal");
});
$("calPrev").addEventListener("click", () => shiftMonth(-1));
$("calNext").addEventListener("click", () => shiftMonth(1));
$("calToday").addEventListener("click", () => {
    state.calMonth = state.todayKey.slice(0, 7);
    state.calSelected = state.todayKey;
    renderCalendar();
});
function shiftMonth(n) {
    const [y, m] = state.calMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + n, 1);
    state.calMonth = dateKey(d).slice(0, 7);
    renderCalendar();
}

function renderCalendar() {
    const [y, m] = state.calMonth.split("-").map(Number);
    $("calTitle").textContent = `${y}年${m}月`;
    const first = new Date(y, m - 1, 1);
    const gridStart = new Date(y, m - 1, 1 - first.getDay());
    let html = "";
    for (let i = 0; i < 42; i++) {
        const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const key = dateKey(d);
        const evs = eventsOn(state.events, key);
        const cls = ["cal-cell"];
        if (d.getMonth() !== m - 1) cls.push("other");
        if (key === state.todayKey) cls.push("today");
        if (key === state.calSelected) cls.push("selected");
        if (d.getDay() === 0) cls.push("sun");
        if (d.getDay() === 6) cls.push("sat");
        const dots = evs.slice(0, 3).map(ev =>
            `<i class="dot c-${COLORS.some(c => c.id === ev.color) ? ev.color : "yellow"}"></i>`).join("");
        html += `<button type="button" class="${cls.join(" ")}" data-key="${key}">
            <span class="num">${d.getDate()}</span><span class="dots">${dots}</span></button>`;
    }
    $("calGrid").innerHTML = html;

    $("calDayTitle").textContent = formatJa(state.calSelected);
    const list = eventsOn(state.events, state.calSelected);
    $("calDayList").innerHTML = list.length ? list.map(ev => {
        const color = COLORS.some(c => c.id === ev.color) ? ev.color : "yellow";
        const rep = REPEATS.find(r => r.id === ev.repeat);
        const cat = ev.category ? categoryLabel(ev.category) : "";
        return `<li class="day-item">
            <span class="up-dot c-${color}"></span>
            <div class="up-main">
                <strong>${esc(ev.title)}</strong>
                <small>${cat ? esc(cat) + "・" : ""}担当 ${esc(ev.assigneeName || "未定")}・追加 ${esc(ev.createdByName || "不明")}${rep && rep.id !== "none" ? "・" + esc(rep.label) : ""}</small>
            </div>
            <button type="button" class="mini" data-edit="${esc(ev.id)}">編集</button>
            <button type="button" class="mini danger" data-del="${esc(ev.id)}">削除</button>
        </li>`;
    }).join("") : `<li class="up-empty">この日の予定はありません</li>`;
}

$("calGrid").addEventListener("click", e => {
    const cell = e.target.closest(".cal-cell");
    if (!cell) return;
    state.calSelected = cell.dataset.key;
    const [y, m] = state.calSelected.split("-");
    state.calMonth = `${y}-${m}`;
    renderCalendar();
});

$("calDayList").addEventListener("click", async e => {
    const editId = e.target.dataset.edit, delId = e.target.dataset.del;
    if (editId) {
        const ev = state.events.find(x => x.id === editId);
        if (ev) openEventModal(ev);
    }
    if (delId) {
        const ev = state.events.find(x => x.id === delId);
        if (!ev) return;
        const rep = ev.repeat && ev.repeat !== "none" ? "\n（くり返しの予定は、すべての日から消えます）" : "";
        if (!confirm(`「${ev.title}」を削除しますか？${rep}`)) return;
        try { await removeEvent(state.boardId, delId); toast("削除しました"); }
        catch (err) { toast(errText(err)); }
    }
});
$("calAddBtn").addEventListener("click", () => openEventModal(null, state.calSelected));

/* ============ 予定の追加・編集 ============ */
$("evRepeat").innerHTML = REPEATS.map(r => `<option value="${r.id}">${r.label}</option>`).join("");
$("evCategory").innerHTML = CATEGORIES.map(c => `<option value="${c.id}">${c.label}</option>`).join("");
$("evColors").innerHTML = COLORS.map((c, i) =>
    `<label class="color-opt c-${c.id}" title="${c.label}">
        <input type="radio" name="evColor" value="${c.id}"${i === 0 ? " checked" : ""}><span></span></label>`).join("");

function addTaskRow(text = "") {
    const row = document.createElement("div");
    row.className = "task-edit-row";
    row.innerHTML = `<input type="text" maxlength="40" placeholder="例: 牛乳を買う" value="${esc(text)}">
        <button type="button" class="mini danger" aria-label="このタスクを消す">×</button>`;
    row.querySelector("button").addEventListener("click", () => row.remove());
    $("evTasks").appendChild(row);
    return row;
}
$("evAddTask").addEventListener("click", () => addTaskRow().querySelector("input").focus());


/* ---------- 付加価値①：課題・テスト勉強テンプレート ---------- */
function currentTaskTexts() {
    return [...$("evTasks").querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean);
}
function refreshTemplateBtn() {
    const t = TEMPLATES[$("evCategory").value];
    const btn = $("evTemplate");
    btn.style.display = t ? "" : "none";
    if (t) btn.textContent = `✦ ${t.label}を入れる`;
}
function applyTemplate() {
    const t = TEMPLATES[$("evCategory").value];
    if (!t) return;
    const have = currentTaskTexts();
    // 空の入力欄は片づけてから、まだ無いものだけ足す
    [...$("evTasks").querySelectorAll(".task-edit-row")].forEach(r => { if (!r.querySelector("input").value.trim()) r.remove(); });
    t.tasks.filter(x => !have.includes(x)).forEach(x => addTaskRow(x));
}
$("evTemplate").addEventListener("click", applyTemplate);
$("evCategory").addEventListener("change", () => {
    refreshTemplateBtn();
    // 新しい予定で、まだタスクが空なら自動で入れる（手で消せる）
    if (!state.editingId && TEMPLATES[$("evCategory").value] && currentTaskTexts().length === 0) applyTemplate();
});

$("btnAdd").addEventListener("click", () => {
    if (!board()) { toast("ボードを読み込み中です"); return; }
    openEventModal(null, state.todayKey);
});

function openEventModal(ev, presetDate) {
    const b = board();
    if (!b) return;
    state.editingId = ev ? ev.id : null;
    $("eventModalTitle").textContent = ev ? "予定を編集" : "予定を追加";
    $("evError").textContent = "";
    $("evTitle").value = ev ? ev.title : "";
    $("evDate").value = ev ? ev.date : (presetDate || state.todayKey);
    $("evRepeat").value = ev ? (ev.repeat || "none") : "none";
    $("evCategory").value = ev ? (ev.category || "other") : "other";

    const members = b.memberIds.map(uid => ({ uid, name: memberName(b, uid) || "メンバー" }));
    $("evAssignee").innerHTML = '<option value="">指定なし（任意）</option>' + members.map(m =>
        `<option value="${esc(m.uid)}">${esc(m.name)}${m.uid === state.user.uid ? "（自分）" : ""}</option>`).join("");
    const wanted = ev ? (ev.assigneeId || "") : "";
    $("evAssignee").value = members.some(m => m.uid === wanted) ? wanted : "";

    const color = ev && COLORS.some(c => c.id === ev.color) ? ev.color : "yellow";
    $("evColors").querySelector(`input[value="${color}"]`).checked = true;

    $("evTasks").innerHTML = "";
    (ev && ev.tasks ? ev.tasks : []).forEach(t => addTaskRow(t.text));
    refreshTemplateBtn();
    openModal("eventModal");
    setTimeout(() => $("evTitle").focus(), 50);
}

$("eventForm").addEventListener("submit", async e => {
    e.preventDefault();
    const b = board();
    const title = $("evTitle").value.trim();
    const date = $("evDate").value;
    if (!title) { $("evError").textContent = "予定名を入力してください。"; return; }
    if (!date) { $("evError").textContent = "日付を選んでください。"; return; }

    // 既存タスクはIDを引き継ぐ（完了チェックが消えないように）
    const old = state.editingId ? state.events.find(x => x.id === state.editingId) : null;
    const oldTasks = (old && old.tasks) || [];
    const used = new Set();
    const tasks = [...$("evTasks").querySelectorAll("input")]
        .map(i => i.value.trim()).filter(Boolean)
        .map(text => {
            const hit = oldTasks.find(t => t.text === text && !used.has(t.id));
            const id = hit ? hit.id : makeId();
            used.add(id);
            return { id, text };
        });

    const assigneeId = $("evAssignee").value;
    const data = {
        title, date, tasks,
        repeat: $("evRepeat").value,
        category: $("evCategory").value,
        color: document.querySelector('input[name="evColor"]:checked').value,
        assigneeId,
        assigneeName: assigneeId ? (memberName(b, assigneeId) || "") : ""
    };
    if (!old) {
        data.createdBy = state.user.uid;
        data.createdByName = state.name;
        data.order = Date.now();
    }

    $("evSave").disabled = true;
    try {
        await saveEvent(state.boardId, state.editingId, data);
        closeModal("eventModal");
        toast(old ? "予定を更新しました" : "予定を追加しました");
        if ($("calendarModal").classList.contains("open")) {
            state.calSelected = date;
            state.calMonth = date.slice(0, 7);
        }
    } catch (err) { $("evError").textContent = errText(err); }
    $("evSave").disabled = false;
});

/* ============ 管理メニュー ============ */
function renderDrawer() {
    const b = board();
    const isOwner = b && b.ownerId === state.user.uid;
    const personal = b && b.type === "personal";

    const boardsHTML = state.boards.map(x => `
        <button type="button" class="board-row${x.id === state.boardId ? " active" : ""}" data-board="${esc(x.id)}">
            <span class="br-name">${esc(x.name)}</span>
            <span class="br-tag">${x.type === "personal" ? "自分専用" : x.memberIds.length + "人"}</span>
        </button>`).join("");

    let info = "";
    if (b) {
        const members = b.memberIds.map(uid =>
            `<li class="member">${avatarOf(b, uid, "sm")}<div class="member-main"><div class="member-name">${esc(memberName(b, uid) || "メンバー")}${uid === b.ownerId ? `<small>作成者</small>` : ""}${uid === state.user.uid ? `<small>自分</small>` : ""}</div>${profileOf(b, uid).bio ? `<p class="member-bio">${esc(profileOf(b, uid).bio)}</p>` : ""}</div></li>`).join("");
        info = `
        <section class="d-sec">
            <h3>いまのボード</h3>
            <p class="d-board-name">${esc(b.name)}</p>
            <p class="d-desc">${esc(b.description || "概要はありません")}</p>
            <h4>メンバー（${b.memberIds.length}人）</h4>
            <ul class="members">${members}</ul>
            ${personal ? `<p class="d-note">このボードは自分専用です。ほかの人は参加も閲覧もできません。</p>` : `
            <h4>招待コード</h4>
            <div class="code-box"><code id="inviteCode">${esc(b.inviteCode || "")}</code>
                <button type="button" class="mini" id="copyCode">コピー</button></div>
            <p class="d-note">このコードを友だちに伝えると、ボードに参加できます。</p>
            ${isOwner
                ? `<button type="button" class="btn-sub danger wide" id="btnDeleteBoard">このボードを削除する</button>
                   <p class="d-note">作成者は脱退できません。削除するとボード内の予定もすべて消えます。</p>`
                : `<button type="button" class="btn-sub danger wide" id="btnLeaveBoard">このボードから脱退する</button>`}`}
        </section>`;
    }

    $("drawerBody").innerHTML = `
        <section class="d-sec">
            <h3>プロフィール</h3>
            <div class="profile">
                ${avatarHTML(state.profile, state.name, "lg")}
                <div class="profile-main">
                    <b class="profile-name">${esc(state.name)}</b>
                    <small>${esc(state.user.email || "")}</small>
                    ${state.profile.bio ? `<p class="profile-bio">${esc(state.profile.bio)}</p>` : `<p class="profile-bio nobio">自己紹介はまだありません</p>`}
                </div>
            </div>
            <button type="button" class="btn-sub wide" id="profEdit">プロフィールを編集</button>
            <button type="button" class="btn-sub wide" id="ttOpen">🗓 時間割を設定</button>
        </section>
        <section class="d-sec">
            <h3>ボード一覧</h3>
            <div class="board-list">${boardsHTML}</div>
            <div class="d-actions">
                <button type="button" class="btn-sub" id="btnNewBoard">＋ 作成 / 参加</button>
            </div>
        </section>
        ${info}
        <section class="d-sec">
            <button type="button" class="btn-sub wide" id="btnLogout">ログアウト</button>
        </section>`;
}

$("drawerBody").addEventListener("click", async e => {
    const t = e.target.closest("button");
    if (!t) return;
    const b = board();

    if (t.dataset.board) { selectBoard(t.dataset.board); closeDrawer(); return; }
    if (t.id === "btnNewBoard") { showBoardTab("create"); openModal("boardModal"); return; }
    if (t.id === "btnLogout") {
        if (state.unsubEvents) state.unsubEvents();
        if (state.unsubBoards) state.unsubBoards();
        await signOut(auth);
        return;
    }
    if (t.id === "profEdit") { openProfileModal(); return; }
    if (t.id === "ttOpen") { closeDrawer(); openTimetable(); return; }
    if (t.id === "copyCode") {
        const code = $("inviteCode").textContent;
        try { await navigator.clipboard.writeText(code); toast("コードをコピーしました"); }
        catch (_) { toast("コード：" + code); }
        return;
    }
    if (t.id === "btnLeaveBoard" && b) {
        if (!confirm(`「${b.name}」から脱退しますか？`)) return;
        try { await leaveBoard(b.id, state.user.uid); toast("脱退しました"); closeDrawer(); }
        catch (err) { toast(errText(err)); }
        return;
    }
    if (t.id === "btnDeleteBoard" && b) {
        if (!confirm(`「${b.name}」を削除しますか？\nボード内の予定もすべて消え、元に戻せません。`)) return;
        try { await deleteBoard(b); toast("ボードを削除しました"); closeDrawer(); }
        catch (err) { toast(errText(err)); }
    }
});


/* ============ プロフィール編集（アイコン・名前・自己紹介） ============ */
let profDraft = null;

function renderProfileDraft() {
    const d = profDraft;
    $("profPreview").innerHTML = avatarHTML(d, $("profNameInput").value.trim() || state.name, "xl");
    $("profEmojis").innerHTML = AVATAR_EMOJIS.map(e =>
        `<button type="button" class="emoji-opt${!d.photo && d.emoji === e ? " on" : ""}" data-emoji="${e}">${e}</button>`).join("");
    $("profColors").innerHTML = AVATAR_COLORS.map(c =>
        `<button type="button" class="color-dot${d.color === c ? " on" : ""}" data-color="${c}" style="background:${c}" aria-label="背景色"></button>`).join("");
    $("profPhotoClear").style.display = d.photo ? "" : "none";
    $("profBioCount").textContent = `${$("profBioInput").value.length} / 100`;
}

function openProfileModal() {
    profDraft = { ...state.profile };
    $("profNameInput").value = state.name;
    $("profBioInput").value = state.profile.bio || "";
    $("profError").textContent = "";
    renderProfileDraft();
    closeDrawer();
    openModal("profileModal");
}

$("profEmojis").addEventListener("click", e => {
    const b = e.target.closest("[data-emoji]");
    if (!b) return;
    profDraft.emoji = b.dataset.emoji; profDraft.photo = "";
    if (!profDraft.color) profDraft.color = AVATAR_COLORS[0];
    renderProfileDraft();
});
$("profColors").addEventListener("click", e => {
    const b = e.target.closest("[data-color]");
    if (!b) return;
    profDraft.color = b.dataset.color;
    renderProfileDraft();
});
$("profNameInput").addEventListener("input", renderProfileDraft);
$("profBioInput").addEventListener("input", renderProfileDraft);
$("profPhotoBtn").addEventListener("click", () => $("profPhotoFile").click());
$("profPhotoClear").addEventListener("click", () => { profDraft.photo = ""; renderProfileDraft(); });

// 写真は 128×128 の正方形に切り抜き、JPEGの小さな文字データにして保存する（Storage不要）
$("profPhotoFile").addEventListener("change", e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\//.test(file.type)) { $("profError").textContent = "画像ファイルを選んでください。"; return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
        const size = 128, side = Math.min(img.width, img.height);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        canvas.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        profDraft.photo = canvas.toDataURL("image/jpeg", 0.82);
        $("profError").textContent = "";
        URL.revokeObjectURL(url);
        renderProfileDraft();
    };
    img.onerror = () => { URL.revokeObjectURL(url); $("profError").textContent = "この画像は読み込めませんでした。"; };
    img.src = url;
});

$("profileForm").addEventListener("submit", async e => {
    e.preventDefault();
    const name = $("profNameInput").value.trim();
    if (!name) { $("profError").textContent = "名前を入力してください。"; return; }
    const next = {
        name,
        emoji: profDraft.photo ? "" : (profDraft.emoji || ""),
        color: profDraft.color || "",
        photo: profDraft.photo || "",
        bio: $("profBioInput").value.trim().slice(0, 100)
    };
    $("profSaveBtn").disabled = true;
    try {
        await updateProfile(state.user, { displayName: name });
        await saveProfile(state.user.uid, next, state.boards);
        state.name = name;
        state.profile = { emoji: next.emoji, color: next.color, photo: next.photo, bio: next.bio };
        closeModal("profileModal");
        toast("プロフィールを更新しました");
        renderAll();
    } catch (err) { $("profError").textContent = errText(err); }
    $("profSaveBtn").disabled = false;
});

/* ============ ボードの作成・参加 ============ */
function showBoardTab(tab) {
    const create = tab === "create";
    $("segCreate").classList.toggle("active", create);
    $("segJoin").classList.toggle("active", !create);
    $("boardCreateForm").style.display = create ? "" : "none";
    $("boardJoinForm").style.display = create ? "none" : "";
    $("bdError").textContent = ""; $("joinError").textContent = "";
}
$("segCreate").addEventListener("click", () => showBoardTab("create"));
$("segJoin").addEventListener("click", () => showBoardTab("join"));

$("boardCreateForm").addEventListener("submit", async e => {
    e.preventDefault();
    const name = $("bdName").value.trim();
    if (!name) { $("bdError").textContent = "ボード名を入力してください。"; return; }
    try {
        const { id } = await createSharedBoard(state.user.uid, state.name, name, $("bdDesc").value.trim(), state.profile);
        $("bdName").value = ""; $("bdDesc").value = "";
        closeModal("boardModal");
        toast("ボードを作りました。招待コードはメニューから見られます");
        pendingSelect = id;
    } catch (err) { $("bdError").textContent = errText(err); }
});

$("boardJoinForm").addEventListener("submit", async e => {
    e.preventDefault();
    try {
        const id = await joinBoardByCode(state.user.uid, state.name, $("joinCode").value, state.profile);
        $("joinCode").value = "";
        closeModal("boardModal");
        toast("ボードに参加しました");
        pendingSelect = id;
    } catch (err) {
        $("joinError").textContent = err.code === "permission-denied" ? "参加できませんでした。コードを確認してください。" : errText(err);
    }
});

// 作成・参加したボードが一覧に届いたら、そのボードに切り替える
let pendingSelect = null;
function trySelectPending() {
    if (pendingSelect && state.boards.some(b => b.id === pendingSelect)) {
        const id = pendingSelect; pendingSelect = null;
        selectBoard(id);
        closeDrawer();
    }
}
setInterval(trySelectPending, 300);

/* ============ 日付が変わったら更新 ============ */
setInterval(() => {
    const k = dateKey();
    if (k !== state.todayKey) { state.todayKey = k; renderAll(); }
    else renderClasses();
}, 30000);