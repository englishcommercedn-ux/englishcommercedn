import {
    changeCurrentUserPassword,
    requireRole
} from "./authService.js";

const form = document.getElementById("changePasswordForm");

if (form) {
    const role = form.dataset.role;
    const loginPage = form.dataset.loginPage;

    // Kiểm tra quyền trước khi cho phép đổi mật khẩu
    const authorized = await requireRole(role, loginPage);

    if (authorized) {
        form.addEventListener("submit", async (event) => {
            event.preventDefault();

            const currentPassword =
                document.getElementById("currentPassword").value;

            const newPassword =
                document.getElementById("newPassword").value;

            const confirmPassword =
                document.getElementById("confirmPassword").value;

            const button = form.querySelector(".change-password-submit");
            const message = document.getElementById("changePasswordMessage");

            message.textContent = "";
            message.className = "change-password-message";

            if (newPassword !== confirmPassword) {
                message.textContent = "Mật khẩu xác nhận không khớp.";
                message.classList.add("error");
                return;
            }

            if (newPassword.length < 6) {
                message.textContent = "Mật khẩu mới phải có ít nhất 6 ký tự.";
                message.classList.add("error");
                return;
            }

            try {
                button.disabled = true;
                button.textContent = "Đang cập nhật...";

                await changeCurrentUserPassword(
                    currentPassword,
                    newPassword
                );

                message.textContent = "Đổi mật khẩu thành công!";
                message.classList.add("success");

                form.reset();

            } catch (error) {
                console.error("Change Password Error:", error);

                let errorMessage = "Không thể đổi mật khẩu. Vui lòng thử lại.";

                if (
                    error.code === "auth/invalid-credential" ||
                    error.code === "auth/wrong-password"
                ) {
                    errorMessage = "Mật khẩu hiện tại không chính xác.";
                } else if (error.code === "auth/too-many-requests") {
                    errorMessage = "Thao tác quá nhiều lần. Vui lòng thử lại sau.";
                } else if (error.code === "auth/requires-recent-login") {
                    errorMessage = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
                } else if (error.message) {
                    errorMessage = error.message;
                }

                message.textContent = errorMessage;
                message.classList.add("error");

            } finally {
                button.disabled = false;
                button.textContent = "Cập nhật mật khẩu";
            }
        });
    }
}