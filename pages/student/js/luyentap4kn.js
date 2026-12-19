
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { uploadMedia, resolveMediaUrl, deleteMedia} from "../../../scripts/mediaService.js";
import { ref, get, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const WORKER_API =
  "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

const SKILLS = {
  reading: "Reading",
  writing: "Writing",
  listening: "Listening",
  speaking: "Speaking"
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

function safeContent(html) {
  const template = document.createElement("template");
  template.innerHTML = String(html || "");

  const allowed = new Set([
    "P", "DIV", "SPAN", "BR", "B", "STRONG", "I", "EM", "U",
    "UL", "OL", "LI", "H1", "H2", "H3", "H4", "BLOCKQUOTE",
    "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "IMG", "A",
    "SUB", "SUP"
  ]);

  template.content.querySelectorAll("*").forEach(el => {
    if (!allowed.has(el.tagName)) {
      el.replaceWith(document.createTextNode(el.textContent || ""));
      return;
    }

    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();

      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
      } else if (el.tagName === "IMG" && name === "src") {
        if (!/^(https:\/\/|gdrive:\/\/)/i.test(value)) {
          el.removeAttribute(attr.name);
        }
      } else if (el.tagName === "A" && name === "href") {
        if (!/^https:\/\//i.test(value)) {
          el.removeAttribute(attr.name);
        } else {
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        }
      } else if (name === "style") {
        if (/url\s*\(|expression|javascript|behavior\s*:/i.test(value)) {
          el.removeAttribute(attr.name);
        }
      } else if (
        !["colspan", "rowspan", "width", "height", "alt", "title", "style"].includes(name)
      ) {
        el.removeAttribute(attr.name);
      }
    });
  });

  return template.innerHTML;
}

function getYoutubeEmbed(raw) {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "");
    let id = "";

    if (host === "youtu.be") {
      id = url.pathname.split("/").filter(Boolean)[0] || "";
    } else if (
      ["youtube.com", "m.youtube.com", "music.youtube.com"].includes(host)
    ) {
      if (url.pathname === "/watch") {
        id = url.searchParams.get("v") || "";
      } else {
        const parts = url.pathname.split("/").filter(Boolean);
        if (["embed", "shorts", "live"].includes(parts[0])) {
          id = parts[1] || "";
        }
      }
    }

    return /^[a-zA-Z0-9_-]{11}$/.test(id)
      ? `https://www.youtube-nocookie.com/embed/${id}`
      : "";
  } catch {
    return "";
  }
}

