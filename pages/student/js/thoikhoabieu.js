
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const DAYS = [
    ["t2", "T2"],
    ["t3", "T3"],
    ["t4", "T4"],
    ["t5", "T5"],
    ["t6", "T6"],
    ["t7", "T7"],
    ["cn", "CN"]
];

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function getWeekOfMonth(date) {
    return Math.ceil(date.getDate() / 7);
}

function normalizeWeek(value) {
    return String(value ?? "").replace(/^tuần\s*/i, "").trim();
}

function getDayNote(lich, dayKey) {
    if (!lich || typeof lich !== "object") return "";

    const value = lich[dayKey];

    if (value == null) return "";

    if (typeof value === "string" || typeof value === "number") {
        return String(value);
    }

    if (typeof value === "object") {
        return String(value.ghiChu ?? "");
    }

    return "";
}

export async function initThoiKhoaBieu(root) {
    if (!root) return () => {};

    const controller = new AbortController();
    const { signal } = controller;

    let destroyed = false;
    let studentUid = null;
    let classId = "";
    let className = "";
    let allSchedules = [];

    const yearSelect = root.querySelector("#tkbYear");
    const monthSelect = root.querySelector("#tkbMonth");
    const classSelect = root.querySelector("#tkbClass");
    const message = root.querySelector("#tkbMessage");
    const weeksContainer = root.querySelector("#tkbWeeks");

    function setMessage(text, type = "") {
        if (!message) return;

        message.textContent = text;
        message.className = "student-tkb__message";

        if (type) {
            message.classList.add(`is-${type}`);
        }
    }

    function initFilters() {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth() + 1;

        yearSelect.innerHTML = "";
        for (let year = currentYear - 2; year <= currentYear + 1; year++) {
            const option = document.createElement("option");
            option.value = String(year);
            option.textContent = String(year);
            yearSelect.appendChild(option);
        }

        yearSelect.value = String(currentYear);

        monthSelect.innerHTML = "";
        for (let month = 1; month <= 12; month++) {
            const option = document.createElement("option");
            option.value = String(month);
            option.textContent = `Tháng ${month}`;
            monthSelect.appendChild(option);
        }

        monthSelect.value = String(currentMonth);
    }

    async function loadStudentClass() {
        const user = auth.currentUser;

        if (!user) {
            throw new Error("Sinh viên chưa đăng nhập.");
        }

        studentUid = user.uid;

        const snapshot = await get(
            ref(db, `student/${studentUid}/profile`)
        );

        if (!snapshot.exists()) {
            throw new Error("Không tìm thấy hồ sơ sinh viên.");
        }

        const profile = snapshot.val() || {};

        classId = String(profile.classId ?? "").trim();
        className = String(profile.className ?? "").trim();

        if (!classId) {
            throw new Error("Hồ sơ sinh viên chưa có thông tin lớp.");
        }

        classSelect.innerHTML = "";

        const option = document.createElement("option");
        option.value = classId;
        option.textContent = className || classId;
        classSelect.appendChild(option);
        classSelect.value = classId;
    }

    async function loadAllTeacherSchedules() {
        const usersSnapshot = await get(ref(db, "users/teacher"));

        if (!usersSnapshot.exists()) {
            allSchedules = [];
            return;
        }

        const teachers = usersSnapshot.val() || {};

        const activeTeachers = Object.entries(teachers).filter(
            ([, teacher]) =>
                teacher &&
                teacher.role === "teacher" &&
                teacher.status === "active"
        );

        const results = await Promise.all(
            activeTeachers.map(async ([teacherUid]) => {
                try {
                    const [scheduleSnapshot, nameSnapshot] = await Promise.all([
                        get(ref(db, `teacher/${teacherUid}/lichday`)),
                        get(ref(db, `teacher/${teacherUid}/profile/fullName`))
                    ]);

                    if (!scheduleSnapshot.exists()) return [];

                    const teacherName = nameSnapshot.exists()
                        ? String(nameSnapshot.val() || "")
                        : "";

                    const schedules = scheduleSnapshot.val() || {};

                    return Object.entries(schedules).map(
                        ([scheduleId, schedule]) => ({
                            ...schedule,
                            scheduleId,
                            teacherUid,
                            teacherName
                        })
                    );
                } catch (error) {
                    console.warn(
                        `Không đọc được lịch dạy của giáo viên ${teacherUid}:`,
                        error
                    );
                    return [];
                }
            })
        );

        allSchedules = results.flat();
    }

    function renderWeek(weekNumber, schedules, currentWeek) {
        const isCurrentWeek = weekNumber === currentWeek;

        const rows = schedules
            .filter(schedule =>
                String(schedule.lop ?? "") === classId &&
                String(schedule.nam ?? "") === yearSelect.value &&
                String(schedule.thang ?? "") === monthSelect.value &&
                normalizeWeek(schedule.tuan) === String(weekNumber)
            )
            .sort((a, b) => {
                const timeA = Number(a.created_at ?? 0);
                const timeB = Number(b.created_at ?? 0);
                return timeA - timeB;
            });

        let html = `
            <section class="student-tkb__week">
                <div class="student-tkb__week-heading">
                    <h3>Tuần ${weekNumber}</h3>
                    ${isCurrentWeek
                        ? '<span class="student-tkb__current">Tuần hiện hành</span>'
                        : ""}
                </div>
        `;

        if (!rows.length) {
            html += `
                <div class="student-tkb__empty">
                    Chưa có thời khóa biểu tuần ${weekNumber}
                </div>
            `;
        } else {
            html += `
                <div class="student-tkb__table-wrap">
                    <table class="student-tkb__table">
                        <thead>
                            <tr>
                                <th>STT</th>
                                <th>Giáo viên</th>
                                <th>Môn học</th>
                                ${DAYS.map(([, label]) =>
                                    `<th>${label}</th>`
                                ).join("")}
                            </tr>
                        </thead>
                        <tbody>
            `;

            rows.forEach((schedule, index) => {
                const lich = schedule.lich || {};

                html += `
                    <tr>
                        <td class="student-tkb__stt">${index + 1}</td>
                        <td>${escapeHtml(schedule.teacherName || "Chưa cập nhật")}</td>
                        <td>${escapeHtml(schedule.monhocName || schedule.monhoc || "")}</td>
                        ${DAYS.map(([key]) => `
                            <td>${escapeHtml(getDayNote(lich, key))}</td>
                        `).join("")}
                    </tr>
                `;
            });

            html += `
                        </tbody>
                    </table>
                </div>
            `;
        }

        html += `</section>`;
        return html;
    }

    function renderSchedules() {
        if (destroyed) return;

        const now = new Date();
        const selectedYear = Number(yearSelect.value);
        const selectedMonth = Number(monthSelect.value);

        const currentWeek =
            now.getFullYear() === selectedYear &&
            now.getMonth() + 1 === selectedMonth
                ? getWeekOfMonth(now)
                : 0;

        weeksContainer.innerHTML = [1, 2, 3, 4]
            .map(week => renderWeek(week, allSchedules, currentWeek))
            .join("");

        setMessage(
            `Lớp: ${className || classId} · Tháng ${selectedMonth}/${selectedYear}`,
            "success"
        );
    }

    async function loadSchedules() {
        try {
            setMessage("Đang tải thời khóa biểu...");

            await loadStudentClass();
            await loadAllTeacherSchedules();

            if (destroyed) return;

            renderSchedules();
        } catch (error) {
            console.error("Lỗi tải thời khóa biểu:", error);

            setMessage(
                error.message || "Không tải được thời khóa biểu.",
                "error"
            );

            weeksContainer.innerHTML = "";
        }
    }

    yearSelect.addEventListener("change", renderSchedules, { signal });
    monthSelect.addEventListener("change", renderSchedules, { signal });

    initFilters();
    await loadSchedules();

    return () => {
        destroyed = true;
        controller.abort();
    };
}
