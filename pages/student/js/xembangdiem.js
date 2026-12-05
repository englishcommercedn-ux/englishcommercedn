import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export async function initXemBangDiem(container) {
  const root = container.matches?.("[data-xem-bang-diem]")
    ? container : container.querySelector("[data-xem-bang-diem]");
  if (!root) return;

  let destroyed = false;
  let records = [];
  let subjectNames = {};
  let messageTimer = null;
  const cleanups = [];
  const $ = (selector) => root.querySelector(selector);
  const listen = (el, event, fn) => {
    if (!el) return;
    el.addEventListener(event, fn);
    cleanups.push(() => el.removeEventListener(event, fn));
  };
  const esc = (value = "") => String(value).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
  const scoreText = (value) => {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "";
    const n = Number(value);
    return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  };
  const timeValue = (value) => {
    if (!value) return 0;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  function showMessage(message, error = false) {
    const el = $("#sxdMessage");
    if (!el) return;
    el.textContent = message;
    el.className = `sxd-message show${error ? " error" : ""}`;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.remove("show"), 6000);
  }
  async function read(path) {
    const snap = await get(ref(db, path));
    return snap.exists() ? snap.val() || {} : {};
  }
  function labelFrom(item, fallback = "") {
    if (typeof item === "string") return item;
    return String(item?.name || item?.ten || item?.title || item?.fullName || fallback);
  }
  function termLabel(termId, fallback = "") {
    return String(fallback || termNames[String(termId || "")] || "Kỳ chưa xác định").trim();
  }
  let termNames = {};

  function addRecord(list, item) {
    if (!item || !item.subjectId || !item.teacherUid || !item.columnKey || !Number.isFinite(Number(item.score))) return;
    list.push({ ...item, score: Number(item.score), time: timeValue(item.time) });
  }

  async function loadOwnScores(uid) {
    const all = [];
    const errors = [];
    const [teacherAccounts, publicExams, ownExamRecords, catalogTerms, catalogSubjects] = await Promise.all([
      read("users/teacher"),
      read("examPublic"),
      read(`studentExam/${uid}`),
      read("catalog/kythi").catch(() => ({})),
      read("catalog/monhoc").catch(() => ({}))
    ]);
    termNames = Object.fromEntries(Object.entries(catalogTerms).map(([id, value]) => [id, labelFrom(value, id)]));
    subjectNames = Object.fromEntries(Object.entries(catalogSubjects).map(([id, value]) => [id, labelFrom(value, id)]));

    const activeTeachers = Object.entries(teacherAccounts || {}).filter(([, account]) =>
      account?.role === "teacher" && account?.status === "active");

    // Điểm thường xuyên: truy vấn bắt buộc lọc theo UID sinh viên đang đăng nhập.
    for (const [teacherUid, account] of activeTeachers) {
      if (destroyed) return [];
      const teacherName = await read(`teacher/${teacherUid}/profile/fullName`)
        .then(v => typeof v === "string" ? v : labelFrom(v, account?.fullName || "Giáo viên"))
        .catch(() => account?.fullName || "Giáo viên");
      try {
        const txQuery = query(ref(db, `teacher/${teacherUid}/diemtx`), orderByChild("studentUid"), equalTo(uid));
        const txSnap = await get(txQuery);
        const tx = txSnap.exists() ? txSnap.val() || {} : {};
        for (const [recordId, item] of Object.entries(tx)) {
          const subjectId = String(item?.monhocId || "");
          const termId = String(item?.kyKiemTraId || "");
          const score = Number(item?.diem);
          if (!subjectId || !termId || item?.studentUid !== uid || !Number.isFinite(score)) continue;
          const term = termLabel(termId, item?.kyKiemTra || "");
          addRecord(all, {
            teacherUid, teacherName: item?.teacherName || teacherName,
            subjectId, subjectName: item?.monhoc || subjectNames[subjectId] || subjectId,
            columnKey: `tx__${termId}`, columnLabel: term,
            columnOrder: 1, score, time: item?.updatedAt || item?.createdAt,
            sourceId: recordId, category: "tx"
          });
        }
      } catch (error) {
        console.warn("Không đọc được điểm thường xuyên của giáo viên:", teacherUid, error);
        errors.push("điểm thường xuyên");
      }

      // Bài thi viết: chỉ đọc đúng nhánh của sinh viên này, không đọc danh sách bài nộp của cả lớp.
      const teacherExams = publicExams?.[teacherUid] || {};
      for (const [examId, exam] of Object.entries(teacherExams)) {
        if (destroyed) return [];
        const form = String(exam?.examForm || "").toLowerCase();
        if (form === "oral") continue;
        try {
          const submission = await read(`examSubmissions/${teacherUid}/${examId}/${uid}`);
          if (!submission || typeof submission !== "object") continue;
          const snapshot = submission.examSnapshot || exam || {};
          const gradingStatus = String(submission.gradingStatus || "").toLowerCase();
          const rawScore = submission.tongDiem;
          if (gradingStatus !== "completed" || rawScore === null || rawScore === undefined || rawScore === "") continue;
          const score = Number(rawScore);
          const subjectId = String(snapshot.monhoc || exam?.monhoc || submission.monhoc || "");
          const termId = String(snapshot.kythi || exam?.kythi || submission.kythi || "");
          if (!subjectId || !termId || !Number.isFinite(score)) continue;
          const term = termLabel(termId, snapshot.kythi_name || exam?.kythi_name || "");
          const teacherNameFromExam = String(snapshot.teacherName || exam?.teacherName || teacherName);
          addRecord(all, {
            teacherUid, teacherName: teacherNameFromExam,
            subjectId, subjectName: snapshot.monhoc_name || exam?.monhoc_name || subjectNames[subjectId] || subjectId,
            columnKey: `exam__${termId}`, columnLabel: term,
            columnOrder: 2, score,
            time: submission.gradedAt || submission.updatedAt || submission.completedAt || submission.submittedAt,
            sourceId: examId, category: "exam"
          });
        } catch (error) {
          // Bài thi chưa có nhánh nộp hoặc chưa được cấp quyền không làm hỏng toàn bộ bảng.
          if (error?.code && error.code !== "PERMISSION_DENIED") console.warn("Không tải được điểm bài thi:", examId, error);
        }
      }
    }

    // Điểm vấn đáp: đọc toàn bộ các kỳ thuộc chính UID sinh viên hiện tại.
    for (const [recordKey, item] of Object.entries(ownExamRecords || {})) {
      if (!recordKey.startsWith("oral__t_") || !item || typeof item !== "object") continue;
      if (item.status !== "graded" || item.studentUid !== uid || item.grade?.score === null || item.grade?.score === undefined || item.grade?.score === "") continue;
      const snapshot = item.examSnapshot || {};
      const teacherUid = String(item.teacherUid || snapshot.teacherUid || "");
      const subjectId = String(item.monhoc || snapshot.monhoc || "");
      const termId = String(item.kythi || snapshot.kythi || "");
      const score = Number(item.grade.score);
      if (!teacherUid || !subjectId || !termId || !Number.isFinite(score)) continue;
      const teacherName = await read(`teacher/${teacherUid}/profile/fullName`)
        .then(v => typeof v === "string" ? v : labelFrom(v, "Giáo viên"))
        .catch(() => "Giáo viên");
      addRecord(all, {
        teacherUid, teacherName,
        subjectId, subjectName: snapshot.monhoc_name || subjectNames[subjectId] || subjectId,
        columnKey: `oral__${termId}`, columnLabel: `Vấn đáp – ${termLabel(termId, snapshot.kythi_name || "")}`,
        columnOrder: 3, score,
        time: item.grade.gradedAt || item.updatedAt || item.completedAt,
        sourceId: recordKey, category: "oral"
      });
    }

    // Mỗi ô chỉ giữ điểm được cập nhật/chấm gần nhất, không cộng hoặc tính trung bình.
    const latest = new Map();
    for (const item of all) {
      const key = `${item.teacherUid}__${item.subjectId}__${item.columnKey}`;
      const previous = latest.get(key);
      if (!previous || item.time >= previous.time) latest.set(key, item);
    }
    if (errors.length) showMessage("Một số nguồn điểm thường xuyên chưa tải được. Anh/chị có thể thử Làm mới.", true);
    return [...latest.values()];
  }

  function buildColumns(items) {
    const map = new Map();
    for (const item of items) {
      if (!map.has(item.columnKey)) map.set(item.columnKey, {
        key: item.columnKey, label: item.columnLabel, order: item.columnOrder,
        time: item.time
      });
    }
    return [...map.values()].sort((a, b) => a.order - b.order || a.time - b.time || a.label.localeCompare(b.label, "vi"));
  }

  function render() {
    const selectedSubject = $("#sxdSubject")?.value || "";
    const visible = records.filter(item => !selectedSubject || item.subjectId === selectedSubject);
    const groups = new Map();
    for (const item of visible) {
      const key = `${item.subjectId}__${item.teacherUid}`;
      if (!groups.has(key)) groups.set(key, { subjectId: item.subjectId, subjectName: item.subjectName, teacherUid: item.teacherUid, teacherName: item.teacherName, scores: {} });
      groups.get(key).scores[item.columnKey] = item;
    }
    const rows = [...groups.values()].sort((a, b) => a.subjectName.localeCompare(b.subjectName, "vi") || a.teacherName.localeCompare(b.teacherName, "vi"));
    const columns = buildColumns(visible);
    $("#sxdCount").textContent = `${rows.length} dòng điểm`;
    $("#sxdInfo").textContent = records.length
      ? `Tìm thấy ${records.length} điểm đã ghi nhận trong hệ thống.`
      : "Hiện chưa có điểm nào đã được ghi nhận cho tài khoản này.";
    $("#sxdHead").innerHTML = `<tr><th>STT</th><th>MÔN HỌC</th><th>GIÁO VIÊN</th>${columns.map(c => `<th>${esc(c.label)}</th>`).join("")}</tr>`;
    if (!rows.length) {
      $("#sxdRows").innerHTML = `<tr><td class="sxd-empty" colspan="${3 + columns.length}">Chưa có dữ liệu điểm phù hợp.</td></tr>`;
      return;
    }
    $("#sxdRows").innerHTML = rows.map((row, index) => `<tr>
      <td>${index + 1}</td>
      <td class="sxd-left">${esc(row.subjectName || subjectNames[row.subjectId] || row.subjectId)}</td>
      <td class="sxd-left">${esc(row.teacherName || "Giáo viên")}</td>
      ${columns.map(column => `<td class="sxd-score">${row.scores[column.key] ? esc(scoreText(row.scores[column.key].score)) : "—"}</td>`).join("")}
    </tr>`).join("");
  }

  async function reload() {
    const button = $("#sxdReload");
    button.disabled = true;
    button.textContent = "Đang tải...";
    $("#sxdRows").innerHTML = `<tr><td class="sxd-empty" colspan="3">Đang tải dữ liệu...</td></tr>`;
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      records = await loadOwnScores(user.uid);
      const subjects = new Map();
      records.forEach(item => subjects.set(item.subjectId, item.subjectName || subjectNames[item.subjectId] || item.subjectId));
      const select = $("#sxdSubject");
      const selected = select.value;
      select.innerHTML = `<option value="">Tất cả môn học</option>` + [...subjects.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], "vi"))
        .map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("");
      if (subjects.has(selected)) select.value = selected;
      render();
    } catch (error) {
      console.error("Lỗi tải bảng điểm sinh viên:", error);
      showMessage(error.message || "Không thể tải bảng điểm. Vui lòng thử lại.", true);
      $("#sxdInfo").textContent = "Không tải được dữ liệu bảng điểm.";
      $("#sxdRows").innerHTML = `<tr><td class="sxd-empty" colspan="3">Không thể tải bảng điểm. Vui lòng thử lại.</td></tr>`;
    } finally {
      button.disabled = false;
      button.textContent = "↻ Làm mới";
    }
  }

  listen($("#sxdReload"), "click", reload);
  listen($("#sxdSubject"), "change", render);
  await reload();

  return () => {
    destroyed = true;
    clearTimeout(messageTimer);
    cleanups.forEach(fn => fn());
  };
}
