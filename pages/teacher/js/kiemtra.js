import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { esc } from "./kiemtra/kiemtra-utils.js";
import { parseExamHTML } from "./kiemtra/kiemtra-parser.js";
import { createExamEditor } from "./kiemtra/kiemtra-editor.js";
import { createExamForm } from "./kiemtra/kiemtra-form.js";
import { loadTeacherExams, loadTeacherExam, loadTeacherAnswerKey, saveTeacherExam, isExamLocked, formatExamLockTime } from "./kiemtra/kiemtra-data.js";
import { createExamStatus } from "./kiemtra/kiemtra-status.js";
import { createExamList } from "./kiemtra/kiemtra-list.js";
import { createExamPreview } from "./kiemtra/kiemtra-preview.js";
import { createExamAIImporter } from "./kiemtra/kiemtra-ai.js";

export async function initKiemTra(container) {
  const root = container.matches?.("[data-teacher-kiemtra]") ? container : container.querySelector("[data-teacher-kiemtra]");
  if (!root) return;

  let uid = null;
  let destroyed = false;
  let editingId = null;
  let toastTimer = null;
  let exams = {};
  const cleanups = [];
  const $ = selector => root.querySelector(selector);
  const listen = (element, event, handler) => {
    if (!element) return;
    element.addEventListener(event, handler);
    cleanups.push(() => element.removeEventListener(event, handler));
  };
  const toast = (message, isError = false) => {
    const element = $("#ktToast");
    if (!element) return;
    element.textContent = message;
    element.classList.toggle("error", isError);
    element.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove("show"), 3500);
  };
  const catalogs = { subjects: {}, classes: {}, terms: {} };
