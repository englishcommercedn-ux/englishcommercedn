import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const ORAL_WORKER = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

export async function initXemVanDap(container) {
    const root = container.matches?.("[data-teacher-xemvandap]")
        ? container
        : container.querySelector("[data-teacher-xemvandap]");
    if (!root) return;

    let uid = null;
    let destroyed = false;
    let loadSequence = 0;
    let activeVideoUrl = null;
    const cleanups = [];
    const $ = selector => root.querySelector(selector);

    const listen = (element, event, callback) => {
        if (!element) return;
        element.addEventListener(event, callback);
        cleanups.push(() => element.removeEventListener(event, callback));
    };

    const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[c]);

    function injectStyles() {
        if (root.querySelector("#xbt-oral-styles")) return;
        const style = document.createElement("style");
        style.id = "xbt-oral-styles";
        style.textContent = `
            .xbt-list-section, .xbt-section { margin-top: 22px; }
            .xbt-list-section h3, .xbt-section h3 { margin: 0 0 12px; color: #183b63; font-size: 16px; }
            .xbt-table-wrap { width: 100%; overflow-x: auto; border: 1px solid #dce4ee; border-radius: 12px; background: #fff; }
            .xbt-table { width: 100%; border-collapse: collapse; min-width: 760px; }
            .xbt-table th, .xbt-table td { padding: 12px 14px; border-bottom: 1px solid #e8edf3; text-align: left; vertical-align: middle; }
            .xbt-table th { background: #edf4fb; color: #183b63; white-space: nowrap; }
            .xbt-table tbody tr:hover { background: #f8fbff; }
            .xbt-empty-cell { padding: 24px !important; text-align: center !important; color: #64748b; }
            .xbt-view-button { border: 0; border-radius: 7px; padding: 7px 18px; background: #174a7e; color: #fff; cursor: pointer; }
            .xbt-view-button:hover { background: #10385f; }
            .xbt-no-clip { color: #b45309; white-space: nowrap; }
            .xbt-review { margin-top: 24px; padding: 20px; border: 1px solid #dce4ee; border-radius: 12px; background: #fff; }
            .xbt-review-header h3 { margin-top: 0; color: #183b63; }
            .xbt-student-info { display: grid; grid-template-columns: repeat(auto-fit,minmax(210px,1fr)); gap: 10px 18px; }
            .xbt-score-summary { display: flex; gap: 14px; margin: 18px 0; }
            .xbt-score-item { padding: 14px 18px; border-radius: 10px; background: #eef6ff; display: flex; flex-direction: column; gap: 6px; }
            .xbt-score-item strong { font-size: 22px; color: #14532d; }
            .xbt-oral-content, .xbt-oral-question { padding: 14px; margin: 10px 0; border: 1px solid #e2e8f0; border-radius: 9px; background: #f9fbfd; }
            .xbt-oral-question span { display: block; margin-top: 8px; color: #64748b; font-size: 13px; }
            .xbt-video-host { min-height: 80px; padding: 12px; background: #f1f5f9; border-radius: 10px; }
            .xbt-oral-video { display: block; width: 100%; max-width: 900px; max-height: 70vh; margin: auto; background: #000; border-radius: 8px; }
            @media (max-width: 640px) { .xbt-review { padding: 13px; } .xbt-score-summary { flex-wrap: wrap; } }
        `;
        root.appendChild(style);
    }

    function sanitizeOralHtml(value) {
        const parsed = new DOMParser().parseFromString(String(value || ""), "text/html");
        const allowed = new Set(["P", "BR", "DIV", "SPAN", "B", "STRONG", "I", "EM", "U", "SUB", "SUP", "UL", "OL", "LI", "IMG", "TABLE", "TBODY", "TR", "TD", "TH"]);
        const clean = parent => [...parent.children].forEach(el => {
            if (!allowed.has(el.tagName)) { el.replaceWith(...el.childNodes); return; }
            [...el.attributes].forEach(attr => {
                const name = attr.name.toLowerCase();
                if (["alt", "title", "width", "height", "colspan", "rowspan"].includes(name)) return;
                if (name === "style") {
                    const safe = attr.value.split(";").filter(rule => /^(color|background-color|font-size|font-weight|text-align|max-width|width|height)\s*:/i.test(rule) && !/url\s*\(|expression|javascript:/i.test(rule));
                    if (safe.length) el.setAttribute("style", safe.join("; ")); else el.removeAttribute("style");
                    return;
                }
                if (el.tagName === "IMG" && ["src", "data-drive-file-id", "data-drive-role", "data-drive-category", "data-drive-name", "data-drive-mime", "data-drive-kind"].includes(name)) {
                    if (name === "src") { try { const u = new URL(attr.value, location.href); if (u.protocol !== "https:" && u.origin !== location.origin) el.removeAttribute(attr.name); } catch { el.removeAttribute(attr.name); } }
                    return;
                }
                el.removeAttribute(attr.name);
            });
            clean(el);
        });
        clean(parsed.body);
        return parsed.body.innerHTML;
    }

    const formatScore = value => value === null || value === undefined || value === ""
        ? "Chưa chấm"
        : Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 4 });

    const formatDate = value => {
        if (!value) return "Chưa có";
        const date = typeof value === "number"
            ? new Date(value < 1e12 ? value * 1000 : value)
            : new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("vi-VN");
    };

    const showMessage = (message, error = false) => {
        const el = $("#xbtMessage");
        el.textContent = message || "";
        el.className = `xbt-message show ${error ? "error" : "success"}`;
    };
    const clearMessage = () => {
        $("#xbtMessage").textContent = "";
        $("#xbtMessage").className = "xbt-message";
    };

    function releaseVideoUrl() {
        if (activeVideoUrl) {
            URL.revokeObjectURL(activeVideoUrl);
            activeVideoUrl = null;
        }
    }

    async function waitForUser() {
        if (auth.currentUser) return auth.currentUser;
        const { onAuthStateChanged } = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js");
        return new Promise(resolve => {
            let off = null;
            off = onAuthStateChanged(auth, user => {
                off?.();
                resolve(user);
            }, () => {
                off?.();
                resolve(null);
            });
        });
    }

    async function loadCatalog(path, select, placeholder) {
        const snap = await get(ref(db, path));
        const data = snap.exists() ? snap.val() || {} : {};
        const items = Object.entries(data).map(([id, item]) => ({
            id,
            name: typeof item === "string" ? item : (item?.name || item?.ten || item?.title || item?.fullName || id)
        })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
        select.innerHTML = `<option value="">${esc(placeholder)}</option>` + items.map(item =>
            `<option value="${esc(item.id)}">${esc(item.name)}</option>`
        ).join("");
    }

    async function loadStudentAccounts(classId) {
        const snap = await get(query(ref(db, "users/student"),orderByChild("status"),equalTo("active")));
        const accounts = snap.exists() ? snap.val() || {} : {};
        const entries = Object.entries(accounts).filter(([, account]) =>
            account?.role === "student" && account?.status === "active"
        );
        const students = [];
        const batchSize = 25;
        for (let i = 0; i < entries.length; i += batchSize) {
            if (destroyed) return [];
            const batch = await Promise.all(entries.slice(i, i + batchSize).map(async ([studentUid]) => {
                const profileSnap = await get(ref(db, `student/${studentUid}/profile`));
                const profile = profileSnap.exists() ? profileSnap.val() || {} : {};
                if (String(profile.classId || "") !== String(classId)) return null;
                return { uid: studentUid, name: profile.fullName || studentUid };
            }));
            students.push(...batch.filter(Boolean));
        }
        return students;
    }

    function renderRows(rows) {
        const tbody = $("#xbtRows");
        if (!rows.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="xbt-empty-cell">Chưa có bài thi vấn đáp phù hợp với bộ lọc.</td></tr>';
            return;
        }
        tbody.innerHTML = rows.map((item, index) => `
            <tr>
                <td>${index + 1}</td>
                <td>${esc(item.studentName)}</td>
                <td>${esc(item.maDe || "—")}</td>
                <td>${esc(formatDate(item.exam?.ngayThi || item.state?.examSnapshot?.ngayThi))}</td>
                <td>Vấn đáp</td>
                <td>${esc(formatScore(item.state?.grade?.score))}</td>
                <td>${item.hasClip
                    ? `<button type="button" class="xbt-view-button" data-view-oral="${esc(item.studentUid)}">Xem</button>`
                    : '<span class="xbt-no-clip">Chưa có clip</span>'}</td>
            </tr>
        `).join("");
        tbody.querySelectorAll("[data-view-oral]").forEach(button => {
            listen(button, "click", () => openOralReview(button.dataset.viewOral));
        });
    }

    async function loadOralRows() {
        const classId = $("#xbtLop").value;
        const subjectId = $("#xbtMonHoc").value;
        const termId = $("#xbtKyThi").value;
        const sequence = ++loadSequence;
        releaseVideoUrl();
        $("#xbtReview").hidden = true;
        $("#xbtRows").innerHTML = '<tr><td colspan="7" class="xbt-empty-cell">Đang tải danh sách bài thi...</td></tr>';
        clearMessage();

        if (!classId || !subjectId || !termId) {
            $("#xbtRows").innerHTML = '<tr><td colspan="7" class="xbt-empty-cell">Chọn Lớp, Môn thi và Kỳ thi để tải danh sách.</td></tr>';
            return;
        }

        try {
            const students = await loadStudentAccounts(classId);
            if (destroyed || sequence !== loadSequence) return;
            const stateKey = `oral__t_${uid}__m_${subjectId}__k_${termId}`;
            const rows = [];
            const batchSize = 25;
            for (let i = 0; i < students.length; i += batchSize) {
                const batch = await Promise.all(students.slice(i, i + batchSize).map(async student => {
                    try {
                        const snap = await get(ref(db, `studentExam/${student.uid}/${stateKey}`));
                        if (!snap.exists()) return null;
                        const state = snap.val() || {};
                        const exam = state.examSnapshot || {};
                        if (
                            state.teacherUid !== uid ||
                            state.studentUid !== student.uid ||
                            state.monhoc !== subjectId ||
                            state.kythi !== termId ||
                            String(state.classId || "") !== String(classId) ||
                            exam.examForm !== "oral" ||
                            !state.currentExamId
                        ) return null;
                        return {
                            studentUid: student.uid,
                            studentName: state.studentName || student.name,
                            state,
                            exam,
                            maDe: state.currentMaDe || exam.maDe || "",
                            hasClip: state.recordingStatus === "uploaded" &&
                                state.recording?.category === "Fileinterview" &&
                                !!state.recording?.fileId && !!state.roomId
                        };
                    } catch (error) {
                        console.warn("Không đọc được bài vấn đáp của sinh viên", student.uid, error);
                        return null;
                    }
                }));
                rows.push(...batch.filter(Boolean));
                if (destroyed || sequence !== loadSequence) return;
            }
            rows.sort((a, b) => String(a.studentName).localeCompare(String(b.studentName), "vi"));
            renderRows(rows);
            showMessage(`Tìm thấy ${rows.length} bài thi vấn đáp.`);
        } catch (error) {
            console.error("Lỗi tải danh sách vấn đáp:", error);
            $("#xbtRows").innerHTML = `<tr><td colspan="7" class="xbt-empty-cell">${esc(error.message || "Không thể tải danh sách.")}</td></tr>`;
            showMessage(error.message || "Không thể tải danh sách bài thi.", true);
        }
    }

    async function openOralReview(studentUid) {
        const classId = $("#xbtLop").value;
        const subjectId = $("#xbtMonHoc").value;
        const termId = $("#xbtKyThi").value;
        const stateKey = `oral__t_${uid}__m_${subjectId}__k_${termId}`;
        const review = $("#xbtReview");
        const sequence = ++loadSequence;
        releaseVideoUrl();
        review.hidden = false;
        review.innerHTML = '<div class="xbt-empty">Đang tải bài làm và clip ghi hình...</div>';
        clearMessage();
        try {
            const snap = await get(ref(db, `studentExam/${studentUid}/${stateKey}`));
            if (!snap.exists()) throw new Error("Không tìm thấy hồ sơ thi vấn đáp của sinh viên.");
            const state = snap.val() || {};
            const exam = state.examSnapshot || {};
            if (
                destroyed || sequence !== loadSequence ||
                state.teacherUid !== uid || state.studentUid !== studentUid ||
                state.monhoc !== subjectId || state.kythi !== termId ||
                String(state.classId || "") !== String(classId) ||
                exam.examForm !== "oral"
            ) throw new Error("Dữ liệu bài thi không khớp với bộ lọc hiện tại.");

            // Lấy họ tên sinh viên từ hồ sơ cá nhân.
		let profileName = "";

		try {
			const nameSnap = await get(
			ref(db, `student/${studentUid}/profile/fullName`)
			);

			if (nameSnap.exists()) {
			profileName = nameSnap.val();
			}
			} catch (error) {
			console.warn("Không đọc được họ tên sinh viên:", error);
			}

			const studentName = profileName || state.studentName || studentUid;
			const questions = Array.isArray(exam.oralQuestions) ? exam.oralQuestions : [];
            const questionHtml = questions.length ? questions.map((q, i) => `
                <div class="xbt-oral-question"><strong>Câu hỏi ${i + 1}</strong><div>${esc(q.content || "")}</div><span>Điểm tối đa: ${esc(formatScore(q.score))}</span></div>
            `).join("") : '<p>Không có câu hỏi phụ.</p>';

            review.innerHTML = `
                <div class="xbt-review-header">
                    <h3>CHI TIẾT BÀI THI VẤN ĐÁP</h3>
                    <div class="xbt-student-info">
                        <div><strong>Sinh viên:</strong> ${esc(studentName)}</div>
                        <div><strong>Mã sinh viên:</strong> ${esc(studentUid)}</div>
                        <div><strong>Lớp:</strong> ${esc(exam.lop_name || "—")}</div>
                        <div><strong>Môn thi:</strong> ${esc(exam.monhoc_name || "—")}</div>
                        <div><strong>Kỳ thi:</strong> ${esc(exam.kythi_name || "—")}</div>
                        <div><strong>Mã đề:</strong> ${esc(state.currentMaDe || exam.maDe || "—")}</div>
                        <div><strong>Ngày thi:</strong> ${esc(formatDate(exam.ngayThi))}</div>
                        <div><strong>Thời gian hoàn thành:</strong> ${esc(formatDate(state.completedAt))}</div>
                    </div>
                </div>
                <div class="xbt-score-summary"><div class="xbt-score-item"><span>Điểm vấn đáp</span><strong>${esc(formatScore(state.grade?.score))} / ${esc(formatScore(state.grade?.maxScore))}</strong></div></div>
                <section class="xbt-section"><h3>NỘI DUNG ĐỀ VẤN ĐÁP</h3><div class="xbt-oral-content">${sanitizeOralHtml(exam.oralContent) || "Không có nội dung đề."}</div>${questionHtml}</section>
                <section class="xbt-section"><h3>CLIP GHI HÌNH BÀI THI</h3><div id="xbtVideoHost" class="xbt-video-host">Đang xác thực quyền xem clip...</div></section>
            `;

            const recording = state.recording;
            if (
                state.recordingStatus !== "uploaded" ||
                recording?.category !== "Fileinterview" ||
                recording?.ownerRole !== "Student" ||
                recording?.ownerUid !== studentUid ||
                !recording?.fileId || !state.roomId
            ) {
                $("#xbtVideoHost").textContent = "Sinh viên chưa có clip ghi hình đã tải lên thành công.";
                showMessage("Đã tải bài thi; không có clip hợp lệ để phát.", true);
                return;
            }

		const token = await auth.currentUser.getIdToken();
		const params = new URLSearchParams({
    		roomId: state.roomId,
    		studentUid,
    		monhoc: subjectId,
    		kythi: termId
		});

		const url = `${ORAL_WORKER}/teacher-oral-room-recording?${params.toString()}`;
		const response = await fetch(url, {
		method: "GET",
		headers: {
		Authorization: `Bearer ${token}`
		}
		});
            if (!response.ok) {
                const detail = await response.text().catch(() => "");
                throw new Error(detail || `Worker không cho phép tải clip (${response.status}).`);
            }
            const blob = await response.blob();
            if (destroyed || sequence !== loadSequence) return;
            activeVideoUrl = URL.createObjectURL(blob);
            $("#xbtVideoHost").innerHTML = `<video class="xbt-oral-video" controls playsinline preload="metadata"><source src="${activeVideoUrl}" type="${esc(recording.mimeType || blob.type || "video/webm")}">Trình duyệt không hỗ trợ phát video.</video>`;
            showMessage("Đã tải bài làm và clip ghi hình thành công.");
        } catch (error) {
            console.error("Lỗi tải bài thi vấn đáp:", error);
            if (!destroyed && sequence === loadSequence) {
                const host = $("#xbtVideoHost");
                if (host) host.textContent = error.message || "Không thể tải clip ghi hình.";
                showMessage(error.message || "Không thể tải bài thi vấn đáp.", true);
            }
        }
    }

    injectStyles();

    try {
        const user = await waitForUser();
        if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
        await requireRole("teacher", new URL("logingv.html", window.location.href).href);
        uid = user.uid;
        await Promise.all([
            loadCatalog("catalog/lop", $("#xbtLop"), "-- Chọn lớp --"),
            loadCatalog("catalog/monhoc", $("#xbtMonHoc"), "-- Chọn môn thi --"),
            loadCatalog("catalog/kythi", $("#xbtKyThi"), "-- Chọn kỳ thi --")
        ]);
        ["#xbtLop", "#xbtMonHoc", "#xbtKyThi"].forEach(selector =>
            listen($(selector), "change", loadOralRows)
        );
        showMessage("Chọn Lớp, Môn thi và Kỳ thi để xem danh sách bài thi vấn đáp.");
    } catch (error) {
        console.error("Khởi tạo Xem vấn đáp lỗi:", error);
        showMessage(error.message || "Không thể khởi tạo chức năng xem vấn đáp.", true);
    }

    return () => {
        destroyed = true;
        loadSequence++;
        releaseVideoUrl();
        cleanups.forEach(cleanup => {
            try { cleanup(); } catch (error) { console.warn("Cleanup xem vấn đáp:", error); }
        });
    };
}
