import { getAuth } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

export function initPaymentAdmin(root) {
  const $ = selector => root.querySelector(selector);
  const fields = Object.fromEntries(
    ["bankName", "accountNumber", "accountHolder", "amount", "transferContent"]
      .map(key => [key, $(`[data-field="${key}"]`)])
  );
  const stateLabel = $('[data-role="payment-state"]');
  const toggleButton = $('[data-role="toggle"]');
  const saveButton = $('[data-role="save"]');
  const qrInput = $('[data-role="qr-file"]');
  const qrUploadButton = $('[data-role="qr-upload"]');
  const qrPreview = $('[data-role="qr-preview"]');
  const refreshButton = $('[data-role="refresh"]');
  const tbody = $('[data-role="teachers"]');
  const summary = $('[data-role="summary"]');
  const message = $('[data-role="message"]');
  let settings = { enabled: false };
  let disposed = false;
  let busy = false;
  let localQrPreviewUrl = "";

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const dateText = value => value ? new Date(Number(value)).toLocaleString("vi-VN") : "—";

  async function api(path, options = {}) {
    const user = getAuth().currentUser;
    if (!user) throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại.");
    const token = await user.getIdToken();
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) throw new Error(result.message || `API lỗi HTTP ${response.status}`);
    return result;
  }

  let remoteQrObjectUrl = "";
  let qrLoadVersion = 0;
  async function loadSavedQrPreview() {
    const version = ++qrLoadVersion;
    if (localQrPreviewUrl) return;
    if (!settings.qrFileId) {
      if (remoteQrObjectUrl) URL.revokeObjectURL(remoteQrObjectUrl);
      remoteQrObjectUrl = ""; qrPreview.removeAttribute("src"); qrPreview.hidden = true; return;
    }
    try {
      const user = getAuth().currentUser;
      if (!user) throw new Error("Phiên đăng nhập đã hết hạn.");
      const token = await user.getIdToken();
      const response = await fetch(`${API}/payment/qr-image`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error(`Không tải được ảnh QR (HTTP ${response.status}).`);
      const blob = await response.blob();
      if (version !== qrLoadVersion || disposed || localQrPreviewUrl) return;
      const nextUrl = URL.createObjectURL(blob);
      if (remoteQrObjectUrl) URL.revokeObjectURL(remoteQrObjectUrl);
      remoteQrObjectUrl = nextUrl; qrPreview.src = nextUrl; qrPreview.hidden = false;
    } catch (error) {
      if (version === qrLoadVersion) { qrPreview.hidden = true; message.textContent = error.message || "Không tải được ảnh QR."; }
    }
  }

  function renderSettings() {
    stateLabel.textContent = settings.enabled ? "PAYMENT ĐANG BẬT" : "PAYMENT ĐANG TẮT – GIÁO VIÊN DÙNG FREE";
    stateLabel.className = `pay-admin-status ${settings.enabled ? "on" : "off"}`;
    toggleButton.textContent = settings.enabled ? "TẮT PAYMENT" : "BẬT PAYMENT";
    toggleButton.classList.toggle("on", settings.enabled);
    for (const [key, input] of Object.entries(fields)) {
      input.value = settings[key] ?? "";
    }
    if (qrPreview) {
      if (localQrPreviewUrl) { qrPreview.src = localQrPreviewUrl; qrPreview.hidden = false; }
      else loadSavedQrPreview();
    }
  }

  function renderTeachers(teachers) {
    tbody.replaceChildren();
    if (!teachers.length) {
      tbody.innerHTML = '<tr><td colspan="6">Chưa có tài khoản giáo viên.</td></tr>';
      summary.textContent = "0 giáo viên";
      return;
    }
    const counts = { trial: 0, expired: 0, active: 0, free: 0 };
    teachers.forEach(t => counts[t.state] = (counts[t.state] || 0) + 1);
    summary.textContent = `${teachers.length} giáo viên · Dùng thử: ${counts.trial || 0} · Hết hạn: ${counts.expired || 0} · Đã kích hoạt: ${counts.active || 0} · Free: ${counts.free || 0}`;

    teachers.forEach(t => {
      const sub = t.subscription || {};
      const tr = document.createElement("tr");
      const name = t.fullName || t.username || t.uid;
      const start = sub.approvedAt || sub.trialStartAt;
      const end = sub.paidUntil || sub.trialEndAt;
      const stateText = ({ trial: "Dùng thử", expired: "Hết hạn", active: "Đã kích hoạt", free: "Miễn phí" })[t.state] || t.state;
      tr.innerHTML = `
        <td>${escapeHtml(name)}<br><small>${escapeHtml(t.email || t.phone || t.uid)}</small></td>
        <td>${escapeHtml(t.username || "—")}</td>
        <td>${escapeHtml(stateText)}</td>
        <td>${escapeHtml(dateText(start))}</td>
        <td>${escapeHtml(dateText(end))}</td>
        <td></td>`;
      const actionCell = tr.lastElementChild;
      if (settings.enabled && t.state !== "active") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Đã nhận tiền – kích hoạt 1 năm";
        button.addEventListener("click", () => approve(t, button));
        actionCell.append(button);
      } else if (t.state === "active") {
        actionCell.textContent = "Đang sử dụng";
      } else {
        actionCell.textContent = "Payment đang tắt";
      }
      tbody.append(tr);
    });
  }

  async function load() {
    message.textContent = "Đang tải dữ liệu Payment...";
    try {
      const result = await api("/admin/payment");
      if (disposed) return;
      settings = result.settings || { enabled: false };
      renderSettings();
      renderTeachers(Array.isArray(result.teachers) ? result.teachers : []);
      message.textContent = "";
    } catch (error) {
      message.textContent = error.message || "Không tải được dữ liệu Payment.";
    }
  }

  async function saveSettings() {
    if (busy) return;
    busy = true;
    saveButton.disabled = true;
    message.textContent = "Đang lưu cấu hình...";
    try {
      const payload = {
        ...settings,
        enabled: settings.enabled === true,
        qrImageUrl: settings.qrImageUrl || "",
        qrFileId: settings.qrFileId || "",
        bankName: fields.bankName.value.trim(),
        accountNumber: fields.accountNumber.value.trim(),
        accountHolder: fields.accountHolder.value.trim(),
        amount: Number(fields.amount.value || 0),
        transferContent: fields.transferContent.value.trim()
      };
      const result = await api("/admin/payment/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      settings = result.settings || payload;
      renderSettings();
      message.textContent = "Đã lưu cấu hình Payment.";
      await load();
    } catch (error) {
      message.textContent = error.message || "Không lưu được cấu hình.";
      // Khôi phục trạng thái thật từ Worker nếu thao tác bật/tắt thất bại.
      await load();
    } finally {
      busy = false;
      saveButton.disabled = false;
    }
  }

  function onQrFileChange() {
    const file = qrInput?.files?.[0];
    if (localQrPreviewUrl) {
      URL.revokeObjectURL(localQrPreviewUrl);
      localQrPreviewUrl = "";
    }

    if (!file) {
      renderSettings();
      return;
    }

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      qrInput.value = "";
      message.textContent = "Chỉ chấp nhận ảnh PNG, JPG hoặc WEBP.";
      renderSettings();
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      qrInput.value = "";
      message.textContent = "Ảnh QR không được vượt quá 5 MB.";
      renderSettings();
      return;
    }

    localQrPreviewUrl = URL.createObjectURL(file);
    renderSettings();
    message.textContent = "Đã chọn ảnh QR. Anh kiểm tra ảnh xem trước rồi nhấn Tải ảnh QR lên.";
  }

  async function uploadQr() {
    if (busy) return;
    const file = qrInput?.files?.[0];
    if (!file) { message.textContent = "Anh hãy chọn ảnh QR trước."; return; }
    busy = true;
    qrUploadButton.disabled = true;
    message.textContent = "Đang tải ảnh QR lên Google Drive...";
    try {
      const user = getAuth().currentUser;
      if (!user) throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại.");
      const token = await user.getIdToken();
      const form = new FormData();
      form.append("file", file, file.name);
      const response = await fetch(`${API}/admin/payment/qr-upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success === false) throw new Error(result.message || `Upload lỗi HTTP ${response.status}`);
      settings.qrImageUrl = result.qrImageUrl;
      settings.qrFileId = result.qrFileId;
      if (localQrPreviewUrl) {
        URL.revokeObjectURL(localQrPreviewUrl);
        localQrPreviewUrl = "";
      }
      renderSettings();
      message.textContent = "Đã tải ảnh QR lên Google Drive. Nhấn Lưu cấu hình để lưu các thông tin thanh toán.";
      if (qrInput) qrInput.value = "";
    } catch (error) {
      message.textContent = error.message || "Không tải được ảnh QR.";
    } finally {
      busy = false;
      qrUploadButton.disabled = false;
    }
  }

  async function togglePayment() {
    settings.enabled = !settings.enabled;
    renderSettings();
    await saveSettings();
  }

  async function approve(teacher, button) {
    if (busy) return;
    if (!confirm(`Xác nhận đã nhận đủ tiền của giáo viên ${teacher.fullName || teacher.username || teacher.uid} và kích hoạt gói 1 năm?`)) return;
    busy = true;
    button.disabled = true;
    message.textContent = "Đang kích hoạt...";
    try {
      const result = await api("/admin/payment/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid: teacher.uid })
      });
      message.textContent = `Đã kích hoạt. Hạn sử dụng: ${dateText(result.paidUntil)}.`;
      await load();
    } catch (error) {
      message.textContent = error.message || "Không thể kích hoạt tài khoản.";
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  const onSave = () => saveSettings();
  const onToggle = () => togglePayment();
  const onRefresh = () => load();
  const onQrUpload = () => uploadQr();
  saveButton.addEventListener("click", onSave);
  toggleButton.addEventListener("click", onToggle);
  refreshButton.addEventListener("click", onRefresh);
  qrUploadButton?.addEventListener("click", onQrUpload);
  qrInput?.addEventListener("change", onQrFileChange);
  load();

  return () => {
    disposed = true;
    if (remoteQrObjectUrl) URL.revokeObjectURL(remoteQrObjectUrl);
    if (localQrPreviewUrl) URL.revokeObjectURL(localQrPreviewUrl);
    saveButton.removeEventListener("click", onSave);
    toggleButton.removeEventListener("click", onToggle);
    refreshButton.removeEventListener("click", onRefresh);
    qrUploadButton?.removeEventListener("click", onQrUpload);
    qrInput?.removeEventListener("change", onQrFileChange);
    if (localQrPreviewUrl) URL.revokeObjectURL(localQrPreviewUrl);
    tbody.replaceChildren();
  };
}
