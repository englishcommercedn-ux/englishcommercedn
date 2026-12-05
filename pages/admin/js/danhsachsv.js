
import { getAuth } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

// Dùng cùng Worker đang phục vụ tab Danh sách giáo viên.
const DANHSACHSV_API =
  "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

export function initDanhSachSV(container) {
  const $ = selector => container.querySelector(selector);
  const tbody = $('[data-role="tbody"]');
  const message = $('[data-role="message"]');
  const classFilter = $('[data-role="class-filter"]');
  const count = $('[data-role="count"]');
  const modalRoot = $('[data-role="modal-root"]');

  let students = [];
  let disposed = false;
  let busy = false;

  async function api(path, options = {}) {
    const user = getAuth().currentUser;

    if (!user) {
      throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại.");
    }

    const token = await user.getIdToken();

    const response = await fetch(`${DANHSACHSV_API}${path}`, {
      ...options,
      headers: {
        "Authorization": `Bearer ${token}`,
        ...(options.headers || {})
      }
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.success === false) {
      throw new Error(
        result.message || `API lỗi HTTP ${response.status}`
      );
    }

    return result;
  }

  function render() {
    const selectedClass = classFilter.value;

    const filtered = students.filter(student =>
      !selectedClass || student.classId === selectedClass
    );

    count.textContent =
      `${filtered.length} / ${students.length} sinh viên`;

    tbody.replaceChildren();

    if (!filtered.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");

      td.colSpan = 10;
      td.className = "dssv-muted";
      td.textContent = "Không có sinh viên trong lớp này.";

      tr.append(td);
      tbody.append(tr);
      return;
    }

    filtered.forEach((student, index) => {
      const tr = document.createElement("tr");

      const values = [
        index + 1,
        student.fullName || "—",
        student.phone || "—",
        student.className || "—",
        student.username || "—"
      ];

      values.forEach((value, valueIndex) => {
        const td = document.createElement("td");
        td.textContent = String(value);

        if (valueIndex === 1 || valueIndex === 2) {
          td.className = "dssv-contact";
        }

        tr.append(td);
      });

      // Cột Pass: Reset
      const passTd = document.createElement("td");
      const resetBtn = document.createElement("button");

      resetBtn.type = "button";
      resetBtn.className = "dssv-btn dssv-reset";
      resetBtn.textContent = "Reset";
      resetBtn.addEventListener("click", () =>
        resetPassword(student)
      );

      passTd.append(resetBtn);
      tr.append(passTd);

      // Cột Hồ sơ: Xem
      const profileTd = document.createElement("td");
      const viewBtn = document.createElement("button");

      viewBtn.type = "button";
      viewBtn.className = "dssv-btn dssv-view";
      viewBtn.textContent = "Xem";
      viewBtn.addEventListener("click", () =>
        showProfile(student)
      );

      profileTd.append(viewBtn);
      tr.append(profileTd);

      // Mail, Facebook, Zalo
      [student.email, student.facebook, student.zalo].forEach(value => {
        const td = document.createElement("td");
        td.className = "dssv-contact";
        td.textContent = value || "—";
        tr.append(td);
      });

      tbody.append(tr);
    });
  }

  function showProfile(student) {
    const fields = [
      ["ID", student.uid],
      ["Username", student.username],
      ["Họ và tên", student.fullName],
      ["Điện thoại", student.phone],
      ["Lớp", student.className],
      ["Email", student.email],
      ["Facebook", student.facebook],
      ["Zalo", student.zalo],
      ["Giới tính", student.gender],
      ["Ngày sinh", student.birthDate],
      ["Trường", student.school],
      ["Trạng thái", student.status]
    ];

    modalRoot.replaceChildren();

    const overlay = document.createElement("div");
    overlay.className = "dssv-overlay";

    const modal = document.createElement("div");
    modal.className = "dssv-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");

    const title = document.createElement("h3");
    title.textContent = "HỒ SƠ SINH VIÊN";
    modal.append(title);

    if (student.avatar) {
      const img = document.createElement("img");
      img.className = "dssv-avatar";
      img.src = student.avatar;
      img.alt = "Ảnh đại diện sinh viên";
      img.referrerPolicy = "no-referrer";
      modal.append(img);
    }

    const grid = document.createElement("div");
    grid.className = "dssv-profile-grid";

    fields.forEach(([label, value]) => {
      const item = document.createElement("div");
      item.className = "dssv-profile-item";

      const strong = document.createElement("strong");
      strong.textContent = label;

      const span = document.createElement("span");
      span.textContent = value || "—";

      item.append(strong, span);
      grid.append(item);
    });

    modal.append(grid);

    const actions = document.createElement("div");
    actions.className = "dssv-modal-actions";

    const close = document.createElement("button");
    close.type = "button";
    close.className = "dssv-btn dssv-secondary";
    close.textContent = "Close";
    close.addEventListener("click", () =>
      modalRoot.replaceChildren()
    );

    actions.append(close);
    modal.append(actions);

    overlay.append(modal);

    overlay.addEventListener("click", event => {
      if (event.target === overlay) {
        modalRoot.replaceChildren();
      }
    });

    modalRoot.append(overlay);
  }

  async function resetPassword(student) {
    if (busy) return;

    const label =
      student.username || student.fullName || student.uid;

    if (!confirm(
      `Reset mật khẩu cho sinh viên ${label}? Mật khẩu hiện tại sẽ không còn sử dụng được.`
    )) {
      return;
    }

    busy = true;
    message.textContent = "Đang reset mật khẩu...";

    try {
      const result = await api(
        "/admin-student-reset-password",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            uid: student.uid
          })
        }
      );

      modalRoot.replaceChildren();

      const overlay = document.createElement("div");
      overlay.className = "dssv-overlay";

      const modal = document.createElement("div");
      modal.className = "dssv-modal";

      const title = document.createElement("h3");
      title.textContent = "RESET PASS STUDENT";

      const username = document.createElement("p");
      username.textContent =
        `Username: ${result.username || student.username || "—"}`;

      const password = document.createElement("div");
      password.className = "dssv-password";
      password.textContent = result.password || "";

      const note = document.createElement("p");
      note.className = "dssv-muted";
      note.textContent =
        "Hãy sao chép và gửi mật khẩu mới cho sinh viên. Mật khẩu chỉ hiển thị tại cửa sổ này.";

      const actions = document.createElement("div");
      actions.className = "dssv-modal-actions";

      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "dssv-btn dssv-primary";
      copy.textContent = "Copy";

      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(result.password || "");
          copy.textContent = "Đã Copy";
        } catch {
          copy.textContent = "Không Copy được";
        }
      });

      const close = document.createElement("button");
      close.type = "button";
      close.className = "dssv-btn dssv-secondary";
      close.textContent = "Close";
      close.addEventListener("click", () =>
        modalRoot.replaceChildren()
      );

      actions.append(copy, close);
      modal.append(title, username, password, note, actions);
      overlay.append(modal);

      overlay.addEventListener("click", event => {
        if (event.target === overlay) {
          modalRoot.replaceChildren();
        }
      });

      modalRoot.append(overlay);

      message.textContent =
        `Đã reset mật khẩu cho ${result.username || student.username || "sinh viên"}.`;

    } catch (error) {
      message.textContent =
        error.message || "Không thể reset mật khẩu sinh viên.";

      alert(message.textContent);

    } finally {
      busy = false;
    }
  }

  function updateClassOptions(classes) {
    classFilter.replaceChildren(
      new Option("-- Tất cả lớp --", "")
    );

    (classes || []).forEach(item => {
      classFilter.add(new Option(item.name, item.id));
    });
  }

  const onClassChange = () => render();

  classFilter.addEventListener("change", onClassChange);

  api("/admin-students")
    .then(result => {
      if (disposed) return;

      students = Array.isArray(result.students)
        ? result.students
        : [];

      updateClassOptions(result.classes || []);

      message.textContent = students.length
        ? ""
        : "Chưa có dữ liệu sinh viên.";

      render();
    })
    .catch(error => {
      if (!disposed) {
        message.textContent =
          error.message || "Không tải được danh sách sinh viên.";
      }
    });

  return () => {
    disposed = true;
    classFilter.removeEventListener("change", onClassChange);
    modalRoot.replaceChildren();
  };
}
