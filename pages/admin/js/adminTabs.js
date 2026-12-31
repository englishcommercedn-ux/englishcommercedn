import "../../../scripts/mediaService.js";

const tabContainer = document.getElementById("adminTabContent");
const tabButtons = document.querySelectorAll("[data-tab-src]");

let cleanupCurrentTab = null;
let tabLoadVersion = 0;
let currentTabController = null;

async function cleanupTab() {
    const cleanup = cleanupCurrentTab;
    cleanupCurrentTab = null;

    if (typeof cleanup === "function") {
        try {
            await cleanup();
        } catch (error) {
            console.warn("[ADMIN] Cleanup tab lỗi:", error);
        }
    }
}


async function loadAdminTab(button) {
    const filePath = button.dataset.tabSrc;

    if (!filePath || !tabContainer) return;

    const requestVersion = ++tabLoadVersion;

    // Hủy yêu cầu tải nội dung của tab trước.
    currentTabController?.abort();

    const controller = new AbortController();
    currentTabController = controller;

    // Cleanup module tab trước khi chuyển tab.
    await cleanupTab();

    // Trong thời gian cleanup, nếu người dùng đã chọn tab khác
    // thì không tiếp tục tải tab cũ.
    if (requestVersion !== tabLoadVersion) return;

    tabContainer.innerHTML = `
        <div class="admin-tab-loading">
            Đang tải dữ liệu...
        </div>
    `;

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
        const catalog = tabContainer.querySelector("[data-category]");
        const toaDam = tabContainer.querySelector(".toadam-page");
        const bienBan = tabContainer.querySelector(".bienban-page");
        const thuVien = tabContainer.querySelector(".thuvien-page");
        const thoiSu = tabContainer.querySelector(".thoisu-page");
        const suKien = tabContainer.querySelector(".sukien-page");
        const danhSachGV = tabContainer.querySelector(".danhsachgv-page");
        const danhSachSV = tabContainer.querySelector(".danhsachsv-page");
        const chungChi = tabContainer.querySelector(".chungchi-page");
        const danhSachDeThi = tabContainer.querySelector(".danhsachdethi-page");
        const backupRestore = tabContainer.querySelector("[data-admin-backup]");
        const systemTest = tabContainer.querySelector("[data-admin-system-test]");
        const ieltsAdminRoot = tabContainer.querySelector("[data-ielts-admin]");
        const openRouterRoot = tabContainer.querySelector("[data-admin-openrouter]");
        const firebaseMonitorRoot = tabContainer.querySelector("[data-admin-firebase-monitor]");
        const paymentRoot = tabContainer.querySelector(".admin-payment-page");
        const siteMediaRoot = tabContainer.querySelector("[data-admin-site-media]");

        let cleanup = null;

        // Khởi tạo chức năng tương ứng.
        if (catalog) {
            cleanup = (await import("./danhmuc.js")).initDanhMuc(catalog);
        } else if (toaDam) {
            cleanup = (await import("./toadam.js")).initToaDam(toaDam);
        } else if (bienBan) {
            cleanup = (await import("./bienban.js")).initBienBan(bienBan);
        } else if (thuVien) {
            cleanup = (await import("./thuvien.js")).initThuVien(thuVien);
        } else if (thoiSu) {
            cleanup = (await import("./tintuc.js")).initThoiSu(thoiSu);
        } else if (suKien) {
            cleanup = (await import("./tintuc.js")).initSuKien(suKien);
        } else if (danhSachGV) {
            cleanup = (await import("./danhsachgv.js")).initDanhSachGV(danhSachGV);
        } else if (danhSachSV) {
            cleanup = (await import("./danhsachsv.js")).initDanhSachSV(danhSachSV);
        } else if (chungChi) {
            cleanup = (await import("./chungchi.js")).initChungChi(chungChi);
        } else if (danhSachDeThi) {
            cleanup = (await import("./danhsachdethi.js")).initDanhSachDeThi(danhSachDeThi);
        } else if (ieltsAdminRoot) {
            cleanup = (await import("../../ielts/admin/ielts-admin.js")).initIeltsAdmin(ieltsAdminRoot);
        } else if (backupRestore) {
            cleanup = (await import("./backup-restore.js")).initBackupRestore(backupRestore);
        } else if (systemTest) {
            cleanup = (await import("./test-he-thong.js")).initSystemTest(systemTest);
        } else if (openRouterRoot) {
            cleanup = (await import("./openrouter.js")).initOpenRouterAdmin(openRouterRoot);
        } else if (firebaseMonitorRoot) {
            cleanup = (await import("./firebase-monitor.js")).initFirebaseMonitor(firebaseMonitorRoot);
        } else if (paymentRoot) {
            cleanup = (await import("./payment.js")).initPaymentAdmin(paymentRoot);
        } else if (siteMediaRoot) {
            cleanup = (await import("./background-advertising.js")).initSiteMediaAdmin(siteMediaRoot);
        }

        // Nếu người dùng đã chuyển sang tab khác trong lúc import,
        // lập tức cleanup module vừa khởi tạo.
        if (requestVersion !== tabLoadVersion) {
            if (typeof cleanup === "function") {
                try {
                    await cleanup();
                } catch (error) {
                    console.warn("[ADMIN] Cleanup tab cũ lỗi:", error);
                }
            }
            return;
        }

        cleanupCurrentTab = typeof cleanup === "function" ? cleanup : null;

        // Đánh dấu nút đang được chọn.
        tabButtons.forEach(item => item.classList.remove("active"));
        button.classList.add("active");

        // Đóng menu popup sau khi chọn chức năng.
        if (adminLayout && adminLayout.classList.contains("menu-popup-open")) {
            adminLayout.classList.remove("menu-popup-open");
            adminLayout.classList.add("sidebar-collapsed");
            adminMenuToggle?.setAttribute("aria-expanded", "false");
        }

    } catch (error) {
        if (error.name === "AbortError" || requestVersion !== tabLoadVersion) {
            return;
        }

        console.error("Lỗi tải Admin tab:", error);

        tabContainer.innerHTML = `
            <div class="admin-tab-error">
                Không thể tải nội dung chức năng.
                <br>
                Vui lòng kiểm tra đường dẫn hoặc kết nối.
            </div>
        `;
    }
}


