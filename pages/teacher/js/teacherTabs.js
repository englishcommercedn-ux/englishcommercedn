import "../../../scripts/mediaService.js";


const tabContainer = document.getElementById("teacherTabContent");
const tabButtons = document.querySelectorAll("[data-tab-src]");

let cleanupCurrentTab = null;
let tabLoadVersion = 0;
let currentTabController = null;

async function cleanupTeacherTab() {
    const cleanup = cleanupCurrentTab;
    cleanupCurrentTab = null;

    if (typeof cleanup === "function") {
        try {
            await cleanup();
        } catch (error) {
            console.warn("[TEACHER] Cleanup tab lỗi:", error);
        }
    }
}


async function loadTeacherTab(button) {
    const filePath = button.dataset.tabSrc;

    if (!filePath || !tabContainer) return;

    const requestVersion = ++tabLoadVersion;

    currentTabController?.abort();

    const controller = new AbortController();
    currentTabController = controller;

    await cleanupTeacherTab();

    if (requestVersion !== tabLoadVersion) return;

    tabContainer.innerHTML = `
        <div class="teacher-tab-loading">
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

        // Xác định loại tab.
        const viewProfile = tabContainer.querySelector(".teacher-view-profile");
        const lichDay = tabContainer.querySelector("[data-teacher-lichday]");
        const linkOnline = tabContainer.querySelector("[data-teacher-linkonline]");
        const thongBao = tabContainer.querySelector("[data-teacher-thongbao]");
        const baiGiang = tabContainer.querySelector("[data-teacher-baigiang]");
        const baiTap = tabContainer.querySelector("[data-teacher-baitap]");
        const kynangRoot = tabContainer.querySelector("[data-teacher-kynang]");
        const kiemTra = tabContainer.querySelector("[data-teacher-kiemtra]");
        const chamKiemTraRoot = tabContainer.querySelector("[data-teacher-chamkiemtra]");
        const cham4SkillRoot = tabContainer.querySelector("[data-teacher-cham4skill]");
        const diemTXRoot = tabContainer.querySelector("[data-teacher-diemtx]");
        const xemDiemRoot = tabContainer.querySelector("[data-teacher-xemdiem]");
        const vanBanRoot = tabContainer.querySelector("[data-teacher-vanban]");
        const xemVanDapRoot = tabContainer.querySelector("[data-teacher-xemvandap]");
        const kiemTraTuLuan = tabContainer.querySelector("[data-teacher-kiemtratuluan]");
        const kiemTraVanDap = tabContainer.querySelector("[data-teacher-kiemtravandap]");
        const doiHeadRoot = tabContainer.querySelector("[data-teacher-doihead]");
        const chatRoot = tabContainer.querySelector("[data-chat-root]");
        const ieltsTeacherRoot = tabContainer.querySelector("[data-ielts-teacher]");
        const teacherAIRoot = tabContainer.querySelector("[data-teacher-ai]");
        const teacherVideoRoot = tabContainer.querySelector("[data-teacher-video-maker]");
        const integrityRoot = tabContainer.querySelector("[data-teacher-integrity]");

        // Khởi tạo chức năng tương ứng.
        if (ieltsTeacherRoot) {
            cleanup = await (
                await import("../../ielts/teacher/ielts-teacher.js")
            ).initIeltsTeacher(ieltsTeacherRoot);
        }

        if (viewProfile) {
            cleanup = await (
                await import("./xemhosogv.js")
            ).initXemHoSoGV(viewProfile);
        }

        if (lichDay) {
            cleanup = await (
                await import("./lichday.js")
            ).initLichDay(lichDay);
        }

        if (linkOnline) {
            cleanup = await (
                await import("./linkonline.js")
            ).initLinkOnline(linkOnline);
        }

        if (thongBao) {
            cleanup = await (
                await import("./thongbaosinhvien.js")
            ).initThongBaoSinhVien(thongBao);
        }

        if (baiGiang) {
            cleanup = await (
                await import("./baigiang.js")
            ).initBaiGiang(baiGiang);
        }

        if (baiTap) {
            cleanup = await (
                await import("./baitap.js")
            ).initBaiTap(baiTap);
        }

        if (kynangRoot) {
            cleanup = await (
                await import("./kynang.js")
            ).initKynang(kynangRoot);
        }

        if (kiemTra) {
            cleanup = await (
                await import("./kiemtra.js")
            ).initKiemTra(kiemTra);
        }

        if (chamKiemTraRoot) {
            cleanup = await (
                await import("./chamkiemtra.js")
            ).initChamKiemTra(chamKiemTraRoot);
        }

        if (cham4SkillRoot) {
            cleanup = await (
                await import("./cham4skill.js")
            ).initCham4Skill(cham4SkillRoot);
        }

        if (diemTXRoot) {
            cleanup = await (
                await import("./diemtx.js")
            ).initDiemTX(diemTXRoot);
        }

        if (xemDiemRoot) {
            cleanup = await (
                await import("./xemdiem.js")
            ).initXemDiem(xemDiemRoot);
        }

        if (vanBanRoot) {
            cleanup = await (
                await import("./vanban.js")
            ).initVanBan(vanBanRoot);
        }

        if (xemVanDapRoot) {
            cleanup = await (
                await import("./xemvandap.js")
            ).initXemVanDap(xemVanDapRoot);
        }

        if (kiemTraTuLuan) {
            cleanup = await (
                await import("./kiemtratuluan.js")
            ).initKiemTraTuLuan(kiemTraTuLuan);
        }

        if (kiemTraVanDap) {
            cleanup = await (
                await import("./kiemtravandap.js")
            ).initKiemTraVanDap(kiemTraVanDap);
        }

        if (doiHeadRoot) {
            cleanup = await (
                await import("./doihead.js")
            ).initDoiHead(doiHeadRoot);
        }

        if (chatRoot) {
            cleanup = await (
                await import("../../chat/chat.js")
            ).initChat(chatRoot, "teacher");
        }

        if (integrityRoot) {
            cleanup = await (
                await import("./integrity-dashboard.js")
            ).initIntegrityDashboard(integrityRoot);
        }

        if (teacherAIRoot) {
            const projectCleanup = await (
                await import("./teacher-ai-projects.js")
            ).initTeacherAIProjects(teacherAIRoot);

            const mediaCleanup = await (
                await import("./teacher-ai-media.js")
            ).initTeacherAIMedia(teacherAIRoot);

            cleanup = async () => {
                if (typeof mediaCleanup === "function") {
                    await mediaCleanup();
                }
                if (typeof projectCleanup === "function") {
                    await projectCleanup();
                }
            };
        }

        // Module tạo video từ hình ảnh + MP3.
        if (teacherVideoRoot) {
            const projectCleanup = await (
                await import("./teacher-ai-projects.js")
            ).initTeacherAIProjects(teacherVideoRoot);

            const videoCleanup = await (
                await import("./teacher-ai-video.js")
            ).initTeacherAIVideo(teacherVideoRoot);

            cleanup = async () => {
                if (typeof videoCleanup === "function") {
                    await videoCleanup();
                }
                if (typeof projectCleanup === "function") {
                    await projectCleanup();
                }
            };
        }

        // Nếu đã chuyển tab trong lúc module khởi tạo,
        // cleanup ngay module vừa khởi tạo.
        if (requestVersion !== tabLoadVersion) {
            if (typeof cleanup === "function") {
                try {
                    await cleanup();
                } catch (error) {
                    console.warn("[TEACHER] Cleanup tab cũ lỗi:", error);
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

        console.error("Lỗi tải Teacher tab:", error);

        tabContainer.innerHTML = `
            <div class="teacher-tab-error">
                Không thể tải nội dung chức năng.
                <br>
                Vui lòng kiểm tra đường dẫn hoặc kết nối.
            </div>
        `;
    }
}


tabButtons.forEach(button => {
    button.addEventListener("click", () => {
        loadTeacherTab(button);
    });
});

// ẨN / HIỆN MENU GIÁO VIÊN
const teacherLayout = document.querySelector(".teacher-layout");
const sidebarToggle = document.getElementById("toggleTeacherSidebar");
const teacherSidebar = document.querySelector(".teacher-sidebar");

if (teacherLayout && sidebarToggle && teacherSidebar) {
    const mobileMenuBackdrop = document.createElement("button");
    mobileMenuBackdrop.type = "button";
    mobileMenuBackdrop.className = "teacher-mobile-menu-backdrop";
    mobileMenuBackdrop.setAttribute("aria-label", "Đóng menu chức năng");
    mobileMenuBackdrop.tabIndex = -1;
    teacherLayout.appendChild(mobileMenuBackdrop);

    const mobileQuery = window.matchMedia("(max-width: 700px)");

    const setMobileMenuOpen = (open) => {
        teacherLayout.classList.toggle("teacher-mobile-menu-open", open);
        document.body.classList.toggle("teacher-mobile-menu-lock", open);
        sidebarToggle.setAttribute("aria-expanded", String(open));
        sidebarToggle.textContent = open ? "× Đóng menu" : "☰ Menu chức năng";
    };

    sidebarToggle.addEventListener("click", () => {
        if (mobileQuery.matches) {
            setMobileMenuOpen(
                !teacherLayout.classList.contains("teacher-mobile-menu-open")
            );
            return;
        }

        const hidden = teacherLayout.classList.toggle("teacher-sidebar-hidden");
        sidebarToggle.textContent = hidden ? "☰ Hiện menu" : "☰ Ẩn menu";
        sidebarToggle.setAttribute("aria-expanded", String(!hidden));
    });

    mobileMenuBackdrop.addEventListener("click", () => setMobileMenuOpen(false));

    teacherSidebar.addEventListener("click", (event) => {
        if (mobileQuery.matches && event.target.closest("[data-tab-src]")) {
            setMobileMenuOpen(false);
        }
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && teacherLayout.classList.contains("teacher-mobile-menu-open")) {
            setMobileMenuOpen(false);
            sidebarToggle.focus();
        }
    });

    mobileQuery.addEventListener("change", () => {
        setMobileMenuOpen(false);
        if (!mobileQuery.matches) {
            sidebarToggle.textContent = teacherLayout.classList.contains("teacher-sidebar-hidden")
                ? "☰ Hiện menu"
                : "☰ Ẩn menu";
        }
    });

    if (mobileQuery.matches) {
        sidebarToggle.textContent = "☰ Menu chức năng";
        sidebarToggle.setAttribute("aria-expanded", "false");
    }
}
