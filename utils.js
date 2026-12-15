// 日付・繰り返し・タスクの進み具合など、画面で共通して使う処理

export const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
const pad = n => String(n).padStart(2, "0");

/* ---------- 日付（"2026-12-08" の形で扱う） ---------- */
export function dateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseKey(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d);
}

export function addDays(key, n) {
    const d = parseKey(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
}

export function formatJa(key) {
    const d = parseKey(key);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`;
}

export function formatShort(key) {
    const d = parseKey(key);
    return `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`;
}

export function daysUntil(key, fromKey) {
    return Math.round((parseKey(key) - parseKey(fromKey)) / 86400000);
}

/* ---------- 文字の安全処理（XSS対策） ---------- */
export function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

export function makeId() {
    return Math.random().toString(36).slice(2, 9);
}

/* ---------- 色・カテゴリ ---------- */
export const COLORS = [
    { id: "yellow",   label: "きいろ" },
    { id: "pink",     label: "ピンク" },
    { id: "mint",     label: "ミント" },
    { id: "sky",      label: "そら" },
    { id: "lavender", label: "ラベンダー" },
    { id: "orange",   label: "オレンジ" }
];

// 学生向けの付加価値：予定に「授業・課題・テスト・バイト・サークル」の種類をつけられる
export const CATEGORIES = [
    { id: "class", label: "授業" },
    { id: "task",  label: "課題" },
    { id: "test",  label: "テスト" },
    { id: "job",   label: "バイト" },
    { id: "club",  label: "サークル" },
    { id: "other", label: "その他" }
];

// 付加価値①：種類を選ぶと、やることの「型」を自動で入れられる
export const TEMPLATES = {
    task: { label: "課題テンプレ", tasks: ["テーマ・条件を確認する", "資料を調べる", "構成を考える", "下書きを書く", "見直して誤字を直す", "提出する"] },
    test: { label: "テスト勉強テンプレ", tasks: ["範囲を確認する", "ノート・資料を見直す", "問題・過去問を解く", "苦手なところを復習する", "前日に最終確認する"] }
};

export function categoryLabel(id) {
    const c = CATEGORIES.find(x => x.id === id);
    return c ? c.label : "";
}

export const REPEATS = [
    { id: "none",    label: "くり返さない" },
    { id: "daily",   label: "毎日" },
    { id: "weekly",  label: "毎週" },
    { id: "monthly", label: "毎月" }
];

/* ---------- 予定がその日にあるか（くり返し対応） ---------- */
export function occursOn(ev, key) {
    const start = ev.date;
    if (!start || key < start) return false;

    switch (ev.repeat) {
        case "daily":
            return true;
        case "weekly":
            return parseKey(key).getDay() === parseKey(start).getDay();
        case "monthly": {
            const want = parseKey(start).getDate();
            const d = parseKey(key);
            const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            return d.getDate() === Math.min(want, last);   // 31日なら月末に表示
        }
        default:
            return key === start;
    }
}

export function eventsOn(events, key) {
    return events
        .filter(ev => occursOn(ev, key))
        .sort((a, b) => (a.order || 0) - (b.order || 0));
}

// 今日より後の予定を、近い順に limit 件
export function upcoming(events, todayKey, limit = 4, span = 180) {
    const out = [];
    for (let i = 1; i <= span && out.length < limit; i++) {
        const key = addDays(todayKey, i);
        for (const ev of eventsOn(events, key)) {
            out.push({ key, ev });
            if (out.length >= limit) break;
        }
    }
    return out;
}

/* ---------- タスクの進み具合（日付ごとに記録） ---------- */
export const progressKey = key => "d" + key.replace(/-/g, "");

// タスクが無い予定は「予定そのもの」を1つのタスクとして扱う
export function tasksOf(ev) {
    return ev.tasks && ev.tasks.length
        ? ev.tasks
        : [{ id: "_self", text: "この予定を完了にする" }];
}

export function doneIdsOf(ev, key) {
    return (ev.progress && ev.progress[progressKey(key)]) || [];
}

export function isAllDone(ev, key) {
    const done = doneIdsOf(ev, key);
    return tasksOf(ev).every(t => done.includes(t.id));
}

/* ---------- プロフィールのアイコン（絵文字＋色、または写真） ---------- */
export const AVATAR_EMOJIS = ["😀", "😎", "🙂", "😺", "🐶", "🐰", "🦊", "🐼", "🐯", "🐸", "🌸", "🍀", "⭐", "🔥", "🎮", "📚", "🎵", "⚽", "☕", "🍙"];
export const AVATAR_COLORS = ["#ffd3de", "#ffe29a", "#c9f1dd", "#cde7ff", "#e3d9ff", "#ffdcb3", "#d9f0a3", "#f3d1ff"];

// p = { emoji, color, photo }。何も設定が無い人は「名前の頭文字」を表示する
export function avatarHTML(p, name, cls = "") {
    p = p || {};
    const klass = ("avatar " + cls).trim();
    if (p.photo && /^data:image\//.test(p.photo)) {
        return `<span class="${klass}"><img src="${esc(p.photo)}" alt=""></span>`;
    }
    const color = /^#[0-9a-f]{6}$/i.test(p.color || "") ? p.color : "";
    const style = color ? ` style="background:${color}"` : "";
    if (p.emoji) return `<span class="${klass} emoji"${style}>${esc(p.emoji)}</span>`;
    return `<span class="${klass}"${style}>${esc(String(name || "?").slice(0, 1))}</span>`;
}

/* ---------- 連続達成（ストリーク） ---------- */
// 「自分が担当の予定が1つ以上ある日」を、ぜんぶ済にした日が続くと連続。
// 予定のない日は数えず、途切れもしない。今日がまだ途中なら、昨日までの記録を保つ。
export function calcStreak(events, uid, todayKey, lookback = 400) {
    let current = 0, best = 0, run = 0, counting = true;
    let todayTotal = 0, todayDone = false;
    for (let i = 0; i <= lookback; i++) {
        const key = addDays(todayKey, -i);
        const mine = eventsOn(events, key).filter(ev => ev.assigneeId === uid);
        if (!mine.length) continue;
        const ok = mine.every(ev => isAllDone(ev, key));
        if (i === 0) { todayTotal = mine.length; todayDone = ok; }
        if (ok) {
            run++;
            best = Math.max(best, run);
            if (counting) current = run;
        } else {
            if (i === 0) continue;           // 今日はまだ途中：記録は切れない
            counting = false;
            run = 0;
        }
    }
    return { current, best, todayTotal, todayDone };
}

/* ---------- リアクション（人の付箋に反応） ---------- */
export const REACTIONS = [
    { id: "like",  emoji: "👍", label: "いいね" },
    { id: "fight", emoji: "💪", label: "がんばれ" },
    { id: "party", emoji: "🎉", label: "おめでとう" },
    { id: "thanks", emoji: "🙏", label: "ありがとう" },
    { id: "love",  emoji: "❤️", label: "すき" }
];
export function reactionsOf(ev, key) {
    return (ev.reactions && ev.reactions[progressKey(key)]) || {};
}

/* ---------- 時間割 ---------- */
export const TT_DAYS = [
    { dow: 1, label: "月" }, { dow: 2, label: "火" }, { dow: 3, label: "水" },
    { dow: 4, label: "木" }, { dow: 5, label: "金" }, { dow: 6, label: "土" }
];
export const TT_PERIODS = 6;
export const DEFAULT_PERIOD_TIMES = [
    ["09:00", "10:30"], ["10:40", "12:10"], ["13:00", "14:30"],
    ["14:40", "16:10"], ["16:20", "17:50"], ["18:00", "19:30"]
];
export function emptyTimetable() {
    return { times: DEFAULT_PERIOD_TIMES.map(t => [...t]), cells: {} };
}
// 今日の授業 [{period, name, start, end}]
export function classesOn(tt, dow) {
    if (!tt || !tt.cells) return [];
    const out = [];
    for (let p = 1; p <= TT_PERIODS; p++) {
        const name = (tt.cells[`${dow}-${p}`] || "").trim();
        if (!name) continue;
        const t = (tt.times && tt.times[p - 1]) || DEFAULT_PERIOD_TIMES[p - 1];
        out.push({ period: p, name, start: t[0], end: t[1] });
    }
    return out;
}