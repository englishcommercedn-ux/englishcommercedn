import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { getGoogleDriveFileBlob } from "../../../scripts/googleDriveService.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

export async function initChamKiemTra(container) {
    const root = container.matches?.("[data-teacher-chamkiemtra]")
        ? container
        : container.querySelector("[data-teacher-chamkiemtra]");

    if (!root) return;

    let uid = null;
    let destroyed = false;
    let exams = {};
    let publicExams = {};
    let examKeys = {};
    let submissions = [];
    let activeSubmission = null;
    let activeExam = null;
    let teacherProfile = {};
    let toastTimer = null;

    const cleanups = [];
    const gradingMediaObjectUrls = new Map();
    let gradingRenderToken = 0;

    const $ = (selector) => root.querySelector(selector);

    function listen(element, event, callback) {
        if (!element) return;

        element.addEventListener(event, callback);

        cleanups.push(() => {
            element.removeEventListener(event, callback);
        });
    }

    function esc(value = "") {
        return String(value).replace(/[&<>"']/g, (char) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[char]));
    }

    function toNumber(value) {
        const result = Number(value);
        return Number.isFinite(result) ? result : 0;
    }

    function roundScore(value) {
        return Math.round((toNumber(value) + Number.EPSILON) * 100) / 100;
    }

    function getEssayConfigError(exam) {
    const essays = Array.isArray(exam?.essays)
        ? exam.essays
        : [];

    if (!essays.length) {
        if (
            exam?.examType === "mixed" &&
            Number(exam?.diemTL ?? 0) !== 0
        ) {
            return "Đề hỗn hợp chưa có câu tự luận nhưng vẫn có tổng điểm tự luận.";
        }

        return "";
    }

    const scores = essays.map(essay =>
        Number(essay?.score)
    );

    if (
        scores.some(score =>
            !Number.isFinite(score) || score <= 0
        )
    ) {
        return "Có câu tự luận chưa được cấu hình điểm tối đa lớn hơn 0.";
    }

    const total = scores.reduce(
        (sum, score) => sum + score,
        0
    );

    const declaredTotal = Number(exam?.diemTL);

    if (
        !Number.isFinite(declaredTotal) ||
        declaredTotal <= 0 ||
        Math.abs(declaredTotal - total) > 0.0001
    ) {
        return "Tổng điểm tự luận không khớp với tổng điểm từng câu.";
    }

    return "";
}

    function isGraded(item) {
    const exam = item?.examSnapshot || item?.exam || {};

    if (getEssayConfigError(exam)) {
        return false;
    }

    const essays = normalizeEssays(exam);

    const marked =
        item?.gradingStatus === "completed" ||
        item?.gradingStatus === "graded" ||
        item?.status === "graded";

    if (!marked) return false;

    // Đề không có câu tự luận: giữ cách xác định trạng thái hiện tại.
    if (!essays.length) return true;

    const grades = item?.essayGrades || {};

    // Chỉ xác nhận đã chấm khi có điểm hợp lệ cho tất cả câu.
    return essays.every(essay => {
        const grade = grades[essay.id];

        if (!grade || grade.score === undefined || grade.score === null) {
            return false;
        }

        const score = Number(grade.score);
        const maxScore = Number(essay.maxScore);

        return (
            Number.isFinite(score) &&
            Number.isFinite(maxScore) &&
            maxScore > 0 &&
            score >= 0 &&
            score <= maxScore
        );
    });
}

    function showMessage(message, isError = false) {
        const element = $("#cgMessage");

        element.textContent = message;
        element.className = `cg-message show ${isError ? "error" : "success"}`;

        clearTimeout(toastTimer);

        toastTimer = setTimeout(() => {
            element.classList.remove("show");
        }, 4000);
    }

    function waitForUser() {
        return new Promise((resolve) => {
            if (auth.currentUser) {
                resolve(auth.currentUser);
                return;
            }

            import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js")
                .then(({ onAuthStateChanged }) => {
                    let unsubscribe = onAuthStateChanged(
                        auth,
                        (user) => {
                            unsubscribe?.();
                            resolve(user);
                        },
                        () => resolve(null)
                    );
                })
                .catch(() => resolve(null));
        });
    }

    // =========================================
    // GỌI WORKER
    // =========================================

    async function workerPost(endpoint, body) {
        const user = auth.currentUser;

        if (!user) {
            throw new Error(
                "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
            );
        }

        const token = await user.getIdToken();

        const response = await fetch(
            `${WORKER_API}/${endpoint}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify(body)
            }
        );

        const result = await response.json().catch(() => ({}));

        if (!response.ok || !result.success) {
            throw new Error(
                result.message ||
                `Không thể xử lý yêu cầu (${response.status}).`
            );
        }

        return result;
    }

    // =========================================
    // DANH MỤC KỲ THI - LỚP - MÔN HỌC
    // =========================================

    async function loadCatalog(path, select, placeholder) {
        const snapshot = await get(ref(db, path));
        const data = snapshot.exists() ? snapshot.val() : {};

        const options = Object.entries(data || {})
            .map(([id, item]) => ({
                id,
                name: typeof item === "string"
                    ? item
                    : (
                        item?.name ||
                        item?.ten ||
                        item?.title ||
                        id
                    )
            }))
            .sort((a, b) =>
                a.name.localeCompare(b.name, "vi")
            );

        select.innerHTML =
            `<option value="">${esc(placeholder)}</option>` +
            options.map((item) => `
                <option value="${esc(item.id)}">
                    ${esc(item.name)}
                </option>
            `).join("");

        return Object.fromEntries(
            options.map((item) => [item.id, item.name])
        );
    }

    async function loadCatalogs() {
        await Promise.all([
            loadCatalog(
                "catalog/kythi",
                $("#cgTerm"),
                "-- Chọn kỳ kiểm tra --"
            ).then(async (names) => {
                if (Object.keys(names).length) return;

                try {
                    await loadCatalog(
                        "config/danh_muc/kythi",
                        $("#cgTerm"),
                        "-- Chọn kỳ kiểm tra --"
                    );
                } catch (error) {
                    console.warn("Không tải được danh mục kỳ thi:", error);
                }
            }),

            loadCatalog(
                "catalog/lop",
                $("#cgClass"),
                "-- Chọn lớp --"
            ),

            loadCatalog(
                "catalog/monhoc",
                $("#cgSubject"),
                "-- Chọn môn học --"
            )
        ]);
    }

    // =========================================
    // TẢI ĐỀ THI VÀ HỒ SƠ GIÁO VIÊN
    // =========================================

    async function loadTeacherData() {
        const [examSnapshot, profileSnapshot, publicSnapshot, keysSnapshot] =
            await Promise.all([
                get(ref(db, `teacher/${uid}/kiemtra`)),
                get(ref(db, `teacher/${uid}/profile`)),
                get(ref(db, `examPublic/${uid}`)),
                get(ref(db, `examKeys/${uid}`))
            ]);

        exams = examSnapshot.exists() ? examSnapshot.val() || {} : {};
        teacherProfile = profileSnapshot.exists() ? profileSnapshot.val() || {} : {};
        publicExams = publicSnapshot.exists() ? publicSnapshot.val() || {} : {};
        examKeys = keysSnapshot.exists() ? keysSnapshot.val() || {} : {};

        // Bổ sung examForm và metadata từ bản đề đã công khai.
        Object.entries(exams).forEach(([examId, exam]) => {
            exams[examId] = {
                ...(publicExams[examId] || {}),
                ...exam,
                examForm: exam.examForm || publicExams[examId]?.examForm || "regular"
            };
        });
    }

    // =========================================
    // LỌC ĐỀ THI
    // =========================================

    function getExamCategory(exam = {}) {
        if (exam.examForm === "essay") return "essay";
        if (exam.examForm === "oral") return "oral";
        if (exam.examType === "mixed") return "mixed";
        return "multiple_choice";
    }

    function examMatchesFilter(exam) {
        const term = $("#cgTerm").value;
        const classId = $("#cgClass").value;
        const subject = $("#cgSubject").value;
        const form = $("#cgForm").value;

        return (
            (!term || String(exam.kythi || "") === term) &&
            (!classId || String(exam.lop || "") === classId) &&
            (!subject || String(exam.monhoc || "") === subject) &&
            (!form || getExamCategory(exam) === form)
        );
    }

    // =========================================
    // TẢI DANH SÁCH BÀI SINH VIÊN ĐÃ NỘP
    // =========================================

    async function loadSubmissions() {
        const selectedExams = Object.entries(exams)
            // Vấn đáp được tách sang màn hình riêng ở bước tiếp theo.
            .filter(([, exam]) => getExamCategory(exam) !== "oral")
            .filter(([, exam]) => examMatchesFilter(exam));

        $("#cgSubmissionRows").innerHTML = `
            <tr><td colspan="9" class="cg-loading">Đang tải bài làm của sinh viên...</td></tr>
        `;

        if (!selectedExams.length) {
            submissions = [];
            renderSubmissions();
            return;
        }

        const results = await Promise.allSettled(
            selectedExams.map(async ([examId, exam]) => {
                const result = await workerPost(
                    "teacher-exam-submissions",
                    { examId }
                );

                return (result.submissions || []).map((submission) => ({
                    ...submission,
                    examId,
                    exam,
                    answerKey: examKeys[examId]?.answerKey || [],
                    _submissionKey: `${examId}_${submission.studentUid}`
                }));
            })
        );

        const errors = results.filter(result => result.status === "rejected");
        submissions = results.flatMap(result =>
            result.status === "fulfilled" ? result.value : []
        );

        submissions.sort((a, b) =>
            toNumber(b.submittedAt) - toNumber(a.submittedAt)
        );

        renderSubmissions();

        if (errors.length && !submissions.length) throw errors[0].reason;
        if (errors.length) {
            showMessage(`Có ${errors.length} đề thi không tải được danh sách bài nộp.`, true);
        }
    }

    // =========================================
    // THỐNG KÊ ĐIỂM
    // =========================================

    function renderStatistics() {
        const total = submissions.length;
        const graded = submissions.filter(isGraded).length;

        $("#cgTotal").textContent = total;
        $("#cgGraded").textContent = graded;
        $("#cgRemaining").textContent = total - graded;

        const buckets = Array.from(
            { length: 11 },
            (_, score) => ({
                score,
                count: 0
            })
        );

        submissions.forEach((item) => {
            const totalScore = roundScore(
                item.tongDiem ??
                (
                    toNumber(item.diemTN) +
                    toNumber(item.diemTL)
                )
            );

            const bucket = Math.max(
                0,
                Math.min(10, Math.round(totalScore))
            );

            buckets[bucket].count++;
        });

        $("#cgScoreChart").innerHTML = total
            ? buckets.map(({ score, count }) => {
                const percent = count / total * 100;

                return `
                    <div class="cg-chart-row">
                        <span class="cg-chart-label">${score}</span>

                        <div class="cg-chart-track">
                            <div
                                class="cg-chart-bar"
                                style="width:${percent.toFixed(1)}%">
                            </div>
                        </div>

                        <span class="cg-chart-count">${count}</span>
                        <span class="cg-chart-percent">
                            ${percent.toFixed(1)}%
                        </span>
                    </div>
                `;
            }).join("")
            : `
                <div class="cg-empty">
                    Chưa có dữ liệu thống kê.
                </div>
            `;
    }

    // =========================================
    // HIỂN THỊ DANH SÁCH BÀI NỘP
    // =========================================

    function getExamTypeLabel(exam) {
        const category = getExamCategory(exam);
        return category === "essay" ? "Tự luận" :
            category === "mixed" ? "Tổng hợp" : "Trắc nghiệm";
    }

    function renderSubmissions() {
        renderStatistics();
        $("#cgListCaption").textContent =
            `${submissions.length} bài đã nộp trong phạm vi bộ lọc hiện tại.`;

        if (!submissions.length) {
            $("#cgSubmissionRows").innerHTML = `
                <tr><td colspan="9" class="cg-empty">Chưa có bài kiểm tra nào được nộp.</td></tr>
            `;
            return;
        }

        $("#cgSubmissionRows").innerHTML = submissions.map((item, index) => {
            const done = isGraded(item);
            const tn = toNumber(item.diemTN);
            const tl = toNumber(item.diemTL);
            const total = toNumber(item.tongDiem ?? (tn + tl));
            return `
                <tr>
                    <td>${index + 1}</td>
                    <td><strong>${esc(item.studentName || "Chưa có tên")}</strong></td>
                    <td>${esc(item.maDe || item.exam?.maDe || "")}</td>
                    <td>${esc(getExamTypeLabel(item.exam))}</td>
                    <td>${tn.toFixed(2)}</td>
                    <td>${tl.toFixed(2)}</td>
                    <td><strong>${total.toFixed(2)}</strong></td>
                    <td><span class="cg-status ${done ? "done" : "pending"}">${done ? "✓ Đã chấm" : "● Chưa chấm"}</span></td>
                    <td>
                        <button type="button" class="cg-btn cg-btn-primary" data-grade="${esc(item._submissionKey)}">
                            ${done ? "Xem bài" : "Chấm bài"}
                        </button>
                    </td>
                </tr>
            `;
        }).join("");

        $("#cgSubmissionRows").querySelectorAll("[data-grade]").forEach(button => {
            listen(button, "click", () => openGrading(button.dataset.grade));
        });
    }

    // =========================================
    // CÂU TỰ LUẬN
    // =========================================

    function normalizeEssays(exam) {
        return (exam?.essays || []).map((essay, index) => {
            if (typeof essay === "string") {
                return {
                    id: `essay_${index + 1}`,
                    content: essay,
                    maxScore: null
                };
            }

            return {
                id: essay.id || `essay_${index + 1}`,
                content: essay.content || essay.question || "",
                maxScore: (
                    essay.score ??
                    essay.maxScore ??
                    essay.diem ??
                    null
                )
            };
        });
    }

    function getEssayAnswer(answers, essay, index) {
        if (!answers) return "";

        const value =
            answers[essay.id] ??
            answers[String(index)] ??
            answers[`essay_${index + 1}`] ??
            "";

        if (typeof value === "string") return value;

        return (
            value?.content ||
            value?.answer ||
            value?.text ||
            ""
        );
    }

    // Thu hồi media của lần mở bài chấm trước để tránh giữ Blob URL.
    function releaseGradingMediaUrls() {
        gradingMediaObjectUrls.forEach((url) => URL.revokeObjectURL(url));
        gradingMediaObjectUrls.clear();
    }

    function isAllowedIframeURL(value) {
        if (!value) return false;

        try {
            const url = new URL(value);
            if (url.protocol !== "https:") return false;

            const host = url.hostname.toLowerCase();
            const youtubeHost = [
                "www.youtube.com",
                "youtube.com",
                "www.youtube-nocookie.com",
                "youtube-nocookie.com"
            ].includes(host);
            const driveHost = [
                "drive.google.com",
                "docs.google.com"
            ].includes(host);

            return (
                (youtubeHost && url.pathname.startsWith("/embed/")) ||
                (driveHost && /\/(file\/d\/[^/]+\/preview|uc)$/i.test(url.pathname))
            );
        } catch {
            return false;
        }
    }

    // Làm sạch HTML nhưng giữ metadata cần thiết để tải media Google Drive.
    function cleanHTML(html) {
        const documentHTML = new DOMParser().parseFromString(
            String(html || ""),
            "text/html"
        );

        const allowed = new Set([
            "P", "BR", "DIV", "SPAN",
            "B", "STRONG", "I", "EM",
            "U", "S", "UL", "OL", "LI",
            "H1", "H2", "H3", "H4",
            "BLOCKQUOTE",
            "TABLE", "THEAD", "TBODY",
            "TR", "TH", "TD",
            "IMG", "A", "SUB", "SUP",
            "AUDIO", "VIDEO", "IFRAME"
        ]);

        documentHTML.querySelectorAll(
            "script,style,object,embed,form,meta,link"
        ).forEach((element) => element.remove());

        [...documentHTML.body.querySelectorAll("*")]
            .forEach((element) => {
                if (!allowed.has(element.tagName)) {
                    element.replaceWith(...element.childNodes);
                    return;
                }

                const mediaTag = ["IMG", "AUDIO", "VIDEO", "IFRAME"]
                    .includes(element.tagName);

                [...element.attributes].forEach((attribute) => {
                    const name = attribute.name.toLowerCase();
                    const value = attribute.value;

                    const safeURL =
                        ["src", "href"].includes(name) &&
                        /^https:\/\//i.test(value) &&
                        (element.tagName !== "IFRAME" ||
                            (name === "src" && isAllowedIframeURL(value)));

                    const safeDriveMetadata =
                        mediaTag &&
                        [
                            "data-drive-file-id",
                            "data-drive-role",
                            "data-drive-category",
                            "data-drive-name",
                            "data-drive-mime",
                            "data-drive-kind"
                        ].includes(name) &&
                        value.length <= 500;

                    const safeOther = [
                        "alt", "title", "colspan", "rowspan",
                        "width", "height", "controls", "playsinline",
                        "preload", "allow", "allowfullscreen",
                        "frameborder", "class"
                    ].includes(name);

                    if (!safeURL && !safeDriveMetadata && !safeOther) {
                        element.removeAttribute(attribute.name);
                    }
                });

                if (element.tagName === "A") {
                    element.setAttribute("target", "_blank");
                    element.setAttribute("rel", "noopener noreferrer");
                }

                if (element.tagName === "AUDIO" || element.tagName === "VIDEO") {
                    element.setAttribute("controls", "");
                    element.setAttribute("preload", "metadata");
                }

                // Giới hạn media trực quan ở 40% chiều ngang vùng nội dung chấm.
                // Áp dụng cho cả URL trực tiếp và media được tải từ Google Drive.
                if (element.tagName === "IMG" || element.tagName === "VIDEO") {
                    element.style.setProperty("width", "40%");
                    element.style.setProperty("max-width", "40%");
                    element.style.setProperty("height", "auto");
                    element.style.setProperty("display", "block");
                }

                if (element.tagName === "IFRAME") {
                    const src = element.getAttribute("src") || "";
                    const isDrivePDF = Boolean(element.dataset.driveFileId);
                    const isYouTube = (() => {
                        try {
                            const url = new URL(src);
                            return [
                                "www.youtube.com",
                                "youtube.com",
                                "www.youtube-nocookie.com",
                                "youtube-nocookie.com"
                            ].includes(url.hostname.toLowerCase()) &&
                                url.pathname.startsWith("/embed/");
                        } catch {
                            return false;
                        }
                    })();

                    if (!src && !isDrivePDF) {
                        element.remove();
                        return;
                    }

                    element.setAttribute("loading", "lazy");
                    element.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");

                    // Chỉ thu nhỏ YouTube; iframe PDF giữ nguyên kích thước xem tài liệu.
                    if (isYouTube) {
                        element.style.setProperty("width", "40%");
                        element.style.setProperty("max-width", "40%");
                        element.style.setProperty("aspect-ratio", "16 / 9");
                        element.style.setProperty("height", "auto");
                        element.style.setProperty("display", "block");
                    }
                }
            });

        return documentHTML.body.innerHTML;
    }

    async function loadGradingMedia(container, renderToken) {
        if (!container) return;

        const mediaElements = [
            ...container.querySelectorAll(
                "img[data-drive-file-id],audio[data-drive-file-id]," +
                "video[data-drive-file-id],iframe[data-drive-file-id]"
            )
        ];

        await Promise.all(mediaElements.map(async (media) => {
            const fileId = media.dataset.driveFileId;
            const role = media.dataset.driveRole;
            const category = media.dataset.driveCategory;
            const tagName = media.tagName.toLowerCase();
            const kind = media.dataset.driveKind ||
                (tagName === "img" ? "image" :
                    tagName === "audio" ? "audio" :
                        tagName === "video" ? "video" : "pdf");

            if (!fileId || role !== "Teacher" || !category) {
                console.warn("Thiếu metadata media Google Drive:", media);
                return;
            }

            const cacheKey = `${role}/${category}/${fileId}`;

            try {
                let objectUrl = gradingMediaObjectUrls.get(cacheKey);

                if (!objectUrl) {
                    const blob = await getGoogleDriveFileBlob({
                        role,
                        category,
                        fileId,
                        disposition: "inline"
                    });

                    if (!blob || !blob.size) {
                        throw new Error("Tệp Google Drive rỗng.");
                    }

                    const mime = String(
                        blob.type || media.dataset.driveMime || ""
                    ).toLowerCase();

                    const expectedPrefix = {
                        image: "image/",
                        audio: "audio/",
                        video: "video/"
                    }[kind];

                    if (expectedPrefix && mime && !mime.startsWith(expectedPrefix)) {
                        throw new Error("Định dạng tệp không khớp với media trong đề.");
                    }

                    if (
                        (kind === "pdf" || tagName === "iframe") &&
                        mime &&
                        mime !== "application/pdf" &&
                        !mime.includes("octet-stream")
                    ) {
                        throw new Error("Tệp nhúng không phải PDF.");
                    }

                    objectUrl = URL.createObjectURL(blob);
                    gradingMediaObjectUrls.set(cacheKey, objectUrl);
                }

                if (
                    destroyed ||
                    renderToken !== gradingRenderToken ||
                    !media.isConnected
                ) {
                    return;
                }

                media.setAttribute("src", objectUrl);

                if (tagName === "audio" || tagName === "video") {
                    media.setAttribute("controls", "");
                    media.load();
                } else if (tagName === "iframe") {
                    media.setAttribute("title", media.dataset.driveName || "Tài liệu PDF");
                    media.setAttribute("width", media.getAttribute("width") || "100%");
                    media.setAttribute("height", media.getAttribute("height") || "600");
                }
            } catch (error) {
                console.error("Không tải được media Google Drive:", fileId, error);

                if (media.isConnected) {
                    const message = document.createElement("span");
                    message.className = "cg-media-error";
                    message.textContent = `Không tải được tệp ${media.dataset.driveName || ""} từ Google Drive.`;
                    media.insertAdjacentElement("afterend", message);
                }
            }
        }));
    }

    function parseExamQuestions(html) {
        const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
        const blocks = [...doc.body.children].map(el => el.outerHTML);
        const questions = [];
        let current = null;

        blocks.forEach(block => {
            const text = new DOMParser().parseFromString(block, "text/html").body.textContent || "";
            const match = text.match(/^\s*Câu\s*(\d+)\s*[:：.]/i);
            if (match) {
                if (current) questions.push(current);
                current = { number: Number(match[1]), html: block };
            } else if (current) {
                current.html += block;
            }
        });
        if (current) questions.push(current);
        return questions;
    }

    function renderExamAsStudentView(item, exam) {
        const target = $("#cgExamContent");
        const html = cleanHTML(exam.noidung || "");
        if (!html.trim()) {
            target.innerHTML = `<em>Đề thi không có nội dung trắc nghiệm.</em>`;
            return;
        }

        const wrapper = document.createElement("div");
        wrapper.className = "cg-student-exam";
        wrapper.innerHTML = html;

        const answers = Array.isArray(item.answers) ? item.answers : [];
        const answerKey = Array.isArray(item.answerKey) ? item.answerKey : [];
        const results = Array.isArray(item.questionResults) ? item.questionResults : [];
        const resultMap = new Map(results.map(row => [String(row.questionNo), row]));
        let currentQuestion = null;

        [...wrapper.querySelectorAll("p")].forEach(paragraph => {
            const text = paragraph.textContent || "";
            const questionMatch = text.match(/^\s*Câu\s*(\d+)\s*[:：.]/i);
            if (questionMatch) {
                currentQuestion = questionMatch[1];
                const result = resultMap.get(currentQuestion);
                if (result) {
                    const correct = result.isCorrect === true;
                    paragraph.classList.add(correct ? "cg-question-correct" : "cg-question-wrong");
                    const marker = document.createElement("span");
                    marker.className = `cg-answer-result ${correct ? "correct" : "wrong"}`;
                    marker.textContent = correct ? "✓" : "✕";
                    marker.title = correct ? "Trả lời đúng" : "Trả lời sai";
                    paragraph.appendChild(marker);
                }
                return;
            }

            const optionMatch = text.match(/^\s*([A-D])\s*[.)]\s*/);
            if (!currentQuestion || !optionMatch) return;

            const letter = optionMatch[1].toUpperCase();
            const selected = String(answers[currentQuestion] ?? resultMap.get(currentQuestion)?.selectedAnswer ?? "").trim().toUpperCase();
            const correctAnswer = String(answerKey[currentQuestion] ?? "").trim().toUpperCase();
            const result = resultMap.get(currentQuestion);
            const isSelected = selected === letter;
            const isCorrectOption = correctAnswer === letter;
            const selectedIsCorrect = result
                ? result.isCorrect === true
                : Boolean(selected && correctAnswer && selected === correctAnswer);

            const label = document.createElement("label");
            label.className = "cg-student-option";
            if (isSelected) label.classList.add("is-selected");
            if (isSelected) label.classList.add(selectedIsCorrect ? "is-correct" : "is-wrong");
            else if (isCorrectOption && selected) label.classList.add("is-answer-key");

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.disabled = true;
            radio.checked = isSelected;

            const original = document.createElement("span");
            while (paragraph.firstChild) original.appendChild(paragraph.firstChild);
            label.append(radio, original);

            if (isSelected) {
                const marker = document.createElement("span");
                marker.className = `cg-answer-result ${selectedIsCorrect ? "correct" : "wrong"}`;
                marker.textContent = selectedIsCorrect ? "✓" : "✕";
                label.appendChild(marker);
            } else if (isCorrectOption && selected) {
                const marker = document.createElement("span");
                marker.className = "cg-answer-result correct";
                marker.textContent = "✓";
                label.appendChild(marker);
            }

            paragraph.appendChild(label);
        });

        target.innerHTML = "";
        target.appendChild(wrapper);
        $("#cgMcqList").innerHTML = "";
    }

    // =========================================
    // MỞ MÀN HÌNH CHẤM BÀI
    // =========================================

    function openGrading(submissionKey) {
        gradingRenderToken += 1;
        releaseGradingMediaUrls();
        const renderToken = gradingRenderToken;
        const item = submissions.find(submission => submission._submissionKey === submissionKey);
        if (!item) return;

        // Bản snapshot đi cùng bài nộp là nguồn đề thi ưu tiên.
        const exam = {
            ...(item.exam || {}),
            ...(item.examSnapshot || {})
        };
        const essays = normalizeEssays(exam);
        const readOnly = isGraded(item);

        activeSubmission = item;
        activeExam = exam;

        $("#cgStudentTitle").textContent = `${readOnly ? "Xem bài" : "Chấm bài"}: ${item.studentName || "Sinh viên"}`;
        $("#cgStudentMeta").textContent = [
            `Mã đề ${item.maDe || exam.maDe || "—"}`,
            exam.lop_name || item.className || "",
            exam.monhoc_name || "",
            exam.kythi_name || "",
            getExamTypeLabel(exam)
        ].filter(Boolean).join(" · ");

        $("#cgDetailTN").textContent = toNumber(item.diemTN).toFixed(2);
        $("#cgDetailTL").textContent = toNumber(item.diemTL).toFixed(2);
        $("#cgDetailTotal").textContent = toNumber(
            item.tongDiem ?? (toNumber(item.diemTN) + toNumber(item.diemTL))
        ).toFixed(2);

        renderExamAsStudentView(item, exam);

        const essayAnswers = item.essayAnswers || {};
        const previousGrades = item.essayGrades || {};
        if (!essays.length) {
            $("#cgEssayList").innerHTML = `<div class="cg-empty">Đề thi này không có câu tự luận.</div>`;
        } else {
            $("#cgEssayList").innerHTML = essays.map((essay, index) => {
                const previous = previousGrades[essay.id] || {};
                const answer = getEssayAnswer(essayAnswers, essay, index);
                const maxScore = essay.maxScore !== null ? toNumber(essay.maxScore) : null;
                return `
                    <article class="cg-essay-card" data-essay-id="${esc(essay.id)}">
                        <div class="cg-essay-title">
                            <span>Câu tự luận ${index + 1}</span>
                            <span>${maxScore !== null ? `Điểm tối đa: ${maxScore}` : "Chấm theo tổng điểm tự luận của đề"}</span>
                        </div>
                        <div class="cg-question-content">${cleanHTML(essay.content)}</div>
                        <div class="cg-answer-label">Bài làm của sinh viên</div>
                        <div class="cg-answer-content">${answer ? cleanHTML(answer) : "<em>Không có nội dung trả lời.</em>"}</div>
                        <div class="cg-grade-grid">
                            <label class="cg-grade-field">Điểm câu này
                                <input class="cg-score-input" data-score type="number" min="0" ${maxScore !== null ? `max="${maxScore}"` : ""} step="0.25" value="${previous.score ?? ""}" placeholder="Nhập điểm" ${readOnly ? "disabled" : ""}>
                            </label>
                            <label class="cg-grade-field">Nhận xét
                                <textarea class="cg-comment" data-comment rows="2" placeholder="Nhận xét cho câu trả lời..." ${readOnly ? "disabled" : ""}>${esc(previous.comment || "")}</textarea>
                            </label>
                        </div>
                    </article>
                `;
            }).join("");
        }

        const signature = teacherProfile.signature?.secureUrl || teacherProfile.signature?.url || "";
        $("#cgTeacherSignature").innerHTML = signature
            ? `<span>Chữ ký giáo viên:</span><img src="${esc(signature)}" alt="Chữ ký giáo viên">`
            : `<span>Giáo viên chấm bài: ${esc(teacherProfile.fullName || teacherProfile.hoTen || "")}</span>`;

        // Chỉ bật lưu điểm khi bài chưa chấm và có phần tự luận cần giáo viên chấm.
        $("#cgSaveGrade").hidden = readOnly || !essays.length;
        $("#cgListPanel").hidden = true;
        $("#cgGradingPanel").hidden = false;
        $("#cgGradingPanel").scrollIntoView({ behavior: "smooth", block: "start" });

        // Tải media cho nội dung đề và từng câu tự luận/bài trả lời.
        void loadGradingMedia($("#cgExamContent"), renderToken);
        void loadGradingMedia($("#cgEssayList"), renderToken);
    }

    // =========================================
    // LƯU ĐIỂM CHẤM
    // =========================================

    async function saveGrade() {
        if (!activeSubmission || !activeExam) return;
	const configError = getEssayConfigError(activeExam);

if (configError) {
    throw new Error(
        `Không thể lưu điểm vì cấu hình đề thi không hợp lệ: ${configError}`
    );
}
        const essays = normalizeEssays(activeExam);
        const grades = {};

        let essayTotal = 0;

        for (const essay of essays) {
            const card = $("#cgEssayList").querySelector(
                `[data-essay-id="${CSS.escape(essay.id)}"]`
            );

            if (!card) continue;

            const scoreInput = card.querySelector("[data-score]");
            const commentInput = card.querySelector("[data-comment]");

            if (!scoreInput || scoreInput.value === "") {
                throw new Error(
                    "Vui lòng nhập điểm cho tất cả câu tự luận."
                );
            }

            const score = Number(scoreInput.value);

            if (!Number.isFinite(score) || score < 0) {
                throw new Error(
                    `Điểm câu tự luận ${essay.id} không hợp lệ.`
                );
            }

            if (
                essay.maxScore !== null &&
                score > toNumber(essay.maxScore)
            ) {
                throw new Error(
                    `Điểm câu tự luận ${essay.id} vượt quá điểm tối đa.`
                );
            }

            essayTotal += score;

            grades[essay.id] = {
                score,
                comment: commentInput?.value || ""
            };
        }

        const maxEssayTotal = toNumber(activeExam.diemTL);

        if (essayTotal > maxEssayTotal) {
            throw new Error(
                `Tổng điểm tự luận (${roundScore(essayTotal)}) không được vượt quá ${maxEssayTotal} điểm.`
            );
        }

        const button = $("#cgSaveGrade");

        button.disabled = true;
        button.textContent = "Đang lưu...";

        try {
            const teacherSignature =
                teacherProfile.signature?.secureUrl ||
                teacherProfile.signature?.url ||
                teacherProfile.signature ||
                null;

            const result = await workerPost(
                "teacher-exam-grade",
                {
                    examId: activeSubmission.examId,
                    studentUid: activeSubmission.studentUid,
                    grades,
                    teacherSignature
                }
            );

            // Worker trả kết quả trực tiếp ở cấp ngoài cùng.
	const saved = result;
	const tn = toNumber(
    	saved.diemTN ?? activeSubmission.diemTN
	);

	const tl = toNumber(
    	saved.diemTL ?? essayTotal
	);

	const total = saved.tongDiem == null
    	? null
    	: toNumber(saved.tongDiem);

	const updatedSubmission = {
    	...activeSubmission,
    	essayGrades: {
        	...(activeSubmission.essayGrades || {}),
        	...grades
    	},
    	diemTN: tn,
    	diemTL: tl,
    	tongDiem: total,
    	gradingStatus: saved.gradingStatus,
    	gradedBy: saved.gradedBy,
    	gradedByName: saved.gradedByName,
    	gradedAt: saved.gradedAt
	};

            submissions = submissions.map((item) =>
                item._submissionKey === activeSubmission._submissionKey
                    ? {
                        ...item,
                        ...updatedSubmission
                    }
                    : item
            );

            activeSubmission = updatedSubmission;

            $("#cgDetailTN").textContent = tn.toFixed(2);
            $("#cgDetailTL").textContent = tl.toFixed(2);
            $("#cgDetailTotal").textContent = total.toFixed(2);

            renderSubmissions();

            $("#cgGradingPanel").hidden = true;
            $("#cgListPanel").hidden = false;

            $("#cgListPanel").scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

            showMessage(
                "Đã lưu điểm và nhận xét. Bài thi đã chuyển sang trạng thái Đã chấm."
            );

        } finally {
            button.disabled = false;
            button.textContent = "Lưu điểm chấm";
        }
    }

    // =========================================
    // TẢI LẠI DỮ LIỆU
    // =========================================

    async function refreshData() {
        if (destroyed) return;

        try {
            await loadTeacherData();
            await loadSubmissions();
        } catch (error) {
            console.error("Tải lại danh sách bài nộp lỗi:", error);

            showMessage(
                error.message || "Không thể tải danh sách bài nộp.",
                true
            );
        }
    }

    // =========================================
    // KHỞI TẠO TAB
    // =========================================

    try {
        const user = await waitForUser();

        if (!user) {
            throw new Error(
                "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
            );
        }

        await requireRole(
            "teacher",
            new URL("logingv.html", window.location.href).href
        );

        uid = user.uid;

        await Promise.all([
            loadCatalogs(),
            loadTeacherData()
        ]);

        await loadSubmissions();

    } catch (error) {
        console.error("Khởi tạo tab Chấm bài kiểm tra lỗi:", error);

        showMessage(
            error.message || "Không thể khởi tạo tab chấm bài.",
            true
        );

        $("#cgSubmissionRows").innerHTML = `
            <tr>
                <td colspan="9" class="cg-empty">
                    Không thể tải dữ liệu. Vui lòng thử làm mới.
                </td>
            </tr>
        `;
    }

    // =========================================
    // SỰ KIỆN
    // =========================================

    listen($("#cgReload"), "click", refreshData);

    ["#cgClass", "#cgSubject", "#cgTerm", "#cgForm"].forEach((selector) => {
    listen($(selector), "change", async () => {
        // Mỗi lần thay đổi bộ lọc, tải lại theo các điều kiện đang chọn.
        try {
            await loadSubmissions();
        } catch (error) {
            console.error("Lọc bài kiểm tra lỗi:", error);

            showMessage(
                error.message || "Không thể lọc bài nộp.",
                true
            );
        }
    });
});

    listen($("#cgBack"), "click", () => {
        gradingRenderToken += 1;
        releaseGradingMediaUrls();
        $("#cgGradingPanel").hidden = true;
        $("#cgListPanel").hidden = false;
    });

    listen($("#cgSaveGrade"), "click", async () => {
        try {
            await saveGrade();
        } catch (error) {
            console.error("Lưu điểm chấm lỗi:", error);

            showMessage(
                error.message || "Không thể lưu điểm chấm.",
                true
            );
        }
    });

    // =========================================
    // CLEANUP KHI RỜI TAB
    // =========================================

    return () => {
        destroyed = true;
        gradingRenderToken += 1;
        releaseGradingMediaUrls();

        clearTimeout(toastTimer);

        cleanups.forEach((cleanup) => cleanup());
    };
}