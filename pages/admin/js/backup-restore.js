import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, set } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export function initBackupRestore(container) {
  const root = container.matches?.("[data-admin-backup]") ? container : container.querySelector("[data-admin-backup]");
  if (!root) return;
  const $ = s => root.querySelector(s);
  const message = $("[data-role='message']");
  let busy = false;
  const show = (text, error = false) => {
    message.textContent = text;
    message.className = `admin-tool-message ${error ? "error" : "success"}`;
  };
  const requireAdmin = () => {
    if (!auth.currentUser) throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại.");
  };
  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  async function backup(silent = false) {
    requireAdmin();
    const snap = await get(ref(db));
    if (!snap.exists()) throw new Error("Realtime Database hiện không có dữ liệu.");
    const data = snap.val();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    downloadJson({
      _backupInfo: { app: "Englishcommercedn", format: 1, createdAt: new Date().toISOString(), createdBy: auth.currentUser.uid, rootPath: "/" },
      data
    }, `englishcommercedn-backup-${stamp}.json`);
    if (!silent) show(`Đã tạo bản sao lưu. Dung lượng JSON: ${(new Blob([JSON.stringify(data)]).size / 1024 / 1024).toFixed(2)} MB.`);
    return data;
  }
  async function restore() {
    requireAdmin();
    const file = $("[data-role='restore-file']").files?.[0];
    if (!file) throw new Error("Anh chưa chọn tệp JSON.");
    if ($("[data-role='restore-confirm']").value.trim() !== "PHUC HOI TOAN BO") throw new Error("Cụm xác nhận chưa chính xác.");
    if (!confirm("Khôi phục toàn bộ RTDB sẽ thay thế tất cả dữ liệu hiện tại. Anh đã chắc chắn muốn tiếp tục?")) return;
    const parsed = JSON.parse(await file.text());
    const data = parsed && parsed._backupInfo ? parsed.data : parsed;
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Tệp không đúng định dạng backup RTDB.");
    show("Đang tải bản sao lưu hiện trạng trước khi khôi phục...");
    await backup(true);
    show("Đang khôi phục toàn bộ Realtime Database. Vui lòng không đóng trang...");
    await set(ref(db), data);
    show("Khôi phục thành công. Bản sao lưu dữ liệu trước khi khôi phục đã được tải về máy.");
  }
  const onBackup = async () => {
    if (busy) return; busy = true;
    try { show("Đang đọc toàn bộ Realtime Database..."); await backup(); }
    catch (e) { console.error(e); show(e.message || "Không thể sao lưu dữ liệu.", true); }
    finally { busy = false; }
  };
  const onRestore = async () => {
    if (busy) return; busy = true;
    try { await restore(); }
    catch (e) { console.error(e); show(e.message || "Không thể khôi phục dữ liệu.", true); }
    finally { busy = false; }
  };
  $("[data-action='backup']").addEventListener("click", onBackup);
  $("[data-action='restore']").addEventListener("click", onRestore);
  return () => {
    $("[data-action='backup']").removeEventListener("click", onBackup);
    $("[data-action='restore']").removeEventListener("click", onRestore);
  };
}
