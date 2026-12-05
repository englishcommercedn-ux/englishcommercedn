
import {
    loginWithRole,
    requireRole,
    showAuthMessage,
    logoutAndGoHome
} from "../../../scripts/authService.js";

const form = document.getElementById("adminLoginForm");

if (form) {
    form.addEventListener("submit", async (event) => {
        event.preventDefault();

        const username = document.getElementById("adminUsername").value;
        const password = document.getElementById("adminPassword").value;
        const button = form.querySelector(".admin-login-submit");

        try {
            button.disabled = true;
            button.textContent = "Đang đăng nhập...";

            await loginWithRole("admin", username, password);

            window.location.replace("admin.html");

        } catch (error) {
            console.error(error);

            let message = error.message;

            if (error.code === "auth/invalid-credential") {
                message = "Email hoặc mật khẩu không chính xác.";
            } else if (error.code === "auth/too-many-requests") {
                message = "Đăng nhập quá nhiều lần. Vui lòng thử lại sau.";
            }

            showAuthMessage(form, message);

        } finally {
            button.disabled = false;
            button.textContent = "Đăng nhập";
        }
    });
}

// Bảo vệ trang quản trị khi truy cập trực tiếp
if (window.location.pathname.endsWith("/admin.html")) {
    requireRole("admin", "adminlogin.html");
}

// Cho phép nút có data-logout thực hiện đăng xuất
document.querySelectorAll("[data-logout]").forEach((button) => {
    button.addEventListener("click", logoutAndGoHome);
});
