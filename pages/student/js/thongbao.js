import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

export async function initThongBaoSV(container) {
  const root = container?.matches?.("[data-student-thongbao]")
    ? container
    : container?.querySelector?.("[data-student-thongbao]");
  if (!root) return () => {};

  const $ = (selector) => root.querySelector(selector);
  const tbody = $('[data-role="notice-tbody"]');
  const message = $('[data-role="notice-message"]');
  const count = $('[data-role="notice-count"]');
  const modalRoot = $('[data-role="notice-modal-root"]');

  let disposed = false;
  let operation = 0;
  let notifications = [];
  let currentUid = "";
  let readIds = new Set();

  const storageKey = (uid) => `ecdn_student_notice_read_${uid}`;

  function loadReadIds(uid) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(uid)) || "[]");
      return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch {
      return new Set();
    }
  }

  function saveReadIds() {
    try {
      localStorage.setItem(storageKey(currentUid), JSON.stringify([...readIds]));
    } catch (error) {
      console.warn("Không lưu được trạng thái đã xem thông báo:", error);
    }
  }

  function formatDate(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
    return new Intl.DateTimeFormat("vi-VN", {
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit"
    }).format(new Date(timestamp));
  }

  function setMessage(text, isError = false) {
    message.textContent = text || "";
    message.hidden = !text;
    message.classList.toggle("is-error", isError);
  }

  function closeModal() {
    modalRoot.replaceChildren();
  }

  function showNotice(item) {
    const overlay = document.createElement("div");
    overlay.className = "sv-notice-overlay";

    const modal = document.createElement("section");
    modal.className = "sv-notice-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "svNoticeModalTitle");

    const heading = document.createElement("div");
    heading.className = "sv-notice-modal-heading";

    const title = document.createElement("h3");
    title.id = "svNoticeModalTitle";
    title.textContent = item.tieude || "Thông báo của giáo viên";

    const meta = document.createElement("div");
    meta.className = "sv-notice-modal-meta";
    meta.textContent = `${item.teacherName} · ${formatDate(item.updatedAt)}`;
    heading.append(title, meta);

    const body = document.createElement("div");
    body.className = "sv-notice-modal-body";
    // Nội dung thông báo được hiển thị dạng văn bản thuần, không thực thi HTML từ RTDB.
    body.textContent = item.noidung || "Thông báo không có nội dung.";

    const actions = document.createElement("div");
    actions.className = "sv-notice-modal-actions";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "sv-notice-close";
    close.textContent = "Đóng";
    close.addEventListener("click", closeModal);
    actions.append(close);

    modal.append(heading, body, actions);
    overlay.append(modal);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeModal();
    });
    modalRoot.replaceChildren(overlay);
  }

  function render() {
    tbody.replaceChildren();
    count.textContent = `${notifications.length} thông báo`;

    if (!notifications.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "sv-notice-empty";
      td.textContent = "Hiện chưa có thông báo dành cho lớp của bạn.";
      tr.append(td);
      tbody.append(tr);
      return;
    }

    notifications.forEach((item, index) => {
      const isNew = !readIds.has(item.readKey);
      const tr = document.createElement("tr");
      tr.className = isNew ? "sv-notice-row is-new" : "sv-notice-row";

      const values = [
        index + 1,
        item.teacherName,
        formatDate(item.updatedAt),
        item.tieude || "—",
        item.noidung || "—"
      ];

      values.forEach((value, cellIndex) => {
        const td = document.createElement("td");
        td.textContent = String(value);
        if (cellIndex === 3 && isNew) {
          const label = document.createElement("span");
          label.className = "sv-notice-new-label";
          label.textContent = "MỚI";
          td.append(" ", label);
        }
        if (cellIndex === 4) td.className = "sv-notice-preview";
        tr.append(td);
      });

      const actionTd = document.createElement("td");
      const viewButton = document.createElement("button");
      viewButton.type = "button";
      viewButton.className = "sv-notice-view-btn";
      viewButton.textContent = "Xem";
      viewButton.addEventListener("click", () => {
        readIds.add(item.readKey);
        saveReadIds();
        render();
        showNotice(item);
      });
      actionTd.append(viewButton);
      tr.append(actionTd);
      tbody.append(tr);
    });
  }

  function waitForUser() {
    return new Promise((resolve, reject) => {
      if (auth.currentUser) {
        resolve(auth.currentUser);
        return;
      }
      let unsubscribe = () => {};
      unsubscribe = onAuthStateChanged(auth, (user) => {
        unsubscribe();
        if (user) resolve(user);
        else reject(new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."));
      }, (error) => {
        unsubscribe();
        reject(error);
      });
    });
  }

  async function loadNotifications() {
    const thisOperation = ++operation;
    setMessage("Đang tải thông báo dành cho lớp của bạn...");
    tbody.replaceChildren();

    try {
      const user = await waitForUser();
      if (disposed || thisOperation !== operation) return;
      currentUid = user.uid;

      const [accountSnapshot, profileSnapshot] = await Promise.all([
        get(ref(db, `users/student/${user.uid}`)),
        get(ref(db, `student/${user.uid}/profile`))
      ]);

      if (disposed || thisOperation !== operation) return;
      const account = accountSnapshot.val() || {};
      const profile = profileSnapshot.val() || {};
      if (!accountSnapshot.exists() || account.role !== "student" || account.status !== "active") {
        throw new Error("Tài khoản sinh viên không hợp lệ hoặc chưa được kích hoạt.");
      }

      const classId = String(profile.classId || "").trim();
      if (!classId) throw new Error("Hồ sơ sinh viên chưa được gán lớp.");

      readIds = loadReadIds(currentUid);

      // Lấy danh sách giáo viên, sau đó truy vấn thông báo theo đúng classId.
      const teachersSnapshot = await get(ref(db, "users/teacher"));
      const teachers = teachersSnapshot.exists() ? teachersSnapshot.val() || {} : {};
      const activeTeachers = Object.entries(teachers).filter(([uid, teacher]) =>
        /^[A-Za-z0-9_-]{1,128}$/.test(uid) &&
        teacher?.role === "teacher" &&
        teacher?.status === "active"
      );

      const teacherResults = await Promise.all(activeTeachers.map(async ([teacherUid]) => {
        const noticeQuery = query(
          ref(db, `teacher/${teacherUid}/thongbao`),
          orderByChild("lop"),
          equalTo(classId)
        );
        const noticeSnapshot = await get(noticeQuery);
        if (!noticeSnapshot.exists()) return [];

        const profileTeacherSnapshot = await get(
  	ref(db, `teacher/${teacherUid}/profile/fullName`)
	);
	const teacherName = String(
	profileTeacherSnapshot.val() || "Giáo viên"
	);

        return Object.entries(noticeSnapshot.val() || {}).map(([noticeId, notice]) => {
          const updatedAt = Number(notice?.updatedAt || notice?.createdAt || 0);
          return {
            id: noticeId,
            teacherUid,
            teacherName,
            lop: String(notice?.lop || ""),
            tieude: String(notice?.tieude || ""),
            noidung: String(notice?.noidung || ""),
            updatedAt,
            readKey: `${teacherUid}_${noticeId}_${updatedAt}`
          };
        });
      }));

      if (disposed || thisOperation !== operation) return;
      notifications = teacherResults.flat()
        .filter(item => item.lop === classId)
        .sort((a, b) => b.updatedAt - a.updatedAt);

      setMessage("");
      render();
    } catch (error) {
      console.error("Lỗi tải thông báo giáo viên:", error);
      if (!disposed && thisOperation === operation) {
        notifications = [];
        render();
        setMessage(error.message || "Không tải được thông báo. Vui lòng thử lại.", true);
      }
    }
  }

  loadNotifications();

  return () => {
    disposed = true;
    operation++;
    closeModal();
  };
}
