
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyCwYCWYK7szxzRP9PWZwQOslhNJHuVq3dM",
    authDomain: "englishcommercedn-97018.firebaseapp.com",
    databaseURL: "https://englishcommercedn-97018-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "englishcommercedn-97018",
    storageBucket: "englishcommercedn-97018.firebasestorage.app",
    messagingSenderId: "127347066499",
    appId: "1:127347066499:web:60ec7f7b56b17659d57db6"
};

// Tránh khởi tạo Firebase nhiều lần
const app = getApps().length
    ? getApp()
    : initializeApp(firebaseConfig);

// Firebase Authentication
const auth = getAuth(app);

// Firebase Realtime Database
const db = getDatabase(app);

// Firebase Cloud Firestore dành riêng cho Chat
const firestoreDb = getFirestore(app);

export { app, auth, db, firestoreDb };
