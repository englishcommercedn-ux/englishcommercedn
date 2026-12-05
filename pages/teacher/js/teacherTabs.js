import "../../../scripts/mediaService.js";


const tabContainer = document.getElementById("teacherTabContent");
const tabButtons = document.querySelectorAll("[data-tab-src]");

let cleanupCurrentTab = null;

async function loadTeacherTab(button) {
    const filePath = button.dataset.tabSrc;

    if (!filePath || !tabContainer) return;

    try {
        // Dừng listener Firebase của tab cũ
        if (typeof cleanupCurrentTab === "function") {
            cleanupCurrentTab();
            cleanupCurrentTab = null;
        }

        tabContainer.innerHTML = `
            <div class="teacher-tab-loading">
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
        const viewProfile = tabContainer.querySelector(".teacher-view-profile");
        const lichDay = tabContainer.querySelector("[data-teacher-lichday]");
        const linkOnline = tabContainer.querySelector("[data-teacher-linkonline]");
        const thongBao = tabContainer.querySelector("[data-teacher-thongbao]");
        const baiGiang = tabContainer.querySelector("[data-teacher-baigiang]");
        const baiTap = tabContainer.querySelector("[data-teacher-baitap]");
        const kiemTra = tabContainer.querySelector("[data-teacher-kiemtra]");
        const chamKiemTraRoot = tabContainer.querySelector("[data-teacher-chamkiemtra]");
        const diemTXRoot = tabContainer.querySelector("[data-teacher-diemtx]");
	const xemDiemRoot = tabContainer.querySelector("[data-teacher-xemdiem]");
	const vanBanRoot = tabContainer.querySelector("[data-teacher-vanban]");
	const xemVanDapRoot = tabContainer.querySelector("[data-teacher-xemvandap]");
	const kiemTraTuLuan = tabContainer.querySelector("[data-teacher-kiemtratuluan]");
	const kiemTraVanDap = tabContainer.querySelector("[data-teacher-kiemtravandap]");
	const doiHeadRoot = tabContainer.querySelector("[data-teacher-doihead]");
	const chatRoot = tabContainer.querySelector("[data-chat-root]");


        // Khởi tạo chức năng tương ứng
        if (viewProfile) {
            cleanupCurrentTab = await (await import("./xemhosogv.js")).initXemHoSoGV(viewProfile);
        }

        if (lichDay) {
            cleanupCurrentTab = await (await import("./lichday.js")).initLichDay(lichDay);
        }

        if (linkOnline) {
            cleanupCurrentTab = await (await import("./linkonline.js")).initLinkOnline(linkOnline);
        }

        if (thongBao) {
            cleanupCurrentTab = await (await import("./thongbaosinhvien.js")).initThongBaoSinhVien(thongBao);
        }

        if (baiGiang) {
            cleanupCurrentTab = await (await import("./baigiang.js")).initBaiGiang(baiGiang);
        }

        if (baiTap) {
            cleanupCurrentTab = await (await import("./baitap.js")).initBaiTap(baiTap);
        }

        if (kiemTra) {
            cleanupCurrentTab = await (await import("./kiemtra.js")).initKiemTra(kiemTra);
        }

        if (chamKiemTraRoot) {
            cleanupCurrentTab = await (await import("./chamkiemtra.js")).initChamKiemTra(chamKiemTraRoot);
        }

        if (diemTXRoot) {
            cleanupCurrentTab = await (await import("./diemtx.js")).initDiemTX(diemTXRoot);
        }

	if (xemDiemRoot) {
	cleanupCurrentTab = await (await import("./xemdiem.js")).initXemDiem(xemDiemRoot);
	}

	if (vanBanRoot) {
	cleanupCurrentTab = await (await import("./vanban.js")).initVanBan(vanBanRoot);
	}

	if (xemVanDapRoot) {
	cleanupCurrentTab = await (await import("./xemvandap.js")).initXemVanDap(xemVanDapRoot);
	}

	if (kiemTraTuLuan) {
    	cleanupCurrentTab = await (await import("./kiemtratuluan.js")).initKiemTraTuLuan(kiemTraTuLuan);
	}

	if (kiemTraVanDap) {
    	cleanupCurrentTab = await (await import("./kiemtravandap.js")).initKiemTraVanDap(kiemTraVanDap);
	}

	if (doiHeadRoot) {
	cleanupCurrentTab = await (await import("./doihead.js")).initDoiHead(doiHeadRoot);
	}

	if (chatRoot) {
    	cleanupCurrentTab = await (await import("../../chat/chat.js")).initChat(chatRoot, "teacher");
	}


        // Đánh dấu nút đang được chọn
	tabButtons.forEach(item => {
    	item.classList.remove("active");
	});

	button.classList.add("active");

	// Tự cuộn đến khu vực nội dung sau khi tải và khởi tạo tab xong
	requestAnimationFrame(() => {
    	tabContainer.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });
});

    } catch (error) {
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
