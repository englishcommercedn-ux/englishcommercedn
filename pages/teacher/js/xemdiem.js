import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export async function initXemDiem(container) {
  const root = container.matches?.("[data-teacher-xemdiem]")
    ? container : container.querySelector("[data-teacher-xemdiem]");
  if (!root) return;

  let uid = null, classNames = {}, subjectNames = {}, termNames = {};
  let students = [], txRecords = {}, submissions = {}, oralRecords = {};
  let currentTable = null, destroyed = false, messageTimer = null;
  const cleanups = [];
  const $ = (selector) => root.querySelector(selector);
  const listen = (el, event, fn) => {
    if (!el) return;
    el.addEventListener(event, fn);
    cleanups.push(() => el.removeEventListener(event, fn));
  };
  const esc = (v = "") => String(v).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
  const normalize = (v = "") => String(v).normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
    .toLocaleLowerCase("vi").replace(/[^a-z0-9]+/g, " ").trim();
  const formatScore = (v) => {
    if (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) return "";
    const n = Number(v);
    return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  };
  function showMessage(message, error = false) {
    const el = $("#xdMessage");
    if (!el) return;
    el.textContent = message;
    el.className = `xd-message show ${error ? "error" : "success"}`;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => el.classList.remove("show"), 5000);
  }
  const waitForUser = () => new Promise(resolve => {
    if (auth.currentUser) return resolve(auth.currentUser);
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js")
      .then(({ onAuthStateChanged }) => {
        let unsub = onAuthStateChanged(auth, user => { unsub?.(); resolve(user); }, () => resolve(null));
      }).catch(() => resolve(null));
  });

  async function readCatalog(path) {
    const snap = await get(ref(db, path));
    const data = snap.exists() ? snap.val() || {} : {};
    return Object.fromEntries(Object.entries(data).map(([id, item]) => [id,
      typeof item === "string" ? item : (item?.name || item?.ten || item?.title || item?.fullName || id)
    ]));
  }
  async function loadCatalogs() {
    const [classes, subjects] = await Promise.all([readCatalog("catalog/lop"), readCatalog("catalog/monhoc")]);
    classNames = classes; subjectNames = subjects;
    try {
      termNames = await readCatalog("catalog/kythi");
      if (!Object.keys(termNames).length) termNames = await readCatalog("config/danh_muc/kythi");
    } catch (e) {
      console.warn("Không tải được danh mục kỳ thi.", e);
      try { termNames = await readCatalog("config/danh_muc/kythi"); } catch { termNames = {}; }
    }
  }
  function fillSelect(select, placeholder, items, selected = "") {
    const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, "vi"));
    select.innerHTML = `<option value="">${esc(placeholder)}</option>` + sorted.map(x =>
      `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
    if (sorted.some(x => x.id === selected)) select.value = selected;
  }

  async function loadStudents() {
    const snap = await get(ref(db, "users/student"));
    const accounts = snap.exists() ? snap.val() || {} : {};
    const loaded = await Promise.all(Object.entries(accounts).map(async ([studentUid, account]) => {
      if (account?.role !== "student" || account?.status !== "active") return null;
      const profileSnap = await get(ref(db, `student/${studentUid}/profile`));
      const p = profileSnap.exists() ? profileSnap.val() || {} : {};
      const fullName = String(p.fullName || "").trim(), classId = String(p.classId || "").trim();
      if (!fullName || !classId) return null;
      return { uid: studentUid, fullName, classId, className: String(p.className || classNames[classId] || classId) };
    }));
    students = loaded.filter(Boolean);
  }

  
async function loadScores() {
  // 1. Đọc điểm thường xuyên và điểm kiểm tra.
  const [txSnap, subSnap] = await Promise.all([
    get(ref(db, `teacher/${uid}/diemtx`)),
    get(ref(db, `examSubmissions/${uid}`))
  ]);

  txRecords = txSnap.exists() ? txSnap.val() || {} : {};
  submissions = subSnap.exists() ? subSnap.val() || {} : {};

  console.log("[XEM DIEM] TX records:", Object.keys(txRecords).length);
  console.log("[XEM DIEM] Exam submissions:", Object.keys(submissions).length);

  // 2. Đọc điểm vấn đáp theo từng khóa cụ thể.
  // Không đọc toàn bộ studentExam/{studentUid}.
  oralRecords = {};

  const subjectIds = Object.keys(subjectNames || {});
  const termIds = Object.keys(termNames || {});

  const oralTasks = [];

  for (const student of students) {
    for (const subjectId of subjectIds) {
      for (const termId of termIds) {
        const recordKey =
          `oral__t_${uid}__m_${subjectId}__k_${termId}`;

        const path = `studentExam/${student.uid}/${recordKey}`;

        oralTasks.push({
          studentUid: student.uid,
          recordKey,
          path
        });
      }
    }
  }

  // Giới hạn số yêu cầu đồng thời để tránh tạo quá nhiều request.
  const batchSize = 20;

  for (let i = 0; i < oralTasks.length; i += batchSize) {
    const batch = oralTasks.slice(i, i + batchSize);

    const results = await Promise.all(batch.map(async task => {
      try {
        const snap = await get(ref(db, task.path));

        if (!snap.exists()) return null;

        return {
          ...task,
          record: snap.val()
        };
      } catch (error) {
        console.warn(
          "[XEM DIEM] Không đọc được bản ghi vấn đáp:",
          task.path,
          error
        );
        return null;
      }
    }));

    for (const result of results) {
      if (!result || !result.record ||
          typeof result.record !== "object") continue;

      const record = result.record;

      // Chỉ nhận bản ghi thuộc đúng giáo viên đang đăng nhập.
      if (record.teacherUid !== uid) continue;

      oralRecords[`${result.studentUid}__${result.recordKey}`] = {
        ...record,
        studentUid: result.studentUid,
        recordKey: result.recordKey
      };
    }
  }

  console.log(
    "[XEM DIEM] Oral records:",
    Object.keys(oralRecords).length
  );
}


  function termName(termId, fallback = "") {
    return String(fallback || termNames[String(termId || "")] || "Kỳ chưa xác định").trim();
  }
  function semesterInfo(name) {
    const n = normalize(name);
    const match = n.match(/\b(iii|ii|iv|v|vi|vii|viii|ix|x|[0-9]+|i)\b/);
    if (!match) return { suffix: "", rank: 999 };
    const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
    const suffix = match[1].toUpperCase();
    return { suffix: suffix, rank: roman[suffix] || Number(suffix) || 999 };
  }
  function columnInfo(termId, name, examForm = "") {
    const label = termName(termId, name), n = normalize(label), sem = semesterInfo(label);
    let kind = "other", order = 5, title = label;
    if (String(examForm).toLowerCase() === "oral") {
      kind = "oral"; order = 4; title = sem.suffix ? `Vấn đáp ${sem.suffix}` : "Vấn đáp";
    } else if (n.includes("tx")) { kind = "tx"; order = 1; }
    else if (n.includes("giua")) { kind = "mid"; order = 2; }
    else if (n.includes("cuoi")) { kind = "final"; order = 3; }
    return { key: `${kind}__${termId || n}`, label: title, semesterRank: sem.rank, order };
  }
  function toTime(value) {
    if (value === null || value === undefined || value === "") return 0;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
    const d = Date.parse(String(value));
    return Number.isFinite(d) ? d : 0;
  }
  function submissionTime(s) { return toTime(s?.gradedAt || s?.updatedAt || s?.submittedAt || s?.completedAt); }
  function examDetails(s) {
    const snap = s?.examSnapshot || s?.exam || {};
    const kythi = String(snap.kythi || s?.kythi || "");
    const kythiName = termName(kythi, snap.kythi_name || s?.kythi_name || "");
    const examForm = String(snap.examForm || s?.examForm || "");
    return {
      classId: String(snap.lop || s?.classId || s?.lop || ""),
      subjectId: String(snap.monhoc || s?.monhoc || s?.subjectId || ""),
      kythi, kythiName, examForm, column: columnInfo(kythi, kythiName, examForm)
    };
  }

  // Thu thập các cặp lớp-môn và điểm thực tế thuộc giáo viên hiện tại.
  function collectScoreData(classFilter = "", subjectFilter = "") {
    const entries = [], pairs = new Map();
    const addPair = (c, m) => {
      if (c && m) pairs.set(`${c}__${m}`, { classId: c, subjectId: m });
    };
    const matches = (c, m) => (!classFilter || c === classFilter) && (!subjectFilter || m === subjectFilter);

    // TX: một cột cho mỗi kỳ; nếu dữ liệu trùng, dùng bản ghi mới nhất, không tính toán.
    for (const [id, r] of Object.entries(txRecords || {})) {
      if (!r || typeof r !== "object") continue;
      const c = String(r.lopId || ""), m = String(r.monhocId || ""), studentUid = String(r.studentUid || "");
      const k = String(r.kyKiemTraId || ""), name = termName(k, r.kyKiemTra || "");
      const score = Number(r.diem);
      if (!c || !m || !studentUid || !name || !Number.isFinite(score)) continue;
      addPair(c, m);
      if (matches(c, m)) entries.push({ studentUid, classId: c, subjectId: m,
        column: columnInfo(k, name), score, time: toTime(r.updatedAt || r.createdAt || r.ngayCapNhat), sourceId: id });
    }

    // Bài thi thường: chỉ lấy tổng điểm đã hoàn tất chấm; không cộng TN/TL.
    for (const [examId, examSubs] of Object.entries(submissions || {})) {
      if (!examSubs || typeof examSubs !== "object") continue;
      for (const [studentKey, s] of Object.entries(examSubs)) {
        if (!s || typeof s !== "object") continue;
        const d = examDetails(s), studentUid = String(s.studentUid || studentKey);
        if (!d.classId || !d.subjectId || d.examForm === "oral") continue;
        if (!matches(d.classId, d.subjectId) || s.gradingStatus !== "completed" ||
            s.tongDiem === null || s.tongDiem === undefined || s.tongDiem === "") continue;
        const score = Number(s.tongDiem);
        if (Number.isFinite(score)) {
          addPair(d.classId, d.subjectId);
          entries.push({ studentUid, classId: d.classId, subjectId: d.subjectId,
            column: d.column, score, time: submissionTime(s), sourceId: `${examId}__${studentUid}` });
        }
      }
    }

    // Vấn đáp: studentExam/{studentUid}/oral__t_{teacherUid}.../grade.
    for (const r of Object.values(oralRecords || {})) {
      if (!r || typeof r !== "object") continue;
      const snap = r.examSnapshot || {}, grade = r.grade || {};
      const k = String(snap.kythi || r.kythi || "");
      const name = termName(k, snap.kythi_name || r.kythi_name || "");
      const c = String(r.classId || snap.lop || ""), m = String(r.monhoc || snap.monhoc || "");
      const studentUid = String(r.studentUid || ""), score = Number(grade.score);
      if (!studentUid || !c || !m || r.status !== "graded" || grade.score === null ||
          grade.score === undefined || grade.score === "" || !Number.isFinite(score)) continue;
      if (matches(c, m)) {
        addPair(c, m);
        entries.push({ studentUid, classId: c, subjectId: m,
          column: columnInfo(k, name, "oral"), score, time: toTime(grade.gradedAt || r.completedAt), sourceId: r.recordKey || "" });
      }
    }
    return { entries, pairs: [...pairs.values()] };
  }

  function refreshFilterOptions() {
    const oldClass = $("#xdClass").value, oldSubject = $("#xdSubject").value;
    const { pairs } = collectScoreData();
    const classes = [...new Set(pairs.map(p => p.classId))].map(id => ({ id, name: classNames[id] || id }));
    fillSelect($("#xdClass"), "-- Chọn lớp --", classes, oldClass);
    const selectedClass = $("#xdClass").value;
    const subjects = [...new Set(pairs.filter(p => !selectedClass || p.classId === selectedClass).map(p => p.subjectId))]
      .map(id => ({ id, name: subjectNames[id] || id }));
    fillSelect($("#xdSubject"), "-- Chọn môn học --", subjects, oldSubject);
  }

  function buildTable(classId, subjectId) {
    const classStudents = students.filter(s => s.classId === classId)
      .sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
    const { entries } = collectScoreData(classId, subjectId);
    const columnMap = new Map();
    entries.forEach(e => { if (!columnMap.has(e.column.key)) columnMap.set(e.column.key, e.column); });
    const columns = [...columnMap.values()].sort((a, b) =>
      a.semesterRank - b.semesterRank || a.order - b.order || a.label.localeCompare(b.label, "vi"));
    const rows = classStudents.map(student => {
      const scores = {};
      for (const e of entries) {
        if (e.studentUid !== student.uid) continue;
        const prev = scores[e.column.key];
        if (!prev || e.time >= prev.time) scores[e.column.key] = { value: e.score, time: e.time };
      }
      return { ...student, scores };
    });
    return { classId, subjectId, columns, rows };
  }

  function renderTable() {
    refreshFilterOptions();
    const classId = $("#xdClass").value, subjectId = $("#xdSubject").value;
    const ready = Boolean(classId && subjectId);
    $("#xdExport").disabled = true;
    if (!ready) {
      currentTable = null;
      $("#xdHead").innerHTML = `<tr><th>STT</th><th>HỌ TÊN SV</th><th>LỚP</th><th>MÔN</th></tr>`;
      $("#xdRows").innerHTML = `<tr><td class="xd-empty" colspan="4">Vui lòng chọn lớp và môn học để xem bảng điểm.</td></tr>`;
      $("#xdTableTitle").textContent = "Danh sách điểm";
      $("#xdTableCaption").textContent = "Chọn lớp và môn học để xem các kỳ có phát sinh điểm.";
      $("#xdStudentCount").textContent = "0 sinh viên";
      return;
    }
    currentTable = buildTable(classId, subjectId);
    const { columns, rows } = currentTable;
    $("#xdHead").innerHTML = `<tr><th>STT</th><th>HỌ TÊN SV</th><th>LỚP</th><th>MÔN</th>${columns.map(c => `<th>${esc(c.label)}</th>`).join("")}</tr>`;
    const span = 4 + columns.length;
    if (!rows.length) {
      $("#xdRows").innerHTML = `<tr><td class="xd-empty" colspan="${span}">Lớp này chưa có hồ sơ sinh viên hợp lệ.</td></tr>`;
    } else {
      $("#xdRows").innerHTML = rows.map((s, i) => `<tr>
        <td class="xd-stt">${i + 1}</td><td class="xd-name">${esc(s.fullName)}</td>
        <td>${esc(classNames[classId] || s.className || classId)}</td><td>${esc(subjectNames[subjectId] || subjectId)}</td>
        ${columns.map(c => `<td class="xd-score">${formatScore(s.scores[c.key]?.value)}</td>`).join("")}
      </tr>`).join("");
    }
    const classLabel = classNames[classId] || classId, subjectLabel = subjectNames[subjectId] || subjectId;
    $("#xdTableTitle").textContent = `Danh sách điểm - ${classLabel}`;
    $("#xdTableCaption").textContent = `Môn: ${subjectLabel} · ${columns.length} cột điểm phát sinh`;
    $("#xdStudentCount").textContent = `${rows.length} sinh viên`;
    $("#xdExport").disabled = rows.length === 0;
  }

  function exportExcel() {
    if (!currentTable) return;
    const { rows, columns, classId, subjectId } = currentTable;
    const classLabel = classNames[classId] || classId, subjectLabel = subjectNames[subjectId] || subjectId;
    const headers = ["STT", "HỌ TÊN SV", "LỚP", "MÔN", ...columns.map(c => c.label)];
    const cell = v => `<td>${esc(v ?? "")}</td>`;
    const tableRows = rows.map((s, i) => {
      const values = [i + 1, s.fullName, classLabel, subjectLabel, ...columns.map(c => s.scores[c.key]?.value ?? "")];
      return `<tr>${values.map(cell).join("")}</tr>`;
    }).join("");
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="UTF-8"><style>table{border-collapse:collapse}th,td{border:1px solid #9aa7b2;padding:6px;text-align:center}th{background:#eaf2f8;font-weight:bold}</style></head><body><h2>BẢNG ĐIỂM SINH VIÊN</h2><p>Lớp: ${esc(classLabel)} | Môn: ${esc(subjectLabel)}</p><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table></body></html>`;
    const blob = new Blob(["\ufeff", html], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob), anchor = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10);
    const safeClass = classLabel.replace(/[\\/:*?"<>|]+/g, "-"), safeSubject = subjectLabel.replace(/[\\/:*?"<>|]+/g, "-");
    anchor.href = url; anchor.download = `Bang-diem-${safeClass}-${safeSubject}-${date}.xls`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage("Đã xuất Excel theo đúng các cột điểm đang hiển thị.");
  }

  async function refreshAll() {
    const button = $("#xdReload"); button.disabled = true;
    try {
      await loadStudents();
      await loadScores();
      if (destroyed) return;
      renderTable(); showMessage("Đã làm mới dữ liệu bảng điểm.");
    } catch (error) {
      console.error("Làm mới bảng điểm lỗi:", error);
      showMessage(error.message || "Không thể làm mới dữ liệu bảng điểm.", true);
    } finally { button.disabled = false; }
  }

  try {
    const user = await waitForUser();
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    await requireRole("teacher", new URL("logingv.html", window.location.href).href);
    uid = user.uid;
console.log("[XEM DIEM] Auth UID:", auth.currentUser?.uid);
console.log("[XEM DIEM] Data path:", `teacher/${uid}/diemtx`);
console.log("[XEM DIEM] Teacher account:", 
  (await get(ref(db, `users/teacher/${uid}`))).val()
);
console.log("[XEM DIEM] Firebase project:", db.app.options.projectId);
console.log("[XEM DIEM] Database URL:", db.app.options.databaseURL);
    await loadCatalogs();
    await loadStudents();
    await loadScores();
    refreshFilterOptions(); renderTable();
  } catch (error) {
    console.error("Khởi tạo tab Bảng điểm lỗi:", error);
    showMessage(error.message || "Không thể khởi tạo bảng điểm.", true);
    $("#xdRows").innerHTML = `<tr><td class="xd-empty" colspan="4">Không thể tải dữ liệu. Vui lòng kiểm tra quyền đọc Firebase Database Rules.</td></tr>`;
  }

  listen($("#xdClass"), "change", () => { $("#xdSubject").value = ""; renderTable(); });
  listen($("#xdSubject"), "change", renderTable);
  listen($("#xdExport"), "click", exportExcel);
  listen($("#xdReload"), "click", refreshAll);
  return () => {
    destroyed = true; clearTimeout(messageTimer);
    cleanups.forEach(fn => { try { fn(); } catch {} });
  };
}
