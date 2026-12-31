
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, query, orderByChild, equalTo, runTransaction} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";


export async function initBinhChonGV(root) {
    if (!root) return () => {};

    const controller = new AbortController();
    const { signal } = controller;

    let destroyed = false;
    let selectedStar = 0;
    let teacherNames = {};

    const yearEl = root.querySelector("#bcgvYear");
    const monthEl = root.querySelector("#bcgvMonth");
    const weekEl = root.querySelector("#bcgvWeek");
    const teacherEl = root.querySelector("#bcgvTeacher");
    const starsEl = root.querySelector("#bcgvStars");
    const ratingText = root.querySelector("#bcgvRatingText");
    const commentEl = root.querySelector("#bcgvComment");
    const submitButton = root.querySelector("#bcgvSubmit");
    const messageEl = root.querySelector("#bcgvMessage");
    const listEl = root.querySelector("#bcgvList");

    const studentUid = auth.currentUser?.uid;

    const escapeHTML = (value) => String(value ?? "").replace(
        /[&<>"']/g,
        char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]
    );

    function showMessage(text, type = "") {
        if (!messageEl) return;

        messageEl.textContent = text;
        messageEl.className = "sv-binhchon-message";

        if (type) {
            messageEl.classList.add(`is-${type}`);
        }
    }

    function getPeriod() {
        return {
            year: Number(yearEl.value),
            month: Number(monthEl.value),
            week: Number(weekEl.value)
        };
    }

    function getPeriodKey(period) {
        return `${period.year}_${period.month}_${period.week}`;
    }

    // =====================================
    // KHỞI TẠO NĂM - THÁNG - TUẦN
    // =====================================

    function initTimeSelect() {
        const now = new Date();
        const currentYear = now.getFullYear();

        yearEl.innerHTML = "";

        for (let year = currentYear - 2; year <= currentYear + 1; year++) {
            yearEl.add(new Option(String(year), String(year)));
        }

        yearEl.value = String(currentYear);

        monthEl.innerHTML = "";

        for (let month = 1; month <= 12; month++) {
            monthEl.add(new Option(`Tháng ${month}`, String(month)));
        }

        monthEl.value = String(now.getMonth() + 1);

        updateWeeks(currentYear, now.getMonth() + 1);

        const currentWeek = Math.ceil(now.getDate() / 7);
        weekEl.value = String(currentWeek);
    }

    function updateWeeks(year, month) {
        const daysInMonth = new Date(year, month, 0).getDate();
        const totalWeeks = Math.ceil(daysInMonth / 7);

        const oldWeek = Number(weekEl.value) || 1;

        weekEl.innerHTML = "";

        for (let week = 1; week <= totalWeeks; week++) {
            weekEl.add(new Option(`Tuần ${week}`, String(week)));
        }

        weekEl.value = String(Math.min(oldWeek, totalWeeks));
    }

    // =====================================
    // TẢI DANH SÁCH GIÁO VIÊN
    // =====================================

    async function loadTeachers() {
        teacherEl.innerHTML =
            '<option value="">Đang tải giáo viên...</option>';

        const snapshot = await get(ref(db, "users/teacher"));

        if (destroyed) return;

        teacherEl.innerHTML =
            '<option value="">-- Chọn giáo viên --</option>';

        if (!snapshot.exists()) {
            teacherEl.innerHTML =
                '<option value="">Chưa có giáo viên</option>';
            return;
        }

        const teachers = snapshot.val();

        const activeTeachers = Object.entries(teachers).filter(
            ([uid, data]) => {
                return data?.role === "teacher" &&
                    data?.status === "active";
            }
        );

        for (const [uid] of activeTeachers) {
            if (destroyed) return;

            try {
                const profileSnapshot = await get(
                    ref(db, `teacher/${uid}/profile/fullName`)
                );

                const fullName = profileSnapshot.exists()
                    ? profileSnapshot.val()
                    : "(Chưa có tên)";

                teacherNames[uid] = String(fullName);

                teacherEl.add(
                    new Option(String(fullName), uid)
                );

            } catch (error) {
                console.error(
                    `Không tải được tên giáo viên ${uid}:`,
                    error
                );
            }
        }

        if (teacherEl.options.length <= 1) {
            teacherEl.innerHTML =
                '<option value="">Không có giáo viên phù hợp</option>';
        }
    }

    // =====================================
    // ĐÁNH GIÁ SAO
    // =====================================

    function highlightStars(number) {
        const buttons = starsEl.querySelectorAll("[data-star]");

        buttons.forEach(button => {
            const value = Number(button.dataset.star);

            button.classList.toggle("active", value <= number);

            button.setAttribute(
                "aria-pressed",
                value === number ? "true" : "false"
            );
        });

        const labels = {
            1: "1 sao - Chưa hài lòng",
            2: "2 sao - Cần cải thiện",
            3: "3 sao - Bình thường",
            4: "4 sao - Tốt",
            5: "5 sao - Rất tốt"
        };

        ratingText.textContent =
            labels[number] || "Chưa chọn số sao";
    }

    function setupStars() {
        starsEl.querySelectorAll("[data-star]").forEach(button => {
            button.addEventListener("click", () => {
                selectedStar = Number(button.dataset.star);

                highlightStars(selectedStar);
                showMessage("");

            }, { signal });
        });
    }

    // =====================================
    // HIỂN THỊ DANH SÁCH
    // =====================================

    function renderEmpty(text) {
        listEl.innerHTML = `
            <tr>
                <td colspan="6">${escapeHTML(text)}</td>
            </tr>
        `;
    }

    async function loadList() {
        const teacherUid = teacherEl.value;

        if (!teacherUid) {
            renderEmpty("Vui lòng chọn giáo viên.");
            return;
        }

        if (!studentUid) {
            renderEmpty("Bạn chưa đăng nhập.");
            return;
        }

        listEl.innerHTML = `
            <tr>
                <td colspan="6">Đang tải danh sách...</td>
            </tr>
        `;

        try {
            // Chỉ đọc phiếu của chính sinh viên.
            // Đường dẫn này khớp với Firebase Rules.
            const snapshot = await get(
                ref(
                    db,
                    `Hanhchinhsv/binhchongv/${teacherUid}/votes/${studentUid}`
                )
            );

            if (destroyed) return;

            if (!snapshot.exists()) {
                renderEmpty("Bạn chưa bình chọn giáo viên này.");
                return;
            }

            const period = getPeriod();

            const records = Object.values(snapshot.val())
                .filter(record => {
                    return record &&
                        record.studentId === studentUid &&
                        record.teacherUid === teacherUid &&
                        Number(record.year) === period.year &&
                        Number(record.month) === period.month &&
                        Number(record.week) === period.week;
                })
                .sort((a, b) => {
                    return Number(b.time || 0) -
                        Number(a.time || 0);
                });

            if (records.length === 0) {
                renderEmpty(
                    "Bạn chưa bình chọn giáo viên này trong tuần đã chọn."
                );
                return;
            }

            listEl.innerHTML = records.map(record => `
                <tr>
                    <td>${escapeHTML(record.year)}</td>
                    <td>${escapeHTML(record.month)}</td>
                    <td>${escapeHTML(record.week)}</td>

                    <td>
                        ${escapeHTML(
                            teacherNames[teacherUid] || "Giáo viên"
                        )}
                    </td>

                    <td>
                        <span class="sv-binhchon-table-stars">
                            ${"★".repeat(
                                Math.max(
                                    0,
                                    Math.min(
                                        5,
                                        Number(record.star) || 0
                                    )
                                )
                            )}
                        </span>
                    </td>

                    <td class="sv-binhchon-table-comment">
                        ${escapeHTML(record.comment || "")}
                    </td>
                </tr>
            `).join("");

        } catch (error) {
            console.error(
                "Lỗi tải danh sách bình chọn:",
                error
            );

            renderEmpty(
                "Không tải được danh sách. Vui lòng thử lại."
            );
        }
    }

    // =====================================
    // GỬI BÌNH CHỌN
    // =====================================

    async function submitVote() {
        if (!studentUid) {
            showMessage("Bạn chưa đăng nhập.", "error");
            return;
        }

        const teacherUid = teacherEl.value;
        const period = getPeriod();
        const comment = commentEl.value.trim();

        if (!teacherUid) {
            showMessage("Vui lòng chọn giáo viên.", "error");
            teacherEl.focus();
            return;
        }

        if (!selectedStar) {
            showMessage("Vui lòng chọn số sao đánh giá.", "error");
            return;
        }

        if (
            !period.year ||
            !period.month ||
            !period.week
        ) {
            showMessage(
                "Thông tin năm, tháng hoặc tuần không hợp lệ.",
                "error"
            );
            return;
        }

        const periodKey = getPeriodKey(period);
        const now = Date.now();

        // Mỗi sinh viên - mỗi giáo viên - mỗi tuần
        // chỉ có một phiếu bình chọn.
        const voteRef = ref(
            db,
            `Hanhchinhsv/binhchongv/${teacherUid}/votes/${studentUid}/${periodKey}`
        );

        submitButton.disabled = true;
        submitButton.textContent = "Đang gửi...";

        showMessage("Đang lưu bình chọn...", "loading");

        try {
            const result = await runTransaction(
                voteRef,
                currentData => {
                    // Phiếu đã tồn tại: không cho ghi đè.
                    if (currentData !== null) {
                        return;
                    }

                    return {
                        studentId: studentUid,
                        teacherUid,

                        star: selectedStar,
                        comment,

                        year: period.year,
                        month: period.month,
                        week: period.week,

                        time: now
                    };
                },
                {
                    applyLocally: false
                }
            );

            if (destroyed) return;

            if (!result.committed) {
                showMessage(
                    "Tuần này bạn đã bình chọn giáo viên này rồi. Hẹn bạn vào tuần sau nhé!",
                    "error"
                );

                await loadList();
                return;
            }

            showMessage(
                "Cảm ơn bạn đã bình chọn thành công!",
                "success"
            );

            selectedStar = 0;
            highlightStars(0);
            commentEl.value = "";

            await loadList();

        } catch (error) {
            console.error(
                "Lỗi gửi bình chọn:",
                error
            );

            showMessage(
                "Không gửi được bình chọn. Vui lòng kiểm tra quyền Firebase.",
                "error"
            );

        } finally {
            if (!destroyed) {
                submitButton.disabled = false;
                submitButton.textContent = "Gửi bình chọn";
            }
        }
    }

    // =====================================
    // SỰ KIỆN
    // =====================================

    yearEl.addEventListener("change", () => {
        updateWeeks(
            Number(yearEl.value),
            Number(monthEl.value)
        );

        loadList();
    }, { signal });

    monthEl.addEventListener("change", () => {
        updateWeeks(
            Number(yearEl.value),
            Number(monthEl.value)
        );

        loadList();
    }, { signal });

    weekEl.addEventListener("change", loadList, { signal });

    teacherEl.addEventListener("change", () => {
        showMessage("");
        loadList();
    }, { signal });

    submitButton.addEventListener(
        "click",
        submitVote,
        { signal }
    );

    // =====================================
    // KHỞI ĐỘNG
    // =====================================

    try {
        initTimeSelect();
        setupStars();

        if (!studentUid) {
            showMessage("Bạn chưa đăng nhập.", "error");

            teacherEl.innerHTML =
                '<option value="">Chưa đăng nhập</option>';

            renderEmpty(
                "Vui lòng đăng nhập để sử dụng chức năng này."
            );

        } else {
            await loadTeachers();

            if (!destroyed && teacherEl.value) {
                await loadList();
            } else if (!destroyed) {
                renderEmpty("Vui lòng chọn giáo viên.");
            }
        }

    } catch (error) {
        console.error(
            "Lỗi khởi tạo bình chọn giáo viên:",
            error
        );

        showMessage(
            "Không tải được dữ liệu bình chọn giáo viên.",
            "error"
        );

        renderEmpty("Không tải được dữ liệu.");
    }

    return () => {
        destroyed = true;
        controller.abort();
    };
}
