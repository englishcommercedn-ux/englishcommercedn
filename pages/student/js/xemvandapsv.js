
import { auth as studentAuth, db } from "../../../scripts/firebaseConfig.js";
import {
    ref,
    get
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { formatDate } from "./student-utils.js";

// Worker phát lại bản ghi vấn đáp.
const STUDENT_ORAL_RECORDING_API =
    "https://englishcommercedn-media-api.englishcommercedn.workers.dev/student-oral-room-recording";


export async function initXemVanDapSV(container) {
    const root = container.matches?.("[data-xem-van-dap-sv]")
        ? container
        : container.querySelector("[data-xem-van-dap-sv]");

    if (!root) return;

    let destroyed = false;
    let records = [];
    let messageTimer = null;
    let currentObjectUrl = null;
    let recordingAbortController = null;

    const cleanups = [];

    const $ = (selector) => root.querySelector(selector);

    const listen = (element, event, handler) => {
        if (!element) return;

        element.addEventListener(event, handler);

        cleanups.push(() => {
            element.removeEventListener(event, handler);
        });
    };

    const esc = (value = "") =>
        String(value).replace(/[&<>"']/g, ch => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[ch]));

    const read = async (path) => {
        const snapshot = await get(ref(db, path));
        return snapshot.exists() ? snapshot.val() : null;
    };

    const label = (value, fallback = "") => {
        if (typeof value === "string") return value;

        return String(
            value?.name ||
            value?.ten ||
            value?.title ||
            value?.fullName ||
            fallback
        );
    };


    const scoreText = (value) => {
        if (
            value === null ||
            value === undefined ||
            value === "" ||
            !Number.isFinite(Number(value))
        ) {
            return "—";
        }

        const number = Number(value);

        return Number.isInteger(number)
            ? String(number)
            : number.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    };

    const timeValue = (value) => {
        if (!value) return 0;

        const number = Number(value);

        if (Number.isFinite(number) && number > 0) {
            return number;
        }

        const parsed = Date.parse(String(value));

        return Number.isFinite(parsed) ? parsed : 0;
    };

    function showMessage(message, error = false) {
        const element = $("#vdMessage");

        element.textContent = message;
        element.className = `vd-message show${error ? " error" : ""}`;

        clearTimeout(messageTimer);

        messageTimer = setTimeout(() => {
            if (!destroyed) {
                element.classList.remove("show");
            }
        }, 6000);
    }

    function releasePlayer() {
        const player = $("#vdPlayer");

        if (player) {
            player.pause();
            player.removeAttribute("src");
            player.load();
        }

        if (currentObjectUrl) {
            URL.revokeObjectURL(currentObjectUrl);
            currentObjectUrl = null;
        }

        if (recordingAbortController) {
            recordingAbortController.abort();
            recordingAbortController = null;
        }
    }

    function getOralStateTime(state) {
        return (
            state.gradedAt ||
            state.completedAt ||
            state.updatedAt ||
            state.grade?.gradedAt ||
            ""
        );
    }

    // --------------------------------------------------
    // ĐỌC DANH SÁCH BÀI THI VẤN ĐÁP CỦA SINH VIÊN
    // --------------------------------------------------

    async function loadRecords(uid) {
        const [
            studentPeriods,
            catalogSubjects,
            catalogTerms
        ] = await Promise.all([
            read(`studentExam/${uid}`),
            read("catalog/monhoc").catch(() => ({})),
            read("catalog/kythi").catch(() => ({}))
        ]);

        if (destroyed) return [];

        const subjectNames = Object.fromEntries(
            Object.entries(catalogSubjects || {}).map(([id, item]) => [
                id,
                label(item, id)
            ])
        );

        const termNames = Object.fromEntries(
            Object.entries(catalogTerms || {}).map(([id, item]) => [
                id,
                label(item, id)
            ])
        );

        const teacherNameCache = new Map();

        async function getTeacherName(teacherUid) {
            if (teacherNameCache.has(teacherUid)) {
                return teacherNameCache.get(teacherUid);
            }

            let teacherName = "";

            try {
                teacherName = String(
                    await read(`teacher/${teacherUid}/profile/fullName`) || ""
                );
            } catch (error) {
                console.warn(
                    "Không tải được tên giáo viên:",
                    teacherUid,
                    error
                );
            }

            teacherNameCache.set(
                teacherUid,
                teacherName || "Chưa cập nhật"
            );

            return teacherNameCache.get(teacherUid);
        }

        const output = [];

        for (const [stateKey, state] of Object.entries(studentPeriods || {})) {
            if (destroyed) return [];

            if (!state || typeof state !== "object") continue;

            // Chỉ lấy bài thi vấn đáp.
            if (
                String(state.examSnapshot?.examForm || "").toLowerCase() !== "oral"
            ) {
                continue;
            }

            // Chỉ lấy bài thi đã hoàn thành hoặc đã được chấm.
            if (!["completed", "graded"].includes(state.status)) {
                continue;
            }

            // Bản ghi phải được Worker xác nhận upload thành công.
            if (
                state.recordingStatus !== "uploaded" ||
                !state.recording?.fileId ||
                !state.recording?.uploadId
            ) {
                continue;
            }

            // Đối chiếu UID và thông tin sở hữu.
            if (
                state.studentUid !== uid ||
                !state.teacherUid ||
                !state.monhoc ||
                !state.kythi ||
                state.recording.ownerUid !== uid ||
                state.recording.ownerRole !== "Student" ||
                state.recording.category !== "Fileinterview"
            ) {
                continue;
            }

            const exam = state.examSnapshot || {};

            const subjectId = String(
                state.monhoc ||
                exam.monhoc ||
                ""
            );

            const termId = String(
                state.kythi ||
                exam.kythi ||
                ""
            );

            if (!subjectId || !termId || !state.roomId) {
                continue;
            }

            const teacherName = await getTeacherName(state.teacherUid);

            if (destroyed) return [];

            const grade = state.grade || {};

            output.push({
                stateKey,

                studentUid: uid,
                teacherUid: state.teacherUid,
                roomId: state.roomId,

                subjectId,
                subjectName: String(
                    exam.monhoc_name ||
                    subjectNames[subjectId] ||
                    subjectId
                ),

                termId,
                termName: String(
                    exam.kythi_name ||
                    termNames[termId] ||
                    termId
                ),

                teacherName,

                examType: "Vấn đáp",

                status: state.status,

                score: grade.score,
                maxScore: grade.maxScore,

                completedAt: state.completedAt || "",
                gradedAt: state.gradedAt || grade.gradedAt || "",

                exam,
                state
            });
        }

        output.sort((a, b) =>
            timeValue(b.gradedAt || b.completedAt) -
            timeValue(a.gradedAt || a.completedAt)
        );

        return output;
    }


    // --------------------------------------------------
    // BỘ LỌC MÔN HỌC VÀ KỲ THI
    // --------------------------------------------------

    function fillFilters() {
        const subjectSelect = $("#vdSubject");
        const termSelect = $("#vdTerm");

        const oldSubject = subjectSelect.value;
        const oldTerm = termSelect.value;

        const subjects = new Map();
        const terms = new Map();

        records.forEach(item => {
            subjects.set(item.subjectId, item.subjectName);
            terms.set(item.termId, item.termName);
        });

        subjectSelect.innerHTML =
            `<option value="">Tất cả môn học</option>` +
            [...subjects.entries()]
                .sort((a, b) => a[1].localeCompare(b[1], "vi"))
                .map(([id, name]) =>
                    `<option value="${esc(id)}">${esc(name)}</option>`
                )
                .join("");

        termSelect.innerHTML =
            `<option value="">Tất cả kỳ thi</option>` +
            [...terms.entries()]
                .sort((a, b) => a[1].localeCompare(b[1], "vi"))
                .map(([id, name]) =>
                    `<option value="${esc(id)}">${esc(name)}</option>`
                )
                .join("");

        if (subjects.has(oldSubject)) {
            subjectSelect.value = oldSubject;
        }

        if (terms.has(oldTerm)) {
            termSelect.value = oldTerm;
        }
    }


    // --------------------------------------------------
    // HIỂN THỊ DANH SÁCH
    // --------------------------------------------------

    function renderList() {
        const subjectId = $("#vdSubject").value;
        const termId = $("#vdTerm").value;

        const filtered = records.filter(item =>
            (!subjectId || item.subjectId === subjectId) &&
            (!termId || item.termId === termId)
        );

        $("#vdCount").textContent = `${filtered.length} bài thi`;

        if (!filtered.length) {
            $("#vdRows").innerHTML = `
                <tr>
                    <td colspan="7" class="vd-empty">
                        Chưa có bài thi vấn đáp phù hợp.
                    </td>
                </tr>
            `;
            return;
        }

        $("#vdRows").innerHTML = filtered.map((item, index) => {
            const recordIndex = records.indexOf(item);

            const hasGrade =
                item.score !== null &&
                item.score !== undefined &&
                item.score !== "" &&
                Number.isFinite(Number(item.score));

            const score = hasGrade
                ? `${scoreText(item.score)} / ${scoreText(item.maxScore)}`
                : "Chưa chấm";

            return `
                <tr>
                    <td>${index + 1}</td>

                    <td class="vd-left">
                        ${esc(item.subjectName)}
                    </td>

                    <td>
                        ${esc(item.teacherName)}
                    </td>

                    <td>
                        ${esc(item.termName)}
                    </td>

                    <td>
                        <span class="vd-type">Vấn đáp</span>
                    </td>

                    <td class="vd-score-cell">
                        ${esc(score)}
                    </td>

                    <td>
                        <button
                            type="button"
                            class="vd-action"
                            data-review-index="${recordIndex}">
                            Xem lại bài thi
                        </button>
                    </td>
                </tr>
            `;
        }).join("");
    }


    // --------------------------------------------------
    // HIỂN THỊ THÔNG TIN BÀI THI VÀ TRÌNH PHÁT
    // --------------------------------------------------

    function renderReview(item) {
        releasePlayer();

        const hasGrade =
            item.score !== null &&
            item.score !== undefined &&
            item.score !== "" &&
            Number.isFinite(Number(item.score));

        const gradeText = hasGrade
            ? `${scoreText(item.score)} / ${scoreText(item.maxScore)}`
            : "Chưa có kết quả chấm";

        const exam = item.exam || {};

        $("#vdReviewTitle").textContent =
            exam.tenDe ||
            exam.title ||
            "BÀI THI VẤN ĐÁP";

        $("#vdReviewContent").innerHTML = `
            <div class="vd-review-meta">
                <div>
                    <strong>Môn:</strong>
                    ${esc(item.subjectName)}
                </div>

                <div>
                    <strong>Kỳ thi:</strong>
                    ${esc(item.termName)}
                </div>

                <div>
                    <strong>Giáo viên:</strong>
                    ${esc(item.teacherName)}
                </div>

                <div>
                    <strong>Hình thức:</strong>
                    Vấn đáp
                </div>

                <div>
                    <strong>Ngày hoàn thành:</strong>
                    ${esc(formatDate(item.completedAt))}
                </div>

                <div>
                    <strong>Ngày chấm:</strong>
                    ${esc(formatDate(item.gradedAt))}
                </div>

                <div>
                    <strong>Trạng thái:</strong>
                    <span class="vd-status ${item.status === "graded" ? "graded" : ""}">
                        ${item.status === "graded" ? "Đã chấm điểm" : "Đã hoàn thành"}
                    </span>
                </div>
            </div>

            <div class="vd-score-strip">
                <div class="vd-score">
                    Điểm vấn đáp: ${esc(gradeText)}
                </div>
            </div>

            <section class="vd-section">
                <h4>NỘI DUNG VẤN ĐÁP</h4>

                <div class="vd-exam-content">
                    ${exam.oralContent || "Không có nội dung vấn đáp được lưu."}
                </div>
            </section>

            <section class="vd-section">
                <h4>CÁC CÂU HỎI VẤN ĐÁP</h4>

                <div class="vd-exam-content">
                    ${
                        Array.isArray(exam.oralQuestions) &&
                        exam.oralQuestions.length
                            ? exam.oralQuestions.map((question, index) => `
                                <div style="margin-bottom:14px">
                                    <strong>Câu ${index + 1}:</strong>
                                    <div>${question.content || ""}</div>
                                    <div class="vd-note">
                                        Điểm tối đa: ${esc(scoreText(question.score))}
                                    </div>
                                </div>
                            `).join("")
                            : "Không có danh sách câu hỏi được lưu."
                    }
                </div>
            </section>

            <section class="vd-section">
                <h4>BẢN GHI BUỔI THI</h4>

                <div class="vd-player-wrap" id="vdPlayerWrap">
                    <div class="vd-loading" id="vdPlayerMessage">
                        Nhấn nút bên dưới để tải và phát bản ghi.
                    </div>

                    <video
                        id="vdPlayer"
                        class="vd-player"
                        controls
                        playsinline
                        preload="metadata"
                        hidden>
                    </video>
                </div>

                <button
                    type="button"
                    class="vd-action"
                    id="vdPlayRecording"
                    style="margin-top:12px">
                    ▶ Xem bản ghi
                </button>
               
            </section>
        `;

        $("#vdReview").hidden = false;

        $("#vdReview").scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

        const playButton = $("#vdPlayRecording");

        listen(playButton, "click", () => {
            loadAndPlayRecording(item, playButton);
        });
    }


    // --------------------------------------------------
    // GỌI WORKER VÀ TẢI BẢN GHI
    // --------------------------------------------------

    async function loadAndPlayRecording(item, button) {
        if (destroyed) return;

        releasePlayer();

        const playerMessage = $("#vdPlayerMessage");
        const player = $("#vdPlayer");

        button.disabled = true;
        button.textContent = "Đang tải bản ghi...";

        player.hidden = true;

        if (playerMessage) {
            playerMessage.hidden = false;
            playerMessage.textContent = "Đang xác thực và tải bản ghi...";
        }

        try {
            const user = studentAuth.currentUser;

            if (!user || user.uid !== item.studentUid) {
                throw new Error(
                    "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại."
                );
            }

            const token = await user.getIdToken();

            if (destroyed) return;

            const params = new URLSearchParams({
                teacherUid: item.teacherUid,
                roomId: item.roomId,
                monhoc: item.subjectId,
                kythi: item.termId
            });

            recordingAbortController = new AbortController();

            const response = await fetch(
                `${STUDENT_ORAL_RECORDING_API}?${params.toString()}`,
                {
                    method: "GET",
                    headers: {
                        Authorization: `Bearer ${token}`
                    },
                    cache: "no-store",
                    signal: recordingAbortController.signal
                }
            );

            if (!response.ok) {
                const errorText = await response.text();

                let errorMessage = errorText;

                try {
                    const errorData = JSON.parse(errorText);
                    errorMessage = errorData.message || errorData.error || errorText;
                } catch {
                    // Giữ nguyên nội dung phản hồi nếu không phải JSON.
                }

                throw new Error(
                    errorMessage || `Không tải được bản ghi (${response.status}).`
                );
            }

            const blob = await response.blob();

            if (destroyed) return;

            if (!blob.size) {
                throw new Error("Bản ghi không có dữ liệu.");
            }

            currentObjectUrl = URL.createObjectURL(blob);

            const contentType =
                response.headers.get("Content-Type") ||
                blob.type ||
                "video/webm";

            player.src = currentObjectUrl;

            // File ghi hình vấn đáp thông thường là video.
            // Nếu Worker trả về file audio thì dùng trình phát audio.
            if (contentType.startsWith("audio/")) {
                player.setAttribute("data-media-type", "audio");
                player.style.height = "auto";
            } else {
                player.setAttribute("data-media-type", "video");
                player.style.height = "";
            }

            player.hidden = false;

            if (playerMessage) {
                playerMessage.hidden = true;
            }

            player.load();

            button.textContent = "↻ Tải lại bản ghi";

            const playPromise = player.play();

            if (playPromise && typeof playPromise.catch === "function") {
                await playPromise.catch(() => {
                    // Trình duyệt có thể chặn autoplay.
                    // Người dùng có thể bấm nút Play trên trình phát.
                });
            }

        } catch (error) {
            if (error.name === "AbortError") return;

            console.error("Lỗi tải bản ghi vấn đáp:", error);

            if (playerMessage) {
                playerMessage.hidden = false;
                playerMessage.textContent =
                    error.message || "Không thể tải bản ghi.";
            }

            showMessage(
                error.message || "Không thể tải bản ghi vấn đáp.",
                true
            );

            button.textContent = "▶ Thử phát lại";

        } finally {
            if (!destroyed) {
                button.disabled = false;
            }

            recordingAbortController = null;
        }
    }


    // --------------------------------------------------
    // TẢI LẠI DANH SÁCH
    // --------------------------------------------------

    async function reload() {
        const button = $("#vdRefresh");

        button.disabled = true;
        button.textContent = "Đang tải...";

        $("#vdRows").innerHTML = `
            <tr>
                <td colspan="7" class="vd-empty">
                    Đang tải dữ liệu...
                </td>
            </tr>
        `;

        try {
            const user = studentAuth.currentUser;

            if (!user) {
                throw new Error(
                    "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
                );
            }

            records = await loadRecords(user.uid);

            if (destroyed) return;

            fillFilters();
            renderList();

            $("#vdReview").hidden = true;
            releasePlayer();

            if (!records.length) {
                showMessage(
                    "Chưa tìm thấy bài thi vấn đáp nào đã hoàn thành và có bản ghi."
                );
            }

        } catch (error) {
            console.error("Lỗi tải danh sách vấn đáp:", error);

            showMessage(
                error.message || "Không thể tải danh sách bài thi.",
                true
            );

            $("#vdCount").textContent = "Không tải được dữ liệu";

            $("#vdRows").innerHTML = `
                <tr>
                    <td colspan="7" class="vd-empty">
                        Không thể tải dữ liệu. Vui lòng thử lại.
                    </td>
                </tr>
            `;

        } finally {
            if (!destroyed) {
                button.disabled = false;
                button.textContent = "↻ Làm mới";
            }
        }
    }


    // --------------------------------------------------
    // GẮN SỰ KIỆN
    // --------------------------------------------------

    listen($("#vdSubject"), "change", renderList);
    listen($("#vdTerm"), "change", renderList);
    listen($("#vdRefresh"), "click", reload);

    listen($("#vdRows"), "click", (event) => {
        const button = event.target.closest("[data-review-index]");

        if (!button) return;

        const item = records[Number(button.dataset.reviewIndex)];

        if (
            !item ||
            item.studentUid !== studentAuth.currentUser?.uid
        ) {
            showMessage(
                "Không thể xác minh bài thi của tài khoản hiện tại.",
                true
            );
            return;
        }

        renderReview(item);
    });

    listen($("#vdCloseReview"), "click", () => {
        releasePlayer();
        $("#vdReview").hidden = true;
    });


    // Tải danh sách lần đầu.
    await reload();


    // --------------------------------------------------
    // CLEANUP KHI CHUYỂN TAB
    // --------------------------------------------------

    return () => {
        destroyed = true;

        clearTimeout(messageTimer);

        releasePlayer();

        cleanups.forEach(cleanup => cleanup());
    };
}