export async function initStudentFourSkill(root) {
  if (!root) return () => {};

  const cssHref = new URL("../css/luyentap4kn.css", import.meta.url).href;

  if (![...document.querySelectorAll('link[rel="stylesheet"]')]
    .some(link => link.href === cssHref)) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = cssHref;
    link.dataset.studentFourSkillCss = "true";
    document.head.appendChild(link);
  }

  const controller = new AbortController();
  const { signal } = controller;

  let destroyed = false;
  let student = null;
  let assignments = [];
  let selected = null;

  let recorder = null;
  let recordingStream = null;
  let recordingBlob = null;
  let recordingUrl = "";
  let recordingState = "idle";
  let recordingGeneration = 0;

  const $ = selector => root.querySelector(selector);

  function message(text = "", error = false) {
    const el = $("[data-sv4-message]");
    if (!el) return;

    el.textContent = text;
    el.className = `sv4-message ${error ? "error" : "success"}`;
  }

  const read = async path => {
    const snapshot = await get(ref(db, path));
    return snapshot.exists() ? snapshot.val() : null;
  };

  async function workerPost(endpoint, payload = {}) {
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    }

    const token = await user.getIdToken();

    const response = await fetch(`${WORKER_API}/${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    let result;

    try {
      result = await response.json();
    } catch {
      throw new Error("Worker trả về dữ liệu không hợp lệ.");
    }

    if (!response.ok || !result?.success) {
      throw new Error(
        result?.message || `Yêu cầu thất bại (${response.status}).`
      );
    }

    return result;
  }

  function formatDate(value) {
    if (!value) return "Chưa xác định";

    const date = typeof value === "number"
      ? new Date(value)
      : new Date(String(value));

    return Number.isNaN(date.getTime())
      ? String(value).replace("T", " ")
      : date.toLocaleString("vi-VN");
  }

  function releaseRecording() {
    recordingGeneration++;

    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {}
    }

    if (recordingStream) {
      recordingStream.getTracks().forEach(track => track.stop());
    }

    recordingStream = null;
    recorder = null;
    recordingState = "idle";
  }

  function stopMediaPreview() {
    root.querySelectorAll("audio, video").forEach(media => {
      try { media.pause(); } catch {}
    });
  }

  // TẢI BÀI ĐƯỢC GIAO CHO LỚP SINH VIÊN
  async function loadAssignments() {
    message("");

    $("[data-sv4-list]").innerHTML =
      '<div class="sv4-empty">Đang tải bài tập...</div>';

    const teacherAccounts = await read("users/teacher") || {};

    const activeTeachers = Object.entries(teacherAccounts).filter(
      ([, account]) =>
        account?.role === "teacher" &&
        account?.status === "active"
    );

    const results = await Promise.all(
      activeTeachers.map(async ([teacherUid]) => {
        try {
          const publicQuery = query(
            ref(db, `teacher/${teacherUid}/fourskillPublic`),
            orderByChild("info/classId"),
            equalTo(student.classId)
          );

          const [publicSnapshot, teacherName] = await Promise.all([
            get(publicQuery),
            read(`teacher/${teacherUid}/profile/fullName`).catch(() => "")
          ]);

          const publicData = publicSnapshot.exists()
            ? publicSnapshot.val()
            : {};

          return Object.entries(publicData).map(([assignmentId, item]) => ({
            teacherUid,
            teacherName: teacherName || "",
            assignmentId,
            ...item
          }));

        } catch (error) {
          console.warn(
            "Không tải được bài luyện của giáo viên",
            teacherUid,
            error
          );
          return [];
        }
      })
    );

    const subjectCatalog = await read("catalog/monhoc") || {};

    const subjectNames = Object.fromEntries(
      Object.entries(subjectCatalog).map(([id, item]) => [
        id,
        item?.name || item?.ten || id
      ])
    );

    const now = Date.now();

    assignments = results.flat()
      .filter(item => {
        const info = item.info || {};

        return info.classId === student.classId &&
          ["published", "closed"].includes(info.status) &&
          (!Number(info.startAtMs) || now >= Number(info.startAtMs));
      })
      .map(item => {
        item.subjectName =
          subjectNames[item.info?.subjectId] ||
          item.info?.subjectId ||
          "";

        item.info = {
          ...(item.info || {}),
          teacherName: item.teacherName || ""
        };

        item.skillName =
          SKILLS[item.info?.skill] || item.info?.skill || "";

        return item;
      })
      .sort((a, b) =>
        Number(b.info?.startAtMs || 0) -
        Number(a.info?.startAtMs || 0)
      );

    // TẢI BÀI NỘP RIÊNG CỦA SINH VIÊN
    await Promise.all(assignments.map(async item => {
      try {
        item.submission = await read(
          `teacher/${item.teacherUid}/fourskillSubmissions/${item.assignmentId}/${student.uid}`
        );
      } catch {
        item.submission = null;
      }
    }));

    renderFilters();
    renderList();
  }

  function renderFilters() {
    const select = $("[data-sv4-filter-subject]");
    const current = select.value;

    const subjects = [
      ...new Set(assignments.map(item => item.subjectName).filter(Boolean))
    ].sort((a, b) => a.localeCompare(b, "vi"));

    select.innerHTML =
      '<option value="all">Tất cả môn học</option>' +
      subjects.map(name =>
        `<option value="${esc(name)}">${esc(name)}</option>`
      ).join("");

    if (subjects.includes(current)) {
      select.value = current;
    }
  }

  function getFiltered() {
    const skill = $("[data-sv4-filter-skill]").value;
    const subject = $("[data-sv4-filter-subject]").value;

    return assignments.filter(item =>
      (skill === "all" || item.info?.skill === skill) &&
      (subject === "all" || item.subjectName === subject)
    );
  }

  function detailMarkup() {
    return `
      <section class="sv4-detail" data-sv4-detail>
        <div class="sv4-detail-head">
          <div>
            <span class="sv4-skill-tag" data-sv4-detail-skill></span>
            <h3 data-sv4-detail-title></h3>
            <p data-sv4-detail-meta></p>
          </div>
          <button type="button" class="sv4-close" data-sv4-close>
            ✕ Đóng
          </button>
        </div>
        <div class="sv4-detail-content" data-sv4-detail-content></div>
        <div class="sv4-materials" data-sv4-materials></div>
        <div class="sv4-submission" data-sv4-submission></div>
      </section>
    `;
  }

  function renderList() {
    const list = $("[data-sv4-list]");
    const rows = getFiltered();

    $("[data-sv4-count]").textContent = `${rows.length} bài tập`;

    if (selected && !rows.some(item =>
      item.teacherUid === selected.teacherUid &&
      item.assignmentId === selected.assignmentId
    )) {
      selected = null;
      releaseRecording();
      stopMediaPreview();
    }

    if (!rows.length) {
      list.innerHTML = '<div class="sv4-empty">Hiện chưa có bài luyện tập phù hợp với lớp của bạn.</div>';
      return;
    }

    const body = rows.map((item, index) => {
      const info = item.info || {};
      const submission = item.submission;
      const graded = Boolean(
        submission?.gradedAt ||
        submission?.grading?.gradedAt ||
        submission?.gradingStatus === "graded"
      );
      const state = graded ? "Đã chấm" : submission ? "Đã nộp" : "Chưa làm";
      const stateClass = graded ? "graded" : submission ? "done" : "not-started";
      const action = submission ? "Xem bài" : "Làm bài";
      const isSelected = selected &&
        selected.teacherUid === item.teacherUid &&
        selected.assignmentId === item.assignmentId;

      return `
        <tr class="sv4-table-row ${isSelected ? "is-selected" : ""}">
          <td class="sv4-stt">${index + 1}</td>
          <td class="sv4-assignment-title">${esc(info.title || "Chưa đặt tên")}</td>
          <td>
            <div class="sv4-teacher-name">${esc(item.teacherName || "Giáo viên")}</div>
            <div class="sv4-subject-name">${esc(item.subjectName || info.subjectId || "")}</div>
          </td>
          <td><span class="sv4-skill-tag">${esc(SKILLS[info.skill] || info.skill || "")}</span></td>
          <td>${esc(formatDate(info.startAt))}</td>
          <td>${esc(formatDate(info.dueAt))}</td>
          <td><span class="sv4-state ${stateClass}">${state}</span></td>
          <td>
            <button type="button" class="sv4-open"
              data-sv4-open="${esc(item.assignmentId)}"
              data-sv4-teacher="${esc(item.teacherUid)}">
              ${isSelected ? "Đang mở" : action}
            </button>
          </td>
        </tr>
        ${isSelected ? `
          <tr class="sv4-inline-row">
            <td colspan="8">${detailMarkup()}</td>
          </tr>
        ` : ""}
      `;
    }).join("");

    list.innerHTML = `
      <div class="sv4-table-wrap">
        <table class="sv4-table">
          <thead>
            <tr>
              <th>STT</th>
              <th>Tên BT</th>
              <th>Giáo viên – Môn</th>
              <th>Kỹ năng</th>
              <th>Ngày giao đề</th>
              <th>Hạn nộp</th>
              <th>Trạng thái</th>
              <th>Hành động</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    `;
  }

  // Lấy URL từ cả dữ liệu dạng chuỗi và object media.
  function getMediaSource(value) {
    if (typeof value === "string") return value.trim();
    if (value && typeof value === "object") {
      return String(
        value.secureUrl || value.url || value.src || value.href || ""
      ).trim();
    }
    return "";
  }

  // Google Drive share URL không phải URL media trực tiếp.
  // Dùng đúng chế độ Preview như trang giáo viên để phát MP3/MP4.
  function getGoogleDriveFileId(raw) {
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      if (!["drive.google.com", "docs.google.com"].includes(host)) return "";

      const match = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
      const id = match?.[1] || url.searchParams.get("id") || "";
      return /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : "";
    } catch {
      return "";
    }
  }

  // HIỂN THỊ MP3 / MP4 / YOUTUBE
  async function renderMedia(type, urls) {
    if (!Array.isArray(urls) || !urls.length) return "";

    const title = {
      mp3: "🎧 Tài liệu MP3",
      mp4: "🎬 Video MP4",
      youtube: "▶️ Video YouTube"
    }[type];

    const items = await Promise.all(urls.map(async (raw, index) => {
      const url = getMediaSource(raw);
      if (!url) return "";

      if (type === "youtube") {
        const embed = getYoutubeEmbed(url);

        return `
          <div class="sv4-media-item">
            ${embed
              ? `<iframe src="${embed}"
                  title="YouTube ${index + 1}"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowfullscreen></iframe>`
              : `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Mở video YouTube</a>`
            }
          </div>
        `;
      }

      const driveFileId = getGoogleDriveFileId(url);
      if (driveFileId) {
        const previewUrl =
          `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/preview`;

        return `
          <div class="sv4-media-item sv4-drive-preview ${type === "mp3" ? "sv4-drive-preview-mp3" : "sv4-drive-preview-mp4"}">
            <iframe
              src="${esc(previewUrl)}"
              title="${type.toUpperCase()} Google Drive ${index + 1}"
              allow="autoplay; encrypted-media; picture-in-picture"
              allowfullscreen
              loading="lazy"></iframe>
          </div>
        `;
      }

      let playable = "";

      try {
        // gdrive:// được tải qua mediaService thành Blob URL;
        // URL HTTPS trực tiếp (Cloudinary/CDN) giữ nguyên.
        playable = await resolveMediaUrl(url);
      } catch (error) {
        console.warn(`Không tải được tài liệu ${type.toUpperCase()}:`, error);
      }

      const safeUrl = typeof playable === "string" &&
        /^(blob:|https:\/\/)/i.test(playable)
        ? playable
        : "";

      if (!safeUrl) {
        return `
          <div class="sv4-media-item">
            <span>Không thể tải tài liệu ${type.toUpperCase()} ${index + 1}.</span>
          </div>
        `;
      }

      return `
        <div class="sv4-media-item">
          ${type === "mp3"
        ? `<audio class="sv4-audio-player" controls preload="metadata" src="${esc(safeUrl)}"></audio>`
            : `<video controls playsinline preload="metadata" src="${esc(safeUrl)}"></video>`
          }
        </div>
      `;
    }));

    return `
      <section class="sv4-media-group">
        <h4>${title}</h4>
        ${items.join("")}
      </section>
    `;
  }

  // TẢI HÌNH ẢNH GOOGLE DRIVE TRONG NỘI DUNG
  async function hydrateContentMedia() {
    const images = [
      ...$("[data-sv4-detail-content]")
        .querySelectorAll('img[src^="gdrive://"]')
    ];

    await Promise.all(images.map(async image => {
      const raw = image.getAttribute("src");

      try {
        const url = await resolveMediaUrl(raw);

        if (
          !destroyed &&
          image.isConnected &&
          /^(blob:|https:\/\/)/i.test(url)
        ) {
          image.src = url;
        }
      } catch (error) {
        console.warn("Không tải được hình ảnh trong nội dung bài", error);
        image.alt = image.alt || "Không tải được hình ảnh";
      }
    }));
  }

  // MỞ BÀI TẬP
  async function openAssignment(teacherUid, assignmentId) {
    const item = assignments.find(x =>
      x.teacherUid === teacherUid &&
      x.assignmentId === assignmentId
    );

    if (!item) return;

    releaseRecording();
    selected = item;
    recordingBlob = null;

    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    recordingUrl = "";

    // Chèn khung làm bài ngay dưới dòng bài tập được chọn.
    renderList();

    const info = item.info || {};

    $("[data-sv4-detail-skill]").textContent =
      SKILLS[info.skill] || info.skill || "";

    $("[data-sv4-detail-title]").textContent =
      info.title || "Bài luyện tập";

    $("[data-sv4-detail-meta]").textContent =
      `${item.subjectName || info.subjectId || ""} · ` +
      `${item.teacherName || "Giáo viên"} · ` +
      `Hạn nộp: ${formatDate(info.dueAt)} · ` +
      `${info.status === "closed"
        ? "Đã đóng – vẫn nhận bài quá hạn"
        : "Đang nhận bài"}`;

    $("[data-sv4-detail-content]").innerHTML =
      safeContent(item.content?.html || "<p>Giáo viên chưa thêm nội dung.</p>");

    await hydrateContentMedia();

    const materials = item.materials || {};

    const rendered = await Promise.all([
      renderMedia("mp3", materials.mp3 || []),
      renderMedia("mp4", materials.mp4 || []),
      renderMedia("youtube", materials.youtube || [])
    ]);

    $("[data-sv4-materials]").innerHTML = rendered.join("");

    renderSubmissionForm(item);

  }

  // FORM LÀM VÀ NỘP BÀI
  function renderSubmissionForm(item) {
    const info = item.info || {};
    const existing = item.submission;
    const host = $("[data-sv4-submission]");
    const skill = info.skill;

    const late = Boolean(
      info.dueAtMs && Date.now() > Number(info.dueAtMs)
    ) || info.status === "closed";

    const graded = Boolean(
      existing?.gradedAt ||
      existing?.grading?.gradedAt ||
      existing?.gradingStatus === "graded"
    );

    const state = existing?.submissionStatus || "";
    const updateCount = Math.max(
  0,
  Number(existing?.updateCount) || 0
);

const updateLimitReached = Boolean(
  existing && updateCount >= 3
);

    let summary = "";

    if (existing) {
      summary = `
        <div class="sv4-submitted ${state === "Quá hạn" ? "late" : ""}">
          <b>✓ Bạn đã nộp bài.</b><br>
          Thời gian: ${esc(formatDate(existing.submittedAt))}<br>
          Trạng thái:
          <b>${esc(graded ? "Đã chấm" : state || "Đã nộp")}</b>
          ${graded
            ? "<br>Bài đã được giáo viên chấm, bạn không thể thay đổi nội dung."
            : "<br>Bạn có thể cập nhật bài nộp cho đến khi giáo viên chấm nhưng số lần cập nhật không vượt quá 3 lần."
          }
        </div>
      `;
    }

    let fields = "";

    if (skill === "reading" || skill === "listening") {
  fields = `
    <label>
      Nội dung bài làm của bạn
      <textarea data-sv4-answers
        rows="14"
        placeholder="Nhập trực tiếp hoặc sao chép nội dung từ Word rồi dán vào đây..."
        ${graded ? "disabled" : ""}>${esc(existing?.answersText || "")}</textarea>
    </label>
  `;
} else if (skill === "writing") {
      fields = `
        <label>
          Bài viết của bạn
          <textarea data-sv4-writing
            rows="14"
            placeholder="Nhập bài viết tại đây..."
            ${graded ? "disabled" : ""}>${esc(existing?.writingText || "")}</textarea>
        </label>
      `;
    } else if (skill === "speaking") {
      fields = `
        <p class="sv4-muted">
          Bấm bắt đầu ghi âm, trình bày phần Speaking,
          sau đó bấm dừng. Bạn có thể nghe lại trước khi nộp.
        </p>

        <div class="sv4-submit-row">
          <button type="button"
          class="sv4-record-btn"
          data-sv4-record
          ${graded || updateLimitReached ? "disabled" : ""}>
          ● Bắt đầu ghi âm
        </button>

          <span class="sv4-muted" data-sv4-record-state>
            ${existing?.speakingRecording?.url
              ? "Đã có bản ghi trước đó. Có thể ghi lại nếu chưa được chấm."
              : "Chưa ghi âm"
            }
          </span>
        </div>

        <audio class="sv4-audio-preview"
          data-sv4-audio-preview
          controls
          hidden></audio>

        ${existing?.speakingRecording?.url
          ? `<p class="sv4-existing-recording">
              Đã nộp một bản ghi trước đó.
              Nếu không ghi lại, hệ thống giữ bản ghi này.
            </p>`
          : ""
        }
      `;
    }

    const grading = existing?.grading;
    const gradingHtml = graded && grading
      ? `
        <div class="sv4-grading-result">
          <h4>📊 Kết quả chấm</h4>
          ${grading.score != null
            ? `<p><b>Điểm:</b> ${esc(grading.score)}${
                grading.maxScore != null
                  ? ` / ${esc(grading.maxScore)}`
                  : ""
              }</p>`
            : ""
          }
          ${grading.feedback
            ? `<p><b>Nhận xét:</b> ${esc(grading.feedback)}</p>`
            : ""
          }
        </div>
      `
      : "";

    host.innerHTML = `
      <h4>📝 Nộp bài luyện tập</h4>
      ${summary}
      ${gradingHtml}
      ${fields}

      <div class="sv4-submit-row">
        <button type="button"
  class="sv4-submit-btn"
  data-sv4-submit
  ${graded || updateLimitReached ? "disabled" : ""}>
  ${
    updateLimitReached
      ? "Đã hết lượt cập nhật"
      : existing
        ? "Cập nhật bài nộp"
        : "Nộp bài"
  }
</button>

        <span class="sv4-muted">
  ${
    updateLimitReached
      ? "Bạn đã sử dụng hết 3 lần cập nhật."
      : existing
  ? updateCount === 0
    ? "Đã nộp lần đầu. Bạn còn 3 lần cập nhật."
    : `Đã cập nhật ${updateCount}/3 lần.`
  : "Kiểm tra kỹ nội dung trước khi nộp."
  }
</span>
      </div>
    `;

    if (skill === "speaking" && existing?.speakingRecording?.url) {
      const audio = host.querySelector("[data-sv4-audio-preview]");

      resolveMediaUrl(existing.speakingRecording.url)
        .then(url => {
          if (
            audio &&
            !destroyed &&
            /^(blob:|https:\/\/)/i.test(url)
          ) {
                audio.src = url;
        audio.hidden = false;
        audio.load();
          }
        })
        .catch(error =>
          console.warn("Không tải được bản ghi Speaking", error)
        );
    }
  }

  // BẮT ĐẦU GHI ÂM SPEAKING
  async function startRecording() {
    if (recordingState !== "idle" || !selected) return;

    if (
      !navigator.mediaDevices?.getUserMedia ||
      !window.MediaRecorder
    ) {
      message(
        "Trình duyệt không hỗ trợ ghi âm. Vui lòng dùng trình duyệt mới và cấp quyền Microphone.",
        true
      );
      return;
    }

    try {
      recordingStream =
        await navigator.mediaDevices.getUserMedia({ audio: true });

      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4"
      ].find(type => MediaRecorder.isTypeSupported(type));

      const activeRecorder = new MediaRecorder(
        recordingStream,
        mimeType ? { mimeType } : undefined
      );

      const generation = ++recordingGeneration;
      recorder = activeRecorder;

      const chunks = [];

      activeRecorder.addEventListener("dataavailable", event => {
        if (event.data?.size) chunks.push(event.data);
      });

      activeRecorder.addEventListener("stop", () => {
        if (
          generation !== recordingGeneration ||
          destroyed ||
          !selected
        ) return;

        recordingBlob = new Blob(chunks, {
          type: activeRecorder.mimeType || "audio/webm"
        });

        if (recordingUrl) URL.revokeObjectURL(recordingUrl);
        recordingUrl = URL.createObjectURL(recordingBlob);

        const audio = $("[data-sv4-audio-preview]");

        if (audio) {
          audio.src = recordingUrl;
          audio.hidden = false;
          audio.load();
        }

        const state = $("[data-sv4-record-state]");
        if (state) {
          state.textContent =
            "Đã ghi âm xong. Hãy nghe lại trước khi nộp.";
        }

        const button = $("[data-sv4-record]");

        if (button) {
          button.disabled = false;
          button.textContent = "● Ghi âm lại";
        }

        if (recordingStream) {
          recordingStream.getTracks().forEach(track => track.stop());
        }

        recordingStream = null;
        recorder = null;
        recordingState = "idle";
      }, { once: true });

      activeRecorder.start();

      recordingState = "recording";

      $("[data-sv4-record]").textContent = "■ Dừng ghi âm";
      $("[data-sv4-record-state]").textContent = "Đang ghi âm...";

      message("Đang ghi âm. Hãy bấm Dừng ghi âm khi hoàn tất.");

    } catch (error) {
      console.error(error);
      releaseRecording();

      message(
        "Không thể truy cập Microphone. Vui lòng kiểm tra quyền ghi âm của trình duyệt.",
        true
      );
    }
  }

  function stopRecording() {
    if (recorder && recorder.state === "recording") {
      recorder.stop();
    }
  }

  // NỘP BÀI LÊN WORKER
  async function submitAssignment() {
    if (!selected) return;

    const info = selected.info || {};
    const skill = info.skill;
    const existing = selected.submission || null;

    const graded = Boolean(
      existing?.gradedAt ||
      existing?.grading?.gradedAt ||
      existing?.gradingStatus === "graded"
    );

    if (graded) {
      message("Bài đã được giáo viên chấm, không thể cập nhật.", true);
      return;
    }

    if (existing && Number(existing.updateCount || 0) >= 3) {
  message(
    "Bạn đã sử dụng hết 3 lần cập nhật bài nộp.",
    true
  );
  return;
}

    const button = $("[data-sv4-submit]");
    if (!button) return;

    button.disabled = true;
    button.textContent = "Đang nộp bài...";

    let newRecordingUrl = "";
    let submissionSaved = false;

    try {
      const submission = {};

      // READING / LISTENING
      if (skill === "reading" || skill === "listening") {
        submission.answersText =
          $("[data-sv4-answers]").value.trim();

        if (!submission.answersText) {
          throw new Error("Vui lòng nhập đáp án trước khi nộp.");
        }
      }

      // WRITING
      else if (skill === "writing") {
        submission.writingText =
          $("[data-sv4-writing]").value.trim();

        if (!submission.writingText) {
          throw new Error("Vui lòng nhập bài viết trước khi nộp.");
        }
      }

      // SPEAKING
      else if (skill === "speaking") {
        let recording = existing?.speakingRecording || null;

        if (recordingBlob) {
          const ext = recordingBlob.type.includes("mp4")
            ? "m4a"
            : "webm";

          const file = new File(
            [recordingBlob],
            `speaking-${selected.assignmentId}-${student.uid}.${ext}`,
            {
              type: recordingBlob.type || "audio/webm"
            }
          );

          const uploaded = await uploadMedia(file, {
            role: "Student",
            category: "clipproject"
          });

          recording = {
            url: uploaded.secureUrl || uploaded.url,
            fileName: uploaded.fileName || file.name,
            mimeType: uploaded.mimeType || file.type,
            size: uploaded.size || file.size,
            uploadedAt: uploaded.uploadedAt || Date.now()
          };
         newRecordingUrl = recording.url;
        }

        if (!recording?.url) {
          throw new Error(
            "Bạn cần ghi âm và nghe lại trước khi nộp bài Speaking."
          );
        }

        submission.speakingRecording = recording;
      } else {
        throw new Error("Loại kỹ năng không hợp lệ.");
      }

      const result = await workerPost("student-fourskill-submit", {
        teacherUid: selected.teacherUid,
        assignmentId: selected.assignmentId,
        submission
      });

    submissionSaved = true;

// Chỉ xóa bản ghi cũ sau khi bản ghi mới đã được lưu thành công.
if (
  skill === "speaking" &&
  newRecordingUrl &&
  existing?.speakingRecording?.url &&
  existing.speakingRecording.url !== newRecordingUrl
) {
  try {
    await deleteMedia(
      existing.speakingRecording.url,
      "video"
    );
  } catch (error) {
    console.warn("Chưa xóa được bản ghi Speaking cũ:", error);
  }
}
      selected.submission = result.submission;

      const index = assignments.findIndex(item =>
        item.teacherUid === selected.teacherUid &&
        item.assignmentId === selected.assignmentId
      );

      if (index >= 0) {
        assignments[index].submission = result.submission;
      }

      recordingBlob = null;

      message(result.message || "Nộp bài thành công.");

      // Dựng lại dòng inline và tải lại nội dung bài đang mở.
      await openAssignment(selected.teacherUid, selected.assignmentId);

    } catch (error) {
      console.error("Lỗi nộp bài luyện 4 kỹ năng:", error);

     message(
        error.message || "Không thể nộp bài. Vui lòng thử lại.",
        true
      );

      button.disabled = false;
      button.textContent = existing
        ? "Cập nhật bài nộp"
        : "Nộp bài";
    }
  }

  // SỰ KIỆN GIAO DIỆN
  root.addEventListener("click", async event => {
    const target = event.target;

    const open = target.closest("[data-sv4-open]");

    if (open) {
      await openAssignment(
        open.dataset.sv4Teacher,
        open.dataset.sv4Open
      );
      return;
    }

    if (target.closest("[data-sv4-close]")) {
      stopMediaPreview();
      selected = null;
      releaseRecording();

      if (recordingUrl) {
        URL.revokeObjectURL(recordingUrl);
        recordingUrl = "";
      }
      recordingBlob = null;

      renderList();
      return;
    }

    if (target.closest("[data-sv4-refresh]")) {
      try {
        await loadAssignments();
        message("Đã làm mới danh sách bài tập.");
      } catch (error) {
        console.error(error);
        message(
          error.message || "Không thể làm mới danh sách bài tập.",
          true
        );
      }
      return;
    }

    if (target.closest("[data-sv4-record]")) {
      if (recordingState === "recording") {
        stopRecording();
      } else {
        await startRecording();
      }
      return;
    }

    if (target.closest("[data-sv4-submit]")) {
      await submitAssignment();
    }
  }, { signal });

  $("[data-sv4-filter-skill]").addEventListener(
    "change", renderList, { signal }
  );

  $("[data-sv4-filter-subject]").addEventListener(
    "change", renderList, { signal }
  );

  // KHỞI TẠO
  try {
    const allowed = await requireRole("student", "loginsv.html");

    if (allowed === false || destroyed) {
      return () => {};
    }

    const user = auth.currentUser;

    if (!user) {
      throw new Error(
        "Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại."
      );
    }

    const profile = await read(`student/${user.uid}/profile`);

    if (!profile?.classId) {
      throw new Error(
        "Hồ sơ sinh viên chưa được gán lớp. Vui lòng liên hệ giáo viên hoặc quản trị viên."
      );
    }

    student = {
      uid: user.uid,
      ...profile
    };

    await loadAssignments();

  } catch (error) {
    console.error(
      "Khởi tạo bài luyện 4 kỹ năng sinh viên:",
      error
    );

    $("[data-sv4-list]").innerHTML = `
      <div class="sv4-empty sv4-error">
        ${esc(error.message || "Không thể tải bài luyện tập.")}
      </div>
    `;
  }

  return () => {
    destroyed = true;
    controller.abort();

    selected = null;
    releaseRecording();
    stopMediaPreview();

    if (recordingUrl) {
      URL.revokeObjectURL(recordingUrl);
    }
  };
}