tabButtons.forEach(button => {
    button.addEventListener("click", () => {
        loadAdminTab(button);
    });
});


// Sidebar: thu gọn để mở rộng workspace; khi thu gọn có thể mở menu dạng popup.
const adminLayout = document.querySelector(".admin-layout");
const adminSidebar = document.getElementById("adminSidebar");
const adminMenuToggle = document.getElementById("adminMenuToggle");

if (adminLayout && adminSidebar && adminMenuToggle) {
    adminMenuToggle.addEventListener("click", () => {
        const isCollapsed = adminLayout.classList.contains("sidebar-collapsed");
        if (isCollapsed) {
            adminLayout.classList.remove("sidebar-collapsed");
            adminLayout.classList.add("menu-popup-open");
            adminMenuToggle.setAttribute("aria-expanded", "true");
        } else if (adminLayout.classList.contains("menu-popup-open")) {
            adminLayout.classList.remove("menu-popup-open");
            adminLayout.classList.add("sidebar-collapsed");
            adminMenuToggle.setAttribute("aria-expanded", "false");
        } else {
            adminLayout.classList.add("sidebar-collapsed");
            adminMenuToggle.setAttribute("aria-expanded", "false");
        }
    });

    // Click ra ngoài popup sẽ đóng menu.
    adminLayout.addEventListener("click", event => {
        if (!adminLayout.classList.contains("menu-popup-open")) return;
        if (event.target.closest("#adminSidebar") || event.target.closest("#adminMenuToggle")) return;
        adminLayout.classList.remove("menu-popup-open");
        adminLayout.classList.add("sidebar-collapsed");
        adminMenuToggle.setAttribute("aria-expanded", "false");
    });
}
