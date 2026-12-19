import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { resolveMediaUrl } from "../../../scripts/mediaService.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const SKILL_LABELS = { reading: "Reading", writing: "Writing", listening: "Listening", speaking: "Speaking" };

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

const safeHTML = html => {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,style,object,embed,form,iframe,meta,link").forEach(node => node.remove());
  doc.body.querySelectorAll("*").forEach(el => {
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "src") && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    });
  });
  return doc.body.innerHTML;
};

const fmtDate = value => {
  if (!value) return "—";
  const date = typeof value === "number" ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short"
  }).format(date);
};

export async function initCham4Skill(root) {
  if (!root) return () => {};
  let destroyed = false;
  let rows = [];
  let selected = null;
  let busy = false;
  const cleanups = [];
  const $ = selector => root.querySelector(selector);
  const listen = (el, event, fn) => {
    if (!el) return;
    el.addEventListener(event, fn);
    cleanups.push(() => el.removeEventListener(event, fn));
  };
  const message = (text, error = false) => {
    const el = $("[data-c4s-message]");
    if (!el) return;
    el.textContent = text || "";
    el.className = `c4s-message ${error ? "is-error" : "is-success"}`;
  };

  const currentUser = auth.currentUser || await new Promise(resolve => {
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js").then(({ onAuthStateChanged }) => {
      const off = onAuthStateChanged(auth, user => { off(); resolve(user); }, () => resolve(null));
    }).catch(() => resolve(null));
  });

  if (!currentUser || destroyed) {
    if (!destroyed) await requireRole("teacher", "logingv.html");
    return () => {};
  }

  const allowed = await requireRole("teacher", "logingv.html");
  if (allowed === false || destroyed) return () => {};
  const teacherUid = currentUser.uid;

  async function workerPost(endpoint, payload = {}) {
    const user = auth.currentUser;
    if (!user || user.uid !== teacherUid) throw new Error("Phiên đăng nhập giáo viên không hợp lệ.");
    const token = await user.getIdToken();
    const response = await fetch(`${WORKER_API}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("Worker trả về dữ liệu không hợp lệ."); }
    if (!response.ok || !result?.success) {
      throw new Error(result?.message || `Yêu cầu thất bại (${response.status}).`);
    }
    return result;
  }

  async function readCatalog(path) {
    const snap = await get(ref(db, path));
    return snap.exists() ? snap.val() : {};
  }

  // Lấy họ tên giáo viên từ hồ sơ RTDB
const teacherProfile = await readCatalog(`teacher/${teacherUid}/profile`);
const teacherName = teacherProfile?.fullName ||
    currentUser.displayName ||
    currentUser.email ||
    "Giáo viên phụ trách";

  let classes = {}, subjects = {};
  function fillCatalogSelect(select, data, allLabel) {
    if (!select) return;
    const current = select.value;
    select.innerHTML = `<option value="">${allLabel}</option>`;
    Object.entries(data || {}).forEach(([id, item]) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = item?.name || item?.ten || id;
      select.appendChild(option);
    });
    if ([...select.options].some(option => option.value === current)) select.value = current;
  }

  const className = id => classes[id]?.name || classes[id]?.ten || id || "—";
  const subjectName = id => subjects[id]?.name || subjects[id]?.ten || id || "—";
  const isGraded = row => row.submission?.gradingStatus === "graded" ||
    Boolean(row.submission?.gradedAt || row.submission?.grading?.gradedAt);

  function getFilteredRows() {
    const classId = $("[data-c4s-class]").value;
    const subjectId = $("[data-c4s-subject]").value;
    const skill = $("[data-c4s-skill]").value;
    const status = $("[data-c4s-status]").value;
    const q = $("[data-c4s-search]").value.trim().toLocaleLowerCase("vi");
    return rows.filter(row => {
      if (classId && row.assignment?.info?.classId !== classId) return false;
      if (subjectId && row.assignment?.info?.subjectId !== subjectId) return false;
      if (skill && row.assignment?.info?.skill !== skill) return false;
      if (status === "graded" && !isGraded(row)) return false;
      if (status === "pending" && isGraded(row)) return false;
      if (q && !`${row.submission?.studentName || ""} ${row.assignment?.info?.title || ""}`.toLocaleLowerCase("vi").includes(q)) return false;
      return true;
    });
  }

  function render() {
    const filtered = getFilteredRows();
    const pending = rows.filter(row => !isGraded(row)).length;
    const graded = rows.length - pending;
    const late = rows.filter(row => row.submission?.submissionStatus === "Quá hạn").length;
    $("[data-c4s-total]").textContent = rows.length;
    $("[data-c4s-pending]").textContent = pending;
    $("[data-c4s-graded]").textContent = graded;
    $("[data-c4s-late]").textContent = late;

    const tbody = $("[data-c4s-rows]");
    const mobile = $("[data-c4s-mobile-list]");
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="11" class="c4s-empty">Chưa có bài nộp phù hợp với bộ lọc.</td></tr>`;
      mobile.innerHTML = `<div class="c4s-empty">Chưa có bài nộp phù hợp với bộ lọc.</div>`;
      return;
    }

    tbody.innerHTML = filtered.map((row, index) => {
      const info = row.assignment.info || {};
      const sub = row.submission || {};
      const gradedRow = isGraded(row);
      const score = sub.grading?.score ?? sub.score;
      const maxScore = row.privateData?.maxScore ?? 10;
      const lateText = sub.submissionStatus || "Đã nộp";
      return `<tr>
        <td>${index + 1}</td>
        <td>${esc(className(info.classId))}</td>
        <td>${esc(subjectName(info.subjectId))}</td>
        <td class="c4s-title-cell">${esc(info.title || "—")}</td>
        <td><span class="c4s-skill">${esc(SKILL_LABELS[info.skill] || info.skill || "—")}</span></td>
        <td>${esc(sub.studentName || sub.studentUid || "—")}</td>
        <td>${esc(fmtDate(info.dueAtMs || info.dueAt))}</td>
        <td><span class="c4s-pill ${lateText === "Quá hạn" ? "is-late" : "is-ontime"}">${esc(lateText)}</span></td>
        <td><span class="c4s-pill ${gradedRow ? "is-graded" : "is-pending"}">${gradedRow ? "Đã chấm" : "Chưa chấm"}</span></td>
        <td><button type="button" class="c4s-action" data-c4s-open="${esc(row.key)}">${gradedRow ? "Xem / sửa" : "Chấm bài"}</button></td>
        <td class="c4s-score-cell">${score === undefined || score === null || score === "" ? "—" : `${esc(score)} / ${esc(maxScore)}`}</td>
      </tr>`;
    }).join("");

    mobile.innerHTML = filtered.map(row => {
      const info = row.assignment.info || {};
      const sub = row.submission || {};
      const gradedRow = isGraded(row);
      const score = sub.grading?.score ?? sub.score;
      const maxScore = row.privateData?.maxScore ?? 10;
      return `<article class="c4s-mobile-card">
        <div class="c4s-mobile-top"><strong>${esc(sub.studentName || "Sinh viên")}</strong><span class="c4s-pill ${gradedRow ? "is-graded" : "is-pending"}">${gradedRow ? "Đã chấm" : "Chưa chấm"}</span></div>
        <div>${esc(info.title || "—")} · ${esc(SKILL_LABELS[info.skill] || info.skill || "")}</div>
        <small>${esc(className(info.classId))} · ${esc(subjectName(info.subjectId))} · ${esc(sub.submissionStatus || "Đã nộp")}</small>
        <div class="c4s-mobile-bottom"><b>${score === undefined || score === null ? "Chưa có điểm" : `${esc(score)} / ${esc(maxScore)}`}</b><button type="button" class="c4s-action" data-c4s-open="${esc(row.key)}">${gradedRow ? "Xem / sửa" : "Chấm bài"}</button></div>
      </article>`;
    }).join("");
  }

  async function loadRows() {
    message("Đang tải danh sách bài nộp...");
    $("[data-c4s-rows]").innerHTML = `<tr><td colspan="11" class="c4s-empty">Đang tải...</td></tr>`;
    try {
      const result = await workerPost("teacher-fourskill-submissions");
      rows = Array.isArray(result.items) ? result.items : [];
      render();
      message(rows.length ? `Đã tải ${rows.length} bài nộp.` : "Hiện chưa có sinh viên nộp bài.");
    } catch (error) {
      console.error("Lỗi tải bài nộp FourSkill:", error);
      message(error.message || "Không tải được danh sách bài nộp.", true);
      $("[data-c4s-rows]").innerHTML = `<tr><td colspan="11" class="c4s-empty">Không tải được dữ liệu.</td></tr>`;
    }
  }


