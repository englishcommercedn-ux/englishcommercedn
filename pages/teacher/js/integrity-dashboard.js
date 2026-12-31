
import { auth } from "../../../scripts/firebaseConfig.js";

const SIEP_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function formatDate(value) {
  const time = Number(value);
  if (!Number.isFinite(time) || time <= 0) return "—";
  return new Date(time).toLocaleString("vi-VN");
}

function formatDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value || 0) / 1000));
  if (seconds < 60) return `${seconds} giây`;
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return remain ? `${minutes} phút ${remain} giây` : `${minutes} phút`;
}

function activityLabel(type) {
  return ({
    exam: "Thi trắc nghiệm",
    essay: "Thi tự luận",
    oral: "Thi vấn đáp",
    fourskill: "Bài luyện 4 kỹ năng",
    assignment: "Bài tập"
  })[type] || type || "—";
}

function eventLabel(type) {
  return ({
    TAB_HIDDEN: "Rời trang thi",
    TAB_RETURN: "Quay lại trang thi",
    WINDOW_BLUR: "Cửa sổ mất hoạt động",
    WINDOW_FOCUS: "Cửa sổ hoạt động trở lại",
    FULLSCREEN_EXIT: "Thoát toàn màn hình",
    COPY_ATTEMPT: "Copy – Sao chép",
    PASTE_ATTEMPT: "Paste – Dán",
    LINK_OPENED: "Mở liên kết ở tab mới",
    AWAY_PERIOD: "Một lần rời trang"
  })[type] || type || "Sự kiện";
}

function getCounts(session) {
  const events = Object.values(session.events || {});

  return {
    away: Number.isFinite(Number(session.awayCount))
  ? Number(session.awayCount)
  : (
      Array.isArray(session.awayPeriods)
        ? session.awayPeriods.length
        : events.filter(event =>
            event?.type === "TAB_HIDDEN" ||
            event?.type === "WINDOW_BLUR"
          ).length
    ),

    tabs: Number.isFinite(Number(session.linkOpenCount))
      ? Number(session.linkOpenCount)
      : events.filter(event => event?.type === "LINK_OPENED").length,

    copy: Number.isFinite(Number(session.copyCount))
      ? Number(session.copyCount)
      : events.filter(event => event?.type === "COPY_ATTEMPT").length,

    paste: Number.isFinite(Number(session.pasteCount))
      ? Number(session.pasteCount)
      : events.filter(event => event?.type === "PASTE_ATTEMPT").length
  };
}

async function siepRequest(path) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Phiên đăng nhập giáo viên đã hết hạn.");
  }

  const token = await user.getIdToken();

  const response = await fetch(`${SIEP_API}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`
    },
    cache: "no-store"
  });

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.success === false) {
    throw new Error(
      result?.message ||
      `Không tải được dữ liệu (${response.status}).`
    );
  }

  return result;
}

