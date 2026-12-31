
import { auth, db } from "../scripts/firebaseConfig.js";
import { ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const VOTE_PATH = "Hanhchinhsv/binhchongv";
const PAGE_SIZE = 20;

export function initFooter() {
    const footer = document.querySelector(".site-footer");
    const main = document.querySelector(".center-stage");
    const openButton = footer?.querySelector("[data-footer-ratings]");

    if (!footer || !main || !openButton) return;

    let allRecords = [];
    let teacherNames = {};
    let savedMainState = null;
    let currentPage = 1;
    let loading = false;
    let loadRequestId = 0;
    let hasLoadedData = false;
    let loadedForUid = "";

    // =====================================
    // TẠO GIAO DIỆN BÌNH CHỌN
    // =====================================

    const view = document.createElement("section");
    view.id = "teacher-ratings-view";
    view.className = "teacher-ratings-view";
    view.hidden = true;

    view.innerHTML = `
        <div class="teacher-ratings-header">
            <div>
                <span class="teacher-ratings-eyebrow">
                    ENGLISHCOMMERCE · TEACHER FEEDBACK
                </span>
                <h2>BÌNH CHỌN GIÁO VIÊN</h2>
                <p>Thống kê đánh giá và nhận xét từ sinh viên</p>
            </div>

            <div class="teacher-ratings-actions">
                <button type="button" data-ratings-refresh>
                    ↻ Làm mới
                </button>
                <button type="button" data-ratings-back>
                    ← Trang chủ
                </button>
            </div>
        </div>

        <div class="teacher-ratings-filters">
            <label>
                Giáo viên
                <select data-ratings-teacher>
                    <option value="all">Tất cả giáo viên</option>
                </select>
            </label>

            <label>
                Năm
                <select data-ratings-year>
                    <option value="all">Tất cả năm</option>
                </select>
            </label>

            <label>
                Tháng
                <select data-ratings-month>
                    <option value="all">Tất cả tháng</option>
                </select>
            </label>

            <label>
                Tuần
                <select data-ratings-week>
                    <option value="all">Tất cả tuần</option>
                </select>
            </label>
        </div>

        <div class="teacher-ratings-message"
             data-ratings-message>
            Đang chuẩn bị...
        </div>

        <div class="teacher-ratings-stats">
            <div class="teacher-ratings-stat">
                <span>ĐIỂM TRUNG BÌNH</span>
                <strong data-ratings-average>0.0/5</strong>
            </div>

            <div class="teacher-ratings-stat">
                <span>LƯỢT BÌNH CHỌN</span>
                <strong data-ratings-total>0</strong>
            </div>

            <div class="teacher-ratings-stat">
                <span>GIÁO VIÊN ĐƯỢC ĐÁNH GIÁ</span>
                <strong data-ratings-teacher-count>0</strong>
            </div>
        </div>

        <div class="teacher-ratings-charts">
            <div class="teacher-ratings-card">
                <h3>Phân bố số sao</h3>
                <p class="teacher-ratings-description">
                    Số lượt sinh viên bình chọn theo từng mức sao
                </p>
                <div data-ratings-distribution
                     class="ratings-distribution"></div>
            </div>

            <div class="teacher-ratings-card">
                <h3>Điểm trung bình theo tuần</h3>
                <p class="teacher-ratings-description">
                    Theo dõi mức đánh giá qua từng tuần
                </p>
                <div data-ratings-weekly
                     class="ratings-weekly-chart"></div>
            </div>
        </div>

        <div class="teacher-ratings-card teacher-ratings-reviews">
            <div class="teacher-ratings-review-heading">
                <div>
                    <h3>Nhận xét của sinh viên</h3>
                    <p class="teacher-ratings-description"
                       data-ratings-review-count>
                        Danh sách bình chọn
                    </p>
                </div>
            </div>

            <div data-ratings-reviews></div>

            <div class="teacher-ratings-pagination"
                 data-ratings-pagination></div>
        </div>
    `;

    main.appendChild(view);

    const $ = (selector) => view.querySelector(selector);

    const teacherSelect = $("[data-ratings-teacher]");
    const yearSelect = $("[data-ratings-year]");
    const monthSelect = $("[data-ratings-month]");
    const weekSelect = $("[data-ratings-week]");
    const messageEl = $("[data-ratings-message]");
    const reviewsEl = $("[data-ratings-reviews]");
    const paginationEl = $("[data-ratings-pagination]");

    // =====================================
    // TIỆN ÍCH
    // =====================================

    function escapeHTML(value) {
        return String(value ?? "").replace(
            /[&<>"']/g,
            char => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[char]
        );
    }

    function showMessage(message, type = "") {
        messageEl.textContent = message;
        messageEl.className = "teacher-ratings-message";

        if (type) {
            messageEl.classList.add(`is-${type}`);
        }

        messageEl.hidden = !message;
    }

    function formatDate(time) {
        if (!time) return "Chưa có thời điểm";

        const date = new Date(Number(time));

        if (Number.isNaN(date.getTime())) {
            return "Chưa có thời điểm";
        }

        return date.toLocaleString("vi-VN", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    }

    function addOption(select, label, value) {
        select.add(new Option(label, value));
    }

    function formatWeek(record) {
        return `Tuần ${record.week} · Tháng ${record.month}/${record.year}`;
    }

    // =====================================
    // GIỮ VÀ KHÔI PHỤC MAIN
    // =====================================

    function openRatingsView() {
        if (!savedMainState) {
            savedMainState = Array.from(main.children)
                .filter(element => element !== view)
                .map(element => ({
                    element,
                    hidden: element.hidden
                }));
        }

        savedMainState.forEach(item => {
            item.element.hidden = true;
        });

        view.hidden = false;
        openButton.setAttribute("aria-expanded", "true");

        loadData();
    }

    function closeRatingsView() {
        view.hidden = true;

        if (savedMainState) {
            savedMainState.forEach(item => {
                if (item.element.isConnected) {
                    item.element.hidden = item.hidden;
                }
            });

            savedMainState = null;
        }

        openButton.setAttribute("aria-expanded", "false");
    }

    // =====================================
    // TẢI DỮ LIỆU FIREBASE
    // =====================================
 
	async function loadData(forceRefresh = false) {
        if (loading) return;

        const user = auth.currentUser;

        if (!user) {
            showMessage(
                "Vui lòng đăng nhập bằng tài khoản Giáo viên hoặc Sinh viên để xem bình chọn.",
                "error"
            );
            return;
        }

	// Dữ liệu đã tải trong phiên trang: dùng lại khi đóng/mở màn hình.
	// Người dùng có thể chủ động tải mới bằng nút Làm mới.
	if (
    	hasLoadedData &&
    	!forceRefresh &&
    	loadedForUid === user.uid
	) {
    	renderData();
    	showMessage(
      	  `Đang hiển thị ${allRecords.length} phiếu đã tải. Nhấn Làm mới nếu cần cập nhật.`,
      	  "success"
  	  );
   	return;
	}

        loading = true;
        const requestId = ++loadRequestId;
        const refreshButton = $("[data-ratings-refresh]");
        refreshButton.disabled = true;
        showMessage("Đang tải dữ liệu bình chọn...", "loading");

        try {
            	let voteSnapshot;

try {

    voteSnapshot = await get(
        ref(db, VOTE_PATH)
    );

} catch (error) {

    console.error(
        "[Bình chọn GV] Lỗi đọc Hanhchinhsv/binhchongv:",
        error
    );

    throw new Error(
        `Không đọc được dữ liệu bình chọn: ${error.code || error.message}`
    );
}

if (requestId !== loadRequestId || !view.isConnected) {
    return;
}

// Nhánh bình chọn chứa dữ liệu cần cho tổng điểm,
// biểu đồ và nhận xét.
//
// Chỉ tra trạng thái/tên của giáo viên thực sự có phiếu.
const voteData = voteSnapshot.exists()
    ? voteSnapshot.val()
    : {};

const teacherUidsWithVotes = Object.entries(voteData)
    .filter(([, teacherNode]) =>
        teacherNode?.votes &&
        typeof teacherNode.votes === "object"
    )
    .map(([uid]) => uid);

// Chỉ lấy trạng thái và tên của những giáo viên có phiếu.
const nameResults = await Promise.all(

    teacherUidsWithVotes.map(async uid => {

        try {

            const statusSnapshot = await get(
                ref(db, `users/teacher/${uid}/status`)
            );

            // Bộ lọc chỉ liệt kê giáo viên đang hoạt động.
            if (
                !statusSnapshot.exists() ||
                statusSnapshot.val() !== "active"
            ) {
                return null;
            }

            try {

                const nameSnapshot = await get(
                    ref(db, `teacher/${uid}/profile/fullName`)
                );

                return [
                    uid,
                    nameSnapshot.exists()
                        ? String(nameSnapshot.val())
                        : "Giáo viên"
                ];

            } catch (error) {

                // Giữ giáo viên trong bộ lọc nếu tài khoản
                // hiện tại không được phép đọc tên hồ sơ.
                console.warn(
                    `Không tải được tên giáo viên ${uid}:`,
                    error
                );

                return [uid, "Giáo viên"];
            }

        } catch (error) {

            console.warn(
                `Không tải được trạng thái giáo viên ${uid}:`,
                error
            );

            return null;
        }
    })
);

if (requestId !== loadRequestId || !view.isConnected) {
    return;
}

teacherNames = Object.fromEntries(
    nameResults.filter(Boolean)
);

allRecords = [];
	// KIỂM TRA CẤU TRÚC PHIẾU TRONG FIREBASE
for (const [teacherUid, teacherNode] of Object.entries(voteData)) {
    const votesNode = teacherNode?.votes || {};
    const studentEntries = Object.entries(votesNode);

    const firstStudent = studentEntries[0];

    const studentUid = firstStudent?.[0];
    const periodNode = firstStudent?.[1] || {};

    const firstRecord = Object.values(periodNode)[0];

    
}

            for (const [teacherUid, teacherNode] of Object.entries(voteData)) {
    const teacherName = teacherNames[teacherUid] || "Giáo viên";

    // Đúng cấu trúc Firebase: teacherUid -> votes -> studentUid
    const students = teacherNode?.votes;

    if (!students || typeof students !== "object") continue;

    for (const [studentUid, periodRecords] of Object.entries(students)) {
        if (
            !periodRecords ||
            typeof periodRecords !== "object"
        ) continue;

        // studentUid -> periodKey -> record
        for (const record of Object.values(periodRecords)) {
            if (!record || typeof record !== "object") continue;

            if (
                record.teacherUid !== teacherUid ||
                record.studentId !== studentUid
            ) continue;

            const star = Number(record.star);
            const year = Number(record.year);
            const month = Number(record.month);
            const week = Number(record.week);

            if (
                !Number.isInteger(star) ||
                star < 1 ||
                star > 5 ||
                !Number.isInteger(year) ||
                year < 2000 ||
                !Number.isInteger(month) ||
                month < 1 ||
                month > 12 ||
                !Number.isInteger(week) ||
                week < 1 ||
                week > 5
            ) continue;

            allRecords.push({
                teacherUid,
                teacherName,
                star,
                comment: String(record.comment || ""),
                year,
                month,
                week,
                time: Number(record.time) || 0
            });
        }
    }
}


            // Sắp xếp phiếu mới nhất trước.
            allRecords.sort((a, b) => b.time - a.time);

            	buildFilters();
		currentPage = 1;
		renderData();
		hasLoadedData = true;
		loadedForUid = user.uid;

            showMessage(
                `Đã tải ${allRecords.length} phiếu bình chọn.`,
                "success"
            );

        } catch (error) {
            console.error("Lỗi tải dữ liệu bình chọn giáo viên:", error);

            showMessage(
                error.code === "PERMISSION_DENIED" ||
                error.code === "permission-denied"
                    ? "Tài khoản hiện tại không có quyền xem dữ liệu bình chọn."
                    : "Không tải được dữ liệu bình chọn. Vui lòng thử lại.",
                "error"
            );

        } finally {
            loading = false;

            if (refreshButton.isConnected) {
                refreshButton.disabled = false;
            }
        }
    }

    // =====================================
    // TẠO BỘ LỌC
    // =====================================

    function buildFilters() {
        const oldTeacher = teacherSelect.value || "all";

        teacherSelect.innerHTML = "";
        addOption(teacherSelect, "Tất cả giáo viên", "all");

        const teachers = Object.entries(teacherNames)
            .sort((a, b) => a[1].localeCompare(b[1], "vi"));

        teachers.forEach(([uid, name]) => {
            addOption(teacherSelect, name, uid);
        });

        if (
            oldTeacher === "all" ||
            teacherNames[oldTeacher]
        ) {
            teacherSelect.value = oldTeacher;
        }

        yearSelect.innerHTML = "";
        addOption(yearSelect, "Tất cả năm", "all");

        const years = [...new Set(allRecords.map(record => record.year))]
            .sort((a, b) => b - a);

        years.forEach(year => {
            addOption(yearSelect, String(year), String(year));
        });

        monthSelect.innerHTML = "";
        addOption(monthSelect, "Tất cả tháng", "all");

        for (let month = 1; month <= 12; month++) {
            addOption(monthSelect, `Tháng ${month}`, String(month));
        }

        weekSelect.innerHTML = "";
        addOption(weekSelect, "Tất cả tuần", "all");

        for (let week = 1; week <= 5; week++) {
            addOption(weekSelect, `Tuần ${week}`, String(week));
        }
    }

    // =====================================
    // LỌC DỮ LIỆU
    // =====================================

    function getFilteredRecords() {
    const selectedTeacher = String(teacherSelect.value || "all");
    const selectedYear = String(yearSelect.value || "all");
    const selectedMonth = String(monthSelect.value || "all");
    const selectedWeek = String(weekSelect.value || "all");

    const result = allRecords.filter(record => {
        const matchTeacher =
            selectedTeacher === "all" ||
            String(record.teacherUid) === selectedTeacher;

        const matchYear =
            selectedYear === "all" ||
            Number(record.year) === Number(selectedYear);

        const matchMonth =
            selectedMonth === "all" ||
            Number(record.month) === Number(selectedMonth);

        const matchWeek =
            selectedWeek === "all" ||
            Number(record.week) === Number(selectedWeek);

          return (
            matchTeacher &&
            matchYear &&
            matchMonth &&
            matchWeek
        );
    });

    

    return result;
}

    // =====================================
    // CẬP NHẬT THỐNG KÊ
    // =====================================

    function renderStats(records) {
        const total = records.length;

        const totalScore = records.reduce(
            (sum, record) => sum + record.star,
            0
        );

        const average = total ? totalScore / total : 0;

        const teacherCount = new Set(
            records.map(record => record.teacherUid)
        ).size;

        $("[data-ratings-average]").textContent =
            `${average.toFixed(1)}/5`;

        $("[data-ratings-total]").textContent =
            total.toLocaleString("vi-VN");

        $("[data-ratings-teacher-count]").textContent =
            teacherCount.toLocaleString("vi-VN");
    }

    // =====================================
    // BIỂU ĐỒ PHÂN BỐ SAO
    // =====================================

    function renderDistribution(records) {
        const counts = [1, 2, 3, 4, 5].map(star => ({
            star,
            count: records.filter(record => record.star === star).length
        }));

        const max = Math.max(1, ...counts.map(item => item.count));

        $("[data-ratings-distribution]").innerHTML =
            counts.map(item => {
                const percent = item.count / max * 100;

                return `
                    <div class="ratings-distribution-row">
                        <span class="ratings-distribution-label">
                            ${item.star} sao
                        </span>

                        <div class="ratings-distribution-track">
                            <div class="ratings-distribution-bar"
                                 style="width:${percent}%"></div>
                        </div>

                        <strong>${item.count}</strong>
                    </div>
                `;
            }).join("");
    }

    // =====================================
    // BIỂU ĐỒ THEO TUẦN
    // =====================================

    function renderWeeklyChart(records) {
        const groups = new Map();

        records.forEach(record => {
            const key =
                `${record.year}_${record.month}_${record.week}`;

            if (!groups.has(key)) {
                groups.set(key, {
                    year: record.year,
                    month: record.month,
                    week: record.week,
                    total: 0,
                    count: 0
                });
            }

            const group = groups.get(key);
            group.total += record.star;
            group.count++;
        });

        const weekly = [...groups.values()].sort((a, b) =>
            a.year - b.year ||
            a.month - b.month ||
            a.week - b.week
        );

        const container = $("[data-ratings-weekly]");

        if (weekly.length === 0) {
            container.innerHTML =
                '<p class="ratings-empty">Chưa có dữ liệu theo tuần.</p>';
            return;
        }

        container.innerHTML = `
            <div class="ratings-weekly-list">
                ${weekly.map(item => {
                    const average = item.total / item.count;
                    const height = Math.max(3, average / 5 * 100);

                    return `
                        <div class="ratings-weekly-item">
                            <strong>${average.toFixed(1)}</strong>

                            <div class="ratings-weekly-column">
                                <div class="ratings-weekly-bar"
                                     style="height:${height}%"></div>
                            </div>

                            <span>W${item.week}</span>
                            <small>T${item.month}/${item.year}</small>
                            <small>${item.count} lượt</small>
                        </div>
                    `;
                }).join("")}
            </div>
        `;
    }

    // =====================================
    // DANH SÁCH NHẬN XÉT
    // =====================================

    function renderReviews(records) {
        const totalPages = Math.max(
            1,
            Math.ceil(records.length / PAGE_SIZE)
        );

        currentPage = Math.min(currentPage, totalPages);

        const start = (currentPage - 1) * PAGE_SIZE;

        const pageRecords = records.slice(
            start,
            start + PAGE_SIZE
        );

        $("[data-ratings-review-count]").textContent =
            `${records.length} phiếu bình chọn`;

        if (pageRecords.length === 0) {
            reviewsEl.innerHTML = `
                <div class="ratings-empty">
                    Không tìm thấy phiếu bình chọn theo bộ lọc đã chọn.
                </div>
            `;

            paginationEl.innerHTML = "";
            return;
        }

        reviewsEl.innerHTML = pageRecords.map(record => {
            const stars =
                "★".repeat(record.star) +
                "☆".repeat(5 - record.star);

            const teacherName =
                escapeHTML(record.teacherName);

            const comment = escapeHTML(
                record.comment.trim() || "Sinh viên không để lại nhận xét."
            );

            return `
                <article class="ratings-review-item">
                    <div class="ratings-review-top">
                        <strong>${teacherName}</strong>

                        <span class="ratings-review-stars">
                            ${stars}
                        </span>
                    </div>

                    <p>${comment}</p>

                    <div class="ratings-review-meta">
                        ${formatWeek(record)}
                        <span>·</span>
                        ${formatDate(record.time)}
                    </div>
                </article>
            `;
        }).join("");

        paginationEl.innerHTML = `
            <button type="button" data-page-prev
                    ${currentPage <= 1 ? "disabled" : ""}>
                ← Trước
            </button>

            <span>Trang ${currentPage}/${totalPages}</span>

            <button type="button" data-page-next
                    ${currentPage >= totalPages ? "disabled" : ""}>
                Tiếp →
            </button>
        `;

        paginationEl.querySelector("[data-page-prev]")
            ?.addEventListener("click", () => {
                if (currentPage > 1) {
                    currentPage--;
                    renderData();
                }
            });

        paginationEl.querySelector("[data-page-next]")
            ?.addEventListener("click", () => {
                if (currentPage < totalPages) {
                    currentPage++;
                    renderData();
                }
            });
    }

    // =====================================
    // HIỂN THỊ TOÀN BỘ
    // =====================================

    function renderData() {
    const records = getFilteredRecords();

    renderStats(records);
    renderDistribution(records);
    renderWeeklyChart(records);
    renderReviews(records);

 }

    // =====================================
    // SỰ KIỆN
    // =====================================

    openButton.addEventListener("click", openRatingsView);

    $("[data-ratings-back]").addEventListener(
        "click",
        closeRatingsView
    );

    $("[data-ratings-refresh]").addEventListener(
    "click",
    () => loadData(true)
    );

    [
        teacherSelect,
        yearSelect,
        monthSelect,
        weekSelect
    ].forEach(select => {
        select.addEventListener("change", () => {
            currentPage = 1;
            renderData();
        });
    });

    return () => {
        loadRequestId++;
        view.remove();
        openButton.removeEventListener("click", openRatingsView);
    };
}
