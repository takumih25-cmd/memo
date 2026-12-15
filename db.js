// Firestore の読み書き（ボード・予定・ユーザー）
import { db } from "./firebase-config.js";
import {
    collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
    onSnapshot, query, where, writeBatch,
    arrayUnion, arrayRemove, serverTimestamp, deleteField
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { progressKey } from "./utils.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 紛らわしい文字（0/O, 1/I）は使わない

function makeCode() {
    let s = "";
    for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
}

/* ---------- ユーザー ---------- */

// 新規登録のとき：ユーザー情報 ＋ 自分専用の「マイメモ」ボードを作る
export async function createUserWithPersonalBoard(uid, name) {
    const batch = writeBatch(db);
    const boardRef = doc(collection(db, "boards"));

    batch.set(boardRef, {
        name: "マイメモ",
        description: "自分専用のメモボードです。ほかの人は参加も閲覧もできません。",
        type: "personal",
        ownerId: uid,
        memberIds: [uid],
        memberNames: { [uid]: name },
        createdAt: serverTimestamp()
    });
    batch.set(doc(db, "users", uid), {
        name,
        personalBoardId: boardRef.id,
        createdAt: serverTimestamp()
    });

    await batch.commit();
    return boardRef.id;
}

export async function getUserProfile(uid) {
    const snap = await getDoc(doc(db, "users", uid));
    return snap.exists() ? snap.data() : null;
}

// プロフィール（名前・アイコン・自己紹介）を変えたとき：
// ユーザー情報と、所属しているすべてのボードのメンバー情報を更新する
export async function saveProfile(uid, profile, boards) {
    const { name, emoji = "", color = "", photo = "", bio = "" } = profile;
    await setDoc(doc(db, "users", uid), { name, emoji, color, photo, bio }, { merge: true });
    await Promise.all(boards.map(b =>
        updateDoc(doc(db, "boards", b.id), {
            [`memberNames.${uid}`]: name,
            [`memberProfiles.${uid}`]: { emoji, color, photo, bio }
        })
    ));
}

const pickProfile = p => p ? { emoji: p.emoji || "", color: p.color || "", photo: p.photo || "", bio: p.bio || "" } : null;

/* ---------- ボード ---------- */

export function subscribeBoards(uid, onData, onError) {
    const q = query(collection(db, "boards"), where("memberIds", "array-contains", uid));
    return onSnapshot(q, snap => {
        onData(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, onError);
}

// 共有ボードを作る（招待コードも一緒に作る）
export async function createSharedBoard(uid, userName, boardName, description, profile) {
    let code = makeCode();
    for (let i = 0; i < 5; i++) {
        const exists = await getDoc(doc(db, "invites", code));
        if (!exists.exists()) break;
        code = makeCode();
    }

    const batch = writeBatch(db);
    const boardRef = doc(collection(db, "boards"));

    batch.set(boardRef, {
        name: boardName,
        description: description || "",
        type: "shared",
        ownerId: uid,
        memberIds: [uid],
        memberNames: { [uid]: userName },
        memberProfiles: profile ? { [uid]: pickProfile(profile) } : {},
        inviteCode: code,
        createdAt: serverTimestamp()
    });
    batch.set(doc(db, "invites", code), { boardId: boardRef.id, createdBy: uid });

    await batch.commit();
    return { id: boardRef.id, code };
}

// 招待コードでボードに参加
export async function joinBoardByCode(uid, userName, rawCode, profile) {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) throw new Error("招待コードを入力してください。");

    const inv = await getDoc(doc(db, "invites", code));
    if (!inv.exists()) throw new Error("その招待コードのボードが見つかりません。");

    const boardId = inv.data().boardId;
    const update = {
        memberIds: arrayUnion(uid),
        [`memberNames.${uid}`]: userName
    };
    if (profile) update[`memberProfiles.${uid}`] = pickProfile(profile);
    await updateDoc(doc(db, "boards", boardId), update);
    return boardId;
}

// ボードを脱退（自分だけをメンバーから外す）
export async function leaveBoard(boardId, uid) {
    await updateDoc(doc(db, "boards", boardId), {
        memberIds: arrayRemove(uid),
        [`memberNames.${uid}`]: deleteField(),
        [`memberProfiles.${uid}`]: deleteField()
    });
}

// ボードを削除（作った人だけ）。中の予定と招待コードも消す
export async function deleteBoard(board) {
    const events = await getDocs(collection(db, "boards", board.id, "events"));
    const batch = writeBatch(db);
    events.docs.forEach(d => batch.delete(d.ref));
    if (board.inviteCode) batch.delete(doc(db, "invites", board.inviteCode));
    batch.delete(doc(db, "boards", board.id));
    await batch.commit();
}

/* ---------- 予定 ---------- */

export function subscribeEvents(boardId, onData, onError) {
    return onSnapshot(collection(db, "boards", boardId, "events"), snap => {
        onData(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, onError);
}

// id が無ければ新規、あれば更新（タスクの進み具合 progress は消さない）
export async function saveEvent(boardId, id, data) {
    const ref = id
        ? doc(db, "boards", boardId, "events", id)
        : doc(collection(db, "boards", boardId, "events"));

    const payload = id ? data : { ...data, progress: {}, createdAt: serverTimestamp() };
    await setDoc(ref, payload, { merge: true });
    return ref.id;
}

export async function removeEvent(boardId, id) {
    await deleteDoc(doc(db, "boards", boardId, "events", id));
}

// その日にチェックしたタスクを保存
export async function saveProgress(boardId, eventId, key, doneIds) {
    await updateDoc(doc(db, "boards", boardId, "events", eventId), {
        [`progress.${progressKey(key)}`]: doneIds
    });
}

// 付箋の並び順を保存
export async function saveOrder(boardId, list) {
    const batch = writeBatch(db);
    list.forEach(({ id, order }) => {
        batch.update(doc(db, "boards", boardId, "events", id), { order });
    });
    await batch.commit();
}

/* ---------- 時間割（自分のデータ） ---------- */
export async function saveTimetable(uid, tt) {
    // Firestoreは配列の中に配列を入れられないので、時間は "09:00-10:30" の文字列にして保存する
    const timetable = { cells: tt.cells, times: tt.times.map(t => (Array.isArray(t) ? t.join("-") : t)) };
    const ref = doc(db, "users", uid);
    try {
        await updateDoc(ref, { timetable });             // 消したコマが残らないよう、まるごと置き換える
    } catch (e) {
        if (e && e.code === "not-found") await setDoc(ref, { timetable }, { merge: true });
        else throw e;
    }
}

/* ---------- リアクション ---------- */
export async function toggleReaction(boardId, eventId, key, reactionId, uid, on) {
    await updateDoc(doc(db, "boards", boardId, "events", eventId), {
        [`reactions.${progressKey(key)}.${reactionId}`]: on ? arrayUnion(uid) : arrayRemove(uid)
    });
}