function getDriveFileId(value) {
    const raw = typeof value === "string"
        ? value
        : (
            value?.secureUrl ||
            value?.url ||
            value?.src ||
            value?.href ||
            value?.publicId ||
            ""
        );

    if (!raw) return "";

    // Tham chiếu Google Drive: gdrive://Role/category/fileId
    if (raw.startsWith("gdrive://")) {
        const parts = raw.split("/");
        return decodeURIComponent(parts[parts.length - 1] || "");
    }

    // URL Google Drive thông thường
    const match = raw.match(/\/file\/d\/([^/?#]+)/) ||
                  raw.match(/[?&]id=([^&#]+)/);

    return match ? decodeURIComponent(match[1]) : "";
}




async function addMediaPlayer(container, type, rawUrl, label) {
    const item = document.createElement("div");
    item.className = "c4s-media-item";

    const title = document.createElement("div");
    title.className = "c4s-media-title";
    title.textContent = label;
    item.appendChild(title);

    try {
        const mediaSource = typeof rawUrl === "string"
            ? rawUrl
            : (
                rawUrl?.secureUrl ||
                rawUrl?.url ||
                rawUrl?.src ||
                rawUrl?.href ||
                rawUrl?.publicId ||
                ""
            );

        if (!mediaSource) {
            throw new Error("Không tìm thấy đường dẫn media.");
        }

        // Google Drive URL dạng /file/d/ID/view
        const driveMatch = mediaSource.match(
            /drive\.google\.com\/file\/d\/([^/?#]+)/
        );

        if (driveMatch) {
            const fileId = driveMatch[1];

            const iframe = document.createElement("iframe");
            iframe.src = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
            iframe.title = label;
            iframe.allow = "autoplay; encrypted-media; picture-in-picture";
            iframe.allowFullscreen = true;
            iframe.loading = "lazy";
            iframe.style.width = "100%";
            iframe.style.height = type === "mp4" ? "280px" : "90px";
            iframe.style.border = "0";

            item.appendChild(iframe);
            container.appendChild(item);
            return;
        }

        // Các nguồn gdrive:// hoặc URL trực tiếp
        const playableUrl = await resolveMediaUrl(mediaSource);

        if (!playableUrl) {
            throw new Error("Không lấy được đường dẫn phát media.");
        }

        const isVideo = String(type).toLowerCase() === "mp4";
        const player = document.createElement(isVideo ? "video" : "audio");

        player.controls = true;
        player.preload = "metadata";
        player.src = playableUrl;
        player.style.width = "100%";

        if (isVideo) {
            player.playsInline = true;
        }

        item.appendChild(player);

    } catch (error) {
        console.error("Lỗi tải media bài 4 kỹ năng:", error, rawUrl);

        const message = document.createElement("div");
        message.className = "c4s-media-error";
        message.textContent = "Không thể tải media: " + error.message;
        item.appendChild(message);
    }

    container.appendChild(item);
}





  async function openSubmission(key) {
    const row = rows.find(item => item.key === key);
    if (!row) return;
    selected = row;
    const info = row.assignment.info || {};
    const sub = row.submission || {};
    const grading = sub.grading || {};
    const maxScore = Number(row.privateData?.maxScore || 10);
    const dueMs = Number(info.dueAtMs || 0);
    const late = sub.submissionStatus === "Quá hạn" || (dueMs && Number(sub.submittedAt) > dueMs);


    const infoItems = [
      ["Môn học", subjectName(info.subjectId)],
      ["Giáo viên", teacherName],
      ["Tên bài tập", info.title || "—"],
      ["Kỹ năng", SKILL_LABELS[info.skill] || info.skill || "—"],
      ["Sinh viên", sub.studentName || "—"],
      ["Lớp", className(info.classId)],
      ["Ngày giao bài", fmtDate(info.startAtMs || info.startAt)],
      ["Hạn nộp", fmtDate(info.dueAtMs || info.dueAt)],
      ["Ngày nộp bài", fmtDate(sub.submittedAt)],
      ["Trạng thái", late ? "Quá hạn" : "Đúng hạn"],
      ["Số lần cập nhật", `${Number(sub.updateCount || 0)} / 3`]
    ];
    $("[data-c4s-info]").innerHTML = infoItems.map(([label, value]) =>
      `<div class="c4s-info-item"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`
    ).join("");

    $("[data-c4s-prompt]").innerHTML = safeHTML(row.assignment.content?.html || "<p>Không có nội dung yêu cầu.</p>");

    const materials = $("[data-c4s-materials]");
    materials.innerHTML = "";
    const materialData = row.assignment.materials || {};
    for (const type of ["mp3", "mp4"]) {
      const list = Array.isArray(materialData[type]) ? materialData[type] : [];
      for (let i = 0; i < list.length; i++) {
        await addMediaPlayer(materials, type, list[i], `${type.toUpperCase()} ${i + 1}`);
      }
    }
    (Array.isArray(materialData.youtube) ? materialData.youtube : []).forEach((url, i) => {
      const wrap = document.createElement("div");
      wrap.className = "c4s-media-item";
      const link = document.createElement("a");
      link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
      link.textContent = `Mở YouTube ${i + 1} ↗`;
      wrap.appendChild(link); materials.appendChild(wrap);
    });
    if (!materials.children.length) materials.innerHTML = `<div class="c4s-muted">Bài tập không có tài liệu đính kèm.</div>`;

    const answer = $("[data-c4s-answer]");
    const skill = info.skill;
    if (skill === "reading" || skill === "listening") {
      answer.textContent = sub.answersText || "Sinh viên chưa có nội dung trả lời.";
    } else if (skill === "writing") {
      answer.textContent = sub.writingText || "Sinh viên chưa có bài viết.";
    } else {
      answer.textContent = "Bài làm Speaking được lưu dưới dạng bản ghi âm bên dưới.";
    }

    const recordingWrap = $("[data-c4s-recording-wrap]");
    const recording = $("[data-c4s-recording]");
    recording.innerHTML = "";
    if (skill === "speaking" && sub.speakingRecording?.url) {
      recordingWrap.hidden = false;
      await addMediaPlayer(recording,"webm",sub.speakingRecording,sub.speakingRecording.fileName || "Bản ghi Speaking");
    } else {
      recordingWrap.hidden = true;
    }


const rubric = $("[data-c4s-rubric]");
const privateData = row.privateData || {};

if (skill === "reading" || skill === "listening") {
    const answers = privateData.answerKey || {};
    const entries = Object.entries(answers);

    rubric.innerHTML = `<h5>Đáp án tham khảo (chỉ giáo viên)</h5>` +
      (entries.length
        ? `<ol>${entries.map(([q, a]) => `<li><b>Câu ${esc(q)}:</b> ${esc(a)}</li>`).join("")}</ol>`
        : `<p>Chưa thiết lập đáp án tham khảo.</p>`) +
      (privateData.gradingCriteria
        ? `<h5>Hướng dẫn chấm</h5><div>${esc(privateData.gradingCriteria).replace(/\n/g, "<br>")}</div>`
        : "");
} else {
    rubric.innerHTML = `<h5>Tiêu chí chấm (chỉ giáo viên)</h5>` +
      (privateData.gradingCriteria
        ? `<div>${esc(privateData.gradingCriteria).replace(/\n/g, "<br>")}</div>`
        : `<p>Chưa thiết lập tiêu chí chấm.</p>`);
}


    $("[data-c4s-max-score]").textContent = maxScore;
    const scoreInput = $("[data-c4s-score]");
    scoreInput.max = String(maxScore);
    scoreInput.value = grading.score ?? sub.score ?? "";
    $("[data-c4s-feedback]").value = grading.feedback ?? sub.feedback ?? "";
    const gradedAt = grading.gradedAt || sub.gradedAt;
    $("[data-c4s-grade-meta]").textContent = gradedAt
      ? `Đã chấm lúc ${fmtDate(gradedAt)} · ${grading.gradedByName || sub.gradedByName || "Giáo viên"}`
      : "Bài chưa được chấm.";
    $("[data-c4s-save-message]").textContent = "";
    $("[data-c4s-save]").disabled = false;
    $("[data-c4s-modal]").hidden = false;
    root.classList.add("c4s-modal-open");
  }

  async function saveGrade() {
    if (!selected || busy) return;
    const scoreRaw = $("[data-c4s-score]").value;
    const score = Number(scoreRaw);
    const maxScore = Number(selected.privateData?.maxScore || 10);
    const feedback = $("[data-c4s-feedback]").value;
    const msg = $("[data-c4s-save-message]");
    if (scoreRaw === "" || !Number.isFinite(score) || score < 0 || score > maxScore) {
      msg.textContent = `Điểm phải từ 0 đến ${maxScore}.`;
      return;
    }
    busy = true;
    const saveButton = $("[data-c4s-save]");
    saveButton.disabled = true;
    saveButton.textContent = "Đang lưu...";
    msg.textContent = "";
    try {
      const result = await workerPost("teacher-fourskill-grade", {
        assignmentId: selected.assignmentId,
        studentUid: selected.studentUid,
        score,
        feedback
      });
      selected.submission = result.submission;
      const idx = rows.findIndex(row => row.key === selected.key);
      if (idx >= 0) rows[idx].submission = result.submission;
      msg.textContent = "Đã lưu kết quả chấm bài.";
      $("[data-c4s-grade-meta]").textContent = `Đã chấm lúc ${fmtDate(result.submission.gradedAt)} · ${teacherName}`;
      render();
    } catch (error) {
      msg.textContent = error.message || "Không lưu được kết quả chấm.";
    } finally {
      busy = false;
      saveButton.disabled = false;
      saveButton.textContent = "💾 Lưu chấm bài";
    }
  }

  listen($("[data-c4s-refresh]"), "click", loadRows);
  ["[data-c4s-class]", "[data-c4s-subject]", "[data-c4s-skill]", "[data-c4s-status]"].forEach(selector => {
    listen($(selector), "change", render);
  });
  listen($("[data-c4s-search]"), "input", render);
  listen($("[data-c4s-rows]"), "click", event => {
    const button = event.target.closest("[data-c4s-open]");
    if (button) openSubmission(button.dataset.c4sOpen);
  });
  listen($("[data-c4s-mobile-list]"), "click", event => {
    const button = event.target.closest("[data-c4s-open]");
    if (button) openSubmission(button.dataset.c4sOpen);
  });
  root.querySelectorAll("[data-c4s-close]").forEach(button => listen(button, "click", () => {
    $("[data-c4s-modal]").hidden = true;
    root.classList.remove("c4s-modal-open");
  }));
  listen($("[data-c4s-save]"), "click", saveGrade);

  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/pages/teacher/css/cham4skill.css";
  css.dataset.c4sStyles = "true";
  document.head.appendChild(css);
  cleanups.push(() => css.remove());

  try {
    [classes, subjects] = await Promise.all([
      readCatalog("catalog/lop"),
      readCatalog("catalog/monhoc")
    ]);
    fillCatalogSelect($("[data-c4s-class]"), classes, "Tất cả lớp");
    fillCatalogSelect($("[data-c4s-subject]"), subjects, "Tất cả môn");
    await loadRows();
  } catch (error) {
    console.error("Khởi tạo tab chấm bài 4 kỹ năng:", error);
    message(error.message || "Không khởi tạo được tab chấm bài.", true);
  }

  return () => {
    destroyed = true;
    cleanups.forEach(fn => fn());
    root.classList.remove("c4s-modal-open");
  };
}
