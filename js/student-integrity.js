import { auth } from "../scripts/firebaseConfig.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const EVENT_TYPES = new Set([
  "TAB_HIDDEN",
  "TAB_RETURN",
  "WINDOW_BLUR",
  "WINDOW_FOCUS",
  "FULLSCREEN_EXIT",
  "COPY_ATTEMPT",
  "PASTE_ATTEMPT",
  "LINK_OPENED"
]);

async function workerRequest(path, body) {
  const user = auth.currentUser;
  if (!user) throw new Error("Phiên đăng nhập đã hết hạn.");

  const token = await user.getIdToken();
  const response = await fetch(`${WORKER_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body),
    cache: "no-store"
  });

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Worker trả về dữ liệu giám sát không hợp lệ.");
  }

  if (!response.ok || result?.success === false) {
    throw new Error(result?.message || `Lỗi giám sát (${response.status}).`);
  }
  return result;
}

function createStatusPanel(root) {
  const panel = document.createElement("div");
  panel.className = "student-integrity-status";
  panel.setAttribute("role", "status");
  panel.setAttribute("aria-live", "polite");
  panel.style.cssText = [
    "display:flex", "align-items:center", "gap:8px", "width:fit-content",
    "max-width:100%", "margin:10px 0", "padding:8px 12px",
    "border:1px solid #b7d8c4", "border-radius:10px",
    "background:#f0fdf4", "color:#166534", "font-size:13px",
    "font-weight:600"
  ].join(";");
  panel.textContent = "● Đang giám sát phiên thi";
  root?.prepend(panel);
  return panel;
}

/**
 * Start best-effort integrity monitoring for a student activity.
 * Failure to connect never blocks the student's exam or assignment.
 */
export async function startStudentIntegritySession({
  activityType = "exam",
  activityId,
  teacherUid,
  roomId = "",
  root = null
} = {}) {
  if (!auth.currentUser || !activityId || !teacherUid) return null;

  let started;
  try {
    started = await workerRequest("/integrity/session/start", {
      activityType,
      activityId,
      teacherUid,
      ...(roomId ? { roomId } : {})
    });
  } catch (error) {
    console.warn("[SIEP] Không thể khởi tạo phiên giám sát:", error);
    return null;
  }

  const sessionId = started.sessionId;

if (!sessionId || started.status !== "active") {
    return null;
}

  const panel = createStatusPanel(root);
  const pending = [];
  let flushTimer = null;
  let warningTimer = null;
  let ended = false;
  let listenersRemoved = false;
  let serverEnded = false;
  let endPromise = null;
  let flushInFlight = false;
  let hadFullscreen = Boolean(document.fullscreenElement);
  let lastBlurAt = 0;
  let awayWarningOpen = false;
  let lastAwayWarningAt = 0;

  function showWarning(message) {
    if (!panel) return;
    panel.style.borderColor = "#e5b65b";
    panel.style.background = "#fffbeb";
    panel.style.color = "#92400e";
    panel.textContent = `⚠ ${message}`;
    clearTimeout(warningTimer);
    warningTimer = setTimeout(() => {
      if (!ended) {
        panel.style.borderColor = "#b7d8c4";
        panel.style.background = "#f0fdf4";
        panel.style.color = "#166534";
        panel.textContent = "● Đang giám sát phiên thi";
      }
    }, 5500);
  }

function queueEvent(type, extra = {}) {
  if (ended || !EVENT_TYPES.has(type)) return;

  const now = Date.now();
pending.push({
  type,
  occurredAt: now,
  ...extra
});

  const awayEvent =
    type === "TAB_HIDDEN" ||
    type === "WINDOW_BLUR";

  const returnEvent =
    type === "TAB_RETURN" ||
    type === "WINDOW_FOCUS";

  if (awayEvent) {
    if (!awayWarningOpen && now - lastAwayWarningAt >= 1500) {
      showWarning(
        type === "TAB_HIDDEN"
          ? "Bạn vừa rời khỏi trang thi. Vui lòng quay lại bài thi."
          : "Cửa sổ thi vừa mất trạng thái hoạt động."
      );

      lastAwayWarningAt = now;
    }

    awayWarningOpen = true;

  } else if (returnEvent) {
    awayWarningOpen = false;

  } else if (type === "FULLSCREEN_EXIT") {
    showWarning("Bạn vừa thoát chế độ toàn màn hình.");

  } else if (type === "COPY_ATTEMPT") {
    showWarning("Thao tác sao chép trong khu vực thi đã được ghi nhận.");

  } else if (type === "PASTE_ATTEMPT") {
    showWarning("Thao tác dán trong khu vực thi đã được ghi nhận.");
  }

  else if (type === "LINK_OPENED") {
  showWarning("Đã ghi nhận thao tác mở liên kết trong tab mới.");
  }

  if (pending.length >= 5) {
    void flushEvents();
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushEvents();
    }, 900);
  }
}

  async function flushEvents() {
    if (ended || flushInFlight || !pending.length) return;
    flushInFlight = true;
    clearTimeout(flushTimer);
    flushTimer = null;
    const batch = pending.splice(0, 10);
    try {
      await workerRequest("/integrity/events/batch", { sessionId, events: batch });
    } catch (error) {
      // Retain events for a later retry; never interrupt the assessment.
      pending.unshift(...batch);
      console.warn("[SIEP] Chưa đồng bộ được nhật ký:", error);
    } finally {
      flushInFlight = false;
      if (!ended && pending.length && !flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void flushEvents();
        }, 1800);
      }
    }
  }

  function onVisibilityChange() {
    queueEvent(document.visibilityState === "hidden" ? "TAB_HIDDEN" : "TAB_RETURN");
  }

  function onWindowBlur() {
    if (document.visibilityState === "hidden") return;
    const now = Date.now();
    if (now - lastBlurAt < 1500) return;
    lastBlurAt = now;
    queueEvent("WINDOW_BLUR");
  }

  function onWindowFocus() {
    if (document.visibilityState === "visible") queueEvent("WINDOW_FOCUS");
  }

  function onFullscreenChange() {
    if (document.fullscreenElement) {
      hadFullscreen = true;
      return;
    }
    if (hadFullscreen) {
      hadFullscreen = false;
      queueEvent("FULLSCREEN_EXIT");
    }
  }

  function isEditableTarget(target) {
    return Boolean(target?.closest?.("input, textarea, [contenteditable='true']"));
  }

  function onCopy(event) {
    if (!root?.contains(event.target) || isEditableTarget(event.target)) return;
    queueEvent("COPY_ATTEMPT");
  }

  function onPaste(event) {
    if (!root?.contains(event.target) || !isEditableTarget(event.target)) return;
    queueEvent("PASTE_ATTEMPT");
  }

function recordOpenedLink(event) {
  if (!root || !root.contains(event.target)) return;

  const anchor = event.target?.closest?.("a[href]");
  if (!anchor) return;

  const opensNewContext =
    anchor.target?.toLowerCase() === "_blank" ||
    event.button === 1 ||
    event.ctrlKey ||
    event.metaKey;

  if (!opensNewContext) return;

  try {
    const url = new URL(anchor.href, window.location.href);

    if (!["http:", "https:"].includes(url.protocol)) return;

    queueEvent("LINK_OPENED", {
      url: url.href,
      linkText: (
        anchor.innerText ||
        anchor.getAttribute("aria-label") ||
        ""
      ).trim().slice(0, 160)
    });

  } catch {
    // URL không hợp lệ thì bỏ qua.
  }
}

  document.addEventListener("visibilitychange", onVisibilityChange);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("copy", onCopy, true);
  document.addEventListener("paste", onPaste, true);

root?.addEventListener(
  "click",
  recordOpenedLink,
  true
);

root?.addEventListener(
  "auxclick",
  recordOpenedLink,
  true
);

  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("focus", onWindowFocus);

  async function end(reason = "unknown") {
    if (serverEnded) return true;
    if (endPromise) return endPromise;

    // Ngừng thu thập sự kiện ngay, nhưng không coi phiên đã kết thúc
    // cho đến khi Worker xác nhận cập nhật RTDB thành công.
    ended = true;
    clearTimeout(flushTimer);
    clearTimeout(warningTimer);

    if (!listenersRemoved) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("copy", onCopy, true);
      document.removeEventListener("paste", onPaste, true);

root?.removeEventListener(
  "click",
  recordOpenedLink,
  true
);

root?.removeEventListener(
  "auxclick",
  recordOpenedLink,
  true
);

      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      listenersRemoved = true;
    }
    panel?.remove();

    endPromise = (async () => {
      // Chờ lô đang gửi hoàn tất rồi cố gắng gửi các sự kiện còn lại.
      while (flushInFlight) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      while (pending.length) {
        const batch = pending.slice(0, 10);
        try {
          await workerRequest("/integrity/events/batch", { sessionId, events: batch });
          pending.splice(0, batch.length);
        } catch (error) {
          console.warn("[SIEP] Không đồng bộ được sự kiện cuối phiên:", error);
          break;
        }
      }

      // Retry có giới hạn. Nộp bài vẫn thành công kể cả khi SIEP tạm lỗi.
      const delays = [0, 700, 1500, 3000];
      let lastError = null;
      for (const delay of delays) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        try {
          const result = await workerRequest(
            "/integrity/session/end",
            { sessionId, reason }
          );
          if (result?.status === "ended") {
    	serverEnded = true;
    	return true;
	}
          lastError = new Error("Worker chưa xác nhận trạng thái ended.");
        } catch (error) {
          lastError = error;
        }
      }

      console.warn("[SIEP] Không kết thúc được phiên trên Worker sau nhiều lần thử:", lastError);
      return false;
    })().finally(() => {
      endPromise = null;
    });

    return endPromise;
  }

  return { sessionId, end, flush: flushEvents };
}
