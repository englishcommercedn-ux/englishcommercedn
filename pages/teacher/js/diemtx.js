
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, set, remove, push, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export async function initDiemTX(container) {
  const root = container.matches?.("[data-teacher-diemtx]")
    ? container
    : container.querySelector("[data-teacher-diemtx]");

  if (!root) return;

  // Trạng thái mặc định của biểu mẫu khi mở tab.
  const initialSaveButton = root.querySelector("#dtxSave");
  if (initialSaveButton) initialSaveButton.textContent = "＋ Thêm điểm";

  const initialCancelButton = root.querySelector("#dtxCancelEdit");
  if (initialCancelButton) initialCancelButton.hidden = true;

  const initialEditHint = root.querySelector("#dtxEditHint");
  if (initialEditHint) initialEditHint.hidden = true;

  let uid = null;
  let teacherProfile = {};
  let studentsByClass = {};
  let records = {};
  let editingId = null;
  let pendingDeleteId = null;
  let messageTimer = null;

  const cleanups = [];
  const $ = (selector) => root.querySelector(selector);

  const listen = (element, event, callback) => {
    if (!element) return;
    element.addEventListener(event, callback);
    cleanups.push(() => element.removeEventListener(event, callback));
  };

  const esc = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));

  const normalize = (value = "") => String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLocaleLowerCase("vi")
    .trim();

  // Trả về ngày hiện tại theo múi giờ máy người dùng (không bị lệch UTC).
  function localDateValue() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  const waitForUser = () => new Promise((resolve) => {
    if (auth.currentUser) return resolve(auth.currentUser);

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

  function showMessage(message, isError = false) {
    const element = $("#dtxMessage");
    if (!element) return;

    element.textContent = message;
    element.className = `dtx-message show ${isError ? "error" : "success"}`;

    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      element.classList.remove("show");
    }, 4000);
  }

  function catalogName(item, id) {
    if (typeof item === "string") return item;
    return item?.name || item?.ten || item?.title || item?.fullName || id;
  }

  async function loadCatalog(path, select, placeholder) {
    const snapshot = await get(ref(db, path));
    const data = snapshot.exists() ? snapshot.val() || {} : {};

    const items = Object.entries(data)
      .map(([id, item]) => ({ id, name: catalogName(item, id) }))
      .sort((a, b) => a.name.localeCompare(b.name, "vi"));

    select.innerHTML = `<option value="">${esc(placeholder)}</option>` +
      items.map((item) =>
        `<option value="${esc(item.id)}">${esc(item.name)}</option>`
      ).join("");

    return Object.fromEntries(items.map((item) => [item.id, item.name]));
  }

  async function loadCatalogs() {
    const [classes, subjects] = await Promise.all([
      loadCatalog("catalog/lop", $("#dtxClass"), "-- Chọn lớp --"),
      loadCatalog("catalog/monhoc", $("#dtxSubject"), "-- Chọn môn học --")
    ]);

    let terms = {};
    try {
      terms = await loadCatalog(
        "catalog/kythi",
        $("#dtxTerm"),
        "-- Chọn kỳ kiểm tra --"
      );

      if (!Object.keys(terms).length) {
        terms = await loadCatalog(
          "config/danh_muc/kythi",
          $("#dtxTerm"),
          "-- Chọn kỳ kiểm tra --"
        );
      }
    } catch (error) {
      console.warn("Không tải được catalog/kythi, thử đường dẫn dự phòng:", error);
      terms = await loadCatalog(
        "config/danh_muc/kythi",
        $("#dtxTerm"),
        "-- Chọn kỳ kiểm tra --"
      );
    }

    await Promise.all([
      loadCatalog("catalog/lop", $("#dtxFilterClass"), "Tất cả lớp"),
      loadCatalog("catalog/monhoc", $("#dtxFilterSubject"), "Tất cả môn học"),
      loadCatalog("catalog/kythi", $("#dtxFilterTerm"), "Tất cả kỳ kiểm tra")
        .then(async (loaded) => {
          if (Object.keys(loaded).length) return;
          await loadCatalog(
            "config/danh_muc/kythi",
            $("#dtxFilterTerm"),
            "Tất cả kỳ kiểm tra"
          );
        })
    ]);

    return { classes, subjects, terms };
  }

  async function loadTeacherProfile() {
    const snapshot = await get(ref(db, `teacher/${uid}/profile`));
    teacherProfile = snapshot.exists() ? snapshot.val() || {} : {};

    $("#dtxTeacherName").textContent =
      teacherProfile.fullName ||
      teacherProfile.name ||
      auth.currentUser?.displayName ||
      "Giáo viên";
  }

  async function loadStudentRoster() {
  const accountsSnapshot = await get(
    query(
      ref(db, "users/student"),
      orderByChild("status"),
      equalTo("active")
    )
  );

  const accounts = accountsSnapshot.exists()
    ? accountsSnapshot.val() || {}
    : {};

  const students = await Promise.all(
    Object.entries(accounts).map(async ([studentUid, account]) => {
      if (
        account?.role !== "student" ||
        account?.status !== "active"
      ) {
        return null;
      }

      // Chỉ đọc hồ sơ một lần cho mỗi sinh viên.
      const profileSnapshot = await get(
        ref(db, `student/${studentUid}/profile`)
      );

      const profile = profileSnapshot.exists()
        ? profileSnapshot.val() || {}
        : {};

      const fullName = String(profile.fullName || "").trim();
      const classId = String(profile.classId || "").trim();

      if (!fullName || !classId) return null;

      return {
        uid: studentUid,
        fullName,
        classId,
        className: String(profile.className || classId)
      };
    })
  );

  return students.filter(Boolean);
}

    async function loadStudents() {
    const students = await loadStudentRoster();
    studentsByClass = {};

    for (const student of students) {
      const { classId } = student;
      if (!studentsByClass[classId]) studentsByClass[classId] = [];
      studentsByClass[classId].push(student);
    }

    for (const list of Object.values(studentsByClass)) {
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
    }

    const total = Object.values(studentsByClass)
      .reduce((sum, list) => sum + list.length, 0);

    $("#dtxStudentHint").textContent = total
      ? `Đã tải ${total} sinh viên. Chọn lớp để xem danh sách.`
      : "Chưa tìm thấy sinh viên có đủ họ tên và lớp trong danh sách tài khoản.";

    return total;
  }

  async function loadRecords() {
    const snapshot = await get(ref(db, `teacher/${uid}/diemtx`));
    records = snapshot.exists() ? snapshot.val() || {} : {};
    renderRecords();
  }

  function classLabel(classId, fallback = "") {
    const option = $("#dtxClass").querySelector(
      `option[value="${CSS.escape(String(classId || ""))}"]`
    );

    if (option) return option.textContent;

    const filterOption = $("#dtxFilterClass").querySelector(
      `option[value="${CSS.escape(String(classId || ""))}"]`
    );

    return filterOption?.textContent || fallback || classId || "";
  }

  function subjectLabel(subjectId, fallback = "") {
    const option = $("#dtxSubject").querySelector(
      `option[value="${CSS.escape(String(subjectId || ""))}"]`
    );

    if (option) return option.textContent;

    const filterOption = $("#dtxFilterSubject").querySelector(
      `option[value="${CSS.escape(String(subjectId || ""))}"]`
    );

    return filterOption?.textContent || fallback || subjectId || "";
  }

  function termLabel(termId, fallback = "") {
    const option = $("#dtxTerm").querySelector(
      `option[value="${CSS.escape(String(termId || ""))}"]`
    );

    if (option) return option.textContent;

    const filterOption = $("#dtxFilterTerm").querySelector(
      `option[value="${CSS.escape(String(termId || ""))}"]`
    );

    return filterOption?.textContent || fallback || termId || "";
  }

  function setStudentDropdownOpen(isOpen) {
    const panel = $("#dtxStudentSuggestions");
    const toggle = $("#dtxStudentDropdown");

    panel.hidden = !isOpen;
    toggle?.setAttribute("aria-expanded", String(isOpen));
    $("#dtxStudentSearch").setAttribute("aria-expanded", String(isOpen));
  }

  function resetStudentSelection() {
    $("#dtxStudentSearch").value = "";
    $("#dtxStudentSearch").dataset.studentUid = "";
    $("#dtxStudentSearch").disabled = !$("#dtxClass").value;
    $("#dtxStudentDropdown").disabled = !$("#dtxClass").value;

    $("#dtxStudentSearch").placeholder = $("#dtxClass").value
      ? "Nhập tên hoặc chọn sinh viên trong danh sách..."
      : "Chọn lớp trước, nhập tên sinh viên...";

    setStudentDropdownOpen(false);

    $("#dtxClearStudent").hidden = true;
    $("#dtxSelectedStudent").hidden = true;
    $("#dtxSelectedStudent").textContent = "";

    $("#dtxStudentHint").textContent = $("#dtxClass").value
      ? `${(studentsByClass[$("#dtxClass").value] || []).length} sinh viên trong lớp`
      : "Vui lòng chọn lớp trước.";
  }

  function selectStudent(student) {
    $("#dtxStudentSearch").value = student.fullName;
    $("#dtxStudentSearch").dataset.studentUid = student.uid;

    setStudentDropdownOpen(false);

    $("#dtxClearStudent").hidden = false;
    $("#dtxSelectedStudent").hidden = false;

    $("#dtxSelectedStudent").innerHTML =
      `<strong>${esc(student.fullName)}</strong><span>UID: ${esc(student.uid)}</span>`;

    $("#dtxStudentHint").textContent = "Đã chọn đúng sinh viên.";
  }

  function renderStudentSuggestions(open = true, preserveSelection = false) {
    const classId = $("#dtxClass").value;
    const queryText = preserveSelection ? "" : $("#dtxStudentSearch").value.trim();
    const panel = $("#dtxStudentSuggestions");

    // Khi giáo viên tự gõ lại, bỏ UID cũ để tránh lưu nhầm sinh viên.
    // Mở dropdown bằng nút mũi tên thì vẫn giữ sinh viên đang chọn.
    if (!preserveSelection) {
      $("#dtxStudentSearch").dataset.studentUid = "";
      $("#dtxClearStudent").hidden = true;
      $("#dtxSelectedStudent").hidden = true;
    }

    if (!classId) {
      setStudentDropdownOpen(false);
      return;
    }

    const classStudents = studentsByClass[classId] || [];

    if (!classStudents.length) {
      panel.innerHTML =
        `<div class="dtx-suggestion-note">Lớp này chưa có sinh viên trong danh sách hoặc hệ thống chưa tải được hồ sơ sinh viên.</div>`;

      setStudentDropdownOpen(open);
      return;
    }

    const needle = normalize(queryText);

    const matches = classStudents
      .filter((student) => !needle || normalize(student.fullName).includes(needle))
      .slice(0, 100);

    if (!matches.length) {
      panel.innerHTML =
        `<div class="dtx-suggestion-note">Không tìm thấy sinh viên phù hợp trong lớp này.</div>`;

      setStudentDropdownOpen(open);
      return;
    }

    panel.innerHTML = matches.map((student) => `
      <button type="button" class="dtx-suggestion" role="option"
        aria-selected="false" data-student-uid="${esc(student.uid)}">
        <span class="dtx-student-avatar">${esc(student.fullName.trim().charAt(0).toLocaleUpperCase("vi"))}</span>
        <span class="dtx-suggestion-name">${esc(student.fullName)}</span>
        <small>Chọn</small>
      </button>
    `).join("");

    setStudentDropdownOpen(open);
  }

  function getSelectedStudent() {
    const studentUid = $("#dtxStudentSearch").dataset.studentUid;
    const classId = $("#dtxClass").value;

    return (studentsByClass[classId] || [])
      .find((student) => student.uid === studentUid) || null;
  }

  // Đưa toàn bộ biểu mẫu về trạng thái mặc định.
  function resetForm() {
    editingId = null;

    $("#dtxTerm").value = "";
    $("#dtxClass").value = "";
    $("#dtxSubject").value = "";
    $("#dtxScore").value = "";
    $("#dtxDate").value = localDateValue();

    resetStudentSelection();

    $("#dtxSave").textContent = "＋ Thêm điểm";
    $("#dtxSave").disabled = false;

    $("#dtxCancelEdit").hidden = true;
    $("#dtxEditHint").hidden = true;
  }

  function startEdit(id, record) {
    editingId = id;

    $("#dtxTerm").value = record.kyKiemTraId || "";
    $("#dtxClass").value = record.lopId || "";
    $("#dtxSubject").value = record.monhocId || "";
    $("#dtxScore").value = record.diem ?? "";
    $("#dtxDate").value = record.ngayCapNhat || "";

    const student = (studentsByClass[String(record.lopId)] || [])
      .find((item) => item.uid === record.studentUid) || {
        uid: record.studentUid,
        fullName: record.studentName || "Sinh viên",
        classId: String(record.lopId || ""),
        className: record.lop || ""
      };

    $("#dtxStudentSearch").disabled = false;
    $("#dtxStudentDropdown").disabled = false;

    selectStudent(student);

    $("#dtxSave").textContent = "Lưu";
    $("#dtxCancelEdit").hidden = false;
    $("#dtxEditHint").hidden = false;

    $("#dtxTerm").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }

  function renderRecords() {
    const termFilter = $("#dtxFilterTerm").value;
    const classFilter = $("#dtxFilterClass").value;
    const subjectFilter = $("#dtxFilterSubject").value;
    const nameFilter = normalize($("#dtxFilterName").value);

    const entries = Object.entries(records || {})
      .filter(([id, record]) => record && typeof record === "object")
      .filter(([, record]) =>
        (!termFilter || String(record.kyKiemTraId || "") === termFilter) &&
        (!classFilter || String(record.lopId || "") === classFilter) &&
        (!subjectFilter || String(record.monhocId || "") === subjectFilter) &&
        (!nameFilter || normalize(record.studentName || "").includes(nameFilter))
      )
      .sort((a, b) =>
        String(b[1].ngayCapNhat || "").localeCompare(
          String(a[1].ngayCapNhat || "")
        ) ||
        Number(b[1].updatedAt || b[1].createdAt || 0) -
        Number(a[1].updatedAt || a[1].createdAt || 0)
      );

    $("#dtxRecordCount").textContent = String(entries.length);

    $("#dtxListSummary").textContent = nameFilter
      ? `Kết quả tìm kiếm cho “${$("#dtxFilterName").value.trim()}”`
      : "Các điểm TX đã cập nhật";

    if (!entries.length) {
      $("#dtxRows").innerHTML = `
        <tr><td colspan="9" class="dtx-empty">
          Chưa có bản ghi phù hợp. Anh có thể thêm điểm ở biểu mẫu phía trên.
        </td></tr>`;

      return;
    }

    $("#dtxRows").innerHTML = entries.map(([id, record], index) => `
      <tr>
        <td class="dtx-stt">${index + 1}</td>
        <td><strong class="dtx-student-name">${esc(record.studentName || "Chưa có tên")}</strong></td>
        <td>${esc(record.lop || classLabel(record.lopId))}</td>
        <td>${esc(record.ngayCapNhat || "")}</td>
        <td>${esc(record.monhoc || subjectLabel(record.monhocId))}</td>
        <td><span class="dtx-term-pill">📚 ${esc(record.kyKiemTra || termLabel(record.kyKiemTraId))}</span></td>
        <td><span class="dtx-type-pill">TX</span></td>
        <td><strong class="dtx-score">${esc(record.diem ?? "")}</strong></td>
        <td>
          <div class="dtx-row-actions">
            <button type="button" class="dtx-action-edit"
              data-edit-id="${esc(id)}"
              title="Sửa điểm của ${esc(record.studentName || "sinh viên")}">Sửa</button>

            <button type="button" class="dtx-action-delete"
              data-delete-id="${esc(id)}"
              title="Xóa điểm của ${esc(record.studentName || "sinh viên")}">Xóa</button>
          </div>
        </td>
      </tr>
    `).join("");
  }

  async function saveRecord() {
    const termId = $("#dtxTerm").value;
    const classId = $("#dtxClass").value;
    const subjectId = $("#dtxSubject").value;
    const student = getSelectedStudent();
    const scoreText = $("#dtxScore").value.trim();
    const score = Number(scoreText);
    const date = $("#dtxDate").value;

    if (!termId || !classId || !subjectId || !student || !scoreText || !date) {
      throw new Error(
        "Anh cần nhập đầy đủ kỳ kiểm tra, lớp, môn học, sinh viên, số điểm và ngày cập nhật."
      );
    }

    if (!Number.isFinite(score) || score < 0 || score > 10) {
      throw new Error("Số điểm phải nằm trong khoảng từ 0 đến 10.");
    }

    if (student.classId !== classId) {
      throw new Error(
        "Sinh viên được chọn không thuộc lớp đang chọn. Vui lòng chọn lại."
      );
    }

    const now = Date.now();

    const record = {
      studentUid: student.uid,
      studentName: student.fullName,
      lopId: classId,
      lop: classLabel(classId),
      monhocId: subjectId,
      monhoc: subjectLabel(subjectId),
      kyKiemTraId: termId,
      kyKiemTra: termLabel(termId),
      loaiKT: "TX",
      diem: Math.round(score * 100) / 100,
      ngayCapNhat: date,
      teacherUid: uid,
      teacherName: teacherProfile.fullName || teacherProfile.name || "",
      updatedAt: now
    };

    const button = $("#dtxSave");
    button.disabled = true;

    try {
      if (editingId) {
        const old = records[editingId] || {};

        await set(ref(db, `teacher/${uid}/diemtx/${editingId}`), {
          ...old,
          ...record,
          createdAt: old.createdAt || now
        });

        records[editingId] = {
          ...old,
          ...record,
          createdAt: old.createdAt || now
        };

        showMessage("Đã cập nhật điểm thường xuyên.");
      } else {
        const newRef = push(ref(db, `teacher/${uid}/diemtx`));

        await set(newRef, {
          ...record,
          createdAt: now
        });

        records[newRef.key] = {
          ...record,
          createdAt: now
        };

        showMessage("Đã thêm điểm thường xuyên.");
      }

      // Lưu thành công: xóa form và trở về trạng thái thêm điểm.
      resetForm();
      renderRecords();
    } finally {
      button.disabled = false;
    }
  }

  function openDeleteConfirm(id) {
    pendingDeleteId = id;

    const record = records[id];

    $("#dtxConfirmText").textContent =
      `Xóa điểm TX ${record?.diem ?? ""} của ${record?.studentName || "sinh viên"}? Thao tác này không thể hoàn tác.`;

    $("#dtxConfirm").hidden = false;
  }

  async function deleteRecord() {
    if (!pendingDeleteId) return;

    const id = pendingDeleteId;
    $("#dtxConfirmDelete").disabled = true;

    try {
      await remove(ref(db, `teacher/${uid}/diemtx/${id}`));

      delete records[id];
      pendingDeleteId = null;
      $("#dtxConfirm").hidden = true;

      if (editingId === id) {
        resetForm();
      }

      renderRecords();
      showMessage("Đã xóa bản ghi điểm TX.");
    } catch (error) {
      showMessage(error.message || "Không thể xóa bản ghi điểm.", true);
    } finally {
      $("#dtxConfirmDelete").disabled = false;
    }
  }

  async function refreshAll() {
    $("#dtxReload").disabled = true;

    try {
      await Promise.all([
        loadTeacherProfile(),
        loadStudents(),
        loadRecords()
      ]);

      resetStudentSelection();
      showMessage("Đã làm mới dữ liệu.");
    } catch (error) {
      showMessage(error.message || "Không thể tải lại dữ liệu.", true);
    } finally {
      $("#dtxReload").disabled = false;
    }
  }

  // =====================================================
  // KHỞI TẠO DỮ LIỆU VÀ XÁC THỰC GIÁO VIÊN
  // =====================================================
  try {
    const user = await waitForUser();

    if (!user) {
      throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    }

    await requireRole(
      "teacher",
      new URL("logingv.html", window.location.href).href
    );

    uid = user.uid;

    const initResults = await Promise.allSettled([
      loadCatalogs(),
      loadTeacherProfile(),
      loadStudents(),
      loadRecords()
    ]);

    // Lỗi đọc danh sách sinh viên được báo riêng để không che mất
    // các phần còn lại của tab.
    const studentLoad = initResults[2];

    if (studentLoad.status === "rejected") {
      console.error(
        "Không thể đọc danh sách /student:",
        studentLoad.reason
      );

      $("#dtxStudentHint").textContent =
        "Không có quyền đọc danh sách sinh viên từ /student. Cần kiểm tra Firebase Database Rules.";

      showMessage(
        studentLoad.reason?.message ||
        "Không thể tải danh sách sinh viên. Kiểm tra quyền đọc /student trong Firebase Rules.",
        true
      );
    }

    const criticalFailure = [
      initResults[0],
      initResults[1],
      initResults[3]
    ].find((result) => result.status === "rejected");

    if (criticalFailure) {
      throw criticalFailure.reason;
    }

    resetForm();

    if (studentLoad.status === "rejected") {
      $("#dtxStudentHint").textContent =
        "Không đọc được /student. Vui lòng kiểm tra Firebase Database Rules.";
    }

    renderRecords();
  } catch (error) {
    console.error("Khởi tạo tab Điểm TX lỗi:", error);

    showMessage(
      error.message || "Không thể khởi tạo tab Điểm TX.",
      true
    );

    $("#dtxRows").innerHTML =
      `<tr><td colspan="9" class="dtx-empty">Không thể tải dữ liệu. Vui lòng thử làm mới.</td></tr>`;
  }

  // =====================================================
  // SỰ KIỆN CHỌN LỚP VÀ CHỌN SINH VIÊN
  // =====================================================

  // Chọn lớp thì bật ô tìm sinh viên và giới hạn kết quả trong lớp.
  listen($("#dtxClass"), "change", () => {
    resetStudentSelection();
    $("#dtxStudentSearch").focus();
  });

  listen($("#dtxStudentSearch"), "input", () => {
    renderStudentSuggestions(true);
  });

  listen($("#dtxStudentSearch"), "focus", () => {
    if (
      $("#dtxClass").value &&
      !$("#dtxStudentSearch").dataset.studentUid
    ) {
      renderStudentSuggestions(true);
    }
  });

  listen($("#dtxStudentDropdown"), "click", () => {
    if (!$("#dtxClass").value) return;

    const isOpen = !$("#dtxStudentSuggestions").hidden;

    if (isOpen) {
      setStudentDropdownOpen(false);
    } else {
      renderStudentSuggestions(true, true);
      $("#dtxStudentSearch").focus();
    }
  });

  listen($("#dtxStudentSearch"), "keydown", (event) => {
    if (event.key === "Escape") {
      setStudentDropdownOpen(false);
    }
  });

  listen($("#dtxStudentSuggestions"), "click", (event) => {
    const button = event.target.closest("[data-student-uid]");
    if (!button) return;

    const student = (studentsByClass[$("#dtxClass").value] || [])
      .find((item) => item.uid === button.dataset.studentUid);

    if (student) {
      selectStudent(student);
    }
  });

  listen($("#dtxClearStudent"), "click", () => {
    $("#dtxStudentSearch").value = "";
    $("#dtxStudentSearch").dataset.studentUid = "";

    $("#dtxClearStudent").hidden = true;
    $("#dtxSelectedStudent").hidden = true;

    $("#dtxStudentSearch").focus();
    renderStudentSuggestions(true);
  });

  // =====================================================
  // SỰ KIỆN THÊM VÀ SỬA ĐIỂM
  // =====================================================

  listen($("#dtxSave"), "click", async () => {
    try {
      await saveRecord();
    } catch (error) {
      showMessage(
        error.message || "Không thể lưu điểm TX.",
        true
      );
    }
  });

  // Hủy sửa: không ghi dữ liệu, xóa form và trở về mặc định.
  listen($("#dtxCancelEdit"), "click", () => {
    resetForm();
  });

  // =====================================================
  // SỰ KIỆN LỌC DANH SÁCH
  // =====================================================

  [
    "#dtxFilterTerm",
    "#dtxFilterClass",
    "#dtxFilterSubject",
    "#dtxFilterName"
  ].forEach((selector) => {
    listen($(selector), "input", renderRecords);
  });

  [
    "#dtxFilterTerm",
    "#dtxFilterClass",
    "#dtxFilterSubject"
  ].forEach((selector) => {
    listen($(selector), "change", renderRecords);
  });

  // =====================================================
  // SỰ KIỆN SỬA VÀ XÓA TỪNG BẢN GHI
  // =====================================================

  listen($("#dtxRows"), "click", (event) => {
    const editButton = event.target.closest("[data-edit-id]");
    const deleteButton = event.target.closest("[data-delete-id]");

    if (editButton) {
      const id = editButton.dataset.editId;

      if (records[id]) {
        startEdit(id, records[id]);
      }

      return;
    }

    if (deleteButton) {
      openDeleteConfirm(deleteButton.dataset.deleteId);
    }
  });

  // =====================================================
  // HỘP THOẠI XÁC NHẬN XÓA
  // =====================================================

  listen($("#dtxConfirmCancel"), "click", () => {
    pendingDeleteId = null;
    $("#dtxConfirm").hidden = true;
  });

  listen($("#dtxConfirmDelete"), "click", deleteRecord);

  listen($("#dtxConfirm"), "click", (event) => {
    if (event.target === $("#dtxConfirm")) {
      pendingDeleteId = null;
      $("#dtxConfirm").hidden = true;
    }
  });

  // =====================================================
  // LÀM MỚI DỮ LIỆU
  // =====================================================

  listen($("#dtxReload"), "click", refreshAll);

  // Đóng danh sách gợi ý khi bấm ra ngoài ô tìm sinh viên.
  listen(root, "click", (event) => {
    if (!event.target.closest(".dtx-search-wrap")) {
      $("#dtxStudentSuggestions").hidden = true;
    }
  });

  // Dọn sự kiện khi rời tab.
  return () => {
    clearTimeout(messageTimer);
    cleanups.forEach((cleanup) => cleanup());
  };
}
