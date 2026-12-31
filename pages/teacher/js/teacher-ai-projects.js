import { auth } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const projectCache = { items: null, selectedId: "" };

function waitForUser() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve, reject) => {
    let off = () => {};
    off = onAuthStateChanged(auth, user => {
      off();
      if (user) resolve(user);
      else reject(new Error("Vui lòng đăng nhập tài khoản giáo viên."));
    }, error => { off(); reject(error); });
  });
}

async function api(path, user, options = {}) {
  const token = await user.getIdToken();
  const response = await fetch(`${WORKER_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error || `Worker trả lỗi HTTP ${response.status}.`);
  }
  return data;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

function broadcastProjects(items, selectedId) {
  projectCache.items = items;
  if (selectedId) projectCache.selectedId = selectedId;
  document.dispatchEvent(new CustomEvent("teacher-ai-projects-changed", {
    detail: { items, selectedId: projectCache.selectedId }
  }));
}

function fillSelect(select, items, selectedId) {
  select.innerHTML = `<option value="">-- Chọn dự án môn học --</option>` + items.map(item =>
    `<option value="${esc(item.id)}">${esc(item.name)}</option>`
  ).join("");
  select.value = selectedId || "";
}

function renderProjectModal(root, onCreated) {
  const dialog = document.createElement("dialog");
  dialog.className = "tai-project-dialog";
  dialog.innerHTML = `
    <form method="dialog" class="tai-dialog-card" data-project-form>
      <button type="button" class="tai-dialog-close" data-project-close aria-label="Đóng">×</button>
      <span class="tai-eyebrow">NEW TEACHING PROJECT</span>
      <h3>Tạo dự án giảng dạy</h3>
      <p>Hệ thống chỉ bổ sung thư mục còn thiếu trong Teacher/Project, không xóa hoặc thay đổi thư mục và tệp hiện có.</p>
      <label class="tai-field"><span>Tên môn học / dự án</span><input name="projectName" maxlength="100" required placeholder="Ví dụ: Logistics English"></label>
      <div class="tai-folder-preview"><b>Các thư mục con sẽ được tạo hoặc sử dụng lại</b><div><span>lesson</span><span>exercise</span><span>fourskill</span><span>audio</span><span>video</span></div></div>
      <div class="tai-dialog-message" data-dialog-message></div>
      <div class="tai-dialog-actions"><button type="button" class="tai-btn tai-btn-secondary" data-project-close>Hủy</button><button type="submit" class="tai-btn tai-btn-primary" data-project-submit>Tạo dự án</button></div>
    </form>`;
  root.appendChild(dialog);
  const form = dialog.querySelector("[data-project-form]");
  const message = dialog.querySelector("[data-dialog-message]");
  const submit = dialog.querySelector("[data-project-submit]");
  dialog.querySelectorAll("[data-project-close]").forEach(btn => btn.addEventListener("click", () => dialog.close()));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const projectName = String(new FormData(form).get("projectName") || "").trim();
    if (!projectName) return;
    submit.disabled = true;
    submit.textContent = "Đang tạo...";
    message.textContent = "Đang kiểm tra và bổ sung thư mục trên Google Drive...";
    message.className = "tai-dialog-message";
    try {
      const user = await waitForUser();
      const result = await api("/google-drive/projects/create", user, {
        method: "POST", body: JSON.stringify({ projectName })
      });
      message.textContent = result.message || "Đã tạo / cập nhật cấu trúc dự án.";
      message.className = "tai-dialog-message is-success";
      await onCreated(result.project?.id || "");
      setTimeout(() => dialog.close(), 650);
    } catch (error) {
      message.textContent = error.message || "Không thể tạo dự án.";
      message.className = "tai-dialog-message is-error";
    } finally {
      submit.disabled = false;
      submit.textContent = "Tạo dự án";
    }
  });
  return dialog;
}

export async function initTeacherAIProjects(root) {
  if (!root) return () => {};
  let destroyed = false;
  const select = root.querySelector("[data-project-select]");
  const status = root.querySelector("[data-project-status]");
  const refresh = root.querySelector("[data-project-refresh]");
  const openCreate = root.querySelector("[data-project-open-create]");
  const cleanups = [];
  const listen = (node, event, fn) => { node?.addEventListener(event, fn); cleanups.push(() => node?.removeEventListener(event, fn)); };

  const load = async preferredId => {
    if (destroyed) return;
    select.disabled = true;
    status.textContent = "Đang tải danh sách dự án...";
    try {
      const user = await waitForUser();
      const result = await api("/google-drive/projects", user);
      const items = Array.isArray(result.projects) ? result.projects : [];
      const selectedId = preferredId || projectCache.selectedId || select.value;
      fillSelect(select, items, items.some(item => item.id === selectedId) ? selectedId : "");
      broadcastProjects(items, select.value);
      status.textContent = items.length
        ? `${items.length} dự án đã sẵn sàng. Dữ liệu được giới hạn trong dự án đang chọn.`
        : "Chưa có dự án. Anh có thể tạo dự án đầu tiên.";
    } catch (error) {
      select.innerHTML = `<option value="">Không tải được dự án</option>`;
      status.textContent = error.message || "Không thể tải danh sách dự án.";
    } finally { select.disabled = false; }
  };

  listen(select, "change", () => {
    projectCache.selectedId = select.value;
    const chosen = (projectCache.items || []).find(item => item.id === select.value);
    status.textContent = chosen ? `Đang chọn: ${chosen.name}` : "Chưa chọn dự án.";
    broadcastProjects(projectCache.items || [], select.value);
  });
  listen(refresh, "click", () => load());
  const dialog = renderProjectModal(root, id => load(id));
  listen(openCreate, "click", () => dialog.showModal());
  await load();

  return () => {
    destroyed = true;
    cleanups.forEach(fn => fn());
    dialog.remove();
  };
}
