// Firebase の設定（Firebaseコンソールで作ったプロジェクト fusen-board-691cf）
// ※ この apiKey は「公開しても良い」種類のもの。データを守っているのは Firestore のルールです。
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyBpaih5T0NH5waBYJruIxH3QnCz38R-Wmw",
    authDomain: "fusen-board-691cf.firebaseapp.com",
    projectId: "fusen-board-691cf",
    storageBucket: "fusen-board-691cf.firebasestorage.app",
    messagingSenderId: "384196983714",
    appId: "1:384196983714:web:864aaabe65e8d0c2b9d0fb"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
