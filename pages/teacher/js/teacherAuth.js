import {loginWithRole, registerWithRole, requireRole, showAuthMessage, logoutAndGoHome} from "../../../scripts/authService.js";
import { auth } from "../../../scripts/firebaseConfig.js";

// Đường dẫn trang chính, hỗ trợ cả hosting thư mục con
const HOME_URL = new URL("../../../index.html", window.location.href).href;
const PAYMENT_URL = new URL("payment.html", window.location.href).href;
const TEACHER_PORTAL_URL = new URL("teacher.html", window.location.href).href;
const PAYMENT_WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

async function getTeacherPaymentStatus() {
    const user = auth.currentUser;
    if (!user) throw new Error("Phiên đăng nhập giáo viên không tồn tại.");

    const token = await user.getIdToken();

    const response = await fetch(
        `${PAYMENT_WORKER_API}/teacher/payment-status`,
        {
            headers: {
                Authorization: `Bearer ${token}`
            }
        }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.success === false) {
        throw new Error(
            result.message || `Không kiểm tra được Payment (HTTP ${response.status}).`
        );
    }

    return result;
}

async function continueAfterTeacherLogin() {
    try {
        const payment = await getTeacherPaymentStatus();

        if (payment.required) {
            window.location.replace(PAYMENT_URL);
            return;
        }
    } catch (error) {
        console.warn("Không kiểm tra được trạng thái Payment:", error);
    }

    window.location.replace(HOME_URL);
}

// =====================================
// ĐĂNG NHẬP GIÁO VIÊN
// =====================================

const loginForm = document.getElementById("teacherLoginForm");

if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const username = document.getElementById("teacherUsername").value.trim();
        const password = document.getElementById("teacherPassword").value;
        const button = loginForm.querySelector(".teacher-auth-submit");

        try {
            button.disabled = true;
            button.textContent = "Đang đăng nhập...";

            	await loginWithRole("teacher", username, password);
		await continueAfterTeacherLogin();

        } catch (error) {
            console.error(error);

            let message = error.message;

            if (error.code === "auth/invalid-credential") {
                message = "Username hoặc mật khẩu không chính xác.";
            } else if (error.code === "auth/too-many-requests") {
                message = "Đăng nhập quá nhiều lần. Vui lòng thử lại sau.";
            }

            showAuthMessage(loginForm, message);

        } finally {
            button.disabled = false;
            button.textContent = "Đăng nhập";
        }
    });
}

// =====================================
// ĐĂNG KÝ GIÁO VIÊN
// =====================================

const registerForm = document.getElementById("teacherRegisterForm");

if (registerForm) {
    registerForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const username = document.getElementById("registerTeacherUsername").value.trim();
        const password = document.getElementById("registerTeacherPassword").value;
        const confirmPassword = document.getElementById("confirmTeacherPassword").value;
        const button = registerForm.querySelector(".teacher-auth-submit");

        if (password.length < 6) {
            showAuthMessage(registerForm, "Mật khẩu phải có ít nhất 6 ký tự.");
            return;
        }

        if (password !== confirmPassword) {
            showAuthMessage(registerForm, "Mật khẩu xác nhận không khớp.");
            return;
        }

        try {
            button.disabled = true;
            button.textContent = "Đang tạo tài khoản...";

            // Tạo tài khoản và tự động đăng nhập Firebase
            await registerWithRole("teacher", username, password);
            await continueAfterTeacherLogin();

        } catch (error) {
            console.error(error);

            let message = error.message;

            if (error.code === "auth/email-already-in-use") {
                message = "Username này đã được sử dụng.";
            } else if (error.code === "auth/weak-password") {
                message = "Mật khẩu phải có ít nhất 6 ký tự.";
            } else if (error.code === "auth/invalid-email") {
                message = "Username không hợp lệ.";
            }

            showAuthMessage(registerForm, message);

        } finally {
            button.disabled = false;
            button.textContent = "Đăng ký";
        }
    });
}

// =====================================
// BẢO VỆ TRANG GIÁO VIÊN
// =====================================

const path = window.location.pathname;

const protectedPages = [
    "/teacher.html",
    "/hosogv.html",
    "/changepass.html",
    "/payment.html"
];

if (protectedPages.some(page => path.endsWith(page))) {
    const loginURL = new URL("logingv.html", window.location.href).href;
    const isPaymentPage = path.endsWith("/payment.html");

    (async () => {
        const authorized = await requireRole("teacher", loginURL);
        if (!authorized) return;

        try {
            const payment = await getTeacherPaymentStatus();

            if (payment.required && !isPaymentPage) {
                window.location.replace(PAYMENT_URL);
                return;
            }

            // Khi Payment đang bật, cho phép giáo viên chủ động mở trang
            // Payment để gia hạn trước hạn, kể cả khi gói còn hiệu lực.
            if (!payment.enabled && isPaymentPage) {
                window.location.replace(TEACHER_PORTAL_URL);
            }
        } catch (error) {
            console.warn(
                "Không kiểm tra được Payment khi mở trang:",
                error
            );
        }
    })();
}

// =====================================
// ĐĂNG XUẤT
// =====================================

document.querySelectorAll("[data-logout]").forEach((button) => {
    button.addEventListener("click", async () => {
        try {
            await logoutAndGoHome();
        } catch (error) {
            console.error("Teacher Logout Error:", error);
            alert("Đăng xuất không thành công!");
        }
    });
});