// Kiểm tra đáp án được đánh dấu trong nội dung đề thi.
// Chỉ cảnh báo, không tự sửa nội dung của giáo viên.
function updateAnswerMarkWarnings() {
  const panel = $("#ktAnswerWarnings");
  const content = $("#ktNoiDung");

  if (!panel || !content) return;

  const totalTN = Number($("#ktDiemTN")?.value || 0);

  const errors = totalTN > 0
    ? parseExamHTML(content.innerHTML).errors
    : [];

  panel.replaceChildren();
  panel.hidden = errors.length === 0;

  if (!errors.length) return;

  const heading = document.createElement("strong");
  heading.textContent = "Cần kiểm tra đáp án đúng:";

  const list = document.createElement("ul");

  errors.forEach(message => {
    const item = document.createElement("li");
    item.textContent = message;
    list.appendChild(item);
  });

  panel.append(heading, list);
}

  async function waitForUser() {
    if (auth.currentUser) return auth.currentUser;
    const { onAuthStateChanged } = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js");
    return new Promise(resolve => {
      let unsubscribe = () => {};
      unsubscribe = onAuthStateChanged(auth, user => { unsubscribe(); resolve(user); }, () => { unsubscribe(); resolve(null); });
    });
  }

  async function loadCatalog(path, select, placeholder) {
    const snapshot = await get(ref(db, path));
    const data = snapshot.exists() ? snapshot.val() || {} : {};
    const options = Object.entries(data).map(([id, item]) => ({
      id,
      name: typeof item === "string" ? item : (item?.name || item?.ten || item?.title || item?.tenMon || id)
    })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
    select.innerHTML = `<option value="">${esc(placeholder)}</option>` + options.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("");
    return Object.fromEntries(options.map(item => [item.id, item.name]));
  }

  async function loadCatalogs() {
    catalogs.subjects = await loadCatalog("catalog/monhoc", $("#ktMonHoc"), "-- Chọn môn học --");
    catalogs.classes = await loadCatalog("catalog/lop", $("#ktLop"), "-- Chọn lớp --");
    const termPaths = ["catalog/kythi", "config/danh_muc/kythi", "catalog/danh_muc/kythi"];
    for (const path of termPaths) {
      try {
        catalogs.terms = await loadCatalog(path, $("#ktKyThi"), "-- Chọn kỳ thi --");
        if (Object.keys(catalogs.terms).length) break;
      } catch (error) { console.warn(`Không tải được ${path}`, error); }
    }
  }

  async function refresh() {
  if (destroyed || !uid) return;

  const allExams = await loadTeacherExams(uid);

  // Tab này chỉ quản lý đề trắc nghiệm và đề tổng hợp.
  // Đề vấn đáp được quản lý riêng trong tab Đề vấn đáp.
  exams = Object.fromEntries(
    Object.entries(allExams || {}).filter(
      ([, item]) => item?.examForm !== "oral"
    )
  );

  list.render();
}

  let editor, form, list, status, preview;
  try {
    const user = await waitForUser();
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    await requireRole("teacher", new URL("logingv.html", window.location.href).href);
    uid = user.uid;
    await loadCatalogs();

    // Khởi tạo trình biên tập đề thi trước để AI có thể đưa
    // nội dung trắc nghiệm và từng câu tự luận vào đúng vùng.
    editor = createExamEditor({ root, $, listen, toast });

    // Khởi tạo chức năng AI nhập đề thi từ Word.
    // AI chỉ trích xuất và điền form, không tự lưu Firebase.
    const aiImporter = createExamAIImporter({
      root,
      auth,
      catalogs,
      getCatalogs: () => catalogs,
      getExams: () => exams,
      editor,
      apiBaseUrl: root.dataset.aiApiUrl,
      toast
    });

    cleanups.push(() => aiImporter.destroy());
    form = createExamForm({ $, editor, catalogs, toast });
    preview = createExamPreview({ uid, $, listen, toast, editor });
    list = createExamList({
      uid, $, listen,
      getExams: () => exams,
      catalogs,
      onEdit: editExam,
      onToggle: (id, opened) => status.setOne(id, opened),
      onPreview: id => preview.open(id),
      refresh,
      toast
    });
    status = createExamStatus({ uid, getExams: () => exams, refresh, toast });
    await refresh();
  } catch (error) {
    console.error("Khởi tạo Kiểm tra lỗi:", error);
    toast(error.message || "Không thể khởi tạo trang Kiểm tra.", true);
    return () => { destroyed = true; clearTimeout(toastTimer); cleanups.forEach(fn => fn()); };
  }

  async function editExam(id) {
    try {
      const item = await loadTeacherExam(uid, id);
	if (!item || item.examForm === "oral") {
  	throw new Error("Đề vấn đáp được quản lý trong tab Đề vấn đáp.");
	}
      if (isExamLocked(item)) {
        throw new Error(`Ngân hàng đề đang khóa từ ${formatExamLockTime(item)} đến 6 tiếng sau giờ thi. Chưa thể chỉnh sửa.`);
      }
      editingId = id;
      const answerKey = item.noidungNguon ? {} : await loadTeacherAnswerKey(uid, id);
      form.fill({ ...item, id, answerKey });
      updateAnswerMarkWarnings();
      if ((item.essays || []).some(essay => typeof essay === "string")) {
        toast("Đề cũ chưa lưu điểm riêng cho từng câu tự luận. Anh vui lòng nhập điểm từng câu trước khi cập nhật.");
      }
      $("#ktSubmit").textContent = "Cập nhật đề thi";
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) { toast(error.message || "Không tải được đề thi.", true); }
  }

  async function save() {
    const button = $("#ktSubmit");
    button.disabled = true;
    try {
      const { exam, answerKey } = form.read();
      const result = await saveTeacherExam(uid, editingId, exam, answerKey);
      const wasEditing = Boolean(editingId);
      toast(wasEditing ? "Đã cập nhật đề thi." : "Đã tạo đề thi mới.");
      editingId = null;
      form.reset();
      updateAnswerMarkWarnings();
      $("#ktSubmit").textContent = "+ Tạo đề mới";
      await refresh();
    } catch (error) {
      console.error("Lưu đề thi lỗi:", error);
      toast(error.message || "Không thể lưu đề thi.", true);
    } finally { button.disabled = false; }
  }

  listen($("#ktNoiDung"), "input", updateAnswerMarkWarnings);
  listen($("#ktDiemTN"), "input", updateAnswerMarkWarnings);
  listen($("#ktSubmit"), "click", save);
  listen($("#ktExamType"), "change", () => form.updateTypeUI());
  listen($("#ktNgayThi"), "change", () => form.updateEndTime());
  listen($("#ktThoiLuong"), "input", () => form.updateEndTime());
  listen($("#ktOpenAll"), "click", () => status.setAll(true));
  listen($("#ktCloseAll"), "click", () => status.setAll(false));

  form.updateTypeUI();
  updateAnswerMarkWarnings();
  return () => {
    destroyed = true;
    clearTimeout(toastTimer);
    editor?.destroy();
    cleanups.forEach(fn => { try { fn(); } catch {} });
  };
}
