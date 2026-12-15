// ログイン・新規登録（Firebase Authentication：メール／パスワード）
import { auth } from "./firebase-config.js";
import {
    createUserWithEmailAndPassword, signInWithEmailAndPassword,
    onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { createUserWithPersonalBoard } from "./db.js";

const $ = id => document.getElementById(id);
let registering = false;   // 登録の途中は、自動でホームに移動しない

// すでにログイン済みなら、そのままホームへ
onAuthStateChanged(auth, user => {
    if (user && !registering) location.replace("index.html");
});

/* ---------- タブ切り替え ---------- */
function showTab(tab) {
    const isLogin = tab === "login";
    $("loginForm").style.display = isLogin ? "flex" : "none";
    $("registerForm").style.display = isLogin ? "none" : "flex";
    $("tabLogin").classList.toggle("active", isLogin);
    $("tabRegister").classList.toggle("active", !isLogin);
    $("tabLogin").setAttribute("aria-selected", String(isLogin));
    $("tabRegister").setAttribute("aria-selected", String(!isLogin));
    showError("");
}
$("tabLogin").addEventListener("click", () => showTab("login"));
$("tabRegister").addEventListener("click", () => showTab("register"));

function showError(msg) {
    $("loginError").textContent = msg;
    $("loginError").style.display = msg ? "block" : "none";
}

function authMessage(err) {
    switch (err && err.code) {
        case "auth/email-already-in-use": return "このメールアドレスは、すでに登録されています。ログインしてください。";
        case "auth/invalid-email": return "メールアドレスの形が正しくありません。";
        case "auth/weak-password": return "パスワードは6文字以上にしてください。";
        case "auth/invalid-credential":
        case "auth/wrong-password":
        case "auth/user-not-found": return "メールアドレスかパスワードが違います。";
        case "auth/too-many-requests": return "失敗が続いたため、しばらく待ってからやり直してください。";
        case "auth/network-request-failed": return "ネットワークにつながっていません。";
        default: return "うまくいきませんでした。もう一度試してください。（" + ((err && err.code) || "不明なエラー") + "）";
    }
}

function setBusy(buttonId, busy, idleText) {
    const b = $(buttonId);
    b.disabled = busy;
    b.textContent = busy ? "しばらくお待ちください…" : idleText;
}

/* ---------- ログイン ---------- */
$("loginForm").addEventListener("submit", async e => {
    e.preventDefault();
    showError("");
    setBusy("loginSubmit", true, "ログイン");
    try {
        await signInWithEmailAndPassword(auth, $("loginEmail").value.trim(), $("loginPassword").value);
        location.replace("index.html");
    } catch (err) {
        console.error(err);
        showError(authMessage(err));
        setBusy("loginSubmit", false, "ログイン");
    }
});

/* ---------- 新規登録 ---------- */
$("registerForm").addEventListener("submit", async e => {
    e.preventDefault();
    showError("");

    const name = $("regName").value.trim();
    if (!name) { showError("名前を入力してください。"); return; }

    setBusy("registerSubmit", true, "アカウントを作ってはじめる");
    registering = true;
    try {
        const cred = await createUserWithEmailAndPassword(auth, $("regEmail").value.trim(), $("regPassword").value);
        await updateProfile(cred.user, { displayName: name });
        await createUserWithPersonalBoard(cred.user.uid, name);   // ユーザー情報＋マイメモ
        location.replace("index.html");
    } catch (err) {
        console.error(err);
        registering = false;
        showError(authMessage(err));
        setBusy("registerSubmit", false, "アカウントを作ってはじめる");
    }
});
