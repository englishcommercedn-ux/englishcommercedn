import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { formatDate } from "./student-utils.js";

export async function initDiemMon(container) {
    const root = container.matches?.("[data-diem-mon]")
        ? container
        : container.querySelector("[data-diem-mon]");
    if (!root) return;

    let destroyed = false;
    let records = [];
    let messageTimer = null;
    const cleanups = [];
    const $ = (selector) => root.querySelector(selector);
    const listen = (element, event, handler) => {
        if (!element) return;
        element.addEventListener(event, handler);
        cleanups.push(() => element.removeEventListener(event, handler));
    };
    const esc = (value = "") => String(value).replace(/[&<>"']/g, ch => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
    const read = async (path) => {
        const snapshot = await get(ref(db, path));
        return snapshot.exists() ? snapshot.val() : null;
    };
    const label = (value, fallback = "") => {
        if (typeof value === "string") return value;
        return String(value?.name || value?.ten || value?.title || value?.fullName || fallback);
    };

    const scoreText = (value) => {
        if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
        const number = Number(value);
        return Number.isInteger(number) ? String(number) : number.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    };
    function showMessage(message, error = false) {
        const element = $("#dmMessage");
        element.textContent = message;
        element.className = `dm-message show${error ? " error" : ""}`;
        clearTimeout(messageTimer);
        messageTimer = setTimeout(() => element.classList.remove("show"), 6000);
    }
    function timeValue(value) {
        if (!value) return 0;
        const number = Number(value);
        if (Number.isFinite(number) && number > 0) return number;
        const parsed = Date.parse(String(value));
        return Number.isFinite(parsed) ? parsed : 0;
    }

    
async function loadRecords(uid) {
    const [teachers, publicExams, catalogSubjects, catalogTerms] = await Promise.all([
        read("users/teacher"),
        read("examPublic"),
        read("catalog/monhoc").catch(() => ({})),
        read("catalog/kythi").catch(() => ({}))
    ]);

    const output = [];

    const activeTeachers = Object.entries(teachers || {}).filter(([, account]) =>
        account?.role === "teacher" && account?.status === "active"
    );

    const subjectNames = Object.fromEntries(
        Object.entries(catalogSubjects || {}).map(([id, item]) => [id, label(item, id)])
    );

    const termNames = Object.fromEntries(
        Object.entries(catalogTerms || {}).map(([id, item]) => [id, label(item, id)])
    );

    for (const [teacherUid, teacherAccount] of activeTeachers) {
        if (destroyed) return [];

        // Lấy tên giáo viên giống cách đang dùng trong binhchongv.js
        let teacherName = "";

        try {
            teacherName = String(
                await read(`teacher/${teacherUid}/profile/fullName`) || ""
            );
        } catch (error) {
            console.warn("Không tải được tên giáo viên:", teacherUid, error);
        }

        if (!teacherName) {
            teacherName = String(
                teacherAccount?.fullName ||
                teacherAccount?.hoTen ||
                teacherAccount?.name ||
                "Chưa cập nhật"
            );
        }

        const exams = publicExams?.[teacherUid] || {};

        for (const [examId, exam] of Object.entries(exams)) {
            if (destroyed) return [];

            if (String(exam?.examForm || "").toLowerCase() === "oral") continue;

            try {
                // Chỉ đọc đúng bản nộp của UID đang đăng nhập.
                const submission = await read(
                    `examSubmissions/${teacherUid}/${examId}/${uid}`
                );

                if (!submission || typeof submission !== "object") continue;

                if (
                    submission.studentUid !== uid ||
                    submission.teacherUid !== teacherUid ||
                    submission.examId !== examId
                ) continue;

                if (String(submission.status || "").toLowerCase() !== "submitted") continue;

                if (String(submission.gradingStatus || "").toLowerCase() !== "completed") continue;

                if (
                    submission.tongDiem === null ||
                    submission.tongDiem === undefined ||
                    submission.tongDiem === "" ||
                    !Number.isFinite(Number(submission.tongDiem))
                ) continue;

                const snapshot = {
                    ...(exam || {}),
                    ...(submission.examSnapshot || {})
                };

                const subjectId = String(
                    snapshot.monhoc || exam?.monhoc || submission.monhoc || ""
                );

                const termId = String(
                    snapshot.kythi || exam?.kythi || submission.kythi || ""
                );

                if (!subjectId || !termId) continue;

                const examType = getExamTypeLabel(snapshot);

                output.push({
                    teacherUid,
                    teacherName: String(
                        snapshot.teacherName ||
                        submission.teacherName ||
                        teacherName
                    ),
                    examType,
                    examId,
                    subjectId,
                    subjectName: String(
                        snapshot.monhoc_name ||
                        exam?.monhoc_name ||
                        subjectNames[subjectId] ||
                        subjectId
                    ),
                    termId,
                    termName: String(
                        snapshot.kythi_name ||
                        exam?.kythi_name ||
                        termNames[termId] ||
                        termId
                    ),
                    submittedAt:
                        submission.submittedAt ||
                        submission.completedAt ||
                        submission.gradedAt,
                    submission,
                    exam: snapshot
                });
            } catch (error) {
                if (error?.code !== "PERMISSION_DENIED") {
                    console.warn(
                        "Không tải được bài nộp:",
                        teacherUid,
                        examId,
                        error
                    );
                }
            }
        }
    }

    output.sort((a, b) =>
        timeValue(b.submittedAt) - timeValue(a.submittedAt)
    );

    return output;
}


    function getExamTypeLabel(exam = {}) {
        const form = String(exam.examForm || "").toLowerCase();
        if (form === "essay") return "Tự luận";
        if (form === "oral") return "Vấn đáp";
        return String(exam.examType || "").toLowerCase() === "mixed" ? "Tổng hợp" : "Trắc nghiệm";
    }

    function fillFilters() {
        const subjectSelect = $("#dmSubject");
        const termSelect = $("#dmTerm");
        const oldSubject = subjectSelect.value;
        const oldTerm = termSelect.value;
        const subjects = new Map();
        const terms = new Map();
        records.forEach(item => {
            subjects.set(item.subjectId, item.subjectName);
            terms.set(item.termId, item.termName);
        });
        subjectSelect.innerHTML = `<option value="">Tất cả môn học</option>` + [...subjects.entries()]
            .sort((a, b) => a[1].localeCompare(b[1], "vi"))
            .map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("");
        termSelect.innerHTML = `<option value="">Tất cả kỳ thi</option>` + [...terms.entries()]
            .sort((a, b) => a[1].localeCompare(b[1], "vi"))
            .map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("");
        if (subjects.has(oldSubject)) subjectSelect.value = oldSubject;
        if (terms.has(oldTerm)) termSelect.value = oldTerm;
    }

    function renderList() {
        const subjectId = $("#dmSubject").value;
        const termId = $("#dmTerm").value;
        const filtered = records.filter(item =>
            (!subjectId || item.subjectId === subjectId) &&
            (!termId || item.termId === termId)
        );
        $("#dmCount").textContent = `${filtered.length} bài thi`;
        if (!filtered.length) {
            $("#dmRows").innerHTML = `<tr><td colspan="7" class="dm-empty">Chưa có bài thi đã chấm hoàn tất phù hợp.</td></tr>`;
            return;
        }
        $("#dmRows").innerHTML = filtered.map((item, index) => `
            <tr>
                <td>${index + 1}</td>
                <td class="dm-left">${esc(item.subjectName)}</td>
                <td>${esc(item.teacherName || "—")}</td>
                <td>${esc(item.termName)}</td>
                <td><span class="dm-type">${esc(item.examType || "—")}</span></td>
                <td class="dm-score-cell">${esc(scoreText(item.submission?.tongDiem))}/10</td>
                <td><button type="button" class="dm-action" data-review-index="${records.indexOf(item)}">Xem lại bài thi</button></td>
            </tr>
        `).join("");
    }

    function sanitizeExamHtml(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(`<div>${String(html || "")}</div>`, "text/html");
        const allowed = new Set(["DIV", "P", "BR", "SPAN", "STRONG", "B", "EM", "I", "U", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "IMG", "SUB", "SUP"]);
        const clean = (node) => {
            if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || "");
            if (node.nodeType !== Node.ELEMENT_NODE || !allowed.has(node.tagName)) {
                const fragment = document.createDocumentFragment();
                [...(node.childNodes || [])].forEach(child => fragment.appendChild(clean(child)));
                return fragment;
            }
            const element = document.createElement(node.tagName.toLowerCase());
            if (node.tagName === "IMG") {
                const src = node.getAttribute("src") || "";
                if (/^https:\/\//i.test(src)) element.setAttribute("src", src);
                const alt = node.getAttribute("alt");
                if (alt) element.setAttribute("alt", alt);
                element.setAttribute("loading", "lazy");
            }
            [...node.childNodes].forEach(child => element.appendChild(clean(child)));
            return element;
        };
        const safeRoot = clean(doc.body.firstElementChild);
        const holder = document.createElement("div");
        holder.appendChild(safeRoot);
        return holder.innerHTML;
    }

    function normalizeAnswerMap(value) {
        if (Array.isArray(value)) {
            return Object.fromEntries(value.map((answer, index) => [String(index), answer]).filter(([key, answer]) => Number(key) > 0 && typeof answer === "string"));
        }
        return value && typeof value === "object" ? value : {};
    }

    function renderExamWithAnswers(examHtml, submission, exam) {
        const safeHtml = sanitizeExamHtml(examHtml || "");
        if (!safeHtml.trim()) return `<em>Chưa lưu nội dung đề thi trong bản nộp.</em>`;

        const wrapper = document.createElement("div");
        wrapper.className = "dm-student-exam";
        wrapper.innerHTML = safeHtml;

        const answers = normalizeAnswerMap(submission.answers);
        const answerKey = normalizeAnswerMap(submission.answerKey || exam.answerKey);
        const results = Array.isArray(submission.questionResults) ? submission.questionResults : [];
        const resultMap = new Map(results.map(result => [String(result.questionNo), result]));
        let currentQuestion = null;

        [...wrapper.querySelectorAll("p")].forEach(paragraph => {
            const text = paragraph.textContent || "";
            const questionMatch = text.match(/^\s*Câu\s*(\d+)\s*[:：.]/i);
            if (questionMatch) {
                currentQuestion = questionMatch[1];
                const result = resultMap.get(currentQuestion);
                if (result && typeof result.isCorrect === "boolean") {
                    paragraph.classList.add(result.isCorrect ? "dm-question-correct" : "dm-question-wrong");
                    const marker = document.createElement("span");
                    marker.className = `dm-answer-result ${result.isCorrect ? "correct" : "wrong"}`;
                    marker.textContent = result.isCorrect ? "✓" : "✕";
                    paragraph.appendChild(marker);
                }
                return;
            }

            const optionMatch = text.match(/^\s*([A-D])\s*[.)]\s*/);
            if (!currentQuestion || !optionMatch) return;

            const letter = optionMatch[1].toUpperCase();
            const result = resultMap.get(currentQuestion);
            const selected = String(
                answers[currentQuestion] ?? result?.selectedAnswer ?? ""
            ).trim().toUpperCase();
            const correctAnswer = String(
                result?.correctAnswer ?? answerKey[currentQuestion] ?? ""
            ).trim().toUpperCase();
            const isSelected = selected === letter;
            const isCorrectOption = correctAnswer === letter;
            const selectedIsCorrect = typeof result?.isCorrect === "boolean"
                ? result.isCorrect
                : Boolean(selected && correctAnswer && selected === correctAnswer);

            const label = document.createElement("label");
            label.className = "dm-student-option";
            if (isSelected && selectedIsCorrect) label.classList.add("is-correct");
            else if (isSelected && !selectedIsCorrect) label.classList.add("is-wrong");
            else if (isCorrectOption) label.classList.add("is-correct");

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.disabled = true;
            radio.checked = isSelected;

            const optionText = document.createElement("span");
            optionText.className = "dm-option-text";
            while (paragraph.firstChild) optionText.appendChild(paragraph.firstChild);
            label.append(radio, optionText);

            if (isSelected) {
                const marker = document.createElement("span");
                marker.className = `dm-answer-result ${selectedIsCorrect ? "correct" : "wrong"}`;
                marker.textContent = selectedIsCorrect ? "✓" : "✕";
                label.appendChild(marker);
            } else if (isCorrectOption) {
                const marker = document.createElement("span");
                marker.className = "dm-answer-result correct";
                marker.textContent = "✓";
                label.appendChild(marker);
            }
            paragraph.appendChild(label);
        });

        return wrapper.outerHTML;
    }

    function renderReview(item) {
        const submission = item.submission || {};
        const exam = submission.examSnapshot || item.exam || {};
        const answers = normalizeAnswerMap(submission.answers);
        const essayAnswers = submission.essayAnswers && typeof submission.essayAnswers === "object" ? submission.essayAnswers : {};
        const questionResults = Array.isArray(submission.questionResults) ? submission.questionResults : [];
        const resultMap = new Map(questionResults.map(result => [String(result.questionNo), result]));
        const answerEntries = Object.entries(answers).sort((a, b) => Number(a[0]) - Number(b[0]));
        const essays = Array.isArray(exam.essays) ? exam.essays : [];
        const essayGrades = submission.essayGrades || {};

        const answerHtml = answerEntries.length ? answerEntries.map(([questionNo, answer]) => {
            const result = resultMap.get(String(questionNo));
            const status = result?.isCorrect === true ? "✓ Đúng" : result?.isCorrect === false ? "✕ Sai" : "Đã trả lời";
            const correct = result?.correctAnswer ? ` · Đáp án đúng: ${esc(result.correctAnswer)}` : "";
            return `<div class="dm-answer-item"><strong>Câu ${esc(questionNo)}:</strong> ${esc(answer)} <span>— ${status}${correct}</span></div>`;
        }).join("") : `<div class="dm-note">Không tìm thấy danh sách đáp án trắc nghiệm trong bản nộp.</div>`;

        const essayHtml = essays.length ? essays.map((essay, index) => {
            const id = typeof essay === "string" ? `legacy_essay_${index + 1}` : (essay.id || `essay_${index + 1}`);
            const content = typeof essay === "string" ? essay : (essay.content || "");
            const grade = essayGrades[id] || {};
            const answer = essayAnswers[id] ?? "";
            return `<div class="dm-answer-item">
                <strong>Câu tự luận ${index + 1}</strong>
                <div class="dm-exam-content">${sanitizeExamHtml(content)}</div>
                <p><strong>Bài làm:</strong><br>${answer ? esc(answer).replace(/\n/g, "<br>") : "Chưa có câu trả lời."}</p>
                <p><strong>Điểm:</strong> ${Object.prototype.hasOwnProperty.call(essayGrades, id) ? `${scoreText(grade.score)} / ${scoreText(essay.score)}` : "Chưa có dữ liệu chấm"}</p>
                <p><strong>Nhận xét:</strong> ${esc(grade.comment || "—")}</p>
            </div>`;
        }).join("") : `<div class="dm-note">Đề thi không có câu tự luận.</div>`;

        $("#dmReviewTitle").textContent = exam.tenDe || exam.title || exam.name || "BÀI THI ĐÃ LÀM";
        $("#dmReviewContent").innerHTML = `
            <div class="dm-review-meta">
                <div><strong>Môn:</strong> ${esc(item.subjectName)}</div>
                <div><strong>Kỳ thi:</strong> ${esc(item.termName)}</div>
                <div><strong>Mã đề:</strong> ${esc(submission.maDe || "—")}</div>
                <div><strong>Thời gian nộp:</strong> ${esc(formatDate(submission.submittedAt))}</div>
                <div><strong>Giáo viên:</strong> ${esc(item.teacherName || exam.teacherName || "—")}</div>
                <div><strong>Lớp:</strong> ${esc(exam.lop_name || submission.className || "—")}</div>
            </div>
            <div class="dm-score-strip">
                <div class="dm-score">Điểm trắc nghiệm: ${scoreText(submission.diemTN)}</div>
                <div class="dm-score">Điểm tự luận: ${scoreText(submission.diemTL)}</div>
                <div class="dm-score">Tổng điểm: ${scoreText(submission.tongDiem)}</div>
            </div>
            <section class="dm-review-section"><h4>NỘI DUNG ĐỀ THI</h4>
                <div class="dm-exam-content">${renderExamWithAnswers(exam.noidung || exam.content || "", submission, exam)}</div>
            </section>
            <section class="dm-review-section"><h4>ĐÁP ÁN TRẮC NGHIỆM CỦA SINH VIÊN</h4><div class="dm-answer-list">${answerHtml}</div></section>
            <section class="dm-review-section"><h4>BÀI LÀM TỰ LUẬN VÀ KẾT QUẢ CHẤM</h4><div class="dm-answer-list">${essayHtml}</div></section>
        `;
        $("#dmReview").hidden = false;
        $("#dmReview").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    async function reload() {
        const button = $("#dmRefresh");
        button.disabled = true;
        button.textContent = "Đang tải...";
        $("#dmRows").innerHTML = `<tr><td colspan="7" class="dm-empty">Đang tải dữ liệu...</td></tr>`;
        try {
            const user = auth.currentUser;
            if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
            records = await loadRecords(user.uid);
            if (destroyed) return;
            fillFilters();
            renderList();
            if (!records.length) showMessage("Chưa tìm thấy bài thi nào đã được chấm hoàn tất.");
        } catch (error) {
            console.error("Lỗi tải điểm chi tiết môn:", error);
            showMessage(error.message || "Không thể tải danh sách bài thi.", true);
            $("#dmCount").textContent = "Không tải được dữ liệu";
            $("#dmRows").innerHTML = `<tr><td colspan="7" class="dm-empty">Không thể tải dữ liệu. Vui lòng thử lại.</td></tr>`;
        } finally {
            button.disabled = false;
            button.textContent = "↻ Làm mới";
        }
    }

    listen($("#dmSubject"), "change", renderList);
    listen($("#dmTerm"), "change", renderList);
    listen($("#dmRefresh"), "click", reload);
    listen($("#dmRows"), "click", (event) => {
        const button = event.target.closest("[data-review-index]");
        if (!button) return;
        const item = records[Number(button.dataset.reviewIndex)];
        if (!item || item.submission?.studentUid !== auth.currentUser?.uid) {
            showMessage("Không thể xác minh bài thi của tài khoản hiện tại.", true);
            return;
        }
        renderReview(item);
    });
    listen($("#dmCloseReview"), "click", () => { $("#dmReview").hidden = true; });

    await reload();
    return () => {
        destroyed = true;
        clearTimeout(messageTimer);
        cleanups.forEach(cleanup => cleanup());
    };
}
