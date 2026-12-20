import "../../../scripts/mediaService.js";

const tabContainer = document.getElementById("adminTabContent");
const tabButtons = document.querySelectorAll("[data-tab-src]");

let cleanupCurrentTab = null;

async function loadAdminTab(button) {
    const filePath = button.dataset.tabSrc;

    if (!filePath || !tabContainer) return;

    try {
        // Dừng listener Firebase của tab cũ
        if (typeof cleanupCurrentTab === "function") {
            cleanupCurrentTab();
            cleanupCurrentTab = null;
        }

        tabContainer.innerHTML = `
            <div class="admin-tab-loading">
                Đang tải dữ liệu...
            </div>
        `;

        const response = await fetch(filePath);

        if (!response.ok) {
            throw new Error(`Không tải được trang: ${response.status}`);
        }

        const html = await response.text();
        tabContainer.innerHTML = html;

        // Xác định loại tab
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

        // Khởi tạo chức năng tương ứng
        if (catalog) {
            cleanupCurrentTab = (await import("./danhmuc.js")).initDanhMuc(catalog);
        } else if (toaDam) {
            cleanupCurrentTab = (await import("./toadam.js")).initToaDam(toaDam);
        } else if (bienBan) {
            cleanupCurrentTab = (await import("./bienban.js")).initBienBan(bienBan);
        } else if (thuVien) {
            cleanupCurrentTab = (await import("./thuvien.js")).initThuVien(thuVien);
        } else if (thoiSu) {
            cleanupCurrentTab = (await import("./tintuc.js")).initThoiSu(thoiSu);
        } else if (suKien) {
            cleanupCurrentTab = (await import("./tintuc.js")).initSuKien(suKien);
        }else if (danhSachGV) {
            cleanupCurrentTab = (await import("./danhsachgv.js")).initDanhSachGV(danhSachGV);
    	}else if (danhSachSV) {
            cleanupCurrentTab = (await import("./danhsachsv.js")).initDanhSachSV(danhSachSV);
    	}else if (chungChi) {
            cleanupCurrentTab = (await import("./chungchi.js")).initChungChi(chungChi);
    	}else if (danhSachDeThi) {
            cleanupCurrentTab = (await import("./danhsachdethi.js")).initDanhSachDeThi(danhSachDeThi);
    	}else if (ieltsAdminRoot) {
            cleanupCurrentTab = (await import("../../ielts/admin/ielts-admin.js")).initIeltsAdmin(ieltsAdminRoot);
    	}else if (backupRestore) {
            cleanupCurrentTab = (await import("./backup-restore.js")).initBackupRestore(backupRestore);
    	}else if (systemTest) {
            cleanupCurrentTab = (await import("./test-he-thong.js")).initSystemTest(systemTest);
    	}else if (openRouterRoot) {
            cleanupCurrentTab = (await import("./openrouter.js")).initOpenRouterAdmin(openRouterRoot);
    	} else if (firebaseMonitorRoot) {
    	    cleanupCurrentTab = (await import("./firebase-monitor.js")).initFirebaseMonitor(firebaseMonitorRoot);
	}


        // Đánh dấu nút đang được chọn
        tabButtons.forEach(item => {
            item.classList.remove("active");
        });

        button.classList.add("active");

    } catch (error) {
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
