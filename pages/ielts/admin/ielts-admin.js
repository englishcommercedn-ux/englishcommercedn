import {
  listIeltsTests, createIeltsFullTest, getIeltsTest, updateIeltsTest,
  setIeltsTestOpen, deleteIeltsFullTest, saveIeltsSkill, updateIeltsReviewStatus, IELTS_REVIEW_STATUSES
} from "../js/ielts-data.js";
import { auth } from "../../../scripts/firebaseConfig.js";

const SKILLS = [
  { id: "listening", label: "Listening", desc: "4 Parts · 40 questions · khoảng 30 phút" },
  { id: "reading", label: "Reading", desc: "3 Sections · 40 questions · 60 phút" },
  { id: "writing", label: "Writing", desc: "2 Tasks · 60 phút" },
  { id: "speaking", label: "Speaking", desc: "3 Parts · khoảng 11–14 phút" }
];
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const typeLabel = type => type === "academic" ? "Academic" : "General Training";

const IELTS_AI_WORKER_URL = "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";
const IELTS_MAX_FILE_BYTES = 20 * 1024 * 1024;
function loadExternalScript(src, test) {
  if (test()) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const existing=[...document.scripts].find(x=>x.src===src);
    const script=existing||document.createElement("script");
    script.onload=()=>test()?resolve():reject(new Error("Thư viện đọc tài liệu không khởi tạo được."));
    script.onerror=()=>reject(new Error("Không tải được thư viện đọc tài liệu. Kiểm tra kết nối mạng."));
    if(!existing){script.src=src;script.async=true;document.head.appendChild(script);}
  });
}
async function readIeltsSourceFile(file) {
  if(!file) throw new Error("Anh vui lòng chọn file Word hoặc PDF.");
  if(file.size>IELTS_MAX_FILE_BYTES) throw new Error("File vượt quá 20 MB.");
  const name=file.name.toLowerCase();
  if(name.endsWith(".docx")){
    await loadExternalScript("https://cdn.jsdelivr.net/npm/mammoth@1.9.1/mammoth.browser.min.js",()=>Boolean(globalThis.mammoth));
    const result=await globalThis.mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
    const text=String(result.value||"").trim();
    if(!text) throw new Error("Không trích xuất được văn bản từ Word. Nếu tài liệu chỉ chứa ảnh scan, cần OCR.");
    return text;
  }
  if(name.endsWith(".pdf")){
    await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",()=>Boolean(globalThis.pdfjsLib));
    globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf=await globalThis.pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
    const pages=[];
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo); const content=await page.getTextContent();
      const lines=content.items.map(item=>item.str||"").filter(Boolean);
      pages.push(`\n[PAGE ${pageNo}]\n${lines.join(" ")}`);
    }
    const text=pages.join("\n").trim();
    if(!text) throw new Error("PDF không có lớp văn bản. Đây có thể là PDF scan; hiện bước OCR ảnh scan chưa được bật trong bản này.");
    return text;
  }
  throw new Error("Chỉ hỗ trợ Word .docx và PDF. File .doc cũ vui lòng lưu lại thành .docx.");
}


function defaultUnits(skill, testType) {
  if (skill === "listening") return ["Part 1 – Conversation in an everyday social context", "Part 2 – Monologue in an everyday social context", "Part 3 – Conversation in an educational or training context", "Part 4 – Monologue on an academic subject"];
  if (skill === "reading") return ["Section 1", "Section 2", "Section 3"].map((x, i) => testType === "general_training" ? `${x} – ${["Everyday texts", "Work-related texts", "One longer text"][i]}` : `${x} – Academic passage ${i + 1}`);
  if (skill === "writing") return testType === "academic"
    ? ["Task 1 – Describe visual information", "Task 2 – Essay"]
    : ["Task 1 – Letter", "Task 2 – Essay"];
  return ["Part 1 – Introduction and Interview", "Part 2 – Individual Long Turn", "Part 3 – Two-way Discussion"];
}
function makeDefaultContent(skill, testType) {
  const titles = defaultUnits(skill, testType);
  return {
    durationMinutes: skill === "listening" ? 30 : skill === "reading" || skill === "writing" ? 60 : 14,
    totalQuestions: skill === "listening" || skill === "reading" ? 40 : "",
    units: titles.map(title => ({ title, instructions: "", stimulus: "", mediaUrl: "", questionType: "", questionRange: "", minWords: null, questions: "", answerKey: "", examinerPrompts: "", assessmentCriteria: "" }))
  };
}

