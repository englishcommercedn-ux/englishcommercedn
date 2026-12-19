import { auth } from "../../../scripts/firebaseConfig.js";

// Thay bằng URL Worker AI đang triển khai của Englishcommercedn.
const AI_API_BASE = "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";
const API_PATH = "/admin/openrouter";

export function initOpenRouterAdmin(root) {
  if (!root) return () => {};

  const $ = (selector) => root.querySelector(selector);
  const input = $("#orApiKeyInput");
  const saveBtn = $("[data-or-save]");
  const checkBtn = $("[data-or-check]");
  const refreshBtn = $("[data-or-refresh]");
  const toggleBtn = $("[data-or-toggle]");
  let busy = false;

  function message(text, type = "info") {
    const box = $("[data-or-message]");
    box.textContent = text;
    box.dataset.type = type;
  }

  function setBusy(value) {
    busy = value;
    [saveBtn, checkBtn, refreshBtn].forEach((button) => {
      button.disabled = value;
    });
    saveBtn.textContent = value ? "Đang xử lý..." : "Lưu và xác thực";
  }

  async function request(method = "GET", body = null) {
    const user = auth.currentUser;
    if (!user) throw new Error("Phiên đăng nhập Admin đã hết hạn. Vui lòng đăng nhập lại.");
    const token = await user.getIdToken(true);
    const response = await fetch(`${AI_API_BASE}${API_PATH}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error(`Worker trả về dữ liệu không hợp lệ (HTTP ${response.status}).`); }
    if (!response.ok || result.success === false) {
      throw new Error(result.error || `Yêu cầu thất bại (HTTP ${response.status}).`);
    }
    return result;
  }

  function money(value) {
    if (value === null || value === undefined || value === "") return "Không giới hạn / không cung cấp";
    const number = Number(value);
    return Number.isFinite(number) ? `$${number.toFixed(2)}` : String(value);
  }

  function render(data) {
    $("[data-or-status]").textContent = data.configured ? (data.status === "legacy" ? "Đang dùng khóa cũ" : "Đã kết nối") : "Chưa cấu hình";
    $("[data-or-status]").dataset.state = data.configured ? "active" : "empty";
    $("[data-or-provider]").textContent = data.provider || "OpenRouter";
    $("[data-or-keyhint]").textContent = data.keyHint ? `•••• ${data.keyHint}` : "Chưa cấu hình";
    $("[data-or-tier]").textContent = data.isFreeTier === true ? "Free" : data.isFreeTier === false ? "Paid" : "—";
    $("[data-or-limit]").textContent = money(data.limit);
    $("[data-or-usage]").textContent = money(data.usage);
    $("[data-or-remaining]").textContent = money(data.limitRemaining);
    $("[data-or-validated]").textContent = data.validatedAt ? new Date(data.validatedAt).toLocaleString("vi-VN") : "Chưa có";
    if (data.configured && data.source === "legacy") {
      message("Đang sử dụng OPENROUTER_API_KEY cũ trong Worker. Anh hãy lưu khóa tại đây để chuyển sang cơ chế mã hóa và quản lý mới.", "warning");
    } else if (data.configured) {
      message("OpenRouter đã được cấu hình. API Key được lưu ở dạng mã hóa phía máy chủ.", "success");
    } else {
      message("Chưa có API Key. Hãy nhập khóa để cấu hình.", "warning");
    }
  }

  async function load() {
    if (busy) return;
    try {
      setBusy(true);
      render(await request("GET"));
    } catch (error) {
      message(error.message, "error");
    } finally { setBusy(false); }
  }

  async function save() {
    if (busy) return;
    const apiKey = input.value.trim();
    if (!apiKey) return message("Anh vui lòng nhập OpenRouter API Key.", "warning");
    try {
      setBusy(true);
      message("Đang xác thực khóa với OpenRouter...", "info");
      const result = await request("POST", { apiKey });
      input.value = "";
      input.type = "password";
      toggleBtn.textContent = "Hiện";
      render(result);
      message(result.message || "Đã lưu API Key.", "success");
    } catch (error) {
      message(error.message, "error");
    } finally { setBusy(false); }
  }

  async function checkSaved() {
    if (busy) return;
    try {
      setBusy(true);
      message("Đang kiểm tra API Key đã lưu...", "info");
      const result = await request("PUT");
      render(result);
      message(result.message || "Kiểm tra thành công.", "success");
    } catch (error) {
      message(error.message, "error");
    } finally { setBusy(false); }
  }

  saveBtn.addEventListener("click", save);
  checkBtn.addEventListener("click", checkSaved);
  refreshBtn.addEventListener("click", load);
  toggleBtn.addEventListener("click", () => {
    input.type = input.type === "password" ? "text" : "password";
    toggleBtn.textContent = input.type === "password" ? "Hiện" : "Ẩn";
  });

  load();
  return () => {
    saveBtn.removeEventListener("click", save);
    checkBtn.removeEventListener("click", checkSaved);
    refreshBtn.removeEventListener("click", load);
  };
}