export async function initIntegrityDashboard(root) {
  if (!root) return () => {};

  const rows = root.querySelector("[data-siep-rows]");
  const stats = root.querySelector("[data-siep-stats]");
  const message = root.querySelector("[data-siep-message]");
  const updated = root.querySelector("[data-siep-updated]");
  const filter = root.querySelector("[data-siep-filter]");
  const detail = root.querySelector("[data-siep-detail]");
  const detailTitle = root.querySelector("[data-siep-detail-title]");
  const detailMeta = root.querySelector("[data-siep-detail-meta]");
  const detailEvents = root.querySelector("[data-siep-events]");

  let sessions = [];
  let destroyed = false;
  let timer = null;
  let loading = false;

  function renderStats() {
    const active = sessions.filter(
      item => item.status === "active"
    ).length;

    const away = sessions.reduce(
      (sum, item) => sum + getCounts(item).away,
      0
    );

    const tabs = sessions.reduce(
      (sum, item) => sum + getCounts(item).tabs,
      0
    );

    stats.innerHTML = `
      <div class="siep-card">
        <strong>${sessions.length}</strong>
        <span>Tổng phiên gần đây</span>
      </div>

      <div class="siep-card">
        <strong>${active}</strong>
        <span>Sinh viên đang làm bài</span>
      </div>

      <div class="siep-card">
        <strong>${away}</strong>
        <span>Lượt rời trang được ghi nhận</span>
      </div>

      <div class="siep-card">
        <strong>${tabs}</strong>
        <span>Lượt mở liên kết tab mới</span>
      </div>
    `;
  }

  function renderRows() {
    const mode = filter.value;

    const filtered = sessions.filter(item => {
      const count = getCounts(item);

      if (mode === "active") {
        return item.status === "active";
      }

      if (mode === "ended") {
        return item.status === "ended";
      }

      if (mode === "warning") {
        return (
          count.away +
          count.tabs +
          count.copy +
          count.paste
        ) > 0;
      }

      return true;
    });

    if (!filtered.length) {
      rows.innerHTML = `
        <tr>
          <td colspan="8" class="siep-empty">
            Chưa có phiên giám sát phù hợp.
          </td>
        </tr>
      `;
      return;
    }

    rows.innerHTML = filtered.map(item => {
      const count = getCounts(item);

      const attention =
        count.away > 0 ||
        count.tabs > 0;

      const copyPaste =
        count.copy + count.paste;

      return `
        <tr class="${attention ? "siep-row-alert" : ""}">

          <td>
            <strong>${escapeHtml(item.studentName || "Sinh viên")}</strong>
            <br>
            <span class="siep-muted">
              ${escapeHtml(item.classId || "")}
            </span>
          </td>

          <td>
            ${escapeHtml(activityLabel(item.activityType))}
            <br>
            <span class="siep-muted">
              ${escapeHtml(item.activityTitle || item.activityId || "")}
            </span>
          </td>

          <td>${escapeHtml(formatDate(item.startedAt))}</td>

          <td>
            <span class="siep-pill ${
              item.status === "ended" ? "ended" : "active"
            }">
              ${
                item.status === "ended"
                  ? "Đã kết thúc"
                  : "Đang hoạt động"
              }
            </span>
          </td>

          <td>
            <span class="siep-count ${
              count.away ? "has-count" : ""
            }">
              ${count.away}
            </span>
          </td>

          <td>
            <span class="siep-count ${
              count.tabs ? "has-count" : ""
            }">
              ${count.tabs}
            </span>
          </td>

          <td>
            <span class="siep-count ${
              copyPaste ? "has-count" : ""
            }">
              ${copyPaste}
            </span>
            <br>
            <span class="siep-muted">
              Copy ${count.copy} · Paste ${count.paste}
            </span>
          </td>

          <td>
            <button
              type="button"
              class="siep-btn secondary"
              data-siep-open="${escapeHtml(item.sessionId)}"
            >
              Chi tiết
            </button>
          </td>

        </tr>
      `;
    }).join("");
  }

  async function load() {
    if (loading || destroyed) return;

    loading = true;
    message.textContent = "Đang cập nhật dữ liệu giám sát...";

    try {
      const result = await siepRequest(
        "/integrity/teacher/sessions"
      );

      sessions = Array.isArray(result.sessions)
        ? result.sessions
        : [];

      renderStats();
      renderRows();

      message.textContent = sessions.length
        ? `Đang hiển thị ${sessions.length} phiên gần đây của giáo viên.`
        : "Chưa có phiên giám sát nào.";

      updated.textContent =
        `Cập nhật: ${new Date().toLocaleTimeString("vi-VN")}`;

    } catch (error) {
      message.innerHTML = `
        <div class="siep-error">
          ${escapeHtml(error.message)}
        </div>
      `;

      rows.innerHTML = `
        <tr>
          <td colspan="8" class="siep-empty">
            Không tải được dữ liệu.
          </td>
        </tr>
      `;

    } finally {
      loading = false;
    }
  }

  function eventCard(event) {
    const time = formatDate(event.occurredAt);
    const received = formatDate(event.receivedAt);

    const url = event.type === "LINK_OPENED"
      ? String(event.url || "")
      : "";

    let urlHtml = "";

    if (url) {
      let safeUrl = "";

      try {
        const parsed = new URL(url);

        if (["http:", "https:"].includes(parsed.protocol)) {
          safeUrl = parsed.href;
        }
      } catch {
        // URL không hợp lệ.
      }

      urlHtml = safeUrl
        ? `
          <a
            class="siep-url"
            href="${escapeHtml(safeUrl)}"
            target="_blank"
            rel="noopener noreferrer"
          >
            ${escapeHtml(safeUrl)}
          </a>
        `
        : `
          <div class="siep-url-text">
            ${escapeHtml(url)}
          </div>
        `;
    }

    return `
      <div class="siep-event">

        <div class="siep-event-main">

          <strong>
            ${escapeHtml(eventLabel(event.type))}
          </strong>

          <small>
  ${
    event.type === "AWAY_PERIOD"
      ? "Bắt đầu rời trang:"
      : "Thời gian ghi nhận:"
  }
  ${escapeHtml(time)}
</small>

${
  event.type === "AWAY_PERIOD"
    ? `
      <small>
        Kết thúc: ${escapeHtml(formatDate(event.endedAt))}
      </small>

      <small>
        Nguyên nhân kết thúc:
        ${
          event.endedBy === "session_end"
            ? "Phiên thi kết thúc khi chưa quay lại"
            : "Sinh viên quay lại trang thi"
        }
      </small>
    `
    : ""
}

          ${
            received !== "—" && received !== time
              ? `<small>Máy chủ nhận: ${escapeHtml(received)}</small>`
              : ""
          }

          ${
            event.linkText
              ? `<small>Tên liên kết: ${escapeHtml(event.linkText)}</small>`
              : ""
          }

          ${urlHtml}

        </div>

        ${
          Number(event.durationMs || 0) > 0
            ? `
              <span class="siep-pill warn">
                ${escapeHtml(formatDuration(event.durationMs))}
              </span>
            `
            : ""
        }

      </div>
    `;
  }

  async function openDetail(sessionId) {
    detail.hidden = false;

    detailTitle.textContent =
      "Đang tải chi tiết phiên...";

    detailMeta.textContent = "";
    detailEvents.innerHTML = "";

    try {
      const result = await siepRequest(
        `/integrity/teacher/session?sessionId=${encodeURIComponent(sessionId)}`
      );

      const session = result.session;

      const events = Object.values(session.events || {})
        .sort(
          (a, b) =>
            Number(a.occurredAt || 0) -
            Number(b.occurredAt || 0)
        );

      const awayEvents = Array.isArray(session.awayPeriods)
  ? session.awayPeriods.map(period => ({
      type: "AWAY_PERIOD",
      occurredAt: period.startedAt,
      endedAt: period.endedAt,
      durationMs: period.durationMs,
      endedBy: period.endedBy
    }))
  : events.filter(event =>
      event.type === "TAB_HIDDEN" ||
      event.type === "WINDOW_BLUR"
    );

      const tabEvents = events.filter(
        event => event.type === "LINK_OPENED"
      );

      const copyEvents = events.filter(
        event => event.type === "COPY_ATTEMPT"
      );

      const pasteEvents = events.filter(
        event => event.type === "PASTE_ATTEMPT"
      );

      const count = getCounts(session);

      detailTitle.textContent =
        `${session.studentName || "Sinh viên"} – ${activityLabel(session.activityType)}`;

      detailMeta.innerHTML = `
        <div class="siep-detail-summary">

          <span>
            <b>Bắt đầu:</b>
            ${escapeHtml(formatDate(session.startedAt))}
          </span>

          <span>
            <b>Trạng thái:</b>
            ${
              session.status === "ended"
                ? "Đã kết thúc"
                : "Đang hoạt động"
            }
          </span>

          <span>
            <b>Rời trang:</b>
            ${count.away} lần
          </span>

          <span>
            <b>Tab mở:</b>
            ${count.tabs} lần
          </span>

          <span>
            <b>Copy/Paste:</b>
            ${count.copy + count.paste} lần
            (Copy ${count.copy}, Paste ${count.paste})
          </span>

          <span>
            <b>Tổng thời gian rời trang đã đo:</b>
            ${escapeHtml(formatDuration(session.totalAwayDurationMs || 0))}
          </span>

        </div>

        <div class="siep-muted">
          Các sự kiện là thông tin tham khảo; không tự động kết luận sinh viên gian lận.
          URL chỉ có thể ghi nhận với liên kết mở tab mới mà trang thi quan sát được.
        </div>
      `;

      function section(title, items, emptyText) {
        return `
          <section class="siep-event-section">

            <h4>
              ${title}
              <span>${items.length}</span>
            </h4>

            ${
              items.length
                ? items.map(event => eventCard(event)).join("")
                : `<div class="siep-empty-inline">${emptyText}</div>`
            }

          </section>
        `;
      }

      detailEvents.innerHTML = [

        section(
          "1. Lịch sử rời trang",
          awayEvents,
          "Chưa ghi nhận lần rời trang nào."
        ),

        section(
          "2. Lịch sử mở tab/trang mới",
          tabEvents,
          "Chưa ghi nhận liên kết mở tab mới."
        ),

        section(
          "3. Lịch sử Copy",
          copyEvents,
          "Chưa ghi nhận thao tác copy."
        ),

        section(
          "4. Lịch sử Paste",
          pasteEvents,
          "Chưa ghi nhận thao tác paste."
        ),

        section(
          "5. Sự kiện khác",
          events.filter(event => ![
            "TAB_HIDDEN",
            "TAB_RETURN",
            "WINDOW_BLUR",
            "WINDOW_FOCUS",
            "LINK_OPENED",
            "COPY_ATTEMPT",
            "PASTE_ATTEMPT"
          ].includes(event.type)),
          "Không có sự kiện khác."
        )

      ].join("");

      detail.scrollIntoView({
        behavior: "smooth",
        block: "nearest"
      });

    } catch (error) {
      detailTitle.textContent = "Không tải được chi tiết";

      detailMeta.innerHTML = `
        <div class="siep-error">
          ${escapeHtml(error.message)}
        </div>
      `;
    }
  }

  function onClick(event) {
    const refresh = event.target.closest("[data-siep-refresh]");

    if (refresh) {
      void load();
      return;
    }

    const close = event.target.closest("[data-siep-close]");

    if (close) {
      detail.hidden = true;
      return;
    }

    const open = event.target.closest("[data-siep-open]");

    if (open) {
      void openDetail(open.dataset.siepOpen);
    }
  }

  root.addEventListener("click", onClick);
  filter.addEventListener("change", renderRows);

  await load();

  timer = setInterval(
    () => void load(),
    12000
  );

  return () => {
    destroyed = true;

    if (timer) {
      clearInterval(timer);
    }

    root.removeEventListener("click", onClick);
    filter.removeEventListener("change", renderRows);
  };
}
