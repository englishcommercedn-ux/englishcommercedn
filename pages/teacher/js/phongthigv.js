
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import "../../../scripts/mediaService.js";
import { getGoogleDriveFileBlob} from "../../../scripts/googleDriveService.js";

const ORAL_WORKER = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

function waitForAuth() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth, user => {
      unsubscribe();
      if (!user) reject(new Error("Vui lòng đăng nhập tài khoản giáo viên."));
      else resolve(user);
    }, error => {
      unsubscribe();
      reject(error);
    });
  });
}

async function verifyTeacher(user) {
  const snapshot = await get(ref(db, `users/teacher/${user.uid}`));
  const account = snapshot.val() || {};
  if (!snapshot.exists() || account.role !== "teacher" || account.status !== "active") {
    throw new Error("Tài khoản giáo viên không hợp lệ hoặc chưa được kích hoạt.");
  }
}

async function oralApi(path, user, options = {}) {
  const token = await user.getIdToken();
  const response = await fetch(`${ORAL_WORKER}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new Error(data?.error || data?.message || `Worker trả về lỗi ${response.status}.`);
  return data;
}

async function loadOralExams(user) {
  const [indexSnapshot, publicSnapshot] = await Promise.all([
    get(ref(db, `examOpenIndex/${user.uid}`)),
    get(ref(db, `examPublic/${user.uid}`))
  ]);
  if (!indexSnapshot.exists() || !publicSnapshot.exists()) return [];
  const openIndex = indexSnapshot.val() || {};
  const publicExams = publicSnapshot.val() || {};
  return Object.entries(openIndex)
    .filter(([examId, indexExam]) => indexExam?.examForm === "oral" &&
      publicExams[examId]?.examForm === "oral")
    .map(([examId, indexExam]) => ({
      id: examId,
      ...publicExams[examId],
      examId,
      examForm: indexExam.examForm
    }));
}

const valueOf = (exam, key) => String(exam?.[key] ?? "").trim();
const nameOf = (exam, key) => valueOf(exam, `${key}_name`) || valueOf(exam, key);
const uniqueOptions = (items, idKey, labelKey) => {
  const map = new Map();
  items.forEach(item => {
    const id = valueOf(item, idKey);
    if (id && !map.has(id)) map.set(id, nameOf(item, labelKey) || id);
  });
  return [...map.entries()].map(([value, label]) => ({ value, label }));
};

function setSelectOptions(select, items, placeholder) {
  select.replaceChildren();
  const first = document.createElement("option");
  first.value = "";
  first.textContent = placeholder;
  select.append(first);
  items.forEach(item => {
    const option = document.createElement("option");
    option.value = item.value;
    option.textContent = item.label;
    select.append(option);
  });
  select.disabled = items.length === 0;
}


function appendSafeHtml(container, html) {
  let source = String(html || "");

  // Một số nội dung được lưu dưới dạng HTML đã escape.
  if (/&lt;\s*(iframe|img)\b/i.test(source)) {
    const decoder = document.createElement("textarea");
    decoder.innerHTML = source;
    source = decoder.value;
  }

  const template = document.createElement("template");
  template.innerHTML = source;

  const allowedTags = new Set([
    "DIV", "P", "BR", "B", "STRONG", "I", "EM",
    "U", "UL", "OL", "LI", "H1", "H2", "H3",
    "H4", "BLOCKQUOTE", "SPAN", "SUB", "SUP"
  ]);

  const cleanNode = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent);
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return document.createDocumentFragment();
    }
	
	// Cho phép hiển thị ảnh HTTPS trong nội dung đề.
if (node.tagName === "IMG") {
    const fileId = node.getAttribute("data-drive-file-id") || "";
    const role = node.getAttribute("data-drive-role") || "";
    const category = node.getAttribute("data-drive-category") || "";

    // Ảnh Google Drive: giữ lại metadata để tải bằng quyền của giáo viên.
    if (fileId && role === "Teacher" && category === "Imageslession") {
        const img = document.createElement("img");

        img.setAttribute("data-drive-file-id", fileId);
        img.setAttribute("data-drive-role", role);
        img.setAttribute("data-drive-category", category);

        const name = node.getAttribute("data-drive-name");
        if (name) img.setAttribute("data-drive-name", name);

        img.alt = node.getAttribute("alt") || "Ảnh trong đề thi";
        img.loading = "lazy";
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        img.style.display = "block";

        return img;
    }

    // Ảnh HTTPS hoặc ảnh nhúng base64 cũ.
    const src = node.getAttribute("src") || "";

    try {
        const url = new URL(src, document.baseURI);

        const validImageUrl =
            url.protocol === "https:" ||
            /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(src);

        if (!validImageUrl) {
            return document.createDocumentFragment();
        }

        const img = document.createElement("img");
        img.src = url.protocol === "https:" ? url.href : src;
        img.alt = node.getAttribute("alt") || "Ảnh trong đề thi";
        img.loading = "lazy";
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        img.style.display = "block";

        return img;
    } catch {
        return document.createDocumentFragment();
    }
}

    // Chỉ cho phép iframe nhúng từ Google Drive.
    if (node.tagName === "IFRAME") {
      const src = node.getAttribute("src") || "";

      try {
        const url = new URL(src);

        const validDriveFrame =
          url.hostname === "drive.google.com" &&
          /^\/file\/d\/[A-Za-z0-9_-]+\/preview\/?$/.test(url.pathname);

        if (!validDriveFrame) {
          return document.createDocumentFragment();
        }

        const frame = document.createElement("iframe");
        frame.src = url.href;
        frame.title = "Nội dung đề thi";
        frame.width = "100%";
        frame.height = "600";
        frame.loading = "lazy";
        frame.setAttribute("frameborder", "0");
        frame.setAttribute("allowfullscreen", "");

        return frame;
      } catch {
        return document.createDocumentFragment();
      }
    }

    const fragment = document.createDocumentFragment();

    if (!allowedTags.has(node.tagName)) {
      node.childNodes.forEach(child => {
        fragment.append(cleanNode(child));
      });
      return fragment;
    }

    const element = document.createElement(
      node.tagName.toLowerCase()
    );

    node.childNodes.forEach(child => {
      element.append(cleanNode(child));
    });

    fragment.append(element);
    return fragment;
  };

  template.content.childNodes.forEach(node => {
    container.append(cleanNode(node));
  });
}

const teacherOralImageUrls = new Map();

async function resolveTeacherOralImages(container) {
    if (!container) return;

    const images = container.querySelectorAll(
        'img[data-drive-file-id][data-drive-role="Teacher"][data-drive-category="Imageslession"]'
    );

    for (const img of images) {
        const fileId = img.dataset.driveFileId;
        if (!fileId) continue;

        try {
            let objectUrl = teacherOralImageUrls.get(fileId);

            if (!objectUrl) {
                const blob = await getGoogleDriveFileBlob({
                    role: "Teacher",
                    category: "Imageslession",
                    fileId
                });

                objectUrl = URL.createObjectURL(blob);
                teacherOralImageUrls.set(fileId, objectUrl);
            }

            img.src = objectUrl;
        } catch (error) {
            console.error("Không tải được ảnh đề vấn đáp:", fileId, error);
            img.alt = "Không tải được ảnh đề thi";
            img.title = "Không tải được ảnh từ Google Drive";
        }
    }
}

function renderExamContent(container, exam) {
  container.replaceChildren();
const content = String(
  exam?.oralContent ||
  exam?.noidung ||
  exam?.content ||
  ""
).trim();
  const questions = Array.isArray(exam?.oralQuestions) ? exam.oralQuestions : [];
  if (content) {
    const heading = document.createElement("h4");
    heading.textContent = "Nội dung chung";
    const body = document.createElement("div");
    body.className = "oral-question-content";
    appendSafeHtml(body, content);
    container.append(heading, body);
  }
  if (questions.length) {
    const heading = document.createElement("h4");
    heading.textContent = "Danh sách câu hỏi";
    container.append(heading);
    questions.forEach((question, index) => {
      const item = document.createElement("div");
      item.className = "oral-question-item";
      const title = document.createElement("strong");
      title.textContent = `Câu ${index + 1}`;
      const body = document.createElement("div");
      body.className = "oral-question-content";
      appendSafeHtml(body, question?.content || "");
      item.append(title, body);
      container.append(item);
    });
  }
   if (!content && !questions.length) {
    const message = document.createElement("p");
    message.textContent = "Đề thi chưa có nội dung vấn đáp.";
    container.append(message);
  }

  resolveTeacherOralImages(container);
}

function examTitle(exam) {
  const code = valueOf(exam, "maDe") || exam.id;
  return `Đề ${code}`;
}

let roomPollTimer = null;
let signalPollTimer = null;
let activePeer = null;
let activeMedia = null;
let activeRoomId = null;
let activeRecordingUrl = null;
let activeSignalSessionId = null;


const receivedCandidateIds = new Set();
const pendingRemoteCandidates = [];

async function stopTeacherConnection(page) {
  if (signalPollTimer) clearInterval(signalPollTimer);
  signalPollTimer = null;
  if (activePeer) activePeer.close();
  activePeer = null;
  if (activeMedia) activeMedia.getTracks().forEach(track => track.stop());
  activeMedia = null;
  const teacherVideo = page.querySelector("#teacher-oral-teacher-video");
  const studentVideo = page.querySelector("#teacher-oral-student-video");
  if (teacherVideo) teacherVideo.srcObject = null;
  if (studentVideo) studentVideo.srcObject = null;
  activeRoomId = null;
  activeSignalSessionId = null;
}

async function startTeacherConnection(room, user, page) {
  if (activeRoomId === room.roomId && activePeer) return;

  await stopTeacherConnection(page);

  activeRoomId = room.roomId;
  receivedCandidateIds.clear();
  pendingRemoteCandidates.length = 0;

  const teacherVideo = page.querySelector("#teacher-oral-teacher-video");
  const studentVideo = page.querySelector("#teacher-oral-student-video");
  const teacherStatus = page.querySelector("#teacher-oral-teacher-media-status");
  const studentStatus = page.querySelector("#teacher-oral-student-media-status");

  activeMedia = new MediaStream();

  // Xin quyền từng thiết bị độc lập.
  let audioReady = false;
  let videoReady = false;

  if (navigator.mediaDevices?.getUserMedia) {
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false
      });

      audioStream.getAudioTracks().forEach(track => {
        activeMedia.addTrack(track);
      });

      audioReady = activeMedia.getAudioTracks().length > 0;
    } catch (error) {
      console.warn("[oral teacher microphone]", error);
    }

    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: true
      });

      videoStream.getVideoTracks().forEach(track => {
        activeMedia.addTrack(track);
      });

      videoReady = activeMedia.getVideoTracks().length > 0;
    } catch (error) {
      console.warn("[oral teacher camera]", error);
    }
  }

  if (teacherVideo) {
    teacherVideo.srcObject = activeMedia;
    teacherVideo.muted = true;
  }

  if (teacherStatus) {
    if (audioReady && videoReady) {
      teacherStatus.textContent = "Camera và micro đã sẵn sàng";
    } else if (audioReady) {
      teacherStatus.textContent = "Có micro, không có camera";
    } else if (videoReady) {
      teacherStatus.textContent = "Có camera, không có micro";
    } else {
      teacherStatus.textContent = "Đang thử kết nối không có camera/micro";
    }
  }

  if (studentStatus) {
    studentStatus.textContent = "Đang chờ hình ảnh và âm thanh sinh viên";
  }

  // Tạo phiên signaling trên Worker trước khi gửi offer.
  const sessionId = crypto.randomUUID();

  const session = await oralApi(
    "/teacher-oral-room-signal",
    user,
    {
      method: "POST",
      body: JSON.stringify({
        teacherUid: user.uid,
        roomId: room.roomId,
        action: "start",
        sessionId
      })
    }
  );

  activeSignalSessionId = session.sessionId;

  // Tạo WebRTC.
  activePeer = new RTCPeerConnection({
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" }
    ]
  });

  // Có thiết bị thì gửi track; thiếu thiết bị thì vẫn tạo
  // transceiver để duy trì cấu trúc kết nối hai chiều.
  ["audio", "video"].forEach(kind => {
    const track = activeMedia.getTracks().find(
      item => item.kind === kind
    );

    if (track) {
      activePeer.addTrack(track, activeMedia);
    } else {
      activePeer.addTransceiver(kind, {
      direction: "sendrecv"
      });
    }
  });

  const remoteStudentMedia = new MediaStream();

activePeer.ontrack = event => {
    if (
        event.track &&
        !remoteStudentMedia.getTracks().some(
            track => track.id === event.track.id
        )
    ) {
        remoteStudentMedia.addTrack(event.track);
    }

    studentVideo.srcObject = remoteStudentMedia;

    if (event.track.kind === "video") {
        studentStatus.textContent =
            "Đã nhận luồng video, đang chờ hình ảnh";

        event.track.onunmute = () => {
            studentStatus.textContent =
                "Đang nhận hình ảnh sinh viên";
        };

        event.track.onmute = () => {
            studentStatus.textContent =
                "Luồng hình ảnh sinh viên đang tạm dừng";
        };
    } else if (event.track.kind === "audio") {
        studentStatus.textContent =
            "Đã nhận luồng âm thanh sinh viên";
    }
};

  activePeer.onconnectionstatechange = () => {
    const state = activePeer?.connectionState || "disconnected";

    console.log("[oral teacher connectionState]", state);
    console.log("[oral teacher ICE]", activePeer?.iceConnectionState);
    console.log("[oral teacher ICE gathering]", activePeer?.iceGatheringState);

    if (teacherStatus) {
        teacherStatus.textContent =
            state === "connected" ? "WebRTC đã kết nối" :
            state === "connecting" ? "WebRTC đang kết nối" :
            state === "failed" ? "WebRTC kết nối thất bại" :
            "WebRTC đang chờ";
    }
};

activePeer.oniceconnectionstatechange = () => {
    console.log(
        "[oral teacher ICE state]",
        activePeer?.iceConnectionState
    );
};

activePeer.onicecandidateerror = event => {
    console.error("[oral teacher ICE candidate error]", {
        errorCode: event.errorCode,
        errorText: event.errorText,
        url: event.url,
        address: event.address,
        port: event.port
    });
};

  activePeer.onicecandidate = async event => {
    if (!event.candidate || activeRoomId !== room.roomId) return;

    try {
      await oralApi("/teacher-oral-room-signal", user, {
        method: "POST",
        body: JSON.stringify({
          teacherUid: user.uid,
          roomId: room.roomId,
          action: "write",
          sessionId: activeSignalSessionId,
          channel: "teacherCandidates",
          payload: event.candidate.toJSON()
        })
      });
    } catch (error) {
      console.warn("[oral teacher ICE]", error);
    }
  };

  // Tạo và gửi offer.
  const offer = await activePeer.createOffer();

  await activePeer.setLocalDescription(offer);

  await oralApi("/teacher-oral-room-signal", user, {
    method: "POST",
    body: JSON.stringify({
      teacherUid: user.uid,
      roomId: room.roomId,
      action: "write",
      sessionId: activeSignalSessionId,
      channel: "offer",
      payload: {
        type: activePeer.localDescription.type,
        sdp: activePeer.localDescription.sdp
      }
    })
  });

  // Theo dõi answer và ICE từ sinh viên.
  signalPollTimer = setInterval(async () => {
    if (!activePeer || activeRoomId !== room.roomId) return;

    try {
      const data = await oralApi(
        "/teacher-oral-room-signal",
        user,
        {
          method: "POST",
          body: JSON.stringify({
            teacherUid: user.uid,
            roomId: room.roomId,
            action: "read"
          })
        }
      );

      if (data?.sessionId !== activeSignalSessionId) return;

      const signals = data?.signals || {};

      if (signals.answer && !activePeer.remoteDescription) {
        await activePeer.setRemoteDescription(signals.answer);

        while (pendingRemoteCandidates.length) {
          await activePeer.addIceCandidate(
            pendingRemoteCandidates.shift()
          );
        }
      }

      for (const item of signals.studentCandidates || []) {
        if (
          !item?.candidateId ||
          receivedCandidateIds.has(item.candidateId)
        ) continue;

        const { candidateId, ...candidate } = item;

        if (activePeer.remoteDescription) {
          await activePeer.addIceCandidate(candidate);
        } else {
          pendingRemoteCandidates.push(candidate);
        }

        receivedCandidateIds.add(candidateId);
      }

    } catch (error) {
      console.warn("[oral teacher signaling]", error);
    }
  }, 1200);
}

async function loadRecording(room, user, page) {
  const status = page.querySelector("#teacher-oral-recording-status");
  const video = page.querySelector("#teacher-oral-recording-playback");
  if (!room?.recording?.fileId) {
    status.textContent = "Không tìm thấy bản ghi của phiên thi.";
    return;
  }
  status.textContent = "Đang tải bản ghi an toàn từ Worker...";
  try {
    const token = await user.getIdToken();
    const response = await fetch(`${ORAL_WORKER}/teacher-oral-room-recording?roomId=${encodeURIComponent(room.roomId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) {
      let message = `Không tải được bản ghi (${response.status}).`;
      try { const data = await response.json(); message = data.error || data.message || message; } catch {}
      throw new Error(message);
    }
    const blob = await response.blob();
    if (activeRecordingUrl) URL.revokeObjectURL(activeRecordingUrl);
    activeRecordingUrl = URL.createObjectURL(blob);
    video.src = activeRecordingUrl;
    video.hidden = false;
    status.textContent = "Bản ghi đã sẵn sàng.";
  } catch (error) {
    status.textContent = error.message;
  }
}

export async function initPhongThiGV(root = document) {
  if (!document.querySelector('link[data-oral-teacher-style="true"]')) {
    const styleLink = document.createElement("link");
    styleLink.rel = "stylesheet";
    styleLink.href = new URL("../css/teacher.css", import.meta.url).href;
    styleLink.dataset.oralTeacherStyle = "true";
    document.head.append(styleLink);
  }
  const page = root.querySelector("#teacher-oral-exam");
  if (!page || page.dataset.initialized === "true") return;
  page.dataset.initialized = "true";

  const $ = selector => page.querySelector(selector);
  const periodSelect = $("#teacher-oral-period-select");
  const classSelect = $("#teacher-oral-class-select");
  const subjectSelect = $("#teacher-oral-subject-select");
  const examList = $("#teacher-oral-exam-list");
  const examCount = $("#teacher-oral-exam-count");
  const examCountPill = $("#teacher-oral-exam-count-pill");
  const selectedPanel = $("#teacher-oral-selected-exam");
  const selectedTitle = $("#teacher-oral-selected-exam-title");
  const selectedMeta = $("#teacher-oral-selected-exam-meta");
  const selectedContent = $("#teacher-oral-selected-exam-content");
  const createBtn = $("#teacher-oral-create-room");
  const closeBtn = $("#teacher-oral-close-room");
  const loadMessage = $("#teacher-oral-load-message");
  const roomCode = $("#teacher-oral-room-code");
  const connection = $("#teacher-oral-connection");
  const waitingPanel = $("#teacher-oral-waiting-content");
  const waitingTitle = $("#teacher-oral-waiting-title");
  const waitingDescription = $("#teacher-oral-waiting-description");
  const livePanel = $("#teacher-oral-live");
const gradingPanel = $("#teacher-oral-grading");
const notice = $("#teacher-oral-notice");

// ================================
// ĐỒNG HỒ ĐẾM NGƯỢC VẤN ĐÁP
// ================================
const oralTimerPanel = document.createElement("section");
oralTimerPanel.id = "teacher-oral-countdown";
oralTimerPanel.style.cssText =
  "margin:12px 0;padding:12px;border:1px solid #d7e2ef;border-radius:10px;";

const oralTimerLabel = document.createElement("div");
oralTimerLabel.textContent = "Thời gian còn lại";

const oralTimerValue = document.createElement("strong");
oralTimerValue.style.cssText =
  "display:block;font-size:28px;font-variant-numeric:tabular-nums;";
oralTimerValue.textContent = "--:--";

oralTimerPanel.append(oralTimerLabel, oralTimerValue);
livePanel.prepend(oralTimerPanel);

// ================================
// DANH SÁCH SINH VIÊN TRONG LỚP
// ================================
const oralRosterPanel = document.createElement("section");
oralRosterPanel.id = "teacher-oral-roster";
oralRosterPanel.style.cssText =
  "margin:12px 0;padding:12px;border:1px solid #d7e2ef;border-radius:10px;";

const oralRosterTitle = document.createElement("strong");
oralRosterTitle.textContent = "Danh sách sinh viên trong lớp";

const oralRosterList = document.createElement("div");
oralRosterList.style.marginTop = "8px";

oralRosterPanel.append(oralRosterTitle, oralRosterList);
waitingPanel.append(oralRosterPanel);

// Các bộ đếm và trạng thái cập nhật
let oralCountdownTimer = null;
let oralRosterTimer = null;
let oralRosterRoomId = null;
  
  const nextStudentBtn = document.createElement("button");
  nextStudentBtn.type = "button";
  nextStudentBtn.textContent = "Sinh viên tiếp theo";
  nextStudentBtn.hidden = true;
  nextStudentBtn.style.marginTop = "14px";
  nextStudentBtn.style.padding = "11px 20px";
  nextStudentBtn.style.borderRadius = "8px";
  nextStudentBtn.style.border = "none";
  nextStudentBtn.style.cursor = "pointer";
  nextStudentBtn.style.fontWeight = "600";
  nextStudentBtn.style.background = "#1769aa";
  nextStudentBtn.style.color = "#fff";

  gradingPanel.append(nextStudentBtn);


  let user = null;
  let exams = [];
  let classCatalog = {};
  let selectedExam = null;
  let currentRoom = null;
  let roomBusy = false;
  let noticeTimer = null;

// ================================
// CẬP NHẬT ĐỒNG HỒ VẤN ĐÁP
// ================================
const updateOralCountdown = room => {
  if (!room?.joinedAt || !(Number(room.thoiLuong) > 0)) {
    oralTimerValue.textContent = "Chưa có thời lượng";
    oralTimerValue.style.color = "";
    return;
  }

  const startedAt = Date.parse(room.joinedAt);

  if (!Number.isFinite(startedAt)) {
    oralTimerValue.textContent = "--:--";
    return;
  }

  const durationMs = Number(room.thoiLuong) * 60 * 1000;

  const remaining = Math.max(
    0,
    Math.ceil((startedAt + durationMs - Date.now()) / 1000)
  );

  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;

  oralTimerValue.textContent =
    `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

  oralTimerValue.style.color =
    remaining === 0 ? "#c62828" : "";
};

// ================================
// LẤY DANH SÁCH SINH VIÊN TỪ WORKER
// ================================
const refreshOralRoster = async room => {
  if (!room?.roomId || !user) return;

  try {
    const data = await oralApi(
      `/teacher-oral-room-roster?roomId=${encodeURIComponent(room.roomId)}`,
      user,
      { method: "GET" }
    );

    const students = data.students || [];

    oralRosterList.replaceChildren();

    const counts = {
      taken: 0,
      in_progress: 0,
      not_taken: 0
    };

    students.forEach(student => {
      const statusKey = student.status || "not_taken";
      counts[statusKey] = (counts[statusKey] || 0) + 1;

      const line = document.createElement("div");
      line.style.cssText =
        "display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #eee;";

      const name = document.createElement("span");
      name.textContent =
        student.fullName || "Chưa cập nhật họ tên";

      const status = document.createElement("span");

      if (statusKey === "taken") {
        status.textContent = "Đã thi";
        status.style.color = "#16803c";
      } else if (statusKey === "in_progress") {
        status.textContent = "Đang thi";
        status.style.color = "#d97706";
      } else {
        status.textContent = "Chưa thi";
        status.style.color = "#64748b";
      }

      line.append(name, status);
      oralRosterList.append(line);
    });

    const summary = document.createElement("p");
    summary.style.fontWeight = "600";
    summary.textContent =
      `Tổng ${students.length} · Đã thi ${counts.taken} · Đang thi ${counts.in_progress} · Chưa thi ${counts.not_taken}`;

    oralRosterList.prepend(summary);

  } catch (error) {
    console.warn("[oral roster]", error);
    oralRosterList.textContent =
      "Không thể tải danh sách sinh viên. Vui lòng thử lại.";
  }
};

  const setMessage = (message, type = "") => {
    loadMessage.textContent = message || "";
    loadMessage.classList.toggle("is-error", type === "error");
    loadMessage.classList.toggle("is-success", type === "success");
  };
  const showNotice = message => {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 4200);
  };
  const setRoomState = (status, title, chip, dotClass, description) => {
    $("#teacher-oral-room-status-title").textContent = title;
    $("#teacher-oral-room-status-chip").textContent = chip;
    $("#teacher-oral-room-status-chip").className = `oral-status-chip ${status}`;
    $("#teacher-oral-status-dot").className = `oral-status-indicator ${dotClass}`;
    waitingTitle.textContent = title;
    waitingDescription.textContent = description;
  };
  const filteredExams = () => exams.filter(exam =>
    valueOf(exam, "kythi") === periodSelect.value &&
    valueOf(exam, "lop") === classSelect.value &&
    valueOf(exam, "monhoc") === subjectSelect.value
  );
  const clearSelectedExam = () => {
  selectedExam = null;
  selectedPanel.hidden = true;
  selectedTitle.textContent = "Chưa chọn đề";
  selectedMeta.replaceChildren();
  selectedContent.replaceChildren();
};

const updateCreateButton = () => {
  const hasSelection =
    Boolean(periodSelect.value) &&
    Boolean(classSelect.value) &&
    Boolean(subjectSelect.value);

  const roomUnavailable = ["waiting", "in_progress"]
    .includes(currentRoom?.status);

  createBtn.disabled = !hasSelection || roomBusy || roomUnavailable;
};
  const renderFilteredExams = () => {
    clearSelectedExam();
    updateCreateButton();
    const items = filteredExams();
    examList.replaceChildren();
    examCount.textContent = items.length ? `Có ${items.length} đề vấn đáp đang mở` : "Không có đề vấn đáp phù hợp";
    examCountPill.textContent = `${items.length} đề`;
    if (!periodSelect.value || !classSelect.value || !subjectSelect.value) {
      const empty = document.createElement("div");
      empty.className = "oral-list-placeholder";
      empty.textContent = "Vui lòng chọn kỳ thi, lớp và môn thi.";
      examList.append(empty);
      updateCreateButton();
      return;
    }
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "oral-list-placeholder";
      empty.textContent = "Không tìm thấy đề vấn đáp đang mở theo lựa chọn này.";
      examList.append(empty);
      return;
    }
    
items.forEach((exam, index) => {
  const button = document.createElement("div");
  button.className = "oral-exam-option";

  const mark = document.createElement("span");
  mark.className = "oral-exam-option-mark";
  mark.textContent = String(index + 1).padStart(2, "0");

  const copy = document.createElement("span");
  copy.className = "oral-exam-option-copy";

  const title = document.createElement("strong");
  title.textContent = examTitle(exam);

  const sub = document.createElement("small");
  sub.textContent = `${nameOf(exam, "monhoc")} · ${nameOf(exam, "kythi")} · ${nameOf(exam, "lop")}`;

  const check = document.createElement("span");
  check.className = "oral-exam-option-check";
  check.textContent = "›";

  copy.append(title, sub);
  button.append(mark, copy, check);

  button.addEventListener("click", () => {
    selectedExam = exam;
    renderExamContent(selectedContent, exam);
    selectedPanel.hidden = false;

    if (currentRoom?.status === "in_progress") {
      renderExamContent($("#teacher-oral-question-content"), exam);
      $("#teacher-oral-exam-code").textContent =
        valueOf(exam, "maDe") || exam.id;
    }

    updateCreateButton();
    createBtn.textContent = "＋ Tạo phòng thi";
  });

  examList.append(button);
});

  };

  const refreshSelectors = () => {
    const periods = uniqueOptions(exams, "kythi", "kythi");
    setSelectOptions(periodSelect, periods, "— Chọn kỳ thi —");
    setSelectOptions(classSelect, [], "— Chọn lớp —");
    setSelectOptions(subjectSelect, [], "— Chọn môn thi —");
    renderFilteredExams();
  };

  const updateClassOptions = () => {
    const matches = exams.filter(exam => valueOf(exam, "kythi") === periodSelect.value);
    setSelectOptions(classSelect, uniqueOptions(matches, "lop", "lop"), "— Chọn lớp —");
    setSelectOptions(subjectSelect, [], "— Chọn môn thi —");
    renderFilteredExams();
  };
  const updateSubjectOptions = () => {
    const matches = exams.filter(exam => valueOf(exam, "kythi") === periodSelect.value && valueOf(exam, "lop") === classSelect.value);
    setSelectOptions(subjectSelect, uniqueOptions(matches, "monhoc", "monhoc"), "— Chọn môn thi —");
    renderFilteredExams();
  };

  periodSelect.addEventListener("change", updateClassOptions);
  classSelect.addEventListener("change", updateSubjectOptions);
  subjectSelect.addEventListener("change", renderFilteredExams);

  let renderedRoomExamId = "";
  const renderRoom = async room => {
    const previousStatus = currentRoom?.status;
    currentRoom = room;
    roomCode.textContent = room?.roomId || "Chưa tạo phòng";

    // Đồng hồ đếm ngược
    updateOralCountdown(room);

    if (room?.status === "in_progress") {
      livePanel.append(oralRosterPanel);

      if (!oralCountdownTimer) {
        oralCountdownTimer = setInterval(
          () => updateOralCountdown(currentRoom),
          1000
        );
      }
    } else {
      waitingPanel.append(oralRosterPanel);

      if (oralCountdownTimer) {
        clearInterval(oralCountdownTimer);
        oralCountdownTimer = null;
      }

      if (room?.status === "waiting") {
        oralTimerValue.textContent = "--:--";
        oralTimerValue.style.color = "";
      }
    }

    // Cập nhật danh sách sinh viên
    if (["waiting", "in_progress"].includes(room?.status)) {
      if (
        oralRosterRoomId !== room.roomId ||
        previousStatus !== room.status
      ) {
        oralRosterRoomId = room.roomId;

        refreshOralRoster(room);

        if (oralRosterTimer) {
          clearInterval(oralRosterTimer);
        }

        oralRosterTimer = setInterval(
          () => refreshOralRoster(currentRoom),
          10000
        );
      }
    } else {
      if (oralRosterTimer) {
        clearInterval(oralRosterTimer);
        oralRosterTimer = null;
      }

      oralRosterRoomId = null;
    }

    const status = room?.status || "waiting";
    
if (status === "waiting") {
	closeBtn.hidden = false;
	oralRosterPanel.hidden = false;
      await stopTeacherConnection(page);

      $("#teacher-oral-waiting").hidden = false;
      waitingPanel.hidden = false;
      livePanel.hidden = true;
      gradingPanel.hidden = true;

      nextStudentBtn.hidden = true;

      setRoomState(
        "is-waiting",
        "Đang chờ sinh viên vào phòng",
        "ĐANG CHỜ",
        "is-waiting",
        "Phòng thi đã sẵn sàng tiếp nhận sinh viên tiếp theo."
      );

      connection.textContent = "Đang chờ sinh viên kết nối";
      closeBtn.disabled = false;
      createBtn.disabled = true;

      const video = $("#teacher-oral-recording-playback");
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }

      if (activeRecordingUrl) {
        URL.revokeObjectURL(activeRecordingUrl);
        activeRecordingUrl = null;
      }

      return;
}

    if (status === "in_progress") {
	closeBtn.hidden = true;
	oralRosterPanel.hidden = false;
      setRoomState("is-live", "Sinh viên đang tham gia phòng thi", "ĐANG DIỄN RA", "is-live", "Phiên thi đang hoạt động. Giáo viên có thể theo dõi hình ảnh, âm thanh và nội dung đề thi.");
      connection.textContent = "Sinh viên đã vào phòng";
      closeBtn.disabled = true;
      createBtn.disabled = true;
      $("#teacher-oral-waiting").hidden = true;
      livePanel.hidden = false;
      gradingPanel.hidden = true;
      $("#teacher-oral-student-name").textContent = room.studentName || "Sinh viên đã xác thực";
	const classId = room.classId || room.lop || "";

const classInfo = classCatalog[classId] || {};

const classLabel =
    room.className && room.className !== classId
        ? room.className
        : room.lop_name ||
          classInfo.name ||
          classInfo.ten ||
          classInfo.label ||
          classId ||
          "--";

$("#teacher-oral-student-class").textContent = classLabel;
      const roomExam =
  exams.find(exam => exam.id === room.examId) || selectedExam;

$("#teacher-oral-subject").textContent =
  nameOf(roomExam || {}, "monhoc") || room.monhoc || "--";

$("#teacher-oral-period").textContent =
  nameOf(roomExam || {}, "kythi") || room.kythi || "--";

$("#teacher-oral-exam-code").textContent =
  room.maDe || roomExam?.maDe || "--";

if (roomExam) {
    const examKey = String(
        room.examId || roomExam.id || room.maDe || ""
    );

    if (renderedRoomExamId !== examKey) {
        renderExamContent(
            $("#teacher-oral-question-content"),
            roomExam
        );

        renderedRoomExamId = examKey;
    }
}
      if (activeRoomId !== room.roomId) {
        try {
          await startTeacherConnection(room, user, page);
          connection.textContent = "Đang thiết lập kết nối trực tiếp";
          showNotice("Sinh viên đã vào phòng. Đang kết nối camera và micro.");
        } catch (error) {
          connection.textContent = "Không thể khởi tạo camera/micro";
          $("#teacher-oral-teacher-media-status").textContent = error.message;
          showNotice(error.message);
        }
      }
      return;
    }
    if (["completed", "graded"].includes(status)) {
	if (status === "completed" && previousStatus !== "completed") {
        showNotice(
        "Sinh viên đã nộp bản ghi thành công. Đang tải bản ghi để giáo viên xem và chấm điểm."
    );
  }
      await stopTeacherConnection(page);
      $("#teacher-oral-waiting").hidden = true;
      livePanel.hidden = true;
      gradingPanel.hidden = false;
      setRoomState("is-idle", status === "graded" ? "Đã chấm điểm phiên thi" : "Sinh viên đã hoàn thành phần thi", status === "graded" ? "ĐÃ CHẤM" : "ĐÃ HOÀN THÀNH", "", "Phiên thi đã kết thúc.");
      connection.textContent = status === "graded" ? "Đã hoàn tất chấm điểm" : "Phiên thi đã hoàn tất";
      closeBtn.disabled = true;
      createBtn.disabled = false;
      $("#teacher-oral-score-max").textContent = `/ ${Number(room.examScore || 10)}`;
      $("#teacher-oral-total-score").max = String(Number(room.examScore || 10));
      if (status === "graded") {
        $("#teacher-oral-total-score").value = room.grade?.score ?? "";
        $("#teacher-oral-total-score").disabled = true;
        $("#teacher-oral-submit-score").disabled = true;
        $("#teacher-oral-grading-message").textContent = `Điểm đã xác nhận: ${room.grade?.score ?? "--"}`;
	nextStudentBtn.hidden = false;
	nextStudentBtn.disabled = false;
      } else {
        $("#teacher-oral-total-score").disabled = false;
        $("#teacher-oral-submit-score").disabled = false;
        $("#teacher-oral-grading-message").textContent = "";
        nextStudentBtn.hidden = true;
      }
      if (status === "completed" && !$("#teacher-oral-recording-playback").src) await loadRecording(room, user, page);
      return;
    }
    if (status === "cancelled") {
      await stopTeacherConnection(page);
      $("#teacher-oral-waiting").hidden = false;
      livePanel.hidden = true;
      gradingPanel.hidden = true;
      setRoomState("is-idle", "Phòng thi đã đóng", "ĐÃ ĐÓNG", "", "Phòng thi đã được đóng. Giáo viên có thể chọn đề khác để tạo phòng mới.");
      connection.textContent = "Phòng đã đóng";
      closeBtn.disabled = true;
      createBtn.disabled = false;
      roomCode.textContent = room.roomId || "Chưa tạo phòng";
    }
  };

  const refreshRoom = async () => {
    if (!currentRoom?.roomId || !user) return;
    try {
      const data = await oralApi("/teacher-oral-room-list", user, { method: "GET" });
      const latest = (data?.rooms || []).find(item => item.roomId === currentRoom.roomId);
      if (latest) await renderRoom(latest);
    } catch (error) {
      console.warn("[oral room polling]", error);
      connection.textContent = "Mất kết nối tạm thời; đang thử lại";
    }
  };

  createBtn.addEventListener("click", async () => {
  if (
    !periodSelect.value ||
    !classSelect.value ||
    !subjectSelect.value ||
    !user ||
    roomBusy
  ) return;
    roomBusy = true;
    createBtn.disabled = true;
    createBtn.textContent = "Đang tạo phòng...";
    try {
      const result = await oralApi("/teacher-oral-room-create", user, {
        method: "POST",
	body: JSON.stringify({
  	kythi: periodSelect.value,
  	lop: classSelect.value,
  	monhoc: subjectSelect.value
	})
      });
      if (!result?.room?.roomId) throw new Error("Worker không trả về thông tin phòng thi hợp lệ.");
      currentRoom = result.room;
      roomBusy = false;
      createBtn.textContent = "Đã tạo phòng";
      setMessage("Tạo phòng thi thành công. Giáo viên vui lòng giữ cửa sổ mở.", "success");
      await renderRoom(currentRoom);
      if (roomPollTimer) clearInterval(roomPollTimer);
      roomPollTimer = setInterval(refreshRoom, 2200);
      showNotice("Đã tạo phòng thi. Đang chờ sinh viên vào phòng.");
    } catch (error) {
      roomBusy = false;
      createBtn.disabled = false;
      createBtn.textContent = "＋ Tạo phòng thi";
      setMessage(error.message, "error");
      showNotice(error.message);
    }
  });

  
nextStudentBtn.addEventListener("click", async () => {
    if (
        !currentRoom?.roomId ||
        currentRoom.status !== "graded" ||
        !user ||
        roomBusy
    ) return;

    if (!window.confirm(
        "Bài thi của sinh viên hiện tại đã được chấm điểm. Chuyển phòng sang trạng thái chờ để tiếp nhận sinh viên tiếp theo?"
    )) return;

    roomBusy = true;
    nextStudentBtn.disabled = true;
    nextStudentBtn.textContent = "Đang chuyển sinh viên...";

    try {
        const result = await oralApi(
            "/teacher-oral-room-next-student",
            user,
            {
                method: "POST",
                body: JSON.stringify({
                    roomId: currentRoom.roomId
                })
            }
        );

        if (!result?.room || result.room.roomId !== currentRoom.roomId) {
            throw new Error("Worker không xác nhận được phòng thi sau khi chuyển lượt.");
        }

        currentRoom = result.room;

        await renderRoom(currentRoom);

        setMessage(
            "Đã chuyển phòng về trạng thái chờ. Sinh viên tiếp theo có thể vào phòng.",
            "success"
        );

        showNotice("Phòng thi đã sẵn sàng cho sinh viên tiếp theo.");

    } catch (error) {
        nextStudentBtn.disabled = false;
        showNotice(error.message);
        setMessage(error.message, "error");
    } finally {
        roomBusy = false;
        nextStudentBtn.textContent = "Sinh viên tiếp theo";
    }
});

  
closeBtn.addEventListener("click", async () => {
    if (!currentRoom?.roomId || !user || currentRoom.status !== "waiting") return;

    if (!window.confirm(
        "Anh/chị chắc chắn muốn đóng phòng đang chờ này? Sinh viên sẽ không thể vào phòng sau khi đóng."
    )) return;

    closeBtn.disabled = true;

    try {
        await oralApi("/teacher-oral-room-close", user, {
            method: "POST",
            body: JSON.stringify({ roomId: currentRoom.roomId })
        });

        // Dừng các tiến trình theo dõi phòng cũ.
        if (roomPollTimer) {
            clearInterval(roomPollTimer);
            roomPollTimer = null;
        }

        if (oralRosterTimer) {
            clearInterval(oralRosterTimer);
            oralRosterTimer = null;
        }

        if (oralCountdownTimer) {
            clearInterval(oralCountdownTimer);
            oralCountdownTimer = null;
        }

        // Dừng kết nối camera và micro.
        await stopTeacherConnection(page);

        // Xóa trạng thái phòng cũ khỏi giao diện.
        currentRoom = null;
        renderedRoomExamId = "";
        oralRosterRoomId = null;

        roomCode.textContent = "Chưa tạo phòng";
        oralRosterList.replaceChildren();
        oralTimerValue.textContent = "--:--";
        oralTimerValue.style.color = "";

        
// Trở về giao diện chưa có phòng thi.
$("#teacher-oral-waiting").hidden = false;
waitingPanel.hidden = false;
livePanel.hidden = true;
gradingPanel.hidden = true;

// Ẩn các thành phần chỉ dành cho phòng đã tạo.
closeBtn.hidden = true;
closeBtn.disabled = true;
oralRosterPanel.hidden = true;

setRoomState(
    "is-idle",
    "Chưa có phòng thi",
    "CHƯA TẠO PHÒNG",
    "",
    "Phòng cũ đã đóng. Giáo viên có thể tạo phòng thi mới."
);

connection.textContent = "Chưa khởi tạo phiên thi";


        createBtn.textContent = "＋ Tạo phòng thi";
        updateCreateButton();

        setMessage("Đã đóng và xóa phòng thi.", "success");
        showNotice("Phòng cũ đã được xóa. Có thể tạo phòng thi mới.");

    } catch (error) {
        closeBtn.disabled = false;
        showNotice(error.message);
        setMessage(error.message, "error");
    }
});


  $("#teacher-oral-toggle-mic").addEventListener("click", event => {
    const track = activeMedia?.getAudioTracks()?.[0];
    if (!track) return showNotice("Micro chưa được khởi tạo.");
    track.enabled = !track.enabled;
    event.currentTarget.textContent = track.enabled ? "Tắt micro" : "Bật micro";
  });
  $("#teacher-oral-toggle-camera").addEventListener("click", event => {
    const track = activeMedia?.getVideoTracks()?.[0];
    if (!track) return showNotice("Camera chưa được khởi tạo.");
    track.enabled = !track.enabled;
    event.currentTarget.textContent = track.enabled ? "Tắt camera" : "Bật camera";
  });

  $("#teacher-oral-submit-score").addEventListener("click", async () => {
    if (!currentRoom?.roomId || !user) return;
    const scoreInput = $("#teacher-oral-total-score");
    const score = Number(scoreInput.value);
    const max = Number(currentRoom.examScore || 10);
    if (!Number.isFinite(score) || score < 0 || score > max) {
      $("#teacher-oral-grading-message").textContent = `Vui lòng nhập điểm từ 0 đến ${max}.`;
      $("#teacher-oral-grading-message").classList.add("is-error");
      return;
    }
    const button = $("#teacher-oral-submit-score");
    button.disabled = true;
    button.textContent = "Đang lưu điểm...";
    try {
      await oralApi("/teacher-oral-room-grade", user, {
        method: "POST",
        body: JSON.stringify({ roomId: currentRoom.roomId, score })
      });
      $("#teacher-oral-grading-message").textContent = "Đã xác nhận điểm thành công.";
      $("#teacher-oral-grading-message").classList.remove("is-error");
      $("#teacher-oral-grading-message").classList.add("is-success");
      scoreInput.disabled = true;
      setMessage("Đã lưu điểm tổng kết.", "success");
      await refreshRoom();
    } catch (error) {
      $("#teacher-oral-grading-message").textContent = error.message;
      $("#teacher-oral-grading-message").classList.add("is-error");
      button.disabled = false;
    } finally {
      button.textContent = "Xác nhận điểm";
    }
  });

  $("[data-oral-teacher-home]")?.addEventListener("click", () => {
    window.location.href = new URL(
        "../../../index.html",
        window.location.href
    ).href;
});

  
  try {
    user = await waitForAuth();
    await verifyTeacher(user);
    const classSnapshot = await get(ref(db, "catalog/lop"));
    classCatalog = classSnapshot.val() || {};
    exams = await loadOralExams(user);
    refreshSelectors();

    setMessage(
      exams.length
        ? `Đã tải ${exams.length} đề vấn đáp đang mở.`
        : "Ngân hàng hiện chưa có đề vấn đáp đang mở.",
      exams.length ? "success" : ""
    );

    // Lấy danh sách phòng đã tạo trên Worker.
    const roomData = await oralApi(
      "/teacher-oral-room-list",
      user,
      { method: "GET" }
    );

    // Chỉ khôi phục phòng đang chờ hoặc đang diễn ra.
    const resumableRooms = (roomData?.rooms || [])
      .filter(room =>
        ["waiting", "in_progress"].includes(room.status)
      )
      .sort((a, b) => {
        const timeOf = room => {
          const value = room.updatedAt || room.createdAt || 0;
          const parsed = Date.parse(value);
          return Number.isFinite(parsed)
            ? parsed
            : Number(value) || 0;
        };

        return timeOf(b) - timeOf(a);
      });

    if (resumableRooms.length) {
      const room = resumableRooms[0];

      // Khôi phục đúng kỳ thi.
      periodSelect.value = room.kythi || "";
      updateClassOptions();

      // Khôi phục đúng lớp.
      classSelect.value = room.lop || "";
      updateSubjectOptions();

      // Khôi phục đúng môn thi.
      subjectSelect.value = room.monhoc || "";
      renderFilteredExams();

      // Quan trọng: gán lại currentRoom và hiển thị mã phòng.
      await renderRoom(room);

      // Tiếp tục theo dõi trạng thái phòng.
      if (roomPollTimer) clearInterval(roomPollTimer);
      roomPollTimer = setInterval(refreshRoom, 2200);

      setMessage(
        "Đã khôi phục phòng thi trước đó.",
        "success"
      );

    } else {
      currentRoom = null;

      roomCode.textContent = "Chưa tạo phòng";
      connection.textContent = "Chưa khởi tạo phiên thi";

      setRoomState(
        "is-idle",
        "Phòng thi đang chờ",
        "CHƯA TẠO PHÒNG",
        "",
        "Chọn kỳ thi, lớp, môn và đề thi để bắt đầu tạo phòng vấn đáp."
      );

      updateCreateButton();
    }

  } catch (error) {
    setMessage(
      error.message || "Không thể khởi tạo phòng thi vấn đáp.",
      "error"
    );

    examList.innerHTML = "";

    const empty = document.createElement("div");
    empty.className = "oral-list-placeholder";
    empty.textContent = error.message;
    examList.append(empty);

    [periodSelect, classSelect, subjectSelect].forEach(select => {
      select.disabled = true;
    });
 }
  page.addEventListener("oral-page-destroy", async () => {
    if (roomPollTimer) clearInterval(roomPollTimer);
    roomPollTimer = null;
    if (oralCountdownTimer) {
  clearInterval(oralCountdownTimer);
  oralCountdownTimer = null;
}

if (oralRosterTimer) {
  clearInterval(oralRosterTimer);
  oralRosterTimer = null;
}
    await stopTeacherConnection(page);
    if (activeRecordingUrl) URL.revokeObjectURL(activeRecordingUrl);
    activeRecordingUrl = null;
    page.dataset.initialized = "false";
  }, { once: true });
}
