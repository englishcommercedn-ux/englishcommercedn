import { auth } from "../../../scripts/firebaseConfig.js";

const MEDIA_WORKER_URL = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const AI_WORKER_URL = "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";

export function initFirebaseMonitor(container) {
  const root = container.matches?.("[data-admin-firebase-monitor]")
    ? container
    : container.querySelector("[data-admin-firebase-monitor]");
  if (!root) return () => {};

  const $ = selector => root.querySelector(selector);
  const refreshButton = $("[data-fm-refresh]");
  let disposed = false;
  let busy = false;

  const setText = (selector, value) => {
    const node = $(selector);
    if (node) node.textContent = value == null || value === "" ? "—" : String(value);
  };

  const setStatus = (selector, label, state = "unknown") => {
    const node = $(selector);
    if (!node) return;
    node.textContent = label;
    node.className = `admin-fm-status ${state}`;
  };

  const formatBytes = value => {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    const units = ["B", "KB", "MB", "GB", "TB"];
    if (bytes === 0) return "0 B";
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toFixed(2)} ${units[index]}`;
  };

  async function request(url, options = {}) {
    const response = await fetch(url, options);
    let data;
    try { data = await response.json(); }
    catch { throw new Error(`Phản hồi không phải JSON (HTTP ${response.status}).`); }
    if (!response.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || `HTTP ${response.status}`);
    }
    return data;
  }

  async function getAdminHeaders() {
    const user = auth.currentUser;
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập Admin lại.");
    return { Authorization: `Bearer ${await user.getIdToken()}` };
  }

  async function checkFirebase(headers) {
    try {
      const data = await request(`${MEDIA_WORKER_URL}/firebase-check`, { headers });
      setText("[data-fm-project]", data.projectId || "englishcommercedn-97018");
      setText("[data-fm-rtdb]", "Đã xác thực qua Worker");
      setText("[data-fm-firebase-worker]", "Kết nối thành công");
      setText("[data-fm-firebase-detail]", data.message || "Worker xác thực quyền Admin và truy cập Firebase thành công.");
      setStatus("[data-fm-firebase-status]", "Hoạt động", "ok");
    } catch (error) {
      setText("[data-fm-project]", "englishcommercedn-97018");
      setText("[data-fm-rtdb]", "Chưa xác minh");
      setText("[data-fm-firebase-worker]", "Lỗi kết nối / quyền");
      setText("[data-fm-firebase-detail]", error.message);
      setStatus("[data-fm-firebase-status]", "Có vấn đề", "error");
    }
  }

  function showFirebaseSparkUsage() {
    // Spark: không gọi Cloud Monitoring API vì API trả lỗi yêu cầu Billing.
    // Các số liệu chính thức được xem trực tiếp trong Firebase Console > RTDB > Usage.
    const selectors = [
      "[data-fm-rtdb-storage]",
      "[data-fm-rtdb-limit]",
      "[data-fm-rtdb-monthly]",
      "[data-fm-rtdb-monthly-limit]",
      "[data-fm-rtdb-connections]",
      "[data-fm-rtdb-load]"
    ];
    selectors.forEach(selector => setText(selector, "Xem Firebase Usage"));
    setText(
      "[data-fm-firebase-metrics-detail]",
      "Gói Spark: trang Admin không gọi Cloud Monitoring API và không hiển thị số liệu ước đoán. Để xem dung lượng lưu trữ, lượt tải xuống, kết nối đồng thời và mức tải Database theo số liệu chính thức, mở Firebase Console → Realtime Database → Usage."
    );
    setStatus("[data-fm-firebase-metrics-status]", "Không dùng Cloud Monitoring trên Spark", "warning");
  }

  async function checkMediaWorker() {
    try {
      const data = await request(`${MEDIA_WORKER_URL}/health`);
      setText("[data-fm-media-name]", data.service || "englishcommercedn-media-api");
      setText("[data-fm-media-health]", "HTTP 200 · Running");
      setText("[data-fm-media-detail]", "Media Worker phản hồi bình thường.");
      setStatus("[data-fm-media-status]", "Hoạt động", "ok");
    } catch (error) {
      setText("[data-fm-media-health]", "Không phản hồi");
      setText("[data-fm-media-detail]", error.message);
      setStatus("[data-fm-media-status]", "Lỗi", "error");
    }
  }

  async function checkAiWorker() {
    try {
      const data = await request(`${AI_WORKER_URL}/health`);
      setText("[data-fm-ai-name]", data.worker || "englishcommercedn-AI-api");
      setText("[data-fm-ai-openrouter]", data.openRouterConfigured ? "Đã cấu hình" : "Chưa cấu hình");
      setText("[data-fm-ai-model]", data.model || "—");
      setText("[data-fm-ai-detail]", data.openRouterConfigured
        ? "AI Worker đang chạy và đã nhận diện cấu hình OpenRouter."
        : "Worker đang chạy nhưng chưa xác nhận được OpenRouter API Key.");
      setStatus("[data-fm-ai-status]", "Hoạt động", "ok");
    } catch (error) {
      setText("[data-fm-ai-openrouter]", "Không xác minh được");
      setText("[data-fm-ai-detail]", error.message);
      setStatus("[data-fm-ai-status]", "Lỗi", "error");
    }
  }

  async function checkDrive(headers) {
    try {
      const status = await request(`${MEDIA_WORKER_URL}/google-drive/status`, { headers });
      if (!status.connected) {
        setStatus("[data-fm-drive-status]", "Chưa kết nối", "warning");
        setText("[data-fm-drive-detail]", "Worker chưa tìm thấy Refresh Token Google Drive.");
        return;
      }

      const data = await request(`${MEDIA_WORKER_URL}/google-drive/test`, { headers });
      const quota = data.storageQuota || {};
      const hasUsed = quota.usage != null && quota.usage !== "";
      const hasTotal = quota.limit != null && quota.limit !== "";
      const used = hasUsed ? Number(quota.usage) : null;
      const total = hasTotal ? Number(quota.limit) : null;
      const free = hasUsed && hasTotal ? Math.max(0, total - used) : null;
      const percent = hasUsed && hasTotal && total > 0
        ? Math.min(100, (used / total) * 100)
        : null;
      const bar = $("[data-fm-drive-progress]");

      setText("[data-fm-drive-email]", data.email || "Đã kết nối");
      setText("[data-fm-drive-used]", hasUsed ? formatBytes(used) : "—");
      setText("[data-fm-drive-total]", hasTotal ? formatBytes(total) : "Google không trả hạn mức");
      setText("[data-fm-drive-free]", free == null ? "—" : formatBytes(free));
      if (bar) bar.style.width = `${percent ?? 0}%`;
      setText("[data-fm-drive-detail]", `${data.message || "Google Drive truy cập thành công."}${percent == null ? "" : ` Đã dùng ${percent.toFixed(1)}% quota.`}`);
      setStatus("[data-fm-drive-status]", "Đã kết nối", "ok");
    } catch (error) {
      setText("[data-fm-drive-detail]", error.message);
      setStatus("[data-fm-drive-status]", "Không xác minh được", "error");
    }
  }

  async function refresh() {
    if (busy || disposed) return;
    busy = true;
    if (refreshButton) {
      refreshButton.disabled = true;
      refreshButton.textContent = "Đang kiểm tra...";
    }
    setText("[data-fm-notice]", "Đang kiểm tra các dịch vụ. Vui lòng chờ...");

    try {
      const headers = await getAdminHeaders();
      await Promise.all([
        checkFirebase(headers),
        checkMediaWorker(),
        checkAiWorker(),
        checkDrive(headers)
      ]);
      setText("[data-fm-checked-at]", new Date().toLocaleString("vi-VN"));
      showFirebaseSparkUsage();
      setText("[data-fm-notice]", "Đã kiểm tra kết nối Firebase, trạng thái hai Worker và quota Google Drive. Firebase đang giữ gói Spark: các chỉ số RTDB chính thức được xem trong Firebase Console; trang này không gọi Cloud Monitoring và không cần Billing.");
    } catch (error) {
      setText("[data-fm-notice]", error.message);
    } finally {
      busy = false;
      if (refreshButton && !disposed) {
        refreshButton.disabled = false;
        refreshButton.textContent = "↻ Kiểm tra lại";
      }
    }
  }

  refreshButton?.addEventListener("click", refresh);
  refresh();

  return () => {
    disposed = true;
    refreshButton?.removeEventListener("click", refresh);
  };
}
