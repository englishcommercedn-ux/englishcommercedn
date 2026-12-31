import { auth, db } from "../../scripts/firebaseConfig.js";
import { uploadChatAttachment, getChatAttachmentBlob } from "../../scripts/googleDriveService.js";
import { get, onValue, ref, set, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const CHAT_API = "https://englishcommercedn-chat-api.englishcommercedn.workers.dev";
const MEDIA_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const CHAT_CSS_ID = "english-commerce-chat-css";
const CHAT_MAX_LENGTH = 4000;
const CHAT_STICKERS = [
  { id: "wave", emoji: "👋", label: "Xin chào" },
  { id: "love", emoji: "❤️", label: "Yêu thương" },
  { id: "laugh", emoji: "😂", label: "Vui quá" },
  { id: "party", emoji: "🎉", label: "Chúc mừng" },
  { id: "clap", emoji: "👏", label: "Tuyệt vời" },
  { id: "thanks", emoji: "🙏", label: "Cảm ơn" },
  { id: "like", emoji: "👍", label: "Đồng ý" },
  { id: "hug", emoji: "🤗", label: "Ôm một cái" },
  { id: "thinking", emoji: "🤔", label: "Đang suy nghĩ" },
  { id: "fire", emoji: "🔥", label: "Quá hay" },
  { id: "celebrate", emoji: "🥳", label: "Ăn mừng" },
  { id: "check", emoji: "✅", label: "Đã rõ" }
];

function ensureChatStyles() {
  if (document.getElementById(CHAT_CSS_ID)) return;
  const link = document.createElement("link");
  link.id = CHAT_CSS_ID;
  link.rel = "stylesheet";
  link.href = "/pages/chat/chat.css";
  document.head.appendChild(link);
}

async function getChatToken() {
  const user = auth.currentUser;
  if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
  return user.getIdToken();
}

async function chatApi(path, payload = {}) {
  const token = await getChatToken();
  const response = await fetch(`${CHAT_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    const error = new Error(data.message || `Chat API lỗi HTTP ${response.status}`);
    error.code = data.code || `HTTP_${response.status}`;
    error.status = response.status;
    throw error;
  }
  return data;
}

function el(root, selector) {
  return root.querySelector(selector);
}

function setNotice(root, message = "", type = "info") {
  const node = el(root, "[data-chat-notice]");
  if (!node) return;
  node.textContent = message;
  node.classList.toggle("is-error", type === "error");
  node.classList.toggle("is-success", type === "success");
}

function setComposerEnabled(root, enabled) {
  const input = el(root, "[data-chat-message-input]");
  const send = el(root, "[data-chat-send]");
  const sticker = el(root, "[data-chat-sticker-toggle]");
  const attach = el(root, "[data-chat-attach]");
  const fileInput = el(root, "[data-chat-file-input]");
  if (input) input.disabled = !enabled;
  if (send) send.disabled = !enabled;
  if (sticker) sticker.disabled = !enabled;
  if (attach) attach.disabled = !enabled;
  if (fileInput) fileInput.disabled = !enabled;
}

function makeOption(value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

function fillSelect(select, placeholder, items, selectedValue = "") {
  select.replaceChildren(makeOption("", placeholder));
  for (const item of items) {
    select.appendChild(makeOption(item.value, item.label));
  }
  select.value = selectedValue;
  select.disabled = items.length === 0;
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit"
  }).format(date);
}

function initials(value) {
  const parts = String(value || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.length === 1
    ? parts[0].slice(0, 1).toLocaleUpperCase("vi")
    : (parts[parts.length - 2][0] + parts[parts.length - 1][0]).toLocaleUpperCase("vi");
}

function makeListEmpty(text) {
  const node = document.createElement("div");
  node.className = "ec-chat-list-empty";
  node.textContent = text;
  return node;
}

function setAvatarFallback(container, name, fallbackIcon = "") {
  container.classList.add("ec-chat-avatar-frame");
  container.replaceChildren();
  const fallback = document.createElement("span");
  fallback.className = "ec-chat-avatar-fallback";
  fallback.textContent = fallbackIcon || initials(name);
  container.appendChild(fallback);
}

function makePersonButton(item, kind, activeId = "", paintAvatar = null) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ec-chat-list-item";
  button.dataset.chatPerson = "true";
  button.dataset.chatPersonId = item.uid;
  button.classList.toggle("is-active", item.uid === activeId);

  const avatar = document.createElement("span");
  avatar.className = "ec-chat-person-avatar";
  if (paintAvatar) {
    paintAvatar(avatar, kind, item.uid, item.fullName);
  } else {
    setAvatarFallback(avatar, item.fullName, kind === "teacher" ? "👨‍🏫" : "");
  }

  const copy = document.createElement("span");
  copy.className = "ec-chat-person-copy";
  const name = document.createElement("strong");
  name.textContent = item.fullName || (kind === "teacher" ? "Giáo viên" : "Sinh viên");
  const detail = document.createElement("small");
  detail.textContent = kind === "teacher" ? "Giáo viên" : "Sinh viên trong lớp";
  copy.append(name, detail);
  button.append(avatar, copy);
  return button;
}

function renderTeacherGroupMembers(root, members, paintAvatar = null) {
  const list = el(root, "[data-chat-list]");
  list.replaceChildren();
  if (!members.length) {
    list.appendChild(makeListEmpty("Chưa có sinh viên trong lớp này."));
    return;
  }

  for (const member of members) {
    const row = document.createElement("div");
    row.className = "ec-chat-list-item ec-chat-member-row";
    const avatar = document.createElement("span");
    avatar.className = "ec-chat-person-avatar";
    if (paintAvatar) paintAvatar(avatar, "student", member.uid, member.fullName);
    else setAvatarFallback(avatar, member.fullName);
    const copy = document.createElement("span");
    copy.className = "ec-chat-person-copy";
    const name = document.createElement("strong");
    name.textContent = member.fullName || "Sinh viên";
    const detail = document.createElement("small");
    detail.textContent = "Thành viên lớp";
    copy.append(name, detail);
    row.append(avatar, copy);
    list.appendChild(row);
  }
}

function formatFileSize(value) {
  const size = Number(value || 0);
  if (!Number.isFinite(size) || size <= 0) return "Dung lượng không rõ";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function attachmentKindLabel(type) {
  if (type === "image") return "Hình ảnh";
  if (type === "video") return "Video";
  return "Tệp đính kèm";
}

function attachmentPreviewText(message) {
  if (message.recalled) return "Tin nhắn đã được thu hồi.";
  if (message.type === "sticker") return `${message.stickerEmoji || "🎨"} ${message.stickerLabel || "Sticker"}`;
  if (message.type === "image") return `📷 ${message.attachment?.name || message.text || "Hình ảnh"}`;
  if (message.type === "video") return `🎬 ${message.attachment?.name || message.text || "Video"}`;
  if (message.type === "file") return `📎 ${message.attachment?.name || message.text || "Tệp đính kèm"}`;
  return message.text || "Tin nhắn";
}

function makeMessageAction(label, action, messageId, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `ec-chat-message-action ${className}`.trim();
  button.dataset.chatMessageAction = action;
  button.dataset.chatMessageId = messageId;
  button.textContent = label;
  return button;
}

function renderMessages(root, state, preserveScroll = false, paintAvatar = null, renderAttachment = null) {
  const box = el(root, "[data-chat-messages]");
  const previousHeight = box.scrollHeight;
  const previousTop = box.scrollTop;
  box.replaceChildren();

  if (!state.messages.length) {
    box.appendChild(makeMessagesEmpty("Chưa có tin nhắn. Hãy gửi lời chào đầu tiên!"));
  } else {
    for (const message of state.messages) {
      const own = message.senderUid === state.uid;
      const row = document.createElement("article");
      row.className = `ec-chat-message-row${own ? " is-own" : ""}`;
      row.dataset.chatMessageId = message.messageId;

      const avatar = document.createElement("span");
      avatar.className = "ec-chat-message-avatar";
      if (paintAvatar) {
        paintAvatar(
          avatar,
          message.senderRole,
          message.senderUid,
          message.senderName || (message.senderRole === "teacher" ? "Giáo viên" : "Sinh viên")
        );
      } else {
        setAvatarFallback(avatar, message.senderName);
      }

      const bubble = document.createElement("div");
      bubble.className = "ec-chat-message-bubble";

      const meta = document.createElement("div");
      meta.className = "ec-chat-message-meta";
      const sender = document.createElement("strong");
      sender.textContent = own
        ? "Bạn"
        : (message.senderName || state.activeTarget?.name || (message.senderRole === "teacher" ? "Giáo viên" : "Sinh viên"));
      const time = document.createElement("time");
      time.textContent = formatTime(message.createdAt);
      if (message.createdAt) time.dateTime = message.createdAt;
      meta.append(sender, time);
      bubble.appendChild(meta);

      if (message.replyTo && !message.recalled) {
        const quote = document.createElement("div");
        quote.className = "ec-chat-reply-quote";
        const quoteSender = document.createElement("strong");
        quoteSender.textContent = message.replyTo.senderUid === state.uid
          ? "Bạn đã nhắn"
          : (message.replyTo.senderName || "Tin nhắn được trả lời");
        const quoteText = document.createElement("span");
        const original = state.messages.find((item) => item.messageId === message.replyTo.messageId);
        if (original?.recalled) {
          quoteText.textContent = "Tin nhắn đã được thu hồi.";
        } else {
          quoteText.textContent = original
            ? attachmentPreviewText(original)
            : (message.replyTo.attachmentName
              ? `📎 ${message.replyTo.attachmentName}`
              : "Tin nhắn được trả lời");
        }
        quote.append(quoteSender, quoteText);
        bubble.appendChild(quote);
      }

      if (message.recalled) {
        const recalled = document.createElement("p");
        recalled.className = "ec-chat-message-text is-recalled";
        recalled.textContent = "Tin nhắn đã được thu hồi.";
        bubble.appendChild(recalled);
      } else if (message.type === "sticker") {
        const sticker = document.createElement("div");
        sticker.className = "ec-chat-sticker-message";
        const emoji = document.createElement("span");
        emoji.className = "ec-chat-sticker-emoji";
        emoji.textContent = message.stickerEmoji || "🎨";
        const label = document.createElement("small");
        label.textContent = message.stickerLabel || "Sticker";
        sticker.append(emoji, label);
        bubble.appendChild(sticker);
      } else if (["image", "video", "file"].includes(message.type) && message.attachment) {
        if (typeof renderAttachment === "function") {
          renderAttachment(bubble, message);
        } else {
          const content = document.createElement("p");
          content.className = "ec-chat-message-text";
          content.textContent = attachmentPreviewText(message);
          bubble.appendChild(content);
        }
      } else {
        const content = document.createElement("p");
        content.className = "ec-chat-message-text";
        content.textContent = message.text || "";
        bubble.appendChild(content);
      }

      if (!message.recalled) {
        const actions = document.createElement("div");
        actions.className = "ec-chat-message-actions";
        actions.appendChild(makeMessageAction("↩ Trả lời", "reply", message.messageId));
        // Tim đỏ là trạng thái chung: chỉ cần tin nhắn có ít nhất một Like.
        // aria-pressed vẫn phản ánh riêng tài khoản hiện tại đã Like hay chưa.
        const hasLikes = Boolean(message.likedByMe || Number(message.likeCount || 0) > 0);
        const likeButton = makeMessageAction(
          hasLikes ? `❤️ ${message.likeCount || 0}` : "♡ Thích",
          "like",
          message.messageId,
          hasLikes ? "is-liked" : ""
        );
        likeButton.setAttribute("aria-pressed", String(Boolean(message.likedByMe)));
        likeButton.title = message.likedByMe
          ? "Bạn đã thích tin nhắn này. Bấm để bỏ Like."
          : (hasLikes ? "Tin nhắn đã có lượt Like. Bấm để Like." : "Like tin nhắn");
        actions.appendChild(likeButton);
        if (own) actions.appendChild(makeMessageAction("Thu hồi", "recall", message.messageId, "is-danger"));
        bubble.appendChild(actions);
      }

      row.append(avatar, bubble);
      box.appendChild(row);
    }
  }

  if (preserveScroll) {
    box.scrollTop = Math.max(0, previousTop + (box.scrollHeight - previousHeight));
  } else {
    box.scrollTop = box.scrollHeight;
  }
}

function makeMessagesEmpty(text) {
  const node = document.createElement("div");
  node.className = "ec-chat-messages-empty";
  node.textContent = text;
  return node;
}

function updateRoom(root, state, title, subtitle, icon, status = "Đang hoạt động", avatarTarget = null, paintAvatar = null) {
  el(root, "[data-chat-empty]").hidden = true;
  el(root, "[data-chat-room]").hidden = false;
  el(root, "[data-chat-room-title]").textContent = title;
  el(root, "[data-chat-room-subtitle]").textContent = subtitle;
  const roomAvatar = el(root, "[data-chat-room-avatar]");
  if (avatarTarget && paintAvatar) {
    paintAvatar(roomAvatar, avatarTarget.role, avatarTarget.uid, avatarTarget.name, icon);
  } else {
    setAvatarFallback(roomAvatar, title, icon);
  }
  el(root, "[data-chat-room-status]").textContent = status;
  el(root, "[data-chat-composer-note]").textContent = "Nhấn Enter để gửi · Shift + Enter để xuống dòng · Tin nhắn lưu tối đa 30 ngày";
  setComposerEnabled(root, true);
}

function showEmpty(root, title, text) {
  el(root, "[data-chat-room]").hidden = true;
  el(root, "[data-chat-empty]").hidden = false;
  el(root, "[data-chat-empty-title]").textContent = title;
  el(root, "[data-chat-empty-text]").textContent = text;
  el(root, "[data-chat-messages]").replaceChildren(makeMessagesEmpty("Chưa có tin nhắn."));
  setComposerEnabled(root, false);
  el(root, "[data-chat-load-older]").hidden = true;
}

async function loadStudentTeachers() {
  const accountsSnap = await get(query(ref(db, "users/teacher"),orderByChild("status"),equalTo("active")));
  const accounts = accountsSnap.exists() ? accountsSnap.val() : {};
  const candidates = Object.entries(accounts || {}).filter(([uid, account]) =>
    /^[A-Za-z0-9_-]{1,128}$/.test(uid) &&
    account?.role === "teacher" && account?.status === "active"
  );

  let index = 0;
  const results = new Array(candidates.length);
  const worker = async () => {
    while (true) {
      const current = index++;
      if (current >= candidates.length) return;
      const [uid, account] = candidates[current];
      let fullName = "";
      try {
        const nameSnap = await get(ref(db, `teacher/${uid}/profile/fullName`));
        if (nameSnap.exists() && typeof nameSnap.val() === "string") {
          fullName = nameSnap.val().trim();
        }
      } catch (error) {
        console.warn("Không đọc được tên giáo viên:", uid, error);
      }
      results[current] = {
        uid,
        fullName: fullName || account.username || "Giáo viên"
      };
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, worker));
  return results.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
}

/** Khởi tạo Chat dùng chung cho Teacher Pages và Student Pages. */
export async function initChat(container, role) {
  if (!container) return null;
  if (!(["teacher", "student"].includes(role))) throw new Error("Vai trò Chat không hợp lệ.");

  ensureChatStyles();
  const root = container.matches("[data-chat-root]") ? container : container.querySelector("[data-chat-root]");
  if (!root) throw new Error("Không tìm thấy vùng giao diện [data-chat-root].");

  const user = auth.currentUser;
  if (!user) throw new Error("Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.");

  const state = {
    uid: user.uid,
    role,
    mode: "group",
    classes: [],
    students: [],
    teachers: [],
    group: null,
    groupMembers: [],
    conversation: null,
    activeTarget: null,
    messages: [],
    cursor: null,
    hasMore: false,
    busy: false,
    replyTo: null,
    operation: 0,
    selectedGroupClassId: "",
    selectedPrivateClassId: "",
    meeting: { active: false, roomSlug: "", startedAt: null }
  };

  // Avatar metadata lives in RTDB; image bytes are streamed by the existing
  // Google Drive Media Worker after it verifies the signed-in user's role.
  const avatarMetaCache = new Map();
  const avatarUrlCache = new Map();
  const avatarPending = new Map();
  const avatarBlobUrls = new Set();
  const attachmentUrlCache = new Map();
  const attachmentPending = new Map();
  const attachmentBlobUrls = new Set();
  let chatDisposed = false;
  let livekitScriptPromise = null;
  let livekitRoom = null;
  let closingMeetingLocally = false;
  const meetingAttentionState = new Map();
  let meetingAttentionUnread = 0;
  let lastMeetingVisibility = document.visibilityState;

  // Tín hiệu RTDB dùng WebSocket để báo có tin nhắn mới.
  // Nội dung tin vẫn được đọc từ Firestore thông qua Chat Worker.
  let stopSignalListener = null;
  let signalFirstSnapshot = true;
  let lastSignalValue = "";
  let pendingSignalRefresh = false;
  let signalRefreshInFlight = false;

  function getChatSignalPath() {
    if (state.mode === "group" && state.group?.classId) {
      return `chatSignals/groups/${state.group.classId}`;
    }

    if (state.mode === "private" && state.conversation) {
      const { teacherUid, studentUid, classId } = state.conversation;
      if (teacherUid && studentUid && classId) {
        return `chatSignals/private/${teacherUid}/${studentUid}/${classId}`;
      }
    }

    return null;
  }

  function stopChatSignalListener() {
    if (typeof stopSignalListener === "function") {
      stopSignalListener();
    }
    stopSignalListener = null;
    signalFirstSnapshot = true;
    lastSignalValue = "";
    pendingSignalRefresh = false;
  }

  async function publishChatSignal(messageId) {
    const path = getChatSignalPath();
    if (!path || !messageId || chatDisposed) return;

    const signal = {
      messageId: String(messageId),
      updatedAt: Date.now()
    };
    // Ghi nhớ trước để tab gửi không tự tải lại lần thứ hai.
    lastSignalValue = `${signal.messageId}:${signal.updatedAt}`;

    try {
      await set(ref(db, path), signal);
    } catch (error) {
      // Tin nhắn đã được lưu trong Firestore; lỗi tín hiệu không làm báo gửi thất bại.
      console.warn("Không phát được tín hiệu tin nhắn mới:", path, error);
    }
  }

  async function refreshForChatSignal() {
    if (chatDisposed || !state.activeTarget) return;
    if (document.hidden || state.busy || signalRefreshInFlight) {
      pendingSignalRefresh = true;
      return;
    }

    signalRefreshInFlight = true;
    try {
      await refreshMessages(false);
    } finally {
      signalRefreshInFlight = false;
      if (pendingSignalRefresh && !document.hidden && !state.busy && !chatDisposed) {
        pendingSignalRefresh = false;
        queueMicrotask(() => refreshForChatSignal());
      }
    }
  }

  function startChatSignalListener() {
    stopChatSignalListener();
    const path = getChatSignalPath();
    if (!path || chatDisposed) return;

    stopSignalListener = onValue(
      ref(db, path),
      (snapshot) => {
        const value = snapshot.val();
        const signalValue = value && typeof value === "object"
          ? `${value.messageId || ""}:${value.updatedAt || ""}`
          : "";

        // Bỏ qua snapshot đầu tiên; chỉ xử lý các thay đổi sau khi đã vào phòng.
        if (signalFirstSnapshot) {
          signalFirstSnapshot = false;
          lastSignalValue = signalValue;
          return;
        }

        if (!signalValue || signalValue === lastSignalValue) return;
        lastSignalValue = signalValue;
        void refreshForChatSignal();
      },
      (error) => {
        console.warn("Không theo dõi được tín hiệu Chat:", path, error);
        setNotice(root, "Không nhận được thông báo tin mới theo thời gian thực.", "error");
      }
    );
  }

  function handleChatVisibilityChange() {
    if (!document.hidden && pendingSignalRefresh && !state.busy) {
      pendingSignalRefresh = false;
      void refreshForChatSignal();
    }
  }

  async function getAvatarObjectUrl(personRole, uid) {
    if (!uid || !["teacher", "student"].includes(personRole)) return null;

    const metadataKey = `${personRole}:${uid}`;
    let metadataPromise = avatarMetaCache.get(metadataKey);
    if (!metadataPromise) {
      const profilePath = personRole === "teacher"
        ? `teacher/${uid}/profile/avatar`
        : `student/${uid}/profile/avatar`;
      metadataPromise = get(ref(db, profilePath))
        .then((snapshot) => snapshot.exists() ? snapshot.val() : null)
        .catch((error) => {
          console.warn("Không đọc được metadata avatar:", personRole, uid, error);
          return null;
        });
      avatarMetaCache.set(metadataKey, metadataPromise);
    }

    const metadata = await metadataPromise;
    const fileId = metadata?.fileId || metadata?.assetId;
    if (!fileId || typeof fileId !== "string") return null;

    const ownerRole = personRole === "teacher" ? "Teacher" : "Student";
    const fileKey = `${ownerRole}:${fileId}`;
    if (avatarUrlCache.has(fileKey)) return avatarUrlCache.get(fileKey);
    if (avatarPending.has(fileKey)) return avatarPending.get(fileKey);

    const requestPromise = (async () => {
      const token = await getChatToken();
      const params = new URLSearchParams({
        role: ownerRole,
        category: "Avatar",
        fileId,
        disposition: "inline"
      });
      const response = await fetch(`${MEDIA_API}/google-drive/download?${params}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error(`Không tải được avatar (${response.status}).`);
      }

      const blob = await response.blob();
      if (!blob.type || !blob.type.toLowerCase().startsWith("image/")) {
        throw new Error("Tệp avatar không phải định dạng hình ảnh.");
      }

      const objectUrl = URL.createObjectURL(blob);
      if (chatDisposed) {
        URL.revokeObjectURL(objectUrl);
        return null;
      }
      avatarBlobUrls.add(objectUrl);
      avatarUrlCache.set(fileKey, objectUrl);
      return objectUrl;
    })();

    avatarPending.set(fileKey, requestPromise);
    try {
      return await requestPromise;
    } finally {
      avatarPending.delete(fileKey);
    }
  }

  function paintChatAvatar(container, personRole, uid, name, fallbackIcon = "") {
    setAvatarFallback(container, name, fallbackIcon);
    if (!uid || !personRole) return;

    getAvatarObjectUrl(personRole, uid).then((url) => {
      if (!url || chatDisposed || !container.isConnected) return;
      const image = document.createElement("img");
      image.className = "ec-chat-avatar-image";
      image.alt = "";
      image.decoding = "async";
      image.loading = "lazy";
      image.src = url;
      image.addEventListener("error", () => {
        image.remove();
      }, { once: true });
      container.replaceChildren(image);
    }).catch((error) => {
      console.warn("Không hiển thị được avatar Chat:", personRole, uid, error);
    });
  }

  const controller = new AbortController();
  const { signal } = controller;
  const select = el(root, "[data-chat-class-select]");
  const search = el(root, "[data-chat-search]");
  const list = el(root, "[data-chat-list]");
  const input = el(root, "[data-chat-message-input]");
  const form = el(root, "[data-chat-composer]");
  const replyBar = el(root, "[data-chat-reply-bar]");
  const stickerPicker = el(root, "[data-chat-sticker-picker]");
  const stickerToggle = el(root, "[data-chat-sticker-toggle]");
  const attachButton = el(root, "[data-chat-attach]");
  const fileInput = el(root, "[data-chat-file-input]");
  const meetingStartButton = el(root, "[data-chat-meeting-start]");
  const meetingJoinButton = el(root, "[data-chat-meeting-join]");
  const meetingEndButton = el(root, "[data-chat-meeting-end]");
  const meetingPanel = el(root, "[data-chat-meeting-panel]");
  const meetingFrame = el(root, "[data-chat-meeting-frame]");
  const roleLabel = el(root, "[data-chat-role-label]");
  if (roleLabel) roleLabel.textContent = role === "teacher" ? "GIÁO VIÊN" : "SINH VIÊN";

  function getAttachmentContext(message) {
    const context = {
      mode: state.mode,
      messageId: message.messageId,
      disposition: "inline"
    };
    if (state.mode === "group") {
      if (role === "teacher" && state.group?.classId) context.classId = state.group.classId;
    } else if (state.conversation?.conversationId) {
      context.conversationId = state.conversation.conversationId;
    }
    return context;
  }

  async function getAttachmentObjectUrl(message, disposition = "inline") {
    const cacheKey = `${state.mode}:${state.mode === "group" ? state.group?.classId || "" : state.conversation?.conversationId || ""}:${message.messageId}:${disposition}`;
    if (attachmentUrlCache.has(cacheKey)) return attachmentUrlCache.get(cacheKey);
    if (attachmentPending.has(cacheKey)) return attachmentPending.get(cacheKey);

    const promise = (async () => {
      const context = getAttachmentContext(message);
      context.disposition = disposition;
      const blob = await getChatAttachmentBlob(context);
      if (chatDisposed) return null;
      const objectUrl = URL.createObjectURL(blob);
      attachmentBlobUrls.add(objectUrl);
      attachmentUrlCache.set(cacheKey, objectUrl);
      return objectUrl;
    })();

    attachmentPending.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      attachmentPending.delete(cacheKey);
    }
  }

  function triggerBlobDownload(objectUrl, fileName) {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = fileName || "tep-dinh-kem";
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function renderAttachmentMessage(bubble, message) {
    const attachment = message.attachment || {};
    const kind = ["image", "video", "file"].includes(message.type) ? message.type : "file";
    const card = document.createElement("div");
    card.className = `ec-chat-attachment ec-chat-attachment--${kind}`;

    if (kind === "image") {
      const link = document.createElement("a");
      link.className = "ec-chat-attachment-image-link";
      link.href = "#";
      link.setAttribute("aria-label", `Mở ảnh ${attachment.name || "đính kèm"}`);
      link.addEventListener("click", async (event) => {
        event.preventDefault();
        try {
          const url = await getAttachmentObjectUrl(message, "inline");
          if (url) window.open(url, "_blank", "noopener,noreferrer");
        } catch (error) {
          setNotice(root, error.message || "Không thể mở ảnh.", "error");
        }
      }, { signal });

      const image = document.createElement("img");
      image.className = "ec-chat-attachment-image";
      image.alt = attachment.name || "Ảnh được gửi trong Chat";
      image.loading = "lazy";
      image.decoding = "async";
      image.hidden = true;
      const placeholder = document.createElement("span");
      placeholder.className = "ec-chat-attachment-placeholder";
      placeholder.textContent = "Đang tải ảnh...";
      link.append(image, placeholder);
      card.appendChild(link);

      getAttachmentObjectUrl(message, "inline").then((url) => {
        if (!url || !image.isConnected) return;
        image.src = url;
        image.hidden = false;
        placeholder.hidden = true;
      }).catch((error) => {
        if (placeholder.isConnected) placeholder.textContent = error.message || "Không tải được ảnh.";
      });
    } else {
      const icon = document.createElement("span");
      icon.className = "ec-chat-attachment-icon";
      icon.textContent = kind === "video" ? "🎬" : "📄";

      const details = document.createElement("div");
      details.className = "ec-chat-attachment-details";
      const name = document.createElement("strong");
      name.className = "ec-chat-attachment-name";
      name.textContent = attachment.name || message.text || (kind === "video" ? "Video" : "Tệp đính kèm");
      const meta = document.createElement("small");
      meta.textContent = `${attachmentKindLabel(kind)} · ${formatFileSize(attachment.size)}`;
      details.append(name, meta);
      card.append(icon, details);

      if (kind === "video") {
        const playButton = document.createElement("button");
        playButton.type = "button";
        playButton.className = "ec-chat-attachment-action";
        playButton.textContent = "▶ Phát";
        playButton.addEventListener("click", async () => {
          playButton.disabled = true;
          playButton.textContent = "Đang tải...";
          try {
            const url = await getAttachmentObjectUrl(message, "inline");
            if (!url || !card.isConnected) return;
            const video = document.createElement("video");
            video.className = "ec-chat-attachment-video";
            video.controls = true;
            video.playsInline = true;
            video.preload = "metadata";
            video.src = url;
            card.replaceChildren(video);
            video.play().catch(() => {});
          } catch (error) {
            playButton.disabled = false;
            playButton.textContent = "▶ Thử lại";
            setNotice(root, error.message || "Không thể phát video.", "error");
          }
        }, { signal });
        card.appendChild(playButton);
      }

      const downloadButton = document.createElement("button");
      downloadButton.type = "button";
      downloadButton.className = "ec-chat-attachment-download";
      downloadButton.textContent = "Tải xuống";
      downloadButton.addEventListener("click", async () => {
        downloadButton.disabled = true;
        downloadButton.textContent = "Đang tải...";
        try {
          const url = await getAttachmentObjectUrl(message, "attachment");
          if (url) triggerBlobDownload(url, attachment.name || message.text || "tep-dinh-kem");
        } catch (error) {
          setNotice(root, error.message || "Không thể tải tệp.", "error");
        } finally {
          downloadButton.disabled = false;
          downloadButton.textContent = "Tải xuống";
        }
      }, { signal });
      card.appendChild(downloadButton);
    }

    bubble.appendChild(card);
  }

  function getMeetingPayload() {
  const payload = { role };

  if (role === "teacher") {
    const selectedClassId = String(select?.value || "").trim();

    if (state.mode === "group" && selectedClassId) {
      payload.classId = selectedClassId;
    } else if (state.group?.classId) {
      payload.classId = state.group.classId;
    }
  }

  return payload;
}

  
function setMeetingControls() {
  const inGroup = state.mode === "group" && Boolean(state.group?.classId);
  const active = Boolean(state.meeting?.active);

  const isMeetingOwner =
    role === "teacher" &&
    state.meeting?.startedBy === state.uid;

  const canJoin =
  active &&
  state.meeting?.provider === "livekit" &&
  (role === "student" || isMeetingOwner);

  if (meetingStartButton) {
    meetingStartButton.hidden =
      !inGroup || role !== "teacher" || active;
  }

  if (meetingJoinButton) {
    meetingJoinButton.hidden = !inGroup || !canJoin;
  }

  if (meetingEndButton) {
    meetingEndButton.hidden =
      !inGroup || !isMeetingOwner || !active || state.meeting?.provider !== "livekit";
  }

  if (!inGroup && meetingPanel) meetingPanel.hidden = true;
}


  async function refreshMeetingState() {
    if (state.mode !== "group" || !state.group?.classId) {
      state.meeting = { active: false, roomSlug: "", startedAt: null };
      setMeetingControls();
      return;
    }
    try {
      const data = await chatApi("/chat/groups/livekit/meeting/status", getMeetingPayload());
      	const meeting = data.meeting || {};

	state.meeting = {
  	active: Boolean(meeting.active),
  	roomSlug: meeting.roomName || "",
  	roomName: meeting.roomName || "",
  	provider: meeting.active ? "livekit" : "",
  	startedAt: meeting.startedAt || null,
  	startedBy: meeting.startedBy || ""
	};

      setMeetingControls();
      const label = el(root, "[data-chat-meeting-label]");
      const subtitle = el(root, "[data-chat-meeting-subtitle]");
      if (label) label.textContent = state.meeting.active ? "Cuộc họp lớp đang mở" : "Phòng họp trực tuyến";
      if (subtitle) subtitle.textContent = state.meeting.active
        ? "Đang diễn ra · LiveKit · Không ghi hình"
        : "Họp nhóm lớp · LiveKit · Không ghi hình";
    } catch (error) {
      console.warn("Không đọc được trạng thái họp lớp:", error);
      setMeetingControls();
    }
  }

  async function loadLiveKitClient() {
    if (window.LivekitClient?.Room) return window.LivekitClient;
    if (livekitScriptPromise) return livekitScriptPromise;
    livekitScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector("script[data-ecdn-livekit-sdk]");
      const script = existing || document.createElement("script");
      const finish = () => {
        if (window.LivekitClient?.Room) resolve(window.LivekitClient);
        else reject(new Error("Không tải được thư viện LiveKit.") );
      };
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", () => reject(new Error("Không kết nối được thư viện LiveKit.")), { once: true });
      if (!existing) {
        script.src = "https://cdn.jsdelivr.net/npm/livekit-client@2.26.3/dist/livekit-client.umd.min.js";
        script.async = true;
        script.dataset.ecdnLivekitSdk = "true";
        document.head.appendChild(script);
      } else if (window.LivekitClient?.Room) finish();
    }).finally(() => {
      if (!window.LivekitClient?.Room) livekitScriptPromise = null;
    });
    return livekitScriptPromise;
  }

  function makeLiveKitTile(identity, participant = null, isLocal = false) {
    const tile = document.createElement("div");
    tile.className = "ec-chat-livekit-tile";
    tile.dataset.participant = identity;
    const media = document.createElement("div");
    media.className = "ec-chat-livekit-media";
    const label = document.createElement("span");
    label.className = "ec-chat-livekit-name";
    const displayName = participant?.name || participant?.identity || identity || "Thành viên";
    label.textContent = `${displayName}${isLocal ? " (Bạn)" : ""}`;
    tile.append(media, label);
    meetingFrame?.appendChild(tile);
    return { tile, media };
  }

  function ensureLiveKitParticipantTile(participant, isLocal = false) {
    if (!meetingFrame || !participant) return null;
    const identity = participant.identity || (isLocal ? "local" : "participant");
    let tile = meetingFrame.querySelector(`[data-participant="${CSS.escape(identity)}"]`);
    if (!tile) return makeLiveKitTile(identity, participant, isLocal);
    const label = tile.querySelector(".ec-chat-livekit-name");
    if (label) {
      const displayName = participant.name || participant.identity || "Thành viên";
      label.textContent = `${displayName}${isLocal ? " (Bạn)" : ""}`;
    }
    return { tile, media: tile.querySelector(".ec-chat-livekit-media") };
  }

  function attachLiveKitTrack(track, participant, isLocal = false) {
    if (!meetingFrame || !track) return;
    const identity = participant?.identity || (isLocal ? "Bạn" : "Thành viên");
    const participantTile = ensureLiveKitParticipantTile(participant, isLocal);
    const { media } = participantTile || {};
    if (!media) return;
    const trackSid = track.sid || "";
    if (trackSid && media.querySelector(`[data-track-sid="${CSS.escape(trackSid)}"]`)) return;
    const element = track.attach();
    if (element.tagName === "VIDEO") {
      element.autoplay = true;
      element.playsInline = true;
      element.muted = Boolean(isLocal);
    } else {
      element.autoplay = true;
      element.controls = false;
    }
    element.dataset.trackSid = track.sid || "";
    media.appendChild(element);
  }

  function removeLiveKitTrack(track) {
    if (!meetingFrame || !track) return;
    try {
      for (const element of track.detach()) element.remove();
    } catch (error) {
      console.warn("Không thể gỡ media track LiveKit:", error);
    }
    for (const tile of meetingFrame.querySelectorAll(".ec-chat-livekit-tile")) {
      const media = tile.querySelector(".ec-chat-livekit-media");
      if (media && !media.children.length) tile.remove();
    }
  }

  function buildLiveKitControls(room, sdk) {
    if (!meetingFrame) return;
    const bar = document.createElement("div");
    bar.className = "ec-chat-livekit-controls";
    const makeButton = (label, action, title) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ec-chat-livekit-control";
      button.textContent = label;
      button.title = title || label;
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await action(button); }
        catch (error) { setNotice(root, error.message || "Không thể thay đổi thiết bị họp.", "error"); }
        finally { button.disabled = false; }
      });
      bar.appendChild(button);
      return button;
    };
    let micOn = false;
    // Join with media off; participants can enable devices after entering.
    // A missing/blocked camera must not prevent joining the meeting.
    let cameraOn = false;
    let screenOn = false;
    makeButton("On mic", async button => {
      const next = !micOn;
      await room.localParticipant.setMicrophoneEnabled(next);
      micOn = next;
      button.textContent = micOn ? "off mic" : "On mic";
    });
    makeButton("On camera", async button => {
  const next = !cameraOn;

  await room.localParticipant.setCameraEnabled(next);

  cameraOn = next;
  button.textContent = cameraOn ? "off camera" : "On camera";

  // Gắn camera local vào màn hình của chính giáo viên.
  if (cameraOn) {
    for (const publication of room.localParticipant.trackPublications.values()) {
      if (
        publication.source === sdk.Track.Source.Camera &&
        publication.track
      ) {
        attachLiveKitTrack(
          publication.track,
          room.localParticipant,
          true
        );
      }
    }
  }
});
    makeButton("Share cam", async button => {
      screenOn = !screenOn;
      await room.localParticipant.setScreenShareEnabled(screenOn);
      button.textContent = screenOn ? "Dừng chia sẻ" : "Share cam";
    });
    const controlsHost = el(meetingPanel, "[data-chat-livekit-controls-host]");
    if (controlsHost) controlsHost.appendChild(bar);
    else meetingFrame.prepend(bar);
  }

  async function closeLocalMeeting() {
    if (closingMeetingLocally) return;
    closingMeetingLocally = true;
    try {
      if (livekitRoom) {
        const room = livekitRoom;
        livekitRoom = null;
        await room.disconnect();
      }
    } catch (error) {
      console.warn("Đóng phòng họp chưa hoàn tất:", error);
    }
    if (meetingFrame) meetingFrame.replaceChildren();
    if (meetingPanel) meetingPanel.hidden = true;
    closingMeetingLocally = false;
  }

  function ensureMeetingAttentionPanel() {
    if (!meetingFrame || role !== 'teacher') return null;
    let panel = meetingFrame.querySelector('[data-chat-meeting-attention]');
    if (!panel) {
      panel = document.createElement('section');
      panel.className = 'ec-chat-meeting-attention';
      panel.dataset.chatMeetingAttention = 'true';
      panel.setAttribute('aria-label', 'Giám sát trạng thái tab của sinh viên');
      panel.hidden = true;

      const header = document.createElement('div');
      header.className = 'ec-chat-meeting-attention-head';
      const title = document.createElement('strong');
      title.textContent = 'Giám sát sinh viên';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'ec-chat-meeting-attention-close';
      close.textContent = 'Ẩn';
      close.setAttribute('aria-label', 'Ẩn bảng giám sát');
      close.addEventListener('click', () => {
        panel.hidden = true;
	const toggle = meetingPanel.querySelector('[data-chat-meeting-attention-toggle]');
        toggle?.setAttribute('aria-expanded', 'false');
      });
      header.append(title, close);
      const body = document.createElement('div');
      body.className = 'ec-chat-meeting-attention-body';
      panel.append(header, body);
      meetingFrame.appendChild(panel);
    }

	let toggle = meetingPanel.querySelector('[data-chat-meeting-attention-toggle]');
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'ec-chat-meeting-attention-toggle';
      toggle.dataset.chatMeetingAttentionToggle = 'true';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = '<span class="ec-chat-meeting-attention-dot" aria-hidden="true"></span><span class="ec-chat-meeting-attention-label">Giám sát</span><span class="ec-chat-meeting-attention-count" data-chat-meeting-attention-count>0</span>';
      toggle.addEventListener('click', () => {
        const opening = panel.hidden;
        panel.hidden = !opening;
        toggle.setAttribute('aria-expanded', String(opening));
        if (opening) {
          meetingAttentionUnread = 0;
          updateMeetingAttentionToggle();
        }
      });
      const controlsHost = el(meetingPanel, "[data-chat-livekit-controls-host]");
      if (controlsHost) controlsHost.appendChild(toggle);
      else meetingFrame.appendChild(toggle);
    }
    return panel;
  }

  function updateMeetingAttentionToggle() {
    if (!meetingFrame || role !== 'teacher') return;
    const toggle = meetingFrame.querySelector('[data-chat-meeting-attention-toggle]');
    const count = meetingFrame.querySelector('[data-chat-meeting-attention-count]');
    if (!toggle || !count) return;
    const awayCount = [...meetingAttentionState.values()].filter(item => item.away).length;
    count.textContent = String(meetingAttentionUnread || awayCount);
    toggle.classList.toggle('has-alert', awayCount > 0 || meetingAttentionUnread > 0);
    toggle.title = awayCount ? `${awayCount} sinh viên đang rời tab` : 'Mở bảng giám sát sinh viên';
  }

  function renderMeetingAttention() {
    const panel = ensureMeetingAttentionPanel();
    if (!panel) return;
    const body = panel.querySelector('.ec-chat-meeting-attention-body');
    const entries = [...meetingAttentionState.values()];
    const away = entries.filter(item => item.away);
    body.replaceChildren();
    const summary = document.createElement('div');
    summary.className = 'ec-chat-meeting-attention-summary';
    summary.textContent = away.length ? `${away.length} sinh viên đang rời tab họp` : (entries.length ? 'Tất cả sinh viên đã quay lại' : 'Chưa có cảnh báo chuyển tab');
    body.appendChild(summary);
    if (entries.length) {
      const list = document.createElement('ul');
      list.className = 'ec-chat-meeting-attention-list';
      for (const item of entries) {
        const li = document.createElement('li');
        li.className = item.away ? 'is-away' : 'is-back';
        const info = document.createElement('span');
        info.className = 'ec-chat-meeting-attention-info';
        const name = document.createElement('strong');
        name.textContent = item.name;
        const meta = document.createElement('small');
        meta.textContent = `${item.count} lần rời tab · ${new Date(item.changedAt).toLocaleTimeString('vi-VN')}`;
        info.append(name, meta);
        const status = document.createElement('span');
        status.className = 'ec-chat-meeting-attention-status';
        status.textContent = item.away ? 'Đang rời tab' : 'Đã quay lại';
        li.append(info, status);
        list.appendChild(li);
      }
      body.appendChild(list);
    }
    panel.classList.toggle('has-alert', away.length > 0);
    updateMeetingAttentionToggle();
  }

  function ensureMeetingAttentionStyles() {
    if (document.getElementById('ec-chat-meeting-attention-styles')) return;
    const style = document.createElement('style');
    style.id = 'ec-chat-meeting-attention-styles';
    style.textContent = `
      .ec-chat-meeting-attention-toggle{position:static;z-index:30;flex:0 0 auto;display:flex;align-items:center;gap:8px;border:1px solid rgba(148,163,184,.35);border-radius:999px;padding:9px 13px;background:rgba(15,23,42,.94);color:#fff;font:600 13px/1.2 inherit;box-shadow:0 5px 20px rgba(0,0,0,.22);cursor:pointer;backdrop-filter:blur(10px)}
      .ec-chat-meeting-attention-toggle:hover{background:#1e293b}.ec-chat-meeting-attention-dot{width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.15)}
      .ec-chat-meeting-attention-toggle.has-alert .ec-chat-meeting-attention-dot{background:#ef4444;box-shadow:0 0 0 4px rgba(239,68,68,.18);animation:ecChatAttentionPulse 1.2s infinite}
      .ec-chat-meeting-attention-count{min-width:20px;height:20px;padding:0 5px;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;background:#334155;color:#fff;font-size:11px}.has-alert .ec-chat-meeting-attention-count{background:#dc2626}
      .ec-chat-meeting-attention{position:absolute;z-index:31;right:14px;top:58px;width:min(360px,calc(100% - 28px));max-height:min(390px,70%);overflow:auto;border:1px solid rgba(148,163,184,.3);border-radius:14px;background:rgba(15,23,42,.97);color:#f8fafc;box-shadow:0 16px 42px rgba(0,0,0,.35);backdrop-filter:blur(14px)}
      .ec-chat-meeting-attention[hidden]{display:none!important}.ec-chat-meeting-attention-head{display:flex;align-items:center;justify-content:space-between;padding:13px 15px;border-bottom:1px solid rgba(148,163,184,.2)}
      .ec-chat-meeting-attention-close{border:0;border-radius:8px;padding:5px 9px;background:#334155;color:#e2e8f0;cursor:pointer}.ec-chat-meeting-attention-body{padding:12px 14px}.ec-chat-meeting-attention-summary{font-size:13px;font-weight:650;margin-bottom:9px;color:#cbd5e1}
      .ec-chat-meeting-attention-list{list-style:none;padding:0;margin:0;display:grid;gap:7px}.ec-chat-meeting-attention-list li{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 10px;border-radius:9px;background:rgba(51,65,85,.55)}
      .ec-chat-meeting-attention-info{display:grid;gap:3px;min-width:0}.ec-chat-meeting-attention-info strong{font-size:12px;overflow-wrap:anywhere}.ec-chat-meeting-attention-info small{font-size:10px;color:#94a3b8}.ec-chat-meeting-attention-status{flex:none;font-size:10px;font-weight:700;padding:5px 7px;border-radius:999px;background:rgba(34,197,94,.14);color:#86efac}.is-away .ec-chat-meeting-attention-status{background:rgba(239,68,68,.16);color:#fca5a5}
      @keyframes ecChatAttentionPulse{50%{opacity:.45;transform:scale(.82)}}
      @media(max-width:600px){.ec-chat-meeting-attention-toggle{padding:6px 9px;font-size:10px}.ec-chat-meeting-attention{right:8px;top:50px;width:min(330px,calc(100% - 16px))}}
    `;
    document.head.appendChild(style);
  }

  async function publishMeetingTabState(away) {
    const room = livekitRoom;
    if (!room || room.state !== 'connected' || role !== 'student') return;
    try {
      const payload = {
        type: 'ecdn-meeting-tab-state',
        state: away ? 'away' : 'back',
        at: Date.now()
      };
      await room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify(payload)),
        { reliable: true }
      );
    } catch (error) {
      console.warn('Không gửi được trạng thái tab họp qua LiveKit:', error);
    }
  }

  function handleMeetingVisibilityChange() {
    const next = document.visibilityState;
    if (next === lastMeetingVisibility) return;
    lastMeetingVisibility = next;
    if (!livekitRoom || livekitRoom.state !== 'connected' || role !== 'student') return;
    void publishMeetingTabState(next === 'hidden');
  }

  async function joinGroupMeeting() {
    if (state.mode !== "group" || !state.group?.classId || !state.meeting?.active) return;
    if (livekitRoom) {
      if (meetingPanel) meetingPanel.hidden = false;
      return;
    }
    if (meetingJoinButton) meetingJoinButton.disabled = true;
    setNotice(root, "Đang chuẩn bị phòng họp trực tuyến...");
    try {
      const data = await chatApi("/chat/groups/livekit/meeting/token", getMeetingPayload());
      const meeting = data.meeting;
      if (!meeting?.serverUrl || !meeting?.roomName || !meeting?.token) {
        throw new Error("Thông tin tham gia phòng LiveKit không hợp lệ.");
      }
      const sdk = await loadLiveKitClient();
      if (chatDisposed || state.mode !== "group" || !state.group?.classId) return;
      if (meetingPanel) meetingPanel.hidden = false;
      if (meetingFrame) meetingFrame.replaceChildren();
      meetingAttentionState.clear();
      meetingAttentionUnread = 0;
      if (role === 'teacher') {
        ensureMeetingAttentionStyles();
        // Hiển thị nút ngay khi giáo viên vào phòng, không đợi cảnh báo đầu tiên.
        ensureMeetingAttentionPanel();
        updateMeetingAttentionToggle();
        renderMeetingAttention();
      }
      const room = new sdk.Room({ adaptiveStream: true, dynacast: true });
      livekitRoom = room;
      room.on(sdk.RoomEvent.ParticipantConnected, participant => {
        ensureLiveKitParticipantTile(participant, false);
      });
      room.on(sdk.RoomEvent.DataReceived, (payload, participant) => {
        if (role !== 'teacher' || !participant) return;
        try {
          const message = JSON.parse(new TextDecoder().decode(payload));
          if (message?.type !== 'ecdn-meeting-tab-state' || !['away', 'back'].includes(message.state)) return;
          const identity = participant.identity || 'student';
          const previous = meetingAttentionState.get(identity);
          const item = {
            name: participant.name || identity,
            away: message.state === 'away',
            count: (previous?.count || 0) + (message.state === 'away' && !previous?.away ? 1 : 0),
            changedAt: Number.isFinite(message.at) ? message.at : Date.now()
          };
          meetingAttentionState.set(identity, item);
          meetingAttentionUnread += 1;
          renderMeetingAttention();
          setNotice(root, item.away ? `${item.name} vừa rời tab họp.` : `${item.name} đã quay lại tab họp.`, item.away ? 'error' : 'success');
        } catch (error) {
          console.warn('Bỏ qua dữ liệu trạng thái tab không hợp lệ:', error);
        }
      });
      room.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
        attachLiveKitTrack(track, participant, false);
      });
      room.on(sdk.RoomEvent.TrackUnsubscribed, track => removeLiveKitTrack(track));
      room.on(sdk.RoomEvent.ParticipantDisconnected, participant => {
        const tile = meetingFrame?.querySelector(`[data-participant="${CSS.escape(participant.identity)}"]`);
        tile?.remove();
      });
      room.on(sdk.RoomEvent.Disconnected, () => {
        if (livekitRoom === room) {
          livekitRoom = null;
          if (!closingMeetingLocally) {
            if (meetingFrame) meetingFrame.replaceChildren();
            if (meetingPanel) meetingPanel.hidden = true;
            setNotice(root, "Kết nối phòng họp đã kết thúc.");
          }
        }
      });
      await room.connect(meeting.serverUrl, meeting.token);
      buildLiveKitControls(room, sdk);

      // Render participant identity tiles even when their cameras are off.
      ensureLiveKitParticipantTile(room.localParticipant, true);
      for (const participant of room.remoteParticipants.values()) {
        ensureLiveKitParticipantTile(participant, false);
        for (const publication of participant.trackPublications.values()) {
          // A teacher rejoining after reload must resubscribe to tracks already
          // published by participants who were in the room before this client.
          if (typeof publication.setSubscribed === "function" && !publication.isSubscribed) {
            try { publication.setSubscribed(true); }
            catch (error) { console.warn("Không thể đăng ký lại LiveKit track:", error); }
          }
          if (publication.track) attachLiveKitTrack(publication.track, participant, false);
        }
      }
      for (const publication of room.localParticipant.trackPublications.values()) {
        if (publication.track) attachLiveKitTrack(publication.track, room.localParticipant, true);
      }
      setNotice(root, "Đã tham gia cuộc họp lớp.", "success");
    } catch (error) {
      await closeLocalMeeting();
      setNotice(root, error.message || "Không thể tham gia cuộc họp LiveKit.", "error");
    } finally {
      if (meetingJoinButton) meetingJoinButton.disabled = false;
    }
  }

  async function startGroupMeeting() {
    if (role !== "teacher" || state.mode !== "group" || !state.group?.classId) return;
    if (meetingStartButton) meetingStartButton.disabled = true;
    try {
      const data = await chatApi("/chat/groups/livekit/meeting/start", getMeetingPayload());
      state.meeting = {
        active: true,
        roomSlug: data.meeting?.roomName || "",
        roomName: data.meeting?.roomName || "",
        provider: "livekit",
        startedAt: data.meeting?.startedAt || null,
        startedBy: data.meeting?.startedBy || state.uid
      };
      setMeetingControls();
      await publishChatSignal(`meeting-start-${Date.now()}`);
      await joinGroupMeeting();
    } catch (error) {
      setNotice(root, error.message || "Không thể bắt đầu cuộc họp LiveKit.", "error");
    } finally {
      if (meetingStartButton) meetingStartButton.disabled = false;
    }
  }

  async function endGroupMeeting() {
    if (role !== "teacher" || state.mode !== "group" || !state.group?.classId) return;
    if (!window.confirm("Kết thúc cuộc họp cho toàn bộ thành viên lớp?")) return;
    if (meetingEndButton) meetingEndButton.disabled = true;
    try {
      await chatApi("/chat/groups/livekit/meeting/end", getMeetingPayload());
      await closeLocalMeeting();
      state.meeting = { active: false, roomSlug: "", roomName: "", provider: "livekit", startedAt: null };
      setMeetingControls();
      await publishChatSignal(`meeting-end-${Date.now()}`);
      setNotice(root, "Đã kết thúc cuộc họp cho toàn bộ lớp.", "success");
    } catch (error) {
      setNotice(root, error.message || "Không thể kết thúc cuộc họp LiveKit.", "error");
    } finally {
      if (meetingEndButton) meetingEndButton.disabled = false;
    }
  }

  function validateChatAttachmentFile(file) {
    if (!(file instanceof File) || file.size <= 0) throw new Error("Tệp được chọn không hợp lệ.");
    const mime = String(file.type || "application/octet-stream").toLowerCase();
    let limit = 20 * 1024 * 1024;
    let label = "20 MB";
    if (mime.startsWith("image/")) { limit = 15 * 1024 * 1024; label = "15 MB"; }
    else if (mime.startsWith("video/")) { limit = 80 * 1024 * 1024; label = "80 MB"; }
    if (file.size > limit) throw new Error(`Tệp vượt giới hạn ${label}.`);
    return file;
  }

  async function sendAttachment(file) {
    if (!state.activeTarget || state.busy) return;
    try { validateChatAttachmentFile(file); }
    catch (error) { setNotice(root, error.message, "error"); return; }

    state.busy = true;
    setComposerEnabled(root, false);
    setNotice(root, `Đang tải “${file.name}” lên Google Drive...`);
    let uploaded = null;
    try {
      uploaded = await uploadChatAttachment(file);
      const payload = {
        role,
        mode: state.mode,
        fileId: uploaded.id,
        ...(state.replyTo ? { replyToMessageId: state.replyTo.messageId } : {})
      };
      if (state.mode === "group") {
        if (role === "teacher") payload.classId = state.group.classId;
      } else {
        payload.conversationId = state.conversation.conversationId;
      }
      const result = await chatApi("/chat/attachments/send", payload);
      await publishChatSignal(result.message?.messageId);
      clearReplyContext();
      closeStickerPicker();
      const refreshed = await refreshMessages(true);
      setNotice(root, refreshed ? `Đã gửi tệp “${file.name}”.` : "Đã gửi tệp, nhưng chưa tải lại được lịch sử.", refreshed ? "success" : "error");
    } catch (error) {
      console.error("Gửi tệp Chat thất bại:", error);
      const extra = uploaded?.id ? " Tệp đã được tải lên Drive trong thư mục của anh; tin nhắn chưa được xác nhận." : "";
      setNotice(root, `${error.message || "Không thể gửi tệp."}${extra}`, "error");
    } finally {
      state.busy = false;
      if (fileInput) fileInput.value = "";
      setComposerEnabled(root, Boolean(state.activeTarget));
      input.focus();
    }
  }

  function clearReplyContext() {
    state.replyTo = null;
    if (replyBar) replyBar.hidden = true;
    const title = el(root, "[data-chat-reply-title]");
    const preview = el(root, "[data-chat-reply-preview]");
    if (title) title.textContent = "";
    if (preview) preview.textContent = "";
  }

  function setReplyContext(message) {
    if (!message || message.recalled) return;
    const senderName = message.senderUid === state.uid
      ? "Bạn"
      : (message.senderName || (message.senderRole === "teacher" ? "Giáo viên" : "Sinh viên"));
    const preview = attachmentPreviewText(message).slice(0, 180);
    state.replyTo = {
      messageId: message.messageId,
      senderName,
      preview
    };
    const title = el(root, "[data-chat-reply-title]");
    const text = el(root, "[data-chat-reply-preview]");
    if (title) title.textContent = `Đang trả lời ${senderName}`;
    if (text) text.textContent = preview;
    if (replyBar) replyBar.hidden = false;
    closeStickerPicker();
    input.focus();
  }

  function closeStickerPicker() {
    if (stickerPicker) stickerPicker.hidden = true;
    if (stickerToggle) stickerToggle.setAttribute("aria-expanded", "false");
  }

  function buildStickerPicker() {
    if (!stickerPicker || stickerPicker.dataset.ready === "true") return;
    stickerPicker.replaceChildren();
    const heading = document.createElement("div");
    heading.className = "ec-chat-sticker-heading";
    heading.textContent = "Chọn sticker";
    const grid = document.createElement("div");
    grid.className = "ec-chat-sticker-grid";
    for (const sticker of CHAT_STICKERS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ec-chat-sticker-option";
      button.dataset.chatStickerId = sticker.id;
      button.title = sticker.label;
      const emoji = document.createElement("span");
      emoji.textContent = sticker.emoji;
      const label = document.createElement("small");
      label.textContent = sticker.label;
      button.append(emoji, label);
      grid.appendChild(button);
    }
    stickerPicker.append(heading, grid);
    stickerPicker.dataset.ready = "true";
  }

  async function loadClasses() {
    if (state.classes.length) return state.classes;
    const data = await chatApi("/chat/classes", {});
    state.classes = Array.isArray(data.classes) ? data.classes : [];
    return state.classes;
  }

  function setModeLabels() {
    const group = state.mode === "group";
    el(root, "[data-chat-picker-label]").textContent = group
      ? (role === "teacher" ? "Chọn lớp" : "Lớp của bạn")
      : (role === "teacher" ? "Chọn lớp" : "Chọn giáo viên");
    el(root, "[data-chat-list-heading]").textContent = group
      ? (role === "teacher" ? "Thành viên lớp" : "Phòng Chat của bạn")
      : (role === "teacher" ? "Sinh viên trong lớp" : "Danh sách giáo viên");
    search.disabled = false;
    search.value = "";
    search.placeholder = group
      ? (role === "teacher" ? "Tìm sinh viên trong lớp..." : "Tìm trong cuộc trò chuyện...")
      : (role === "teacher" ? "Tìm sinh viên..." : "Tìm giáo viên...");
  }

  function resetActiveChat() {
    stopChatSignalListener();
    closeLocalMeeting();
    state.meeting = { active: false, roomSlug: "", startedAt: null };
    setMeetingControls();
    state.group = null;
    state.groupMembers = [];
    state.conversation = null;
    state.activeTarget = null;
    state.messages = [];
    state.cursor = null;
    state.hasMore = false;
    clearReplyContext();
    closeStickerPicker();
    el(root, "[data-chat-load-older]").hidden = true;
    setComposerEnabled(root, false);
  }

  function renderPeople(items, kind, activeId = "") {
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(makeListEmpty(kind === "student" ? "Chưa có sinh viên thuộc lớp này." : "Chưa có giáo viên khả dụng."));
      return;
    }
    for (const item of items) list.appendChild(makePersonButton(item, kind, activeId, paintChatAvatar));
  }

  async function loadGroupMessages(operation) {
    const payload = { role };
    if (role === "teacher") payload.classId = state.group.classId;
    const data = await chatApi("/chat/groups/messages/list", payload);
    if (operation !== state.operation) return;
    state.messages = (data.messages || []).slice().reverse();
    state.cursor = data.nextCursor || null;
    state.hasMore = Boolean(data.hasMore);
    renderMessages(root, state, false, paintChatAvatar, renderAttachmentMessage);
    el(root, "[data-chat-load-older]").hidden = !state.hasMore;
  }

  async function openGroup(classId = "") {
    if (state.busy) {
      setNotice(root, "Vui lòng chờ gửi xong tin nhắn hoặc tệp trước khi đổi phòng.", "error");
      return;
    }
    if (role === "teacher" && !classId) return;
    const operation = ++state.operation;
    resetActiveChat();
    setNotice(root, "Đang mở phòng Chat nhóm lớp...");
    try {
      const payload = role === "teacher" ? { role, classId } : { role };
      const data = await chatApi("/chat/groups/open", payload);
      if (operation !== state.operation) return;

      state.group = data.group;
      state.groupMembers = Array.isArray(data.members) ? data.members : [];
      state.activeTarget = {
        type: "group",
        id: state.group.classId,
        name: state.group.className
      };
      if (role === "teacher") {
        state.selectedGroupClassId = state.group.classId;
        renderTeacherGroupMembers(root, state.groupMembers, paintChatAvatar);
        el(root, "[data-chat-sidebar-foot]").textContent = `${data.studentCount ?? state.groupMembers.length} sinh viên trong lớp`;
      } else {
        list.replaceChildren(makeListEmpty("Đây là phòng trao đổi chung của lớp. Mọi thành viên hợp lệ đều có thể đọc tin nhắn."));
        el(root, "[data-chat-sidebar-foot]").textContent = "Phòng Chat chung của lớp bạn";
        fillSelect(select, state.group.className, [], "");
        select.disabled = true;
      }

      updateRoom(
        root,
        state,
        state.group.className,
        role === "teacher" ? `${state.groupMembers.length} sinh viên · Phòng Chat chung của lớp` : "Phòng Chat chung · Chỉ thành viên cùng lớp",
        "👥"
      );
      await loadGroupMessages(operation);
      if (operation !== state.operation) return;
      await refreshMeetingState();
      startChatSignalListener();
      setNotice(root, "Đã kết nối phòng Chat nhóm lớp · Nhận tin mới tự động.", "success");
    } catch (error) {
      console.error("Mở Chat nhóm thất bại:", error);
      showEmpty(root, "Không mở được phòng Chat", error.message || "Vui lòng thử lại.");
      setNotice(root, error.message || "Không thể mở phòng Chat nhóm.", "error");
    }
  }

  async function loadTeacherStudents(classId) {
    if (state.busy) {
      setNotice(root, "Vui lòng chờ gửi xong tin nhắn hoặc tệp trước khi đổi danh sách.", "error");
      return;
    }
    const operation = ++state.operation;
    resetActiveChat();
    state.students = [];
    state.selectedPrivateClassId = classId;
    list.replaceChildren(makeListEmpty("Đang tải danh sách sinh viên..."));
    el(root, "[data-chat-sidebar-foot]").textContent = "";
    try {
      const data = await chatApi("/chat/students", { classId });
      if (operation !== state.operation) return;
      state.students = Array.isArray(data.students) ? data.students : [];
      renderPeople(state.students, "student");
      el(root, "[data-chat-sidebar-foot]").textContent = `${state.students.length} sinh viên · Chọn một người để chat riêng`;
      showEmpty(root, "Chat riêng", "Chọn một sinh viên trong danh sách để mở cuộc trò chuyện riêng.");
      setNotice(root, "Đã tải danh sách sinh viên.", "success");
      applySearch();
    } catch (error) {
      if (operation !== state.operation) return;
      console.error("Tải danh sách sinh viên thất bại:", error);
      list.replaceChildren(makeListEmpty(error.message || "Không tải được danh sách sinh viên."));
      setNotice(root, error.message || "Không thể tải danh sách sinh viên.", "error");
    }
  }

  async function loadTeachers() {
    if (state.busy) {
      setNotice(root, "Vui lòng chờ gửi xong tin nhắn hoặc tệp trước khi đổi danh sách.", "error");
      return;
    }
    const operation = ++state.operation;
    resetActiveChat();
    list.replaceChildren(makeListEmpty("Đang tải danh sách giáo viên..."));
    el(root, "[data-chat-sidebar-foot]").textContent = "";
    try {
      state.teachers = await loadStudentTeachers();
      if (operation !== state.operation) return;
      renderPeople(state.teachers, "teacher");
      fillSelect(select, "Chọn giáo viên", state.teachers.map((teacher) => ({ value: teacher.uid, label: teacher.fullName })));
      el(root, "[data-chat-sidebar-foot]").textContent = `${state.teachers.length} giáo viên đang hoạt động`;
      showEmpty(root, "Chat riêng", "Chọn giáo viên để mở cuộc trò chuyện riêng. Chỉ hai người nhìn thấy nội dung trao đổi.");
      setNotice(root, "Đã tải danh sách giáo viên.", "success");
      applySearch();
    } catch (error) {
      if (operation !== state.operation) return;
      console.error("Tải danh sách giáo viên thất bại:", error);
      list.replaceChildren(makeListEmpty(error.message || "Không tải được danh sách giáo viên."));
      setNotice(root, error.message || "Không thể tải danh sách giáo viên.", "error");
    }
  }

  async function openPrivate(target) {
    if (state.busy) {
      setNotice(root, "Vui lòng chờ gửi xong tin nhắn hoặc tệp trước khi đổi cuộc trò chuyện.", "error");
      return;
    }
    if (!target) return;
    if (role === "teacher" && !state.selectedPrivateClassId) {
      setNotice(root, "Vui lòng chọn lớp trước.", "error");
      return;
    }

    const operation = ++state.operation;
    resetActiveChat();
    setNotice(root, "Đang mở cuộc trò chuyện riêng...");
    try {
      const payload = role === "teacher"
        ? { role, studentUid: target.uid, classId: state.selectedPrivateClassId }
        : { role, teacherUid: target.uid };
      const data = await chatApi("/chat/conversations/open", payload);
      if (operation !== state.operation) return;

      state.conversation = data.conversation;
      state.activeTarget = {
        type: "private",
        id: target.uid,
        name: target.fullName || (role === "teacher" ? "Sinh viên" : "Giáo viên"),
        avatarRole: role === "teacher" ? "student" : "teacher",
        avatarUid: target.uid
      };
      list.querySelectorAll("[data-chat-person]").forEach((node) => {
        node.classList.toggle("is-active", node.dataset.chatPersonId === target.uid);
      });
      updateRoom(
        root,
        state,
        state.activeTarget.name,
        "Cuộc trò chuyện riêng · Chỉ giáo viên và sinh viên này được xem",
        "🔒",
        "Đang hoạt động",
        {
          role: state.activeTarget.avatarRole,
          uid: state.activeTarget.avatarUid,
          name: state.activeTarget.name
        },
        paintChatAvatar
      );
      await loadPrivateMessages(operation);
      if (operation !== state.operation) return;
      startChatSignalListener();
      setNotice(root, "Đã mở Chat riêng · Nhận tin mới tự động.", "success");
    } catch (error) {
      if (operation !== state.operation) return;
      console.error("Mở Chat riêng thất bại:", error);
      showEmpty(root, "Không mở được Chat riêng", error.message || "Vui lòng thử lại.");
      setNotice(root, error.message || "Không thể mở cuộc trò chuyện riêng.", "error");
    }
  }

  async function loadPrivateMessages(operation) {
    const data = await chatApi("/chat/messages/list", {
      role,
      conversationId: state.conversation.conversationId,
      cursor: null
    });
    if (operation !== state.operation) return;
    state.messages = (data.messages || []).slice().reverse();
    state.cursor = data.nextCursor || null;
    state.hasMore = Boolean(data.hasMore);
    renderMessages(root, state, false, paintChatAvatar, renderAttachmentMessage);
    el(root, "[data-chat-load-older]").hidden = !state.hasMore;
  }

  async function refreshMessages(force = false) {
    if (!state.activeTarget || (state.busy && !force)) return false;
    const operation = ++state.operation;
    const button = el(root, "[data-chat-refresh]");
    button.disabled = true;
    let success = false;
    try {
      if (state.mode === "group") {
        await loadGroupMessages(operation);
        await refreshMeetingState();
      } else await loadPrivateMessages(operation);
      success = true;
      setNotice(root, "Đã tải tin nhắn mới nhất.", "success");
    } catch (error) {
      console.error("Tải tin nhắn mới thất bại:", error);
      setNotice(root, error.message || "Không thể tải tin nhắn mới.", "error");
    } finally {
      button.disabled = false;
    }
    return success;
  }

  async function loadOlderMessages() {
    if (!state.activeTarget || !state.cursor || !state.hasMore || state.busy) return;
    const operation = state.operation;
    const button = el(root, "[data-chat-load-older]");
    button.disabled = true;
    try {
      let data;
      if (state.mode === "group") {
        const payload = { role, cursor: state.cursor };
        if (role === "teacher") payload.classId = state.group.classId;
        data = await chatApi("/chat/groups/messages/list", payload);
      } else {
        data = await chatApi("/chat/messages/list", {
          role,
          conversationId: state.conversation.conversationId,
          cursor: state.cursor
        });
      }
      if (operation !== state.operation) return;
      const older = (data.messages || []).slice().reverse();
      const known = new Set(state.messages.map((message) => message.messageId));
      state.messages = older.filter((message) => !known.has(message.messageId)).concat(state.messages);
      state.cursor = data.nextCursor || null;
      state.hasMore = Boolean(data.hasMore);
      renderMessages(root, state, true, paintChatAvatar, renderAttachmentMessage);
      button.hidden = !state.hasMore;
    } catch (error) {
      console.error("Tải tin nhắn cũ thất bại:", error);
      setNotice(root, error.message || "Không thể tải tin nhắn cũ.", "error");
    } finally {
      button.disabled = false;
    }
  }

  async function sendMessage(stickerId = "") {
    if (!state.activeTarget || state.busy) return;
    const isSticker = Boolean(stickerId);
    const text = input.value;
    if (!isSticker && !text.trim()) return;
    if (!isSticker && text.length > CHAT_MAX_LENGTH) {
      setNotice(root, "Tin nhắn vượt quá 4.000 ký tự.", "error");
      return;
    }

    state.busy = true;
    setComposerEnabled(root, false);
    setNotice(root, isSticker ? "Đang gửi sticker..." : "Đang gửi tin nhắn...");
    try {
      const payload = {
        role,
        type: isSticker ? "sticker" : "text",
        text: isSticker ? "" : text,
        ...(isSticker ? { stickerId } : {}),
        ...(state.replyTo ? { replyToMessageId: state.replyTo.messageId } : {})
      };

      let sendResult;
      if (state.mode === "group") {
        if (role === "teacher") payload.classId = state.group.classId;
        sendResult = await chatApi("/chat/groups/messages/send", payload);
      } else {
        payload.conversationId = state.conversation.conversationId;
        sendResult = await chatApi("/chat/messages/send", payload);
      }

      await publishChatSignal(sendResult.message?.messageId);
      if (!isSticker) {
        input.value = "";
        input.style.height = "auto";
      }
      clearReplyContext();
      closeStickerPicker();
      const refreshed = await refreshMessages(true);
      setNotice(
        root,
        refreshed ? (isSticker ? "Đã gửi sticker." : "Đã gửi tin nhắn.") : "Đã gửi, nhưng chưa tải lại được lịch sử.",
        refreshed ? "success" : "error"
      );
    } catch (error) {
      console.error("Gửi tin nhắn/sticker thất bại:", error);
      setNotice(root, error.message || "Không thể gửi tin nhắn.", "error");
    } finally {
      state.busy = false;
      setComposerEnabled(root, Boolean(state.activeTarget));
      if (!isSticker) input.focus();
    }
  }

  function getMessageActionPayload(messageId, extra = {}) {
    const payload = { role, messageId, ...extra };
    if (state.mode === "group") {
      if (role === "teacher") payload.classId = state.group.classId;
    } else {
      payload.conversationId = state.conversation.conversationId;
    }
    return payload;
  }

  async function performMessageAction(action, message) {
    if (!message || state.busy) return;
    if (action === "reply") {
      setReplyContext(message);
      return;
    }

    if (action === "recall" && !window.confirm("Bạn có chắc muốn thu hồi tin nhắn này không?")) return;

    state.busy = true;
    const actions = root.querySelectorAll(`[data-chat-message-id="${CSS.escape(message.messageId)}"] [data-chat-message-action]`);
    actions.forEach((button) => { button.disabled = true; });
    try {
      let path;
      let payload;
      if (action === "like") {
        path = state.mode === "group" ? "/chat/groups/messages/like" : "/chat/messages/like";
        payload = getMessageActionPayload(message.messageId, { liked: !message.likedByMe });
      } else if (action === "recall") {
        path = state.mode === "group" ? "/chat/groups/messages/recall" : "/chat/messages/recall";
        payload = getMessageActionPayload(message.messageId);
      } else {
        return;
      }

      await chatApi(path, payload);
      await publishChatSignal(message.messageId);
      await refreshMessages(true);
      setNotice(root, action === "like" ? (message.likedByMe ? "Đã bỏ Like." : "Đã thả Like.") : "Đã thu hồi tin nhắn.", "success");
    } catch (error) {
      console.error("Thao tác tin nhắn thất bại:", action, error);
      setNotice(root, error.message || "Không thể thực hiện thao tác.", "error");
    } finally {
      state.busy = false;
      setComposerEnabled(root, Boolean(state.activeTarget));
      root.querySelectorAll("[data-chat-message-action]").forEach((button) => { button.disabled = false; });
    }
  }

  async function switchMode(mode) {
    if (state.busy) {
      setNotice(root, "Vui lòng chờ gửi xong tin nhắn hoặc tệp trước khi chuyển chế độ Chat.", "error");
      return;
    }
    state.mode = mode === "private" ? "private" : "group";
    root.querySelectorAll("[data-chat-mode]").forEach((button) => {
      const active = button.dataset.chatMode === state.mode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    setModeLabels();
    resetActiveChat();
    el(root, "[data-chat-sidebar-foot]").textContent = "";
    const op = ++state.operation;

    if (role === "teacher") {
      const classes = await loadClasses();
      if (op !== state.operation) return;
      fillSelect(
        select,
        "Chọn lớp",
        classes.map((item) => ({ value: item.id, label: item.name })),
        state.mode === "group" ? state.selectedGroupClassId : state.selectedPrivateClassId
      );
      if (state.mode === "group") {
        showEmpty(root, "Chat nhóm lớp", "Chọn lớp để mở phòng trò chuyện chung. Tin nhắn trong phòng được chia sẻ với các thành viên hợp lệ của lớp.");
        list.replaceChildren(makeListEmpty("Chọn lớp để xem danh sách thành viên."));
        if (select.value) await openGroup(select.value);
      } else {
        showEmpty(root, "Chat riêng", "Chọn lớp, sau đó chọn một sinh viên để trò chuyện riêng.");
        list.replaceChildren(makeListEmpty("Chọn lớp để tải danh sách sinh viên."));
        if (select.value) await loadTeacherStudents(select.value);
      }
    } else if (state.mode === "group") {
      select.replaceChildren(makeOption("", "Lớp của bạn đang được xác định..."));
      select.disabled = true;
      showEmpty(root, "Chat nhóm lớp", "Đang xác định lớp từ hồ sơ sinh viên...");
      await openGroup();
    } else {
      select.disabled = true;
      select.replaceChildren(makeOption("", "Đang tải danh sách giáo viên..."));
      showEmpty(root, "Chat riêng", "Chọn giáo viên để mở cuộc trò chuyện riêng.");
      await loadTeachers();
    }
  }

  function applySearch() {
    const query = search.value.trim().toLocaleLowerCase("vi");
    list.querySelectorAll("[data-chat-person]").forEach((node) => {
      const text = node.textContent.toLocaleLowerCase("vi");
      node.hidden = Boolean(query) && !text.includes(query);
    });
    list.querySelectorAll(".ec-chat-member-row").forEach((node) => {
      const text = node.textContent.toLocaleLowerCase("vi");
      node.hidden = Boolean(query) && !text.includes(query);
    });
  }

  root.querySelectorAll("[data-chat-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      switchMode(button.dataset.chatMode).catch((error) => {
        console.error("Chuyển chế độ Chat thất bại:", error);
        setNotice(root, error.message || "Không thể chuyển chế độ Chat.", "error");
      });
    }, { signal });
  });

  select.addEventListener("change", () => {
    if (state.busy) return;
    const selected = select.value;
    if (!selected) return;
    if (state.mode === "group" && role === "teacher") {
      openGroup(selected);
    } else if (state.mode === "private" && role === "teacher") {
      loadTeacherStudents(selected);
    } else if (state.mode === "private" && role === "student") {
      const teacher = state.teachers.find((item) => item.uid === selected);
      if (teacher) openPrivate({ uid: teacher.uid, fullName: teacher.fullName });
    }
  }, { signal });

  list.addEventListener("click", (event) => {
    if (state.busy) return;
    const button = event.target.closest("[data-chat-person]");
    if (!button) return;
    const uid = button.dataset.chatPersonId;
    if (state.mode !== "private") return;
    if (role === "teacher") {
      const student = state.students.find((item) => item.uid === uid);
      if (student) openPrivate({ uid: student.uid, fullName: student.fullName });
    } else {
      const teacher = state.teachers.find((item) => item.uid === uid);
      if (teacher) {
        select.value = teacher.uid;
        openPrivate({ uid: teacher.uid, fullName: teacher.fullName });
      }
    }
  }, { signal });

  search.addEventListener("input", applySearch, { signal });
  document.addEventListener("visibilitychange", handleChatVisibilityChange, { signal });
  document.addEventListener("visibilitychange", handleMeetingVisibilityChange, { signal });
  el(root, "[data-chat-refresh]").addEventListener("click", refreshMessages, { signal });
  el(root, "[data-chat-load-older]").addEventListener("click", loadOlderMessages, { signal });

  el(root, "[data-chat-messages]").addEventListener("click", (event) => {
    const button = event.target.closest("[data-chat-message-action]");
    if (!button) return;
    const message = state.messages.find((item) => item.messageId === button.dataset.chatMessageId);
    if (message) void performMessageAction(button.dataset.chatMessageAction, message);
  }, { signal });

  if (replyBar) {
    el(replyBar, "[data-chat-reply-cancel]").addEventListener("click", clearReplyContext, { signal });
  }

  if (attachButton && fileInput) {
    attachButton.addEventListener("click", () => fileInput.click(), { signal });
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) void sendAttachment(file);
    }, { signal });
  }

  if (meetingStartButton) meetingStartButton.addEventListener("click", startGroupMeeting, { signal });
  if (meetingJoinButton) meetingJoinButton.addEventListener("click", joinGroupMeeting, { signal });
  if (meetingEndButton) meetingEndButton.addEventListener("click", endGroupMeeting, { signal });
  const meetingLeaveButton = el(root, "[data-chat-meeting-leave]");
  if (meetingLeaveButton) {
    meetingLeaveButton.addEventListener("click", () => {
      closeLocalMeeting();
      setNotice(root, "Bạn đã rời phòng họp. Cuộc họp vẫn tiếp tục cho các thành viên khác.");
    }, { signal });
  }

  if (stickerToggle && stickerPicker) {
    buildStickerPicker();
    stickerToggle.addEventListener("click", () => {
      const willOpen = stickerPicker.hidden;
      stickerPicker.hidden = !willOpen;
      stickerToggle.setAttribute("aria-expanded", String(willOpen));
    }, { signal });
    stickerPicker.addEventListener("click", (event) => {
      const button = event.target.closest("[data-chat-sticker-id]");
      if (!button) return;
      void sendMessage(button.dataset.chatStickerId);
    }, { signal });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
  }, { signal });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }, { signal });
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }, { signal });

  setModeLabels();
  setMeetingControls();
  setComposerEnabled(root, false);
  if (role === "teacher") {
    try {
      const classes = await loadClasses();
      fillSelect(select, "Chọn lớp", classes.map((item) => ({ value: item.id, label: item.name })));
      list.replaceChildren(makeListEmpty("Chọn lớp để mở phòng Chat nhóm."));
      showEmpty(root, "Chat nhóm lớp", "Chọn lớp để mở phòng trò chuyện chung. Tin nhắn trong phòng được chia sẻ với các thành viên hợp lệ của lớp.");
      if (!classes.length) setNotice(root, "Danh mục lớp chưa có dữ liệu.", "error");
    } catch (error) {
      console.error("Tải danh mục lớp thất bại:", error);
      fillSelect(select, "Không tải được danh sách lớp", []);
      list.replaceChildren(makeListEmpty(error.message || "Không tải được danh sách lớp."));
      setNotice(root, error.message || "Không thể tải danh sách lớp.", "error");
    }
  } else {
    await openGroup();
  }

  return () => {
    state.operation++;
    chatDisposed = true;
    stopChatSignalListener();
    controller.abort();
    closeLocalMeeting();
    for (const objectUrl of avatarBlobUrls) URL.revokeObjectURL(objectUrl);
    avatarBlobUrls.clear();
    for (const objectUrl of attachmentBlobUrls) URL.revokeObjectURL(objectUrl);
    attachmentBlobUrls.clear();
    attachmentUrlCache.clear();
    attachmentPending.clear();
    avatarUrlCache.clear();
    avatarMetaCache.clear();
    avatarPending.clear();
  };
}

export { chatApi };
