import { auth, db } from "../../../scripts/firebaseConfig.js";
import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {ref, get, set, update, remove, push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {requireRole} from "../../../scripts/authService.js";


// =====================================================
// 1. CẤU HÌNH
// =====================================================

const DAYS = ["t2", "t3", "t4", "t5", "t6", "t7", "cn"];

const DAY_LABELS = {
    t2: "Thứ 2",
    t3: "Thứ 3",
    t4: "Thứ 4",
    t5: "Thứ 5",
    t6: "Thứ 6",
    t7: "Thứ 7",
    cn: "CN"
};


// =====================================================
// 2. KHỞI TẠO TAB
// =====================================================

export async function initLichDay(container) {

    if (!container) return function cleanup() {};

    const root = container.matches("[data-teacher-lichday]")
        ? container
        : container.querySelector("[data-teacher-lichday]");

    if (!root) {
        console.error("Không tìm thấy giao diện lịch dạy.");
        return function cleanup() {};
    }


    // -------------------------------------------------
    // DOM
    // -------------------------------------------------

    const $ = selector => root.querySelector(selector);

    const lopSel = $("#ldLop");
    const monHocSel = $("#ldMonHoc");
    const namInp = $("#ldNam");
    const thangSel = $("#ldThang");
    const tuanSel = $("#ldTuan");
    const tuNgay = $("#ldTuNgay");
    const denNgay = $("#ldDenNgay");

    const btnThem = $("#btnThem");
    const btnLuu = $("#btnLuu");
    const btnXoa = $("#btnXoa");
    const btnHuySua = $("#btnHuySua");

    const fNam = $("#fNam");
    const fThang = $("#fThang");
    const weeksWrap = $("#lichdayWeeksWrap");
    const toast = $("#toast");


    if (
        !lopSel || !monHocSel || !namInp ||
        !thangSel || !tuanSel || !tuNgay || !denNgay ||
        !btnThem || !btnLuu || !btnXoa ||
        !btnHuySua || !fNam || !fThang || !weeksWrap
    ) {
        console.error("Thiếu thành phần HTML của tab lịch dạy.");
        return function cleanup() {};
    }


    // -------------------------------------------------
    // BIẾN
    // -------------------------------------------------

    let teacherId = null;
    let editId = null;

    let lopMap = {};
    let monHocMap = {};
    let allData = {};

    let toastTimer = null;
    let isActive = true;


    // =================================================
    // 3. HÀM HỖ TRỢ
    // =================================================

    function showToast(message, type = "success") {

        if (!toast) return;

        toast.textContent = message;
        toast.className = `lichday-toast show ${type}`;

        clearTimeout(toastTimer);

        toastTimer = setTimeout(() => {
            toast.classList.remove("show");
        }, 2800);
    }


    function escapeHTML(value) {

        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]);
    }


    function getCurrentWeekOfMonth() {

        const day = new Date().getDate();

        if (day <= 7) return 1;
        if (day <= 14) return 2;
        if (day <= 21) return 3;

        return 4;
    }


    function waitForCurrentUser() {

        if (auth.currentUser) {
            return Promise.resolve(auth.currentUser);
        }

        return new Promise((resolve, reject) => {

            let unsubscribe = null;

            unsubscribe = onAuthStateChanged(
                auth,

                user => {
                    if (unsubscribe) unsubscribe();
                    resolve(user);
                },

                error => {
                    if (unsubscribe) unsubscribe();
                    reject(error);
                }
            );

        });
    }


    // =================================================
    // 4. NĂM / THÁNG
    // =================================================

    function initTime() {

        const now = new Date();
        const year = now.getFullYear();
        const month = now.getMonth() + 1;

        namInp.value = year;

        thangSel.innerHTML = "";
        fThang.innerHTML = "";

        for (let i = 1; i <= 12; i++) {

            thangSel.add(new Option(`Tháng ${i}`, String(i)));
            fThang.add(new Option(`Tháng ${i}`, String(i)));

        }

        thangSel.value = String(month);
        fThang.value = String(month);

        tuanSel.value = String(getCurrentWeekOfMonth());

        fNam.innerHTML = "";

        for (let y = year - 2; y <= year + 2; y++) {
            fNam.add(new Option(String(y), String(y)));
        }

        fNam.value = String(year);
    }


    function updateYearFilter() {

        const currentYear = new Date().getFullYear();

        const years = new Set();

        for (let y = currentYear - 2; y <= currentYear + 2; y++) {
            years.add(String(y));
        }

        Object.values(allData).forEach(item => {
            if (item?.nam) years.add(String(item.nam));
        });

        const selectedYear = fNam.value || String(currentYear);

        fNam.innerHTML = "";

        [...years]
            .sort((a, b) => Number(a) - Number(b))
            .forEach(year => {
                fNam.add(new Option(year, year));
            });

        fNam.value = years.has(selectedYear)
            ? selectedYear
            : String(currentYear);
    }


    // =================================================
    // 5. TẢI DANH MỤC LỚP / MÔN HỌC
    // =================================================

    async function loadLop() {

        const snapshot = await get(ref(db, "catalog/lop"));

        lopMap = {};

        lopSel.innerHTML = '<option value="">-- Chọn lớp --</option>';

        if (!snapshot.exists()) return;

        const data = snapshot.val() || {};

        Object.entries(data)
            .sort((a, b) => {
                return String(a[1]?.name || a[0])
                    .localeCompare(
                        String(b[1]?.name || b[0]),
                        "vi"
                    );
            })
            .forEach(([id, item]) => {

                const name = item?.name || id;

                lopMap[id] = name;

                lopSel.add(
                    new Option(name, id)
                );

            });
    }


    async function loadMonHoc() {

        const snapshot = await get(ref(db, "catalog/monhoc"));

        monHocMap = {};

        monHocSel.innerHTML =
            '<option value="">-- Chọn môn học --</option>';

        if (!snapshot.exists()) return;

        const data = snapshot.val() || {};

        Object.entries(data)
            .sort((a, b) => {
                return String(a[1]?.name || a[0])
                    .localeCompare(
                        String(b[1]?.name || b[0]),
                        "vi"
                    );
            })
            .forEach(([id, item]) => {

                const name = item?.name || id;

                monHocMap[id] = name;

                monHocSel.add(
                    new Option(name, id)
                );

            });
    }


    // =================================================
    // 6. CHECKBOX VÀ GHI CHÚ CÁC NGÀY
    // =================================================

    function bindDayEvents() {

        root.querySelectorAll(".day-check").forEach(check => {

            check.addEventListener("change", () => {

                const day = check.dataset.day;

                const input = root.querySelector(
                    `.day-time[data-day="${day}"]`
                );

                if (!input) return;

                input.disabled = !check.checked;

                if (!check.checked) {
                    input.value = "";
                }

            });

        });
    }


    function getSchedule() {

        const schedule = {};

        root.querySelectorAll(".day-check").forEach(check => {

            if (!check.checked) return;

            const day = check.dataset.day;

            const input = root.querySelector(
                `.day-time[data-day="${day}"]`
            );

            schedule[day] = {
                ghiChu: input ? input.value.trim() : ""
            };

        });

        return schedule;
    }


    function getDayNote(value) {

        // Hỗ trợ dữ liệu lịch cũ lưu dạng chuỗi
        if (typeof value === "string") return value;

        // Dữ liệu mới lưu dạng đối tượng
        if (value && typeof value === "object") {
            return value.ghiChu || "";
        }

        return "";
    }


    function fillSchedule(schedule = {}) {

        DAYS.forEach(day => {

            const check = root.querySelector(
                `.day-check[data-day="${day}"]`
            );

            const input = root.querySelector(
                `.day-time[data-day="${day}"]`
            );

            if (!check || !input) return;

            const hasSchedule = Object.prototype.hasOwnProperty.call(
                schedule,
                day
            );

            check.checked = hasSchedule;
            input.disabled = !hasSchedule;
            input.value = hasSchedule
                ? getDayNote(schedule[day])
                : "";

        });
    }


    // =================================================
    // 7. FORM
    // =================================================

    function setFormMode(isEditing) {

        btnThem.hidden = isEditing;
        btnLuu.hidden = !isEditing;
        btnXoa.hidden = !isEditing;
        btnHuySua.hidden = !isEditing;
    }


    function clearForm() {

        editId = null;

        lopSel.value = "";
        monHocSel.value = "";

        const now = new Date();

        namInp.value = now.getFullYear();
        thangSel.value = String(now.getMonth() + 1);
        tuanSel.value = String(getCurrentWeekOfMonth());

        tuNgay.value = "";
        denNgay.value = "";

        fillSchedule({});

        setFormMode(false);
    }


    function validateForm() {

        if (!lopSel.value) {
            showToast("Vui lòng chọn lớp.", "error");
            lopSel.focus();
            return false;
        }

        if (!monHocSel.value) {
            showToast("Vui lòng chọn môn học.", "error");
            monHocSel.focus();
            return false;
        }

        if (tuNgay.value && denNgay.value && tuNgay.value > denNgay.value) {
            showToast("Ngày bắt đầu không được sau ngày kết thúc.", "error");
            return false;
        }

        const schedule = getSchedule();

        if (Object.keys(schedule).length === 0) {
            showToast("Vui lòng chọn ít nhất một ngày có dạy.", "error");
            return false;
        }

        return true;
    }


    // =================================================
    // 8. ĐỌC VÀ LƯU DỮ LIỆU
    // =================================================

    async function getTeacherLichData() {

        const snapshot = await get(
            ref(db, `teacher/${teacherId}/lichday`)
        );

        return snapshot.exists()
            ? snapshot.val() || {}
            : {};
    }


    async function save(isEdit = false) {

        if (!validateForm()) return;

        const schedule = getSchedule();

        const year = String(namInp.value);
        const month = String(thangSel.value);
        const week = String(tuanSel.value);

        const payload = {

            lop: lopSel.value,
            lopName: lopMap[lopSel.value] || lopSel.value,

            monhoc: monHocSel.value,
            monhocName: monHocMap[monHocSel.value] || monHocSel.value,

            nam: year,
            thang: month,
            tuan: week,

            tungay: tuNgay.value || "",
            denngay: denNgay.value || "",

            lich: schedule,

            updated_at: Date.now()

        };


        try {

            if (isEdit && editId) {

                await update(
                    ref(db, `teacher/${teacherId}/lichday/${editId}`),
                    payload
                );

            } else {

                const newRef = push(
                    ref(db, `teacher/${teacherId}/lichday`)
                );

                await set(newRef, {
                    ...payload,
                    id: newRef.key,
                    teacherId,
                    created_at: Date.now()
                });

            }


            clearForm();

            await refreshData();

            showToast(
                isEdit
                    ? "Đã cập nhật lịch dạy."
                    : "Đã thêm lịch dạy."
            );

        } catch (error) {

            console.error("Lỗi lưu lịch dạy:", error);

            showToast("Không thể lưu lịch dạy. Vui lòng thử lại.", "error");

        }
    }


    // =================================================
    // 9. XÓA LỊCH
    // =================================================

    async function deleteSchedule() {

        if (!editId) return;

        const confirmed = confirm("Anh có chắc muốn xóa lịch dạy này?");

        if (!confirmed) return;

        try {

            await remove(
                ref(db, `teacher/${teacherId}/lichday/${editId}`)
            );

            clearForm();

            await refreshData();

            showToast("Đã xóa lịch dạy.");

        } catch (error) {

            console.error("Lỗi xóa lịch dạy:", error);

            showToast("Không thể xóa lịch dạy.", "error");

        }
    }


    // =================================================
    // 10. ĐƯA DỮ LIỆU LÊN FORM ĐỂ SỬA
    // =================================================

    function editSchedule(id) {

        const item = allData[id];

        if (!item) return;

        editId = id;

        lopSel.value = item.lop || "";
        monHocSel.value = item.monhoc || "";

        namInp.value = item.nam || new Date().getFullYear();
        thangSel.value = String(item.thang || "");
        tuanSel.value = String(item.tuan || "");

        tuNgay.value = item.tungay || "";
        denNgay.value = item.denngay || "";

        fillSchedule(item.lich || {});

        setFormMode(true);

        root.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }


    // =================================================
    // 11. HIỂN THỊ BẢNG LỊCH
    // =================================================

    function buildWeekTableRows(entries, week) {

        if (!entries.length) {

            return `
                <tr>
                    <td colspan="10" class="lichday-empty-row">
                        Chưa có lịch tuần ${week}
                    </td>
                </tr>
            `;

        }

        return entries.map(([id, item], index) => {

            const dayCells = DAYS.map(day => {

                const hasDay = Object.prototype.hasOwnProperty.call(
                    item.lich || {},
                    day
                );

                if (!hasDay) {
                    return "<td>—</td>";
                }

                const note = getDayNote(item.lich[day]);

                return `
                    <td>
                        ${note
                            ? escapeHTML(note)
                            : '<span class="lichday-has-class">Có dạy</span>'
                        }
                    </td>
                `;

            }).join("");


            return `
                <tr class="lichday-data-row"
                    data-id="${escapeHTML(id)}"
                    title="Nhấn để chỉnh sửa lịch">

                    <td>${index + 1}</td>

                    <td>${escapeHTML(
                        lopMap[item.lop] || item.lopName || item.lop || ""
                    )}</td>

                    <td>${escapeHTML(
                        monHocMap[item.monhoc] || item.monhocName || item.monhoc || ""
                    )}</td>

                    ${dayCells}

                </tr>
            `;

        }).join("");
    }


    async function renderAllWeeks() {

        if (!isActive) return;

        const selectedYear = String(fNam.value);
        const selectedMonth = String(fThang.value);

        const now = new Date();

        const isCurrentMonth =
            Number(selectedYear) === now.getFullYear() &&
            Number(selectedMonth) === now.getMonth() + 1;

        const currentWeek = getCurrentWeekOfMonth();

        weeksWrap.innerHTML = "";


        for (let week = 1; week <= 4; week++) {

            const entries = Object.entries(allData)

                .filter(([, item]) => {

                    return (
                        String(item.nam) === selectedYear &&
                        String(item.thang) === selectedMonth &&
                        String(item.tuan) === String(week)
                    );

                })

                .sort((a, b) => {

                    const classA = lopMap[a[1].lop] || a[1].lopName || "";
                    const classB = lopMap[b[1].lop] || b[1].lopName || "";

                    const compareClass = classA.localeCompare(classB, "vi");

                    if (compareClass !== 0) return compareClass;

                    const subjectA = monHocMap[a[1].monhoc] || a[1].monhocName || "";
                    const subjectB = monHocMap[b[1].monhoc] || b[1].monhocName || "";

                    return subjectA.localeCompare(subjectB, "vi");

                });


            const activeWeek =
                isCurrentMonth && week === currentWeek;

            const block = document.createElement("div");

            block.className = "lichday-week-block";

            if (activeWeek) {
                block.classList.add("active-week");
            }


            block.innerHTML = `

                <div class="lichday-week-heading">

                    <h4>Tuần ${week}</h4>

                    ${activeWeek
                        ? '<span class="lichday-week-badge">Tuần hiện hành</span>'
                        : ""
                    }

                </div>

                <div class="lichday-table-wrap">

                    <table class="lichday-table">

                        <thead>
                            <tr>
                                <th>STT</th>
                                <th>Lớp</th>
                                <th>Môn học</th>
                                <th>T2</th>
                                <th>T3</th>
                                <th>T4</th>
                                <th>T5</th>
                                <th>T6</th>
                                <th>T7</th>
                                <th>CN</th>
                            </tr>
                        </thead>

                        <tbody>
                            ${buildWeekTableRows(entries, week)}
                        </tbody>

                    </table>

                </div>

            `;

            weeksWrap.appendChild(block);

        }

    }


    // =================================================
    // 12. TẢI LẠI DỮ LIỆU
    // =================================================

    async function refreshData() {

        allData = await getTeacherLichData();

        if (!isActive) return;

        updateYearFilter();

        await renderAllWeeks();
    }


    // =================================================
    // 13. SỰ KIỆN
    // =================================================

    const onAdd = () => save(false);

    const onSave = () => save(true);

    const onDelete = () => deleteSchedule();

    const onCancel = () => clearForm();

    const onFilterChange = () => renderAllWeeks();

    const onWeekRowClick = event => {

        const row = event.target.closest(".lichday-data-row");

        if (!row || !weeksWrap.contains(row)) return;

        editSchedule(row.dataset.id);

    };


    // =================================================
    // 14. KHỞI ĐỘNG DỮ LIỆU
    // =================================================

    try {

        const allowed = await requireRole(
            "teacher",
            new URL("logingv.html", window.location.href).href
        );

        if (!allowed || !isActive) {
            return function cleanup() {};
        }


        const currentUser = await waitForCurrentUser();

        if (!currentUser) {
            throw new Error("Không tìm thấy tài khoản giáo viên.");
        }

        teacherId = currentUser.uid;


        initTime();

        bindDayEvents();


        await Promise.all([
            loadLop(),
            loadMonHoc()
        ]);

        if (!isActive) return function cleanup() {};


        await refreshData();


        // Gắn sự kiện
        btnThem.addEventListener("click", onAdd);
        btnLuu.addEventListener("click", onSave);
        btnXoa.addEventListener("click", onDelete);
        btnHuySua.addEventListener("click", onCancel);

        fNam.addEventListener("change", onFilterChange);
        fThang.addEventListener("change", onFilterChange);

        weeksWrap.addEventListener("click", onWeekRowClick);


    } catch (error) {

        console.error("Lỗi khởi tạo lịch dạy:", error);

        weeksWrap.innerHTML = `
            <div class="lichday-empty">
                Không thể tải dữ liệu lịch dạy. Vui lòng thử tải lại tab.
            </div>
        `;

        showToast("Không thể khởi tạo chức năng lịch dạy.", "error");

    }


    // =================================================
    // 15. CLEANUP KHI CHUYỂN TAB
    // =================================================

    return function cleanup() {

        isActive = false;

        clearTimeout(toastTimer);

        btnThem.removeEventListener("click", onAdd);
        btnLuu.removeEventListener("click", onSave);
        btnXoa.removeEventListener("click", onDelete);
        btnHuySua.removeEventListener("click", onCancel);

        fNam.removeEventListener("change", onFilterChange);
        fThang.removeEventListener("change", onFilterChange);

        weeksWrap.removeEventListener("click", onWeekRowClick);

    };

}
