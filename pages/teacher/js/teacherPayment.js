import { auth } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const root = document.querySelector("[data-teacher-payment]");
const isPaymentPage = !!root;
const PAYMENT_URL = new URL("payment.html", window.location.href).href;
const TEACHER_URL = new URL("teacher.html", window.location.href).href;
const DAY_MS = 86400000;
const RENEWAL_NOTICE_DAYS = 15;

async function getPaymentStatus(user) {
    const token = await user.getIdToken();
    const response = await fetch(`${API}/teacher/payment-status`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) {
        throw new Error(result.message || `Không kiểm tra được Payment (HTTP ${response.status}).`);
    }
    return result;
}

function formatDate(timestamp) {
    if (!timestamp) return "—";
    return new Date(Number(timestamp)).toLocaleDateString("vi-VN");
}

function getExpiry(result) {
    const sub = result.subscription || {};
    return result.state === "active" ? Number(sub.paidUntil) || 0 : Number(sub.trialEndAt) || 0;
}

function createTeacherPaymentBanner() {
    let banner = document.getElementById("teacherPaymentStatus");
    if (banner) return banner;

    banner = document.createElement("section");
    banner.id = "teacherPaymentStatus";
    banner.style.cssText = [
        "margin:12px 16px", "padding:14px 16px", "border-radius:12px",
        "font-size:14px", "line-height:1.6", "border:1px solid #bfdbfe",
        "background:#eff6ff", "color:#1e3a8a", "display:flex",
        "align-items:center", "justify-content:space-between", "gap:12px", "flex-wrap:wrap"
    ].join(";");

    const header = document.querySelector(".teacher-header");
    if (header) header.insertAdjacentElement("afterend", banner);
    return banner;
}

function renderTeacherStatus(result) {
    if (!result.enabled) return;
    const subscription = result.subscription || {};
    const banner = createTeacherPaymentBanner();
    if (!banner) return;

    const expiry = getExpiry(result);
    const remaining = expiry ? Math.ceil((expiry - Date.now()) / DAY_MS) : 0;
    const title = result.state === "trial" ? "GÓI DÙNG THỬ MIỄN PHÍ" : "TÀI KHOẢN ĐÃ KÍCH HOẠT";
    const expiryLabel = result.state === "trial" ? "Hết hạn dùng thử" : "Gói sử dụng đến";
    const warning = remaining <= 7;

    banner.style.background = warning ? "#fff7ed" : (result.state === "trial" ? "#eff6ff" : "#ecfdf5");
    banner.style.borderColor = warning ? "#fdba74" : (result.state === "trial" ? "#bfdbfe" : "#a7f3d0");
    banner.style.color = warning ? "#9a3412" : (result.state === "trial" ? "#1e3a8a" : "#065f46");

    const showRenew = remaining <= RENEWAL_NOTICE_DAYS;
    const remainingText = remaining > 0 ? `Còn ${remaining} ngày` : "Đã hết hạn";
    banner.innerHTML = `
        <div style="min-width:220px;flex:1">
            <strong>${title}</strong><br>
            ${expiryLabel}: <strong>${formatDate(expiry)}</strong>
            <span style="margin-left:8px;font-weight:700">(${remainingText})</span>
            ${showRenew ? '<div style="margin-top:4px">Anh/chị có thể thanh toán gia hạn trước để tránh gián đoạn khi sử dụng.</div>' : ''}
        </div>
        ${showRenew ? '<button type="button" data-payment-renew style="border:0;border-radius:9px;padding:10px 16px;background:#1d4ed8;color:#fff;font-weight:700;cursor:pointer">Thanh toán gia hạn</button>' : ''}
    `;

    banner.querySelector("[data-payment-renew]")?.addEventListener("click", () => {
        window.location.href = PAYMENT_URL;
    });
}