export function initIeltsAdmin(root) {
  if (!root) return () => {};
  let disposed = false;
  let tests = [];
  let currentTest = null;
  let currentSkill = null;
  root.innerHTML = `
    <section class="ielts-admin">
      <header class="ielts-admin__header">
        <div><p class="ielts-admin__eyebrow">IELTS MANAGEMENT</p><h2>Ngân hàng đề IELTS Full Test</h2><p>Mỗi đề gồm đủ Listening, Reading, Writing và Speaking theo cấu trúc Cambridge.</p></div>
        <button type="button" class="ielts-btn ielts-btn--primary" data-action="new">＋ Tạo đề mới</button>
      </header>
      <div class="ielts-admin__notice" role="status">Đề mới được tạo ở trạng thái đang đóng. Chỉ mở đề khi chuẩn bị tổ chức thi.</div>
      <div class="ielts-admin__toolbar"><input type="search" data-search placeholder="Tìm theo tên đề..." aria-label="Tìm đề IELTS"><button type="button" class="ielts-btn" data-action="toggle-all">Khóa / Mở tất cả đề</button></div>
      <div data-list class="ielts-admin__list"><div class="ielts-loading">Đang tải ngân hàng đề...</div></div>
      <div data-editor-host></div>
    </section>`;
  const listNode = root.querySelector("[data-list]");
  const host = root.querySelector("[data-editor-host]");
  const search = root.querySelector("[data-search]");

  function renderList() {
    const term = search.value.trim().toLocaleLowerCase("vi");
    const rows = tests.filter(t => !term || String(t.title || "").toLocaleLowerCase("vi").includes(term));
    if (!rows.length) {
      listNode.innerHTML = `<div class="ielts-empty"><strong>Chưa có đề IELTS nào</strong><span>Nhấn “Tạo đề mới” để bắt đầu xây dựng một Full Test.</span></div>`;
      return;
    }
    listNode.innerHTML = `<div class="ielts-table-wrap"><table class="ielts-table"><thead><tr><th>Đề thi</th><th>Loại đề</th><th>Band</th><th>Trạng thái đánh giá</th><th>Trạng thái thi</th><th>Lịch sử</th><th>Thao tác</th></tr></thead><tbody>${rows.map(t => `
      <tr data-test-id="${esc(t.id)}">
        <td><strong>${esc(t.title)}</strong><small class="ielts-row-id">${esc(t.id)}</small><small class="ielts-row-id">Full Test · đủ 4 kỹ năng</small></td>
        <td>${typeLabel(t.testType)}</td><td>${esc(t.targetBand || "—")}</td>
        <td><select class="ielts-review-select" data-action="review-status" aria-label="Trạng thái đánh giá đề">${Object.entries(IELTS_REVIEW_STATUSES).map(([value,label])=>`<option value="${value}" ${(t.reviewStatus || "pending_review") === value ? "selected" : ""}>${label}</option>`).join("")}</select></td>
        <td><button type="button" class="ielts-state ${t.isOpen ? "is-open" : "is-closed"}" data-action="toggle" ${t.hasBeenUsed || (t.reviewStatus || "pending_review") !== "approved" ? "disabled title='Chỉ đề đã phê duyệt mới được mở'" : ""}>${t.isOpen ? "Đang mở" : "Đang đóng"}</button></td>
        <td><span class="ielts-used ${t.hasBeenUsed ? "is-used" : ""}">${t.hasBeenUsed ? "Đã thi" : "Chưa thi"}</span></td>
        <td><div class="ielts-row-actions"><button type="button" class="ielts-btn" data-action="edit">Sửa</button><button type="button" class="ielts-btn ielts-btn--danger" data-action="delete">Xóa</button></div></td>
      </tr>`).join("")}</tbody></table></div>`;
  }
  async function load() {
    listNode.innerHTML = `<div class="ielts-loading">Đang tải ngân hàng đề...</div>`;
    try { tests = await listIeltsTests(); if (!disposed) renderList(); }
    catch (e) { console.error("IELTS list error", e); listNode.innerHTML = `<div class="ielts-error">${esc(e.message || "Không tải được dữ liệu IELTS.")}<br><small>Kiểm tra đăng nhập Admin và Firestore Rules.</small></div>`; }
  }
  function closeModal() { host.innerHTML = ""; currentTest = null; currentSkill = null; }

  async function openTestForm(test = null) {
    const editing = Boolean(test);
    let fullTest = test;
    let contents = {};
    if (editing && !test.skills) {
      try { fullTest = await getIeltsTest(test.id); }
      catch (err) { alert(err.message || "Không tải được nội dung đề."); return; }
    }
    for (const item of SKILLS) {
      const defaults = makeDefaultContent(item.id, fullTest?.testType || "academic");
      const saved = fullTest?.skills?.[item.id]?.content || {};
      contents[item.id] = {
        ...defaults, ...saved,
        units: defaults.units.map((unit, i) => ({ ...unit, ...(saved.units?.[i] || {}) }))
      };
    }

    host.innerHTML = `<section class="ielts-full-editor" aria-label="Biên tập IELTS Full Test">
      <form class="ielts-full-editor__form" data-test-form>
        <header class="ielts-full-editor__header">
          <div><p class="ielts-admin__eyebrow">${editing ? "EDIT FULL TEST" : "NEW FULL TEST"}</p>
            <h3>${editing ? "Biên tập đề IELTS Full Test" : "Tạo đề IELTS Full Test mới"}</h3>
            <p>Biểu mẫu theo mẫu IELTS Full Test chuẩn: thông tin đề, 4 kỹ năng, đáp án và tài liệu đính kèm.</p>
          </div>
          <button type="button" class="ielts-btn" data-close-editor>Đóng</button>
        </header>

        <section class="ielts-editor-section">
          <h3>Thông tin chung</h3>
          <label>Tên đề thi<input name="title" maxlength="180" required value="${esc(fullTest?.title || "")}" placeholder="Ví dụ: IELTS Practice Test 01"></label>
          <div class="ielts-form-grid">
            <label>Loại IELTS<select name="testType"><option value="academic" ${fullTest?.testType !== "general_training" ? "selected" : ""}>Academic</option><option value="general_training" ${fullTest?.testType === "general_training" ? "selected" : ""}>General Training</option></select></label>
            <label>Band mục tiêu<input name="targetBand" value="${esc(fullTest?.targetBand || "")}" placeholder="Ví dụ: 5.5–6.5"></label>
          </div>
          <label>Mô tả<textarea name="description" rows="3" maxlength="2000">${esc(fullTest?.description || "")}</textarea></label>
          <label>Nguồn tài liệu / Reference<input name="sourceReference" maxlength="500" value="${esc(fullTest?.sourceReference || "")}" placeholder="Tên sách, chương, trang hoặc tài liệu tham khảo"></label>
          ${editing ? `<p class="ielts-current-review">Trạng thái đánh giá: <strong>${esc(IELTS_REVIEW_STATUSES[fullTest?.reviewStatus || "pending_review"])}</strong>. Thay đổi trạng thái tại danh sách ngân hàng đề.</p>` : `<p class="ielts-current-review">Sau khi lưu, đề sẽ ở trạng thái <strong>Chờ đánh giá</strong>. Chưa được phép mở để tổ chức thi.</p>`}
        </section>

        <section class="ielts-import-panel ielts-import-panel--global">
          <div><strong>Tài liệu nguồn cho toàn bộ Full Test</strong>
            <small>Chọn file DOCX/PDF được biên soạn theo mẫu IELTS Full Test chuẩn. AI nhập đúng nội dung nguồn vào 4 kỹ năng; không tự tạo nội dung còn thiếu.</small></div>
          <label class="ielts-file-picker">Chọn một file Word/PDF
            <input type="file" data-source-file accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
          </label>
          <div class="ielts-import-actions">
            <span data-file-name>Chưa chọn tệp</span>
            <button type="button" class="ielts-btn ielts-btn--primary" data-ai-process>AI xử lý toàn bộ đề</button>
          </div>
          <p class="ielts-field-hint" data-ai-message>Chưa xử lý tài liệu. Chọn file Word/PDF theo mẫu chuẩn rồi nhấn “AI xử lý toàn bộ đề”.</p>
        </section>

        <div class="ielts-full-editor__skills">
          ${SKILLS.map(skill => `<section class="ielts-editor-section ielts-editor-skill" data-skill-section="${skill.id}">
            <header class="ielts-editor-skill__heading"><div><p class="ielts-admin__eyebrow">${skill.label.toUpperCase()}</p><h3>${skill.desc}</h3></div></header>
            <div class="ielts-form-grid">${field("Thời lượng (phút)", `${skill.id}_durationMinutes`, contents[skill.id].durationMinutes)}${field("Tổng số câu", `${skill.id}_totalQuestions`, contents[skill.id].totalQuestions, "Không áp dụng để trống")}</div>
            ${contents[skill.id].units.map((unit, index) => skillUnitMarkup(skill.id, unit, index, fullTest?.testType || "academic")).join("")}
          </section>`).join("")}
        </div>

        <p class="ielts-form-message" data-message></p>
        <footer class="ielts-full-editor__footer">
          <button type="button" class="ielts-btn" data-close-editor>Đóng</button>
          <button type="submit" class="ielts-btn ielts-btn--primary">${editing ? "Lưu toàn bộ Full Test" : "Tạo và lưu toàn bộ Full Test"}</button>
        </footer>
      </form>
    </section>`;

    const form = host.querySelector("[data-test-form]");
    host.querySelectorAll("[data-close-editor]").forEach(btn => btn.addEventListener("click", closeModal));
    const fileInput = host.querySelector("[data-source-file]");
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      host.querySelector("[data-file-name]").textContent = file ? file.name : "Chưa chọn tệp";
      host.querySelector("[data-ai-message]").textContent = file
        ? `Đã chọn ${file.name}. Nhấn “AI xử lý toàn bộ đề” để phân tích một lần.`
        : "Chưa chọn tệp.";
    });
    host.querySelector("[data-ai-process]").addEventListener("click", async () => {
      const message = host.querySelector("[data-ai-message]");
      const aiButton = host.querySelector("[data-ai-process]");
      const file = fileInput.files?.[0];
      if (!file) { message.textContent = "Anh vui lòng chọn một file Word hoặc PDF chứa đề thi trước."; return; }
      aiButton.disabled = true;
      try {
        message.textContent = "Đang đọc toàn bộ tài liệu...";
        const documentText = await readIeltsSourceFile(file);
        if (documentText.length > 180000) throw new Error("Nội dung trích xuất vượt 180.000 ký tự. Hãy dùng bản tài liệu gọn hơn.");
        const user = auth.currentUser;
        if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
        message.textContent = `Đã đọc ${documentText.length.toLocaleString("vi-VN")} ký tự. AI đang phân loại bốn kỹ năng...`;
        const token = await user.getIdToken();
        const response = await fetch(`${IELTS_AI_WORKER_URL}/extract-ielts`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ text: documentText, testType: form.elements.testType.value })
        });
        const result = await response.json().catch(()=>null);
        if (!response.ok || !result?.success || !result.data) {
          const details = result?.details || {};
          const detailText = [
            details.status ? `HTTP ${details.status}` : `HTTP ${response.status}`,
            details.provider ? `Provider: ${details.provider}` : "",
            details.message && details.message !== result?.error ? details.message : ""
          ].filter(Boolean).join(" · ");
          const baseError = result?.error || `AI Worker lỗi HTTP ${response.status}.`;
          throw new Error(detailText ? `${baseError} (${detailText})` : baseError);
        }
        const data = result.data;
        if (data.title && !form.elements.title.value.trim()) form.elements.title.value = data.title;
        for (const skill of SKILLS) {
          const extracted = data[skill.id];
          if (!extracted) continue;
          const duration = form.elements.namedItem(`${skill.id}_durationMinutes`);
          const total = form.elements.namedItem(`${skill.id}_totalQuestions`);
          if (duration && extracted.durationMinutes != null) duration.value = extracted.durationMinutes;
          if (total && extracted.totalQuestions != null) total.value = extracted.totalQuestions;
          (extracted.units || []).forEach((unit,index)=>{
            for (const key of ["instructions","stimulus","mediaUrl","questionType","questionRange","minWords","questions","answerKey","examinerPrompts","assessmentCriteria"]) {
              const input=form.elements.namedItem(`${skill.id}_u${index}_${key}`);
              if(input && unit[key] != null) input.value=unit[key];
            }
          });
        }
        const notes = Array.isArray(data.reviewNotes) ? data.reviewNotes : [];
        const audit = result.answerAudit || { checks: [], notes: ["Không có kết quả đối chiếu Answer Key."] };
        const answerIssues = Array.isArray(audit.checks) ? audit.checks : [];
        answerIssues.forEach(issue => {
          const fieldName = `${issue.skill}_u${issue.unitIndex}_answerKey`;
          const input = form.elements.namedItem(fieldName);
          if (!input) return;
          input.classList.add("ielts-review-field");
          const label = input.closest("label");
          if (label) {
            const flag = document.createElement("div");
            flag.className = "ielts-review-flag";
            const statusText = issue.status === "mismatch" ? "ĐÁP ÁN KHÁC NGUỒN" : issue.status === "missing" ? "KHÔNG TÌM THẤY ĐÁP ÁN TRONG FORM" : "CHƯA ĐỦ CĂN CỨ ĐỐI CHIẾU";
            flag.textContent = `Câu ${issue.questionNumber}: ${statusText}. Trong form: ${issue.extractedAnswer || "(trống)"}. Trong nguồn: ${issue.sourceAnswer || "chưa xác định"}. ${issue.note || "Vui lòng mở tài liệu nguồn để kiểm tra."}`;
            label.appendChild(flag);
          }
        });
        const summary = SKILLS.map(s=>`${s.label}: ${(data[s.id]?.units||[]).length} nhóm`).join(" · ");
        const issueSummary = answerIssues.length ? ` Phát hiện ${answerIssues.length} vị trí Answer Key cần kiểm tra (đã tô đỏ tại trường tương ứng).` : " Chưa phát hiện khác biệt Answer Key ở các mục đối chiếu được; vẫn cần rà soát trước khi lưu.";
        const auditNotes = [...(audit.notes || [])];
        message.textContent = `AI đã phân tích xong (${result.model || "model AI"}). ${summary}.${issueSummary} ${[...notes, ...auditNotes].join(" | ")}`;
        message.classList.remove("is-error");
        message.classList.add("is-success");
      } catch (error) {
        console.error("IELTS AI import error",error);
        message.textContent = error.message || "Không thể xử lý tài liệu IELTS.";
        message.classList.remove("is-success");
        message.classList.add("is-error");
      } finally { aiButton.disabled = false; }
    });

    form.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = form.querySelector('[type="submit"]');
      const msg = form.querySelector("[data-message]");
      const fd = new FormData(form);
      const metadata = {
        title: fd.get("title"), testType: fd.get("testType"),
        targetBand: fd.get("targetBand"), description: fd.get("description"), sourceReference: fd.get("sourceReference")
      };
      btn.disabled = true; msg.textContent = "Đang lưu thông tin và nội dung cả bốn kỹ năng...";
      try {
        let testId = fullTest?.id;
        if (editing) await updateIeltsTest(testId, metadata);
        else {
          const created = await createIeltsFullTest(metadata);
          testId = created.id;
        }
        const latest = await getIeltsTest(testId);
        for (const skill of SKILLS) {
          const old = contents[skill.id];
          const units = old.units.map((unit, index) => {
            const out = { title: unit.title };
            for (const key of ["instructions", "stimulus", "mediaUrl", "questionType", "questionRange", "questions", "answerKey", "examinerPrompts", "assessmentCriteria"]) {
              out[key] = String(fd.get(`${skill.id}_u${index}_${key}`) || "").trim();
            }
            const minWordsValue = fd.get(`${skill.id}_u${index}_minWords`);
            out.minWords = minWordsValue === "" || minWordsValue == null ? null : Number(minWordsValue);
            return out;
          });
          const next = {
            ...old,
            durationMinutes: Number(fd.get(`${skill.id}_durationMinutes`) || 0),
            totalQuestions: fd.get(`${skill.id}_totalQuestions`) === "" ? null : Number(fd.get(`${skill.id}_totalQuestions`)),
            units
          };
          await saveIeltsSkill(testId, skill.id, next);
          contents[skill.id] = next;
        }
        await load();
        closeModal();
        const notice = root.querySelector(".ielts-admin__notice");
        notice.textContent = `Đã lưu toàn bộ đề “${metadata.title}” cùng bốn kỹ năng.`;
        notice.classList.add("is-success");
      } catch (err) {
        msg.textContent = err.message || "Không lưu được Full Test.";
        btn.disabled = false;
      }
    });
  }

  function field(label, name, value, placeholder = "", multiline = false, rows = 3) {
    return `<label>${label}${multiline ? `<textarea name="${name}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value || "")}</textarea>` : `<input name="${name}" value="${esc(value || "")}" placeholder="${esc(placeholder)}">`}</label>`;
  }
  function selectField(label, name, value, options) {
    return `<label>${label}<select name="${name}"><option value="">Chọn dạng câu hỏi</option>${options.map(option => `<option value="${esc(option)}" ${value === option ? "selected" : ""}>${esc(option)}</option>`).join("")}</select></label>`;
  }
  function skillUnitMarkup(skill, unit, index, testType) {
    const prefix = `${skill}_`;
    const isWriting = skill === "writing", isSpeaking = skill === "speaking";
    const isListening = skill === "listening";
    const questionTypes = isListening
      ? ["Multiple Choice", "Matching", "Plan / Map / Diagram Labelling", "Form Completion", "Note Completion", "Table Completion", "Flow-chart Completion", "Summary Completion", "Sentence Completion", "Short-answer Questions"]
      : ["Multiple Choice", "True / False / Not Given", "Yes / No / Not Given", "Matching Headings", "Matching Information", "Matching Features", "Matching Sentence Endings", "Sentence Completion", "Summary Completion", "Note Completion", "Table Completion", "Flow-chart Completion", "Diagram Label Completion", "Short-answer Questions"];
    return `<section class="ielts-unit"><h4>${esc(unit.title || `Phần ${index + 1}`)}</h4>
      ${field("Hướng dẫn thí sinh", `${prefix}u${index}_instructions`, unit.instructions, "Instruction shown to candidates", true, 2)}
      ${isListening || (isWriting && index === 0) ? field(isListening ? "Audio URL (Google Drive/media)" : "URL hình ảnh / biểu đồ / sơ đồ Task 1", `${prefix}u${index}_mediaUrl`, unit.mediaUrl, "https://...") : ""}
      ${isSpeaking ? field(index === 1 ? "Cue Card – chủ đề và các gợi ý cần nói" : "Câu hỏi của giám khảo", `${prefix}u${index}_examinerPrompts`, unit.examinerPrompts || unit.stimulus, index === 1 ? "Describe... You should say... and explain..." : "Nhập câu hỏi theo đúng trình tự Part...", true, 5) : ""}
      ${!isSpeaking ? field(isWriting ? "Đề bài / Visual prompt / Letter situation" : isListening ? "Bối cảnh / Transcript tham chiếu (không hiển thị cho thí sinh nếu không phù hợp)" : "Reading passage / Văn bản đọc", `${prefix}u${index}_stimulus`, unit.stimulus, isWriting ? "Nhập đầy đủ đề bài; với Task 1 Academic có thể ghi mô tả biểu đồ hoặc gắn URL hình ảnh." : "Nhập nội dung nguồn của phần này...", true, 6) : ""}
      ${isWriting ? field("Tiêu chí chấm / Rubric", `${prefix}u${index}_assessmentCriteria`, unit.assessmentCriteria, "Task Achievement/Response, Coherence and Cohesion, Lexical Resource, Grammatical Range and Accuracy...", true, 3) : ""}
      ${isSpeaking ? (index === 1 ? `<p class="ielts-field-hint">Part 2: thí sinh có 1 phút chuẩn bị và nói trong 1–2 phút. Thời gian Speaking toàn bài khoảng 11–14 phút.</p>` : "") + field("Tiêu chí chấm / Rubric", `${prefix}u${index}_assessmentCriteria`, unit.assessmentCriteria, "Fluency and Coherence, Lexical Resource, Grammatical Range and Accuracy, Pronunciation...", true, 3) : ""}
      ${!isWriting && !isSpeaking ? `<div class="ielts-form-grid">${field("Dạng câu hỏi (có thể có nhiều dạng)", `${prefix}u${index}_questionType`, unit.questionType, "Ví dụ: Multiple Choice; Map Labelling; Matching")}${field("Phạm vi câu", `${prefix}u${index}_questionRange`, unit.questionRange, "Ví dụ: Questions 1–10")}</div>${field("Nội dung câu hỏi (mỗi câu một dòng)", `${prefix}u${index}_questions`, unit.questions, "Nhập câu hỏi, lựa chọn và chỉ dẫn theo đúng thứ tự.", true, 6)}${field("Đáp án / Answer key (mỗi câu một dòng)", `${prefix}u${index}_answerKey`, unit.answerKey, "Chỉ nhập đáp án chuẩn; không tự suy diễn.", true, 3)}` : ""}
      ${isWriting ? `<div class="ielts-form-grid">${field("Số từ tối thiểu", `${prefix}u${index}_minWords`, unit.minWords ?? (index === 0 ? 150 : 250))}${field("Dạng bài", `${prefix}u${index}_questionType`, unit.questionType, index === 0 ? (testType === "academic" ? "Report – visual information" : "Letter") : "Essay")}</div>` : ""}
    </section>`;
  }



  root.addEventListener("change", async event => {
    const select = event.target.closest('[data-action="review-status"]');
    if (!select) return;
    const row = select.closest("[data-test-id]");
    const id = row?.dataset.testId;
    if (!id) return;
    const test = tests.find(item => item.id === id);
    const previous = test?.reviewStatus || "pending_review";
    const next = select.value;
    const label = IELTS_REVIEW_STATUSES[next];
    if (!confirm(`Chuyển đề “${test?.title || id}” sang trạng thái “${label}”?`)) { select.value = previous; return; }
    select.disabled = true;
    try { await updateIeltsReviewStatus(id, next); await load(); }
    catch (err) { alert(err.message || "Không cập nhật được trạng thái đánh giá."); select.value = previous; select.disabled = false; }
  });

  root.addEventListener("click", async event => {
    const button = event.target.closest("button"); if (!button) return;
    if (button.dataset.action === "new") return openTestForm();
    const row = button.closest("[data-test-id]"); const id = row?.dataset.testId;
    if (button.dataset.action === "edit" && id) {
      try { const test = await getIeltsTest(id); openTestForm(test); } catch (e) { alert(e.message); }
    }
    if (button.dataset.action === "delete" && id) {
      const test = tests.find(x => x.id === id);
      if (!confirm(`Xóa đề “${test?.title || id}” và toàn bộ dữ liệu 4 kỹ năng/phiên bản? Thao tác này không thể hoàn tác.`)) return;
      button.disabled = true;
      try { await deleteIeltsFullTest(id); await load(); }
      catch (e) { alert(e.message || "Không thể xóa đề IELTS."); button.disabled = false; }
    }
    if (button.dataset.action === "toggle" && id) {
      const test = tests.find(x => x.id === id); const next = !test?.isOpen;
      if (next && (test?.hasBeenUsed || (test?.reviewStatus || "pending_review") !== "approved")) return alert("Chỉ đề đã được phê duyệt mới có thể mở để tổ chức thi.");
      if (!confirm(next ? "Mở đề này để có thể chọn khi tổ chức thi?" : "Đóng đề này, không cho chọn khi tổ chức thi?") ) return;
      button.disabled = true;
      try { await setIeltsTestOpen(id, next); await load(); }
      catch (e) { alert(e.message || "Không cập nhật được trạng thái đề."); button.disabled = false; }
    }
    if (button.dataset.action === "toggle-all") {
      const openable = tests.filter(t => !t.hasBeenUsed);
      if (!openable.length) return alert("Không có đề chưa thi để thay đổi trạng thái.");
      const shouldOpen = openable.some(t => !t.isOpen);
      if (!confirm(shouldOpen ? "Mở tất cả đề chưa thi?" : "Đóng tất cả đề đang mở?") ) return;
      button.disabled = true;
      try { for (const t of openable) if (Boolean(t.isOpen) !== shouldOpen) await setIeltsTestOpen(t.id, shouldOpen); await load(); }
      catch (e) { alert(e.message || "Không thể cập nhật trạng thái hàng loạt."); }
      finally { button.disabled = false; }
    }
  });
  search.addEventListener("input", renderList);
  load();
  return () => { disposed = true; root.replaceChildren(); };
}
