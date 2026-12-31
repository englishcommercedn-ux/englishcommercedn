import "../../../scripts/mediaService.js";

import {loginWithRole, registerWithRole, requireRole, showAuthMessage, logoutAndGoHome} from "../../../scripts/authService.js";

// ================================
// ĐĂNG NHẬP SINH VIÊN
// ================================

const loginForm = document.getElementById("studentLoginForm");

if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const username = document.getElementById("studentUsername").value;
        const password = document.getElementById("studentPassword").value;
        const button = loginForm.querySelector(".student-auth-submit");

        try {
            button.disabled = true;
            button.textContent = "Đang đăng nhập...";

            await loginWithRole("student", username, password);

            window.location.replace("../../../index.html");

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


// ================================
// ĐĂNG KÝ SINH VIÊN
// ================================

const registerForm = document.getElementById("studentRegisterForm");

if (registerForm) {
    registerForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const username = document.getElementById("registerStudentUsername").value;
        const password = document.getElementById("registerStudentPassword").value;
        const confirmPassword = document.getElementById("confirmStudentPassword").value;
        const button = registerForm.querySelector(".student-auth-submit");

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

            await registerWithRole("student", username, password);

            showAuthMessage(
                registerForm,
                "Đăng ký thành công! Đang chuyển đến hồ sơ sinh viên...",
                true
            );

            window.location.replace("../../../index.html");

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


// ================================
// BẢO VỆ TRANG SINH VIÊN
// ================================

const path = window.location.pathname;

if (
    path.endsWith("/student.html") ||
    path.endsWith("/hososv.html") ||
    path.endsWith("/hososvview.html")
) {
    requireRole("student", "loginsv.html");
}


// ================================
// ĐIỀU PHỐI CÁC TAB SINH VIÊN
// ================================

const tabContainer = document.getElementById("studentTabContent");
const tabButtons = document.querySelectorAll("[data-tab-src]");

let cleanupCurrentTab = null;
let tabLoadVersion = 0;
let currentTabController = null;

async function cleanupStudentTab() {
    const cleanup = cleanupCurrentTab;
    cleanupCurrentTab = null;

    if (typeof cleanup === "function") {
        try {
            await cleanup();
        } catch (error) {
            console.warn("[STUDENT] Cleanup tab lỗi:", error);
        }
    }
}


async function loadStudentTab(button) {
    const filePath = button.dataset.tabSrc;

    if (!filePath || !tabContainer) return;

    const requestVersion = ++tabLoadVersion;

    // Hủy fetch của tab trước.
    currentTabController?.abort();

    const controller = new AbortController();
    currentTabController = controller;

    // Dừng module cũ trước khi chuyển sang module mới.
    await cleanupStudentTab();

    if (requestVersion !== tabLoadVersion) return;

    tabContainer.innerHTML = `
        <div class="student-tab-loading">
            Đang tải dữ liệu...
        </div>
    `;

    let cleanup = null;

    try {
        const response = await fetch(filePath, {
            signal: controller.signal
        });

        if (requestVersion !== tabLoadVersion) return;

        if (!response.ok) {
            throw new Error(`Không tải được trang: ${response.status}`);
        }

        const html = await response.text();

        if (requestVersion !== tabLoadVersion) return;

        tabContainer.innerHTML = html;

        // Nhận diện loại tab.
        const hoSoView = tabContainer.querySelector("[data-hoso-sv]");
        const hocBaiView = tabContainer.querySelector("[data-hoc-bai]");
        const binhChonView = tabContainer.querySelector("[data-binh-chon-gv]");
        const thoiKhoaBieuView = tabContainer.querySelector("[data-thoi-khoa-bieu]");
        const baoCaoThucHanhView = tabContainer.querySelector("[data-bao-cao-thuc-hanh]");
        const chungChiView = tabContainer.querySelector("[data-chung-chi]");
        const chatRoot = tabContainer.querySelector("[data-chat-root]");
        const thongBaoSVView = tabContainer.querySelector("[data-student-thongbao]");
        const xemBangDiemView = tabContainer.querySelector("[data-xem-bang-diem]");
        const diemMonView = tabContainer.querySelector("[data-diem-mon]");
        const xemVanDapSVView = tabContainer.querySelector("[data-xem-van-dap-sv]");
        const ieltsStudentRoot = tabContainer.querySelector("[data-ielts-student]");
        const fourSkillView = tabContainer.querySelector("[data-student-fourskill]");

        // Khởi tạo module tương ứng.
        if (hoSoView) {
            cleanup = await (
                await import("./hososvview.js")
            ).initHoSoSVView(hoSoView);

        } else if (hocBaiView) {
            cleanup = await (
                await import("./hocbai.js")
            ).initHocBai(hocBaiView);

        } else if (binhChonView) {
            cleanup = await (
                await import("./binhchongv.js")
            ).initBinhChonGV(binhChonView);

        } else if (thoiKhoaBieuView) {
            cleanup = await (
                await import("./thoikhoabieu.js")
            ).initThoiKhoaBieu(thoiKhoaBieuView);

        } else if (baoCaoThucHanhView) {
            cleanup = await (
                await import("./baocaothuhanh.js")
            ).initBaoCaoThucHanh(baoCaoThucHanhView);

        } else if (chungChiView) {
            cleanup = await (
                await import("./chungchi.js")
            ).initChungChi(chungChiView);

        } else if (chatRoot) {
            cleanup = await (
                await import("../../chat/chat.js")
            ).initChat(chatRoot, "student");

        } else if (thongBaoSVView) {
            cleanup = await (
                await import("./thongbao.js")
            ).initThongBaoSV(thongBaoSVView);

        } else if (xemBangDiemView) {
            cleanup = await (
                await import("./xembangdiem.js")
            ).initXemBangDiem(xemBangDiemView);

        } else if (diemMonView) {
            cleanup = await (
                await import("./diemmon.js")
            ).initDiemMon(diemMonView);

        } else if (xemVanDapSVView) {
            cleanup = await (
                await import("./xemvandapsv.js")
            ).initXemVanDapSV(xemVanDapSVView);

        } else if (fourSkillView) {
            cleanup = await (
                await import("./luyentap4kn.js")
            ).initStudentFourSkill(fourSkillView);

        } else if (ieltsStudentRoot) {
            cleanup = (
                await import("../../ielts/student/ielts-student.js")
            ).initIeltsStudent(ieltsStudentRoot);
        }

        // Nếu người dùng đã chọn tab khác trong lúc module khởi tạo,
        // dừng module vừa khởi tạo ngay.
        if (requestVersion !== tabLoadVersion) {
            if (typeof cleanup === "function") {
                try {
                    await cleanup();
                } catch (error) {
                    console.warn("[STUDENT] Cleanup tab cũ lỗi:", error);
                }
            }
            return;
        }

        cleanupCurrentTab = typeof cleanup === "function"
            ? cleanup
            : null;

        // Đánh dấu tab đang được chọn.
        tabButtons.forEach(item => {
            item.classList.remove("active");
        });

        button.classList.add("active");

        // Cuộn đến khu vực nội dung.
        requestAnimationFrame(() => {
            if (requestVersion !== tabLoadVersion) return;

            tabContainer.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        });

    } catch (error) {
        if (error.name === "AbortError" ||
            requestVersion !== tabLoadVersion) {
            return;
        }

        console.error("Lỗi tải Student tab:", error);

        tabContainer.innerHTML = `
            <div class="student-tab-error">
                Không thể tải nội dung chức năng.
                <br>
                Vui lòng kiểm tra đường dẫn hoặc kết nối.
            </div>
        `;
    }
}



// Gắn sự kiện chuyển tab.
tabButtons.forEach((button) => {
    button.addEventListener("click", () => {
        loadStudentTab(button);
    });
});


// ================================
// ĐĂNG XUẤT
// ================================

document.querySelectorAll("[data-logout]").forEach((button) => {
    button.addEventListener("click", logoutAndGoHome);
});