let teacherQrObjectUrl = "";
let teacherQrLoadVersion = 0;
async function loadTeacherQr(user, fileId) {
    const image = root?.querySelector("[data-role='qr-image']");
    const wrap = root?.querySelector("[data-role='qr-wrap']");
    if (!image || !wrap) return;
    const version = ++teacherQrLoadVersion;
    if (!fileId) { wrap.hidden = true; image.removeAttribute("src"); return; }
    try {
        const token = await user.getIdToken();
        const response = await fetch(`${API}/payment/qr-image`, { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) throw new Error(`Không tải được ảnh QR (HTTP ${response.status}).`);
        const blob = await response.blob();
        if (version !== teacherQrLoadVersion) return;
        const nextUrl = URL.createObjectURL(blob);
        if (teacherQrObjectUrl) URL.revokeObjectURL(teacherQrObjectUrl);
        teacherQrObjectUrl = nextUrl; image.src = nextUrl; wrap.hidden = false;
    } catch (error) {
        if (version === teacherQrLoadVersion) { wrap.hidden = false; wrap.textContent = error.message || "Không tải được ảnh QR. Vui lòng thử tải lại."; }
    }
}

function renderPaymentPage(result, user) {
    if (!root) return;
    const message = root.querySelector("[data-role='message']");
    const payment = result.payment || {};
    const subscription = result.subscription || {};
    const expiry = getExpiry(result);

    loadTeacherQr(user, payment.qrFileId || "");
    root.querySelector("[data-role='bank']").textContent = payment.bankName || "Chưa cấu hình";
    root.querySelector("[data-role='account']").textContent = payment.accountNumber || "Chưa cấu hình";
    root.querySelector("[data-role='holder']").textContent = payment.accountHolder || "Chưa cấu hình";
    root.querySelector("[data-role='amount']").textContent = payment.amount
        ? Number(payment.amount).toLocaleString("vi-VN") + " đ" : "Liên hệ Admin";
    root.querySelector("[data-role='content']").textContent = payment.transferContent ||
        `Gia hạn Englishcommercedn - ${user.email || "giáo viên"}`;
    root.querySelector("[data-role='username']").textContent = user.email || "";
    root.querySelector("[data-role='expired']").textContent = formatDate(expiry);

    if (result.state === "active") {
        message.textContent = `Gói hiện tại còn hiệu lực đến ${formatDate(expiry)}. Anh/chị có thể chuyển khoản trước để gia hạn liên tục. Admin sẽ kiểm tra và cộng thêm 365 ngày sau khi xác nhận.`;
    } else if (result.state === "trial") {
        message.textContent = `Gói dùng thử còn hiệu lực đến ${formatDate(expiry)}. Anh/chị có thể thanh toán trước để tránh gián đoạn. Admin sẽ cộng thêm 365 ngày sau khi xác nhận.`;
    } else {
        message.textContent = "Tài khoản đã hết thời hạn sử dụng. Sau khi chuyển khoản, vui lòng chờ Admin xác nhận để mở lại quyền sử dụng.";
    }
}

async function loadPayment(user) {
    try {
        if (isPaymentPage) {
            root.querySelector("[data-role='message']").textContent = "Đang kiểm tra trạng thái tài khoản...";
        }
        const result = await getPaymentStatus(user);

        if (!result.enabled) {
            if (isPaymentPage) window.location.replace(TEACHER_URL);
            return;
        }

        if (isPaymentPage) {
            renderPaymentPage(result, user);
            return;
        }

        if (result.required) {
            window.location.replace(PAYMENT_URL);
            return;
        }
        renderTeacherStatus(result);
    } catch (error) {
        console.error("Teacher Payment Error:", error);
        if (isPaymentPage) {
            root.querySelector("[data-role='message']").textContent =
                error.message || "Không tải được thông tin thanh toán.";
        } else {
            const banner = createTeacherPaymentBanner();
            if (banner) {
                banner.textContent = "Không kiểm tra được trạng thái thuê bao. Vui lòng tải lại trang hoặc liên hệ Admin.";
                banner.style.background = "#fff7ed";
                banner.style.borderColor = "#fed7aa";
                banner.style.color = "#9a3412";
            }
        }
    }
}

onAuthStateChanged(auth, user => {
    if (!user) {
        window.location.replace(new URL("logingv.html", window.location.href).href);
        return;
    }
    loadPayment(user);
});

root?.querySelector("[data-role='refresh']")?.addEventListener("click", () => {
    if (auth.currentUser) loadPayment(auth.currentUser);
});

root?.querySelector("[data-role='logout']")?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace(new URL("logingv.html", window.location.href).href);
});
