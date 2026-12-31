import { auth } from "../scripts/firebaseConfig.js";
import { setMainDefaultView } from "./main.js";

const API_BASE = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const SAVE_DELAY = 1200;

export function initStudentEssayExam({ buttonSelector = "#btnThiTuLuan" } = {}) {
  const button = document.querySelector(buttonSelector);
  if (!button || button.dataset.essayExamBound === "1") return () => {};
  button.dataset.essayExamBound = "1";

  let view = null;
  let mainElement = null;
  let options = null;
  let selectedTeacher = "";
  let selectedSubject = "";
  let selectedPeriod = "";
  let state = null;
  let currentExam = null;
  let selectedExam = null;
  let essayAnswers = {};
  let saveTimer = null;
  let clockTimer = null;
  let saveInFlight = false;
  let receiveInFlight = false;
  let destroyed = false;

  function selectionStorageKey() {
    const uid = auth.currentUser?.uid;
    return uid ? `studentEssayExamSelection_${uid}` : "";
  }

  function saveSelection() {
    const key = selectionStorageKey();
    if (!key) return;

    try {
      localStorage.setItem(key, JSON.stringify({
        teacherUid: selectedTeacher,
        monhoc: selectedSubject,
        kythi: selectedPeriod
      }));
    } catch (error) {
      console.warn("Không thể lưu lựa chọn kỳ thi tự luận:", error);
    }
  }

  function restoreSelection() {
    const key = selectionStorageKey();
    if (!key) return;

    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (!saved || typeof saved !== "object") return;

      selectedTeacher = typeof saved.teacherUid === "string"
        ? saved.teacherUid : "";

      selectedSubject = typeof saved.monhoc === "string"
        ? saved.monhoc : "";

      selectedPeriod = typeof saved.kythi === "string"
        ? saved.kythi : "";
    } catch (error) {
      console.warn("Không thể khôi phục lựa chọn kỳ thi tự luận:", error);
    }
  }

  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const $ = selector => view?.querySelector(selector);

  async function api(endpoint, method = "GET", body = null) {
    if (!auth.currentUser) throw new Error("Vui lòng đăng nhập tài khoản sinh viên.");
    const token = await auth.currentUser.getIdToken();
    const response = await fetch(`${API_BASE}/${endpoint}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    let result;
    try { result = await response.json(); } catch { throw new Error("Máy chủ trả về dữ liệu không hợp lệ."); }
    if (!response.ok || result?.success === false) throw new Error(result?.message || `Lỗi máy chủ (${response.status}).`);
    return result;
  }

  function message(text, type = "info") {
    const node = $("#stlMessage");
    if (!node) return;
    node.textContent = text;
    node.className = `stl-message ${type}`;
    node.hidden = !text;
  }

  function parseDate(value) {
    if (!value) return null;
    if (typeof value === "number") return new Date(value < 1e12 ? value * 1000 : value);
    const raw = String(value).trim();
    const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw}+07:00`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }

function formatDateTime(value) {
  const date = parseDate(value);
  if (!date) return "Chưa cập nhật";

  return date.toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

function getStudentInfo() {
  return options?.student || {};
}

function getTeacherName() {
  return (options?.teachers || [])
    .find(item => item.teacherUid === selectedTeacher)
    ?.teacherName || "Chưa cập nhật";
}

function renderExamOverview() {
  const box = $("#stlExamOverview");
  if (!box) return;

  const exam = currentSelectedExam();

  if (!exam) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  const student = getStudentInfo();

  const info = [
    ["Sinh viên", student.fullName || "Chưa cập nhật"],
    ["Lớp", student.className || exam.lop_name || exam.lop || "Chưa cập nhật"],
    ["Giáo viên", getTeacherName()],
    ["Môn thi", exam.monhoc_name || "Chưa cập nhật"],
    ["Kỳ thi", exam.kythi_name || "Chưa cập nhật"],
    ["Ngày giờ thi", formatDateTime(exam.ngayThi)],
    ["Kết thúc", formatDateTime(exam.ngayKetThuc)],
    ["Thời lượng", `${Number(exam.thoiLuong || 0)} phút`]
  ];

  box.innerHTML = `
    <div class="stl-overview-heading">
      <strong>THÔNG TIN BÀI THI</strong>
      <span>Đề thi tự luận</span>
    </div>
    <div class="stl-overview-grid">
      ${info.map(([label, value]) => `
        <div class="stl-overview-item">
          <span>${esc(label)}</span>
          <strong>${esc(value)}</strong>
        </div>
      `).join("")}
    </div>
  `;

  box.hidden = false;
}

  function periodPayload() {
    return { teacherUid: selectedTeacher, monhoc: selectedSubject, kythi: selectedPeriod };
  }

  function examsForSelection() {
    return (options?.exams || []).filter(item => item.teacherUid === selectedTeacher && item.monhoc === selectedSubject && item.kythi === selectedPeriod);
  }

  function currentSelectedExam() {
    const examId = state?.currentExamId;
    return examsForSelection().find(item => item.examId === examId) || selectedExam;
  }

  function populateTeachers() {
    const list = options?.teachers || [];
    $("#stlTeacher").innerHTML = '<option value="">-- Chọn giáo viên --</option>' + list.map(item => `<option value="${esc(item.teacherUid)}">${esc(item.teacherName)}</option>`).join("");
    $("#stlTeacher").value = selectedTeacher;
  }

  function populateSubjects() {
    const rows = (options?.subjects || []).filter(item => item.teacherUid === selectedTeacher);
    $("#stlSubject").innerHTML = '<option value="">-- Chọn môn học --</option>' + rows.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("");
    $("#stlSubject").value = selectedSubject;
  }

  function populatePeriods() {
    const rows = [...new Map(examsForTeacherSubject().map(item => [item.kythi, item])).values()];
    $("#stlPeriod").innerHTML = '<option value="">-- Chọn kỳ thi --</option>' + rows.map(item => `<option value="${esc(item.kythi)}">${esc(item.kythi_name || item.kythi)}</option>`).join("");
    $("#stlPeriod").value = selectedPeriod;
  }

  function examsForTeacherSubject() {
    return (options?.exams || []).filter(item => item.teacherUid === selectedTeacher && item.monhoc === selectedSubject);
  }

  function showDrawArea(show) { $("#stlDrawArea").hidden = !show; }

  function clearExamView() {
    currentExam = null;
    $("#stlPaper").hidden = true;
    $("#stlPaper").innerHTML = "";
  }

  function updateDrawState() {
    const area = $("#stlDrawArea");
    const drawButton = $("#stlDraw");
    const chooseButton = $("#stlChoose");
    const enterButton = $("#stlEnter");
    if (!state) {
      area.hidden = true;
      return;
    }
    area.hidden = false;
    renderExamOverview();
    const count = Number(state.drawCount || 0);
    const selected = ["selected", "received", "submitted"].includes(state.status) || Boolean(state.selectedAt);
    $("#stlDrawInfo").textContent = state.currentMaDe
      ? `Đã bốc ${count}/3 lần · ${selected ? "Mã đề đã được xác nhận" : "Bạn có thể bốc lại trước khi xác nhận"}`
      : `Đã bốc ${count}/3 lần. Bạn có thể bốc tối đa 3 lần trước khi xác nhận mã đề.`;
    const codeNode = $("#stlDrawCode");
    if (codeNode) codeNode.textContent = state.currentMaDe || "—";
    drawButton.hidden = selected || count >= 3;
    drawButton.textContent = count ? "Bốc lại mã đề" : "Bốc thăm mã đề";
    chooseButton.hidden = !state.currentExamId || selected;
    enterButton.hidden = true;
    enterButton.disabled = false;
    if (state.status === "received" && state.examSnapshot) renderExam(state.examSnapshot, state);
    if (state.status === "submitted" && state.examSnapshot) renderSubmitted(state.examSnapshot, state);
    if (selected && state.status !== "submitted" && state.status !== "received") startClock();
  }

  async function loadState() {
    if (!selectedTeacher || !selectedSubject || !selectedPeriod) {
      state = null;
      showDrawArea(false);
      clearExamView();
      return;
    }
    const result = await api("student-essay-exam-state", "POST", periodPayload());
state = result.state || null;
selectedExam =
  currentSelectedExam() ||
  examsForSelection()[0] ||
  null;
renderExamOverview();
    if (!state) {
      showDrawArea(true);
      $("#stlDrawInfo").textContent = "Bạn có tối đa 3 lượt bốc mã đề.";
      if ($("#stlDrawCode")) $("#stlDrawCode").textContent = "—";
      $("#stlDraw").hidden = false;
      $("#stlChoose").hidden = true;
      $("#stlEnter").hidden = true;
      clearExamView();
      return;
    }
    updateDrawState();
  }

    async function loadOptions() {
    try {
      message("Đang tải danh sách kỳ thi tự luận...");

      const result = await api("student-essay-exam-options");
      options = result;

      // Khôi phục lựa chọn cũ khi tải lại trang.
      if (!selectedTeacher && !selectedSubject && !selectedPeriod) {
        restoreSelection();
      }

      // Kiểm tra giáo viên còn tồn tại trong danh sách.
      const teacherExists = (result.teachers || []).some(
        item => item.teacherUid === selectedTeacher
      );

      if (!teacherExists) {
        selectedTeacher = "";
        selectedSubject = "";
        selectedPeriod = "";
      }

      // Kiểm tra môn học thuộc giáo viên đã chọn.
      const subjectExists = (result.subjects || []).some(
        item =>
          item.teacherUid === selectedTeacher &&
          item.id === selectedSubject
      );

      if (!subjectExists) {
        selectedSubject = "";
        selectedPeriod = "";
      }

      // Kiểm tra kỳ thi còn tồn tại.
      const periodExists = (result.exams || []).some(
        item =>
          item.teacherUid === selectedTeacher &&
          item.monhoc === selectedSubject &&
          item.kythi === selectedPeriod
      );

      if (!periodExists) {
        selectedPeriod = "";
      }

      saveSelection();

      // Phải nạp theo thứ tự giáo viên → môn → kỳ thi.
      populateTeachers();
      populateSubjects();
      populatePeriods();

      const hasExams = (result.exams || []).length > 0;

      message(
        hasExams
          ? "Danh sách đề thi tự luận đã sẵng sàng."
          : "Hiện chưa có đề tự luận nào được giáo viên mở.",
        hasExams ? "success" : "info"
      );

      // Có lựa chọn cũ thì truy vấn trạng thái thật từ Worker.
      if (selectedTeacher && selectedSubject && selectedPeriod) {
        await loadState();
      } else {
        state = null;
        selectedExam = null;
        showDrawArea(false);
        clearExamView();
      }

    } catch (error) {
      message(
        error.message || "Không tải được danh sách kỳ thi.",
        "error"
      );
    }
  }

  async function drawExam() {
    const btn = $("#stlDraw");

    if (!btn || btn.disabled) return;

    btn.disabled = true;
    btn.textContent = "Đang bốc thăm...";

    try {
      const result = await api(
        "student-essay-exam-draw",
        "POST",
        periodPayload()
      );

      message(
        result.message || `Đã bốc được mã đề ${result.maDe}.`,
        "success"
      );

      // Lấy lại trạng thái chính thức đã lưu trong Firebase.
      await loadState();

    } catch (error) {
      message(error.message || "Không bốc được mã đề.", "error");

    } finally {
      const count = Number(state?.drawCount || 0);

      const selected = [
        "selected",
        "received",
        "submitted"
      ].includes(state?.status) || Boolean(state?.selectedAt);

      btn.disabled = selected || count >= 3;

      btn.textContent = count >= 3
        ? "Đã hết lượt bốc"
        : count > 0
          ? "Bốc lại mã đề"
          : "Bốc thăm mã đề";
    }
  }

    async function chooseExam() {
    const btn = $("#stlChoose");

    if (!btn || btn.disabled || !state?.currentExamId) return;

    btn.disabled = true;
    btn.textContent = "Đang xác nhận...";

    try {
      const result = await api(
        "student-essay-exam-receive",
        "POST",
        {
          ...periodPayload(),
          action: "select"
        }
      );

      if (result.status === "too_late") {
        $("#stlDraw").hidden = true;
        $("#stlChoose").hidden = true;
        $("#stlEnter").hidden = true;

        message(
          result.message || "Quá thời gian quy định để vào thi.",
          "error"
        );
        return;
      }

      if (result.status === "ended") {
        $("#stlDraw").hidden = true;
        $("#stlChoose").hidden = true;
        $("#stlEnter").hidden = true;

        message(
          result.message || "Kỳ thi đã kết thúc.",
          "error"
        );
        return;
      }

      // Worker đã xác nhận mã đề hoặc đã cấp đề.
      // Lấy trạng thái chính thức, không tự đoán trạng thái.
      await loadState();

      if (result.status === "not_started") {
        message(
          result.message || "Đã xác nhận mã đề. Vui lòng chờ đến giờ thi.",
          "success"
        );
      } else if (result.status === "in_progress") {
        message(
          "Đã mở đề thi tự luận. Bài làm sẽ được lưu tự động.",
          "success"
        );
      }

    } catch (error) {
      message(
        error.message || "Không xác nhận được mã đề.",
        "error"
      );

    } finally {
      btn.disabled = false;
      btn.textContent = "Xác nhận mã đề";
    }
  }

  async function receiveExam() {
    if (
      receiveInFlight ||
      !selectedTeacher ||
      !selectedSubject ||
      !selectedPeriod ||
      !state?.currentExamId
    ) {
      return;
    }

    const btn = $("#stlEnter");

    receiveInFlight = true;

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Đang nhận đề...";
    }

    try {
      const result = await api(
        "student-essay-exam-receive",
        "POST",
        {
          ...periodPayload(),
          action: "receive"
        }
      );

      if (result.status === "not_started") {
        message(
          result.message || "Chưa đến giờ thi.",
          "info"
        );
        return;
      }

      if (result.status === "too_late" || result.status === "ended") {
        $("#stlDraw").hidden = true;
        $("#stlChoose").hidden = true;
        $("#stlEnter").hidden = true;

        message(
          result.message || "Không thể vào thi.",
          "error"
        );
        return;
      }

      if (result.status === "submitted") {
        await loadState();
        return;
      }

      if (result.status === "in_progress" && result.exam) {
        // Worker đã lưu examSnapshot và trạng thái received.
        // Tải lại trạng thái để lấy cả essayAnswers đã lưu.
        await loadState();

        message(
          "Đã nhận đề tự luận. Bài làm sẽ được lưu tự động.",
          "success"
        );
        return;
      }

      throw new Error("Máy chủ chưa trả về nội dung đề thi.");

    } catch (error) {
      message(
        error.message || "Chưa nhận được đề. Vui lòng thử lại.",
        "error"
      );

    } finally {
      receiveInFlight = false;

      if (btn) {
        btn.disabled = false;
        btn.textContent = "Vào thi";
      }
    }
  }

  function startClock() {
  clearInterval(clockTimer);

  const tick = () => {
    const examInfo = currentSelectedExam();
    const start = parseDate(examInfo?.ngayThi);
    const end = parseDate(examInfo?.ngayKetThuc);

    const countdown =
      $("#stlPaper")?.querySelector("#stlExamCountdown") ||
      $("#stlCountdown");

    const enterButton = $("#stlEnter");
    const label = $("#stlExamClockLabel");

    if (!start || !end) {
      if (countdown) countdown.textContent = "Chưa có thời gian thi hợp lệ.";
      if (enterButton) enterButton.hidden = true;
      return;
    }

    const now = Date.now();

    // 1. CHƯA ĐẾN GIỜ THI
    if (now < start.getTime()) {
      const seconds = Math.ceil((start.getTime() - now) / 1000);
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const secs = seconds % 60;

      if (countdown) {
        countdown.textContent =
          `Còn ${String(hours).padStart(2, "0")}:` +
          `${String(minutes).padStart(2, "0")}:` +
          `${String(secs).padStart(2, "0")} đến giờ thi.`;
      }

      if (label) label.textContent = "THỜI GIAN ĐẾN KHI BẮT ĐẦU";
      if (enterButton) enterButton.hidden = true;

      return;
    }

    // 2. ĐÃ ĐẾN GIỜ NHƯNG CHƯA HẾT HẠN
    if (now <= end.getTime()) {
      const seconds = Math.ceil((end.getTime() - now) / 1000);
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const secs = seconds % 60;

      if (countdown) {
        countdown.textContent =
          `${String(hours).padStart(2, "0")}:` +
          `${String(minutes).padStart(2, "0")}:` +
          `${String(secs).padStart(2, "0")}`;
      }

      if (label) label.textContent = "THỜI GIAN CÒN LẠI";

      // Chỉ hiện nút để sinh viên tự nhấn.
      // Tuyệt đối không tự gọi receiveExam() tại đây.
      if (state?.status === "selected" && enterButton) {
        enterButton.hidden = false;
        enterButton.disabled = false;
      }

      return;
    }

    // 3. ĐÃ HẾT GIỜ THI
    if (countdown) countdown.textContent = "00:00:00";
    if (label) label.textContent = "ĐÃ HẾT THỜI GIAN";
    if (enterButton) enterButton.hidden = true;

    clearInterval(clockTimer);
    clockTimer = null;
  };

  tick();
  clockTimer = setInterval(tick, 1000);
}

async function resolveStudentExamMedia(container, exam) {
  if (!container || !exam) return;

  const mediaElements = container.querySelectorAll(
    "img[data-drive-file-id], audio[data-drive-file-id], video[data-drive-file-id]"
  );

  for (const media of mediaElements) {
    const fileId = media.dataset.driveFileId;
    const role = media.dataset.driveRole;
    const category = media.dataset.driveCategory;

    if (
  !fileId ||
  role !== "Teacher" ||
  category !== "Exam"
) {
  console.warn("Media đề thi không thuộc thư mục Exam hoặc thiếu metadata:", media);
  continue;
}

    const tagName = media.tagName.toLowerCase();

    const kind =
      tagName === "img" ? "image" :
      tagName === "audio" ? "audio" :
      tagName === "video" ? "video" :
      "";

    if (!kind) continue;

    // Không tải lại nếu media đã được xử lý.
    if (media.dataset.mediaResolved === "1") continue;

    try {
      if (!auth.currentUser) {
        throw new Error("Phiên đăng nhập sinh viên đã hết hạn.");
      }

      const examId = String(exam.examId || state?.currentExamId || "");
      const teacherUid = String(exam.teacherUid || selectedTeacher || "");
      const monhoc = String(exam.monhoc || selectedSubject || "");
      const kythi = String(exam.kythi || selectedPeriod || "");

      if (!examId || !teacherUid || !monhoc || !kythi) {
        throw new Error("Thiếu thông tin định danh đề thi.");
      }

      const params = new URLSearchParams({
        teacherUid,
        examId,
        monhoc,
        kythi,
        examForm: "essay",
        fileId
      });

      const token = await auth.currentUser.getIdToken();

      const response = await fetch(
        `${API_BASE}/student-exam-media-download?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      if (!response.ok) {
        let errorMessage = `Không tải được media (${response.status}).`;

        try {
          const result = await response.json();
          errorMessage = result?.message || errorMessage;
        } catch {}

        throw new Error(errorMessage);
      }

      const blob = await response.blob();

      if (!blob.size) {
        throw new Error("Tệp media tải về bị rỗng.");
      }

      const objectUrl = URL.createObjectURL(blob);

      if (!media.isConnected) {
        URL.revokeObjectURL(objectUrl);
        continue;
      }

      media.src = objectUrl;

	if (tagName === "img" || tagName === "video") {
  media.style.width = "50%";
  media.style.maxWidth = "50%";
  media.style.height = "auto";
  media.style.display = "block";
  media.style.margin = "10px auto";
}
      media.dataset.mediaResolved = "1";

      if (tagName === "audio" || tagName === "video") {
        media.controls = true;
        media.preload = "metadata";
        media.load();
      }

      // Thu hồi object URL khi phần tử bị xóa khỏi trang.
      media.addEventListener("error", () => {
        URL.revokeObjectURL(objectUrl);
      }, { once: true });

    } catch (error) {
      console.error(
        `Không tải được ${kind} của đề thi:`,
        fileId,
        error
      );

      if (media.isConnected) {
        media.removeAttribute("src");

        if (tagName === "img") {
          media.alt = "Không tải được ảnh câu hỏi";
        } else {
          media.insertAdjacentText(
            "afterend",
            " Không tải được tệp media. Vui lòng báo giáo viên."
          );
        }
      }
    }
  }
}

  function renderExam(exam, savedState = {}) {
    currentExam = exam;
    essayAnswers = { ...(savedState.essayAnswers || {}) };
    const paper = $("#stlPaper");
    paper.hidden = false;
    const essayItems = exam.essays || [];
    const totalScore = essayItems.reduce((sum, item) =>
    sum + (typeof item === "string" ? 0 : Number(item.score || 0)), 0);

	const student = getStudentInfo();
	const teacherName = getTeacherName();
	const startTime = formatDateTime(exam.ngayThi);
	const endTime = formatDateTime(exam.ngayKetThuc);
	const submittedAt = formatDateTime(savedState.submittedAt);

    paper.innerHTML = `
      <header class="stl-exam-banner">
        <div class="stl-exam-banner-top">
          <span class="stl-exam-kicker">ENGLISHCOMMERCE DN · PHÒNG THI TRỰC TUYẾN</span>
          <span class="stl-exam-form-tag">TỰ LUẬN</span>
        </div>
        <h2>ĐỀ KIỂM TRA TỰ LUẬN</h2>
        <p class="stl-exam-subtitle">${esc(exam.kythi_name || "Kỳ thi")} · ${esc(exam.monhoc_name || "Môn thi")}</p>
        <div class="stl-exam-meta">
  <div><span>Sinh viên</span><strong>${esc(student.fullName || "Chưa cập nhật")}</strong></div>
  <div><span>Lớp</span><strong>${esc(student.className || exam.lop_name || exam.lop || "Chưa cập nhật")}</strong></div>
  <div><span>Giáo viên</span><strong>${esc(teacherName)}</strong></div>
  <div><span>Môn thi</span><strong>${esc(exam.monhoc_name || "Chưa cập nhật")}</strong></div>
  <div><span>Kỳ thi</span><strong>${esc(exam.kythi_name || "Chưa cập nhật")}</strong></div>
  <div><span>Mã đề</span><strong class="stl-exam-code">${esc(exam.maDe || "—")}</strong></div>
  <div><span>Ngày giờ thi</span><strong>${esc(startTime)}</strong></div>
  <div><span>Thời gian kết thúc</span><strong>${esc(endTime)}</strong></div>
  <div><span>Thời lượng</span><strong>${Number(exam.thoiLuong || 0)} phút</strong></div>
  <div><span>Số câu tự luận</span><strong>${essayItems.length}</strong></div>
  <div><span>Tổng điểm tối đa</span><strong>${totalScore}/10</strong></div>
</div>
        <div class="stl-exam-clock"><span id="stlExamClockLabel">THỜI GIAN CÒN LẠI</span><strong id="stlExamCountdown">Đang đồng bộ thời gian...</strong></div>
<div class="stl-exam-submitted-time" id="stlSubmittedTime" hidden>
  Thời điểm nộp bài: ${esc(submittedAt)}
</div>
      </header>
      <div class="stl-exam-instruction"><span class="stl-instruction-icon">i</span><p>Đọc kỹ từng câu hỏi và nhập câu trả lời vào khung bên dưới. Bài làm được lưu tự động trong quá trình thực hiện.</p></div>
      <div class="stl-question-list">
      ${essayItems.map((item, index) => {
        const id = typeof item === "string" ? `legacy_essay_${index + 1}` : (item.id || `essay_${index + 1}`);
        const content = typeof item === "string" ? item : (item.content || "");
        const score = typeof item === "string" ? 0 : Number(item.score || 0);
        return `<section class="student-essay-card stl-question-card">
          <div class="stl-question-heading"><span class="stl-question-number">${String(index + 1).padStart(2, "0")}</span><div><h3>Câu tự luận ${index + 1}</h3><span class="stl-question-hint">Trình bày câu trả lời của bạn ở phần bên dưới</span></div><span class="stl-question-score">${score} điểm</span></div>
          <div class="student-exam-original student-essay-question-content">${content}</div>
          <button type="button" class="student-essay-copy stl-copy-question">
            Copy
          </button>
          <label class="stl-answer-label" for="stlAnswer${index}">BÀI LÀM CỦA BẠN</label>
          <textarea id="stlAnswer${index}" data-answer-id="${esc(id)}" rows="10" spellcheck="true" placeholder="Nhập câu trả lời tại đây...">${esc(essayAnswers[id] || "")}</textarea>
          <div class="stl-answer-footer"><span>Hãy kiểm tra nội dung trước khi nộp bài</span><span class="stl-char-count">${String(essayAnswers[id] || "").length} ký tự</span></div>
        </section>`;
      }).join("")}
      </div>
      <footer class="stl-submit-panel">
        <div class="stl-save-indicator"><span class="stl-save-dot"></span><div><strong>Trạng thái bài làm</strong><span id="stlSaveStatus">Bài làm sẽ được lưu tự động.</span></div></div>
        <button type="button" class="student-exam-btn danger stl-submit-button" id="stlSubmit"><span>Nộp bài thi</span><small>Sau khi nộp, bạn không thể chỉnh sửa</small></button>
      </footer>`;
    
	// Tải ảnh, MP3, MP4 từ Google Drive theo bản đề sinh viên đã nhận.
    resolveStudentExamMedia(paper, exam).catch(error => {
      console.error("Không tải được media đề thi:", error);
    });

    paper.querySelectorAll("[data-answer-id]").forEach(textarea => textarea.addEventListener("input", () => {
      essayAnswers[textarea.dataset.answerId] = textarea.value;
      const count = textarea.closest(".stl-question-card")?.querySelector(".stl-char-count");
      if (count) count.textContent = `${textarea.value.length} ký tự`;
      scheduleSave();
    }));

        // Sao chép nội dung từng câu hỏi tự luận.
    paper.querySelectorAll(".stl-copy-question").forEach(copyButton => {
      copyButton.addEventListener("click", async () => {
        try {
          const question = copyButton
            .closest(".stl-question-card")
            ?.querySelector(".student-essay-question-content");

          if (!question) {
            throw new Error("Không tìm thấy nội dung câu hỏi.");
          }

          // Chuyển nội dung HTML thành văn bản thuần.
          const plainText = question.innerText || question.textContent || "";

          await navigator.clipboard.writeText(plainText.trim());

          copyButton.textContent = "Đã copy";

          setTimeout(() => {
            copyButton.textContent = "Copy";
          }, 1500);

        } catch {
          message(
            "Không thể sao chép. Vui lòng chọn và sao chép thủ công.",
            "error"
          );
        }
      });
    });

    paper.querySelector("#stlSubmit")?.addEventListener("click", submitExam);
    startClock();
  }

  function renderSubmitted(exam, savedState = {}) {
  renderExam(exam, savedState);

  const paper = $("#stlPaper");
  if (!paper) return;

  paper.querySelectorAll("textarea").forEach(textarea => {
    textarea.disabled = true;
  });

  const submitPanel = paper.querySelector(".stl-submit-panel");
  const submittedTime = paper.querySelector("#stlSubmittedTime");
  const submission = savedState.submission || {};

  if (submittedTime) {
    submittedTime.hidden = false;
    submittedTime.textContent =
      `Thời điểm nộp bài: ${formatDateTime(savedState.submittedAt || submission.submittedAt)}`;
  }

  if (submitPanel) {
    const graded = [
      "graded",
      "completed"
    ].includes(submission.gradingStatus);

    submitPanel.className = "stl-submitted-panel";

    submitPanel.innerHTML = `
      <div class="stl-submitted-icon">✓</div>
      <div class="stl-submitted-content">
        <h3>Bài thi đã được nộp thành công</h3>
        <p>
          ${graded
            ? "Giáo viên đã hoàn tất chấm bài tự luận."
            : "Bài làm đã được ghi nhận và đang chờ giáo viên chấm bài."}
        </p>
        <div class="stl-submitted-details">
          <span>Trạng thái</span>
          <strong>${graded ? "Đã chấm bài" : "Chờ giáo viên chấm bài"}</strong>
        </div>
        ${graded && submission.diemTL !== null && submission.diemTL !== undefined
          ? `<div class="stl-submitted-score">
               Điểm tự luận: ${esc(submission.diemTL)}/10
             </div>`
          : ""}
        <p class="stl-submitted-note">
          ${graded
            ? "Kết quả chấm bài đã được cập nhật."
            : "Điểm bài thi sẽ được hiển thị sau khi giáo viên hoàn tất chấm bài."}
        </p>
      </div>
    `;
  }

  paper.querySelectorAll("textarea").forEach(textarea => {
    textarea.disabled = true;
  });

  clearInterval(clockTimer);
  clearTimeout(saveTimer);
}

  function lockPaper() {
    $("#stlPaper")?.querySelectorAll("textarea").forEach(textarea => { textarea.disabled = true; });
    const submit = $("#stlSubmit");
    if (submit) submit.disabled = true;
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    const status = $("#stlSaveStatus");
    if (status) status.textContent = "Đang chờ lưu...";
    saveTimer = setTimeout(saveAnswers, SAVE_DELAY);
  }

  async function saveAnswers() {
    if (!currentExam || state?.status === "submitted" || saveInFlight) return;
    saveInFlight = true;
    try {
      await api("student-essay-exam-save", "POST", { ...periodPayload(), answers: {}, essayAnswers: { ...essayAnswers } });
      const status = $("#stlSaveStatus");
      if (status) status.textContent = `Đã lưu lúc ${new Date().toLocaleTimeString("vi-VN")}.`;
    } catch (error) {
      const status = $("#stlSaveStatus");
      if (status) status.textContent = `Chưa lưu được: ${error.message}`;
    } finally { saveInFlight = false; }
  }

  async function submitExam() {
    if (!currentExam || state?.status === "submitted") return;
    if (!confirm("Anh/chị chắc chắn muốn nộp bài tự luận? Sau khi nộp sẽ không thể chỉnh sửa.")) return;
    clearTimeout(saveTimer);
    await saveAnswers();
    const button = $("#stlSubmit");
    if (button) button.disabled = true;
    try {
      const result = await api("student-essay-exam-submit", "POST", { ...periodPayload(), answers: {}, essayAnswers: { ...essayAnswers } });
      state = { ...(state || {}), status: "submitted", submittedAt: result.submittedAt, submission: result };
      renderSubmitted(currentExam, { ...state, essayAnswers });
      message("Đã nộp bài tự luận thành công.", "success");
    } catch (error) {
      if (button) button.disabled = false;
      message(error.message || "Không thể nộp bài.", "error");
    }
  }

  function createView() {
    if (view) return;

    mainElement = document.querySelector(".center-stage");
    if (!mainElement) return;

    view = document.createElement("section");
    view.id = "student-essay-exam-view";
    view.className = "student-exam-view student-essay-exam-view";
    view.hidden = true;
    view.innerHTML = `
      <div class="stl-page-heading">
        <div><span class="stl-page-eyebrow">KHU VỰC SINH VIÊN</span><h2>KIỂM TRA TỰ LUẬN</h2><p>Thực hiện các bước dưới đây để tham gia kỳ thi</p></div>
        <button type="button" class="student-exam-btn secondary" id="stlHome">← Trang chủ</button>
      </div>
      <div class="stl-step-strip"><div class="stl-step is-current"><b>1</b><span>Chọn kỳ thi</span></div><i></i><div class="stl-step"><b>2</b><span>Bốc mã đề</span></div><i></i><div class="stl-step"><b>3</b><span>Làm bài</span></div><i></i><div class="stl-step"><b>4</b><span>Nộp bài</span></div></div>
      <div class="student-exam-card stl-selection-card">
        <div class="stl-card-title"><span class="stl-card-icon">01</span><div><h3>Thông tin kỳ thi</h3><p>Chọn đúng giảng viên, môn học và kỳ thi bạn cần tham gia</p></div></div>
        <div class="student-exam-fields">
          <label><span>Giảng viên</span><select id="stlTeacher"><option value="">-- Chọn giáo viên --</option></select></label>
          <label><span>Môn thi</span><select id="stlSubject"><option value="">-- Chọn môn học --</option></select></label>
          <label><span>Kỳ thi</span><select id="stlPeriod"><option value="">-- Chọn kỳ thi --</option></select></label>
        </div>
      </div>
      <div id="stlMessage" class="student-exam-message" hidden></div>
      <section id="stlDrawArea" class="student-exam-card stl-draw-card" hidden>
        <div class="stl-card-title"><span class="stl-card-icon">02</span><div><h3>Bốc thăm mã đề</h3><p>Mỗi thí sinh được bốc tối đa 3 lần trước khi xác nhận mã đề</p></div></div>
	<div id="stlExamOverview" class="stl-exam-overview" hidden></div>

<div class="stl-draw-ticket">
  <span>MÃ ĐỀ CỦA BẠN</span>
  <strong id="stlDrawCode">—</strong>
  <p id="stlDrawInfo">Chưa bốc mã đề.</p>
</div>
        <p id="stlCountdown" class="student-exam-status stl-countdown-note"></p>
        <div class="student-exam-actions">
          <button type="button" class="student-exam-btn" id="stlDraw">Bốc thăm mã đề</button>
          <button type="button" class="student-exam-btn secondary" id="stlChoose" hidden>Xác nhận mã đề</button>
          <button type="button" class="student-exam-btn" id="stlEnter" hidden>Vào thi</button>
        </div>
      </section>
      <div id="stlPaper" class="stl-paper-wrap" hidden></div>`;

    mainElement.appendChild(view);

    $("#stlHome").addEventListener("click", closeView);
    $("#stlTeacher").addEventListener("change", async event => {
      selectedTeacher = event.target.value;
      selectedSubject = "";
      selectedPeriod = "";
      saveSelection();
      selectedExam = null;
      populateSubjects();
      populatePeriods();
      await loadState();
    });
    $("#stlSubject").addEventListener("change", async event => {
      selectedSubject = event.target.value;
      selectedPeriod = "";
      saveSelection();
      selectedExam = null;
      populatePeriods();
      await loadState();
    });
    $("#stlPeriod").addEventListener("change", async event => {
      selectedPeriod = event.target.value;
      saveSelection();
      selectedExam = null;
      await loadState();
    });
    $("#stlDraw").addEventListener("click", drawExam);
    $("#stlChoose").addEventListener("click", chooseExam);
    $("#stlEnter").addEventListener("click", receiveExam);
  }

  function hideMainLanding() {
    if (!mainElement) return;
    const hero = mainElement.querySelector(".hero-slider");
    const welcome = mainElement.querySelector(".welcome-card");
    const heading = mainElement.querySelector(".stage-heading");
    if (hero) hero.hidden = true;
    if (welcome) welcome.hidden = true;
    if (heading) heading.hidden = true;
    const regularExamView = mainElement.querySelector("#student-exam-view");
    if (regularExamView) regularExamView.hidden = true;
  }

  function showMainLanding() {
    if (!mainElement) return;
    const hero = mainElement.querySelector(".hero-slider");
    const welcome = mainElement.querySelector(".welcome-card");
    const heading = mainElement.querySelector(".stage-heading");
    if (hero) hero.hidden = false;
    if (welcome) welcome.hidden = false;
    if (heading) heading.hidden = false;
    setMainDefaultView(true);
  }

  async function openView() {
    if (!auth.currentUser) {
      alert("Vui lòng đăng nhập tài khoản sinh viên trước khi vào thi tự luận.");
      return;
    }
    createView();
    if (!view) return;
    setMainDefaultView(false);
    hideMainLanding();
    view.hidden = false;
    await loadOptions();
  }

  async function closeView() {
    if (currentExam && state?.status !== "submitted") await saveAnswers();
    clearTimeout(saveTimer);
    clearInterval(clockTimer);
    if (view) view.hidden = true;
    showMainLanding();
  }

  const handleButtonClick = event => { event.preventDefault(); openView(); };
  button.addEventListener("click", handleButtonClick);

  return () => {
    destroyed = true;
    button.removeEventListener("click", handleButtonClick);
    clearTimeout(saveTimer);
    clearInterval(clockTimer);
    if (view) view.remove();
  };
}
