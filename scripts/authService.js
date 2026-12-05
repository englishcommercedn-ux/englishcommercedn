
import {createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,deleteUser,onAuthStateChanged, EmailAuthProvider,reauthenticateWithCredential,updatePassword} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {ref,get,set,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { auth, db } from "./firebaseConfig.js";

// UID Admin đã được tạo trong Firebase
export const ADMIN_UID = "7nNnbQlu4Mh71VVtcEsjcRByPT83";

// Email nội bộ dành cho giáo viên và sinh viên
export function makeInternalEmail(username) {
    return `${username.trim().toLowerCase()}@englishcommercedn.local`;
}

// Chuẩn hóa và kiểm tra username
export function normalizeUsername(username) {
    return username.trim().toLowerCase();
}

export function validateUsername(username) {
    return /^[a-z0-9._-]{3,30}$/.test(username);
}

// Đăng nhập theo vai trò
export async function loginWithRole(role, identifier, password) {
    let email;

    if (role === "admin") {
        // Admin sử dụng email thật
        email = identifier.trim().toLowerCase();
    } else {
        // Giáo viên và sinh viên sử dụng username
        const username = normalizeUsername(identifier);

        if (!validateUsername(username)) {
            throw new Error(
                "Username phải có 3–30 ký tự, chỉ gồm chữ thường, số, dấu chấm, gạch ngang hoặc gạch dưới."
            );
        }

        email = makeInternalEmail(username);
    }

    const credential = await signInWithEmailAndPassword(
        auth,
        email,
        password
    );

    const user = credential.user;

    // Kiểm tra UID Admin cố định
    if (role === "admin" && user.uid !== ADMIN_UID) {
        await signOut(auth);
        throw new Error("Tài khoản này không được cấp quyền Admin.");
    }

    // Kiểm tra vai trò và trạng thái trong Database
    const accountRef = ref(db, `users/${role}/${user.uid}`);
    const snapshot = await get(accountRef);

    if (!snapshot.exists()) {
        await signOut(auth);
        throw new Error("Tài khoản chưa được cấp quyền truy cập.");
    }

    const account = snapshot.val();

    if (
        account.role !== role ||
        account.status !== "active"
    ) {
        await signOut(auth);
        throw new Error("Tài khoản không hợp lệ hoặc đã bị khóa.");
    }

    return user;
}

// Đăng ký giáo viên hoặc sinh viên
export async function registerWithRole(role, username, password) {
    if (!["teacher", "student"].includes(role)) {
        throw new Error("Không được phép đăng ký vai trò này.");
    }

    username = normalizeUsername(username);

    if (!validateUsername(username)) {
        throw new Error(
            "Username phải có 3–30 ký tự, gồm chữ thường, số, dấu chấm, gạch ngang hoặc gạch dưới."
        );
    }

    if (password.length < 6) {
        throw new Error("Mật khẩu phải có ít nhất 6 ký tự.");
    }

    const email = makeInternalEmail(username);

    // Firebase Auth tự kiểm tra email đã tồn tại hay chưa
    const credential = await createUserWithEmailAndPassword(
        auth,
        email,
        password
    );

    const user = credential.user;

    try {
        // Tạo bản ghi tài khoản theo UID
        await set(
            ref(db, `users/${role}/${user.uid}`),
            {
                username,
                role,
                status: "active",
                createdAt: serverTimestamp()
            }
        );

        return user;

    } catch (error) {
    console.error("REGISTER DATABASE ERROR:", error);

    // Nếu ghi Database thất bại, xóa tài khoản Auth vừa tạo
    try {
        await deleteUser(user);
    } catch (deleteError) {
        console.error(
            "Không thể xóa tài khoản đăng ký lỗi:",
            deleteError
        );
    }

    throw new Error(
        `Không thể tạo hồ sơ tài khoản: ${error.message || "Lỗi Database"}`
    );
}
}

// Kiểm tra quyền khi mở trực tiếp trang riêng
export async function requireRole(role, loginPage) {
    // Đợi Firebase khôi phục phiên đăng nhập
    const user = await new Promise((resolve) => {
        const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
            unsubscribe();
            resolve(currentUser);
        });
    });

    if (!user) {
        window.location.replace(loginPage);
        return false;
    }

    if (role === "admin" && user.uid !== ADMIN_UID) {
        await signOut(auth);
        window.location.replace(loginPage);
        return false;
    }

    try {
        const snapshot = await get(
            ref(db, `users/${role}/${user.uid}`)
        );

        if (!snapshot.exists()) {
            await signOut(auth);
            window.location.replace(loginPage);
            return false;
        }

        const account = snapshot.val();

        if (
            account.role !== role ||
            account.status !== "active"
        ) {
            await signOut(auth);
            window.location.replace(loginPage);
            return false;
        }

        return true;

    } catch (error) {
        console.error("Lỗi kiểm tra quyền:", error);
        await signOut(auth);
        window.location.replace(loginPage);
        return false;
    }
}

// Đăng xuất
export async function logoutAndGoHome() {
    await signOut(auth);
    window.location.replace("../../../index.html");
}

// Hiển thị thông báo trên form
export function showAuthMessage(form, message, success = false) {
    let box = form.querySelector(".auth-message");

    if (!box) {
        box = document.createElement("div");
        box.className = "auth-message";
        box.setAttribute("role", "status");
        box.setAttribute("aria-live", "polite");
        form.appendChild(box);
    }

    box.textContent = message;
    box.style.color = success ? "#15803D" : "#DC2626";
    box.style.marginTop = "12px";
    box.style.fontSize = "14px";
}

// Đổi mật khẩu tài khoản đang đăng nhập
export async function changeCurrentUserPassword(currentPassword, newPassword) {
    const user = auth.currentUser;

    if (!user) {
        throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    }

    if (!currentPassword || !newPassword) {
        throw new Error("Vui lòng nhập đầy đủ mật khẩu.");
    }

    if (newPassword.length < 6) {
        throw new Error("Mật khẩu mới phải có ít nhất 6 ký tự.");
    }

    if (currentPassword === newPassword) {
        throw new Error("Mật khẩu mới phải khác mật khẩu hiện tại.");
    }

    if (!user.email) {
        throw new Error("Không tìm thấy thông tin tài khoản.");
    }

    const credential = EmailAuthProvider.credential(
        user.email,
        currentPassword
    );

    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);

    return true;
}