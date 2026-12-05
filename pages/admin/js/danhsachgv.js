import { getAuth } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

// Đặt đúng URL Worker media API đang được triển khai trên Cloudflare.
const DANHSACHGV_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

export function initDanhSachGV(container) {
  const $ = selector => container.querySelector(selector);
  const tbody = $('[data-role="tbody"]');
  const message = $('[data-role="message"]');
  const search = $('[data-role="search"]');
const specializationFilter = $('[data-role="specialization-filter"]');
  const count = $('[data-role="count"]');
  const modalRoot = $('[data-role="modal-root"]');
  let teachers = [];
  let disposed = false;
  let busy = false;

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));

  async function api(path, options = {}) {
    const user = getAuth().currentUser;
    if (!user) throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại.");
    const token = await user.getIdToken();
    const response = await fetch(`${DANHSACHGV_API}${path}`, {
      ...options,
      headers: { "Authorization": `Bearer ${token}`, ...(options.headers || {}) }
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) throw new Error(result.message || `API lỗi HTTP ${response.status}`);
    return result;
  }

  function render() {
    const keyword = search.value.trim().toLocaleLowerCase("vi");
    const selectedSpecialization = specializationFilter.value;

const filtered = teachers.filter(t => {
  const haystack = [
    t.uid,
    t.username,
    t.fullName,
    t.phone,
    t.specialization
  ].join(" ").toLocaleLowerCase("vi");

  return (
    (!keyword || haystack.includes(keyword)) &&
    (!selectedSpecialization || t.specialization === selectedSpecialization)
  );
});
    count.textContent = `${filtered.length} / ${teachers.length} giáo viên`;
    tbody.replaceChildren();
    if (!filtered.length) {
      const tr = document.createElement("tr"); const td = document.createElement("td");
      td.colSpan = 8; td.className = "dsgv-muted"; td.textContent = "Không tìm thấy giáo viên phù hợp."; tr.append(td); tbody.append(tr); return;
    }
    filtered.forEach((t, index) => {
      const tr = document.createElement("tr");
const values = [
  index + 1,
  t.uid,
  t.username || "—",
  t.fullName || "—",
  t.phone || "—",
  t.specialization || "—"
];
      values.forEach(value => { const td = document.createElement("td"); td.textContent = String(value); tr.append(td); });
      const profileTd = document.createElement("td"); const profileBtn = document.createElement("button");
      profileBtn.type = "button"; profileBtn.className = "dsgv-btn dsgv-view"; profileBtn.textContent = "Xem"; profileBtn.addEventListener("click", () => showProfile(t)); profileTd.append(profileBtn); tr.append(profileTd);
      const passTd = document.createElement("td"); const resetBtn = document.createElement("button");
      resetBtn.type = "button"; resetBtn.className = "dsgv-btn dsgv-reset"; resetBtn.textContent = "reset pass"; resetBtn.addEventListener("click", () => resetPassword(t)); passTd.append(resetBtn); tr.append(passTd);
      tbody.append(tr);
    });
  }

  function showProfile(t) {
    const fields = [["ID",t.uid],["Username",t.username],["Họ và tên",t.fullName],["Điện thoại",t.phone],["Email",t.email],["Giới tính",t.gender],["Ngày sinh",t.birthDate],["Học hàm",t.academicTitle],["Chuyên môn",t.specialization],["Nơi công tác",t.workplace],["Lớp phụ trách",(t.classes||[]).join(", ")],["Môn dạy",(t.subjects||[]).join(", ")],["Facebook",t.facebook],["Zalo",t.zalo],["Trạng thái",t.status]];
    modalRoot.replaceChildren();
    const overlay = document.createElement("div"); overlay.className = "dsgv-overlay";
    const modal = document.createElement("div"); modal.className = "dsgv-modal"; modal.setAttribute("role","dialog"); modal.setAttribute("aria-modal","true");
    const title = document.createElement("h3"); title.textContent = "HỒ SƠ GIÁO VIÊN"; modal.append(title);
    if (t.avatar) { const img = document.createElement("img"); img.className = "dsgv-avatar"; img.src = t.avatar; img.alt = "Ảnh đại diện giáo viên"; img.referrerPolicy = "no-referrer"; modal.append(img); }
    const grid = document.createElement("div"); grid.className = "dsgv-profile-grid";
    fields.forEach(([label,value]) => { const item = document.createElement("div"); item.className = "dsgv-profile-item"; const strong = document.createElement("strong"); strong.textContent = label; const span = document.createElement("span"); span.textContent = value || "—"; item.append(strong,span); grid.append(item); });
    modal.append(grid);
    const actions = document.createElement("div"); actions.className = "dsgv-modal-actions"; const close = document.createElement("button"); close.className = "dsgv-btn dsgv-secondary"; close.textContent = "Close"; close.addEventListener("click", () => modalRoot.replaceChildren()); actions.append(close); modal.append(actions); overlay.append(modal); overlay.addEventListener("click", e => { if (e.target === overlay) modalRoot.replaceChildren(); }); modalRoot.append(overlay);
  }

  async function resetPassword(t) {
    if (busy) return;
    if (!confirm(`Reset mật khẩu cho giáo viên ${t.username || t.fullName || t.uid}? Mật khẩu hiện tại sẽ không còn sử dụng được.`)) return;
    busy = true; message.textContent = "Đang reset mật khẩu...";
    try {
      const result = await api("/admin-teacher-reset-password", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({uid:t.uid}) });
      modalRoot.replaceChildren();
      const overlay = document.createElement("div"); overlay.className = "dsgv-overlay"; const modal = document.createElement("div"); modal.className = "dsgv-modal";
      const title = document.createElement("h3"); title.textContent = "RESET PASS TEACHER";
      const username = document.createElement("p"); username.textContent = `Username: ${result.username || t.username || "—"}`;
      const password = document.createElement("div"); password.className = "dsgv-password"; password.textContent = result.password; password.setAttribute("data-password","true");
      const note = document.createElement("p"); note.className = "dsgv-muted"; note.textContent = "Hãy sao chép và gửi mật khẩu mới cho giáo viên. Mật khẩu chỉ hiển thị tại cửa sổ này.";
      const actions = document.createElement("div"); actions.className = "dsgv-modal-actions";
      const copy = document.createElement("button"); copy.className = "dsgv-btn dsgv-primary"; copy.textContent = "Copy"; copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(result.password); copy.textContent = "Đã Copy"; } catch { copy.textContent = "Không Copy được"; } });
      const close = document.createElement("button"); close.className = "dsgv-btn dsgv-secondary"; close.textContent = "Close"; close.addEventListener("click", () => modalRoot.replaceChildren());
      actions.append(copy,close); modal.append(title,username,password,note,actions); overlay.append(modal); overlay.addEventListener("click", e => { if (e.target === overlay) modalRoot.replaceChildren(); }); modalRoot.append(overlay); message.textContent = `Đã reset mật khẩu cho ${result.username || t.username}.`;
    } catch (error) { message.textContent = error.message || "Không thể reset mật khẩu."; alert(message.textContent); }
    finally { busy = false; }
  }

  function updateSpecializationOptions() {
  const specializations = [
    ...new Set(
      teachers
        .map(t => String(t.specialization || "").trim())
        .filter(Boolean)
    )
  ].sort((a, b) => a.localeCompare(b, "vi"));

  specializationFilter.replaceChildren(
    new Option("Lọc theo chuyên môn", "")
  );

  specializations.forEach(name => {
    specializationFilter.add(new Option(name, name));
  });
}
  const onSearch = () => render();
search.addEventListener("input", onSearch);
specializationFilter.addEventListener("change", onSearch);

  api("/admin-teachers").then(result => {
    if (disposed) return; teachers = Array.isArray(result.teachers) ? result.teachers : []; updateSpecializationOptions(); message.textContent = teachers.length ? "" : "Chưa có dữ liệu giáo viên."; render();
  }).catch(error => { if (!disposed) message.textContent = error.message || "Không tải được danh sách giáo viên."; });

return () => {
  disposed = true;
  search.removeEventListener("input", onSearch);
  specializationFilter.removeEventListener("change", onSearch);
  modalRoot.replaceChildren();
};
}
