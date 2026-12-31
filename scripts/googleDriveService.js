import { auth } from "./firebaseConfig.js";

const GOOGLE_DRIVE_API =
  "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

const ALLOWED_ROLES = ["Admin", "Teacher", "Student"];

async function getAuthHeaders(extra = {}) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Bạn cần đăng nhập trước khi sử dụng Google Drive.");
  }

  const token = await user.getIdToken();

  return {
    Authorization: `Bearer ${token}`,
    ...extra
  };
}

async function readJsonResponse(response) {
  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error(`Worker trả về dữ liệu không hợp lệ (HTTP ${response.status}).`);
  }

  if (!response.ok || result?.success === false) {
    const error = new Error(
      result?.message || `Yêu cầu Google Drive thất bại (HTTP ${response.status}).`
    );
    error.status = response.status;
    throw error;
  }

  return result;
}

function validateTarget(role, category) {
  if (!ALLOWED_ROLES.includes(role)) {
    throw new Error("Vai trò Google Drive không hợp lệ.");
  }

  if (!category || typeof category !== "string") {
    throw new Error("Chưa xác định danh mục Google Drive.");
  }
}

// =====================================================
// UPLOAD
// =====================================================

export async function uploadGoogleDriveFile(file, { role, category } = {}) {
  if (!(file instanceof File) || file.size <= 0) {
    throw new Error("Tệp tải lên không hợp lệ.");
  }

  validateTarget(role, category);

  const headers = await getAuthHeaders();
  const formData = new FormData();

  formData.append("role", role);
  formData.append("category", category);
  formData.append("file", file, file.name);

  const response = await fetch(`${GOOGLE_DRIVE_API}/google-drive/upload`, {
    method: "POST",
    headers,
    body: formData
  });

  const result = await readJsonResponse(response);

  if (!result.file?.id) {
    throw new Error("Google Drive không trả về mã tệp.");
  }

  return result.file;
}



// =====================================================
// GOOGLE DRIVE TEST - CHỈ ADMIN
// =====================================================

export async function uploadGoogleDriveTestFile(file) {
  if (!(file instanceof File) || file.size <= 0) {
    throw new Error("Tệp kiểm thử không hợp lệ.");
  }

  const headers = await getAuthHeaders();
  const formData = new FormData();

  formData.append("file", file, file.name);

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/upload-test`,
    {
      method: "POST",
      headers,
      body: formData
    }
  );

  const result = await readJsonResponse(response);

  if (!result.file?.id) {
    throw new Error("Worker không trả về mã tệp kiểm thử.");
  }

  return result.file;
}

// =====================================================
// DOWNLOAD TEST - CHỈ ADMIN
// =====================================================

export async function getGoogleDriveTestFileBlob(fileId) {
  if (!fileId) {
    throw new Error("Thiếu mã tệp kiểm thử.");
  }

  const params = new URLSearchParams({ fileId });
  const headers = await getAuthHeaders();

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/download-test?${params}`,
    {
      method: "GET",
      headers,
      cache: "no-store"
    }
  );

  if (!response.ok) {
    let message = `Không thể tải tệp kiểm thử (HTTP ${response.status}).`;

    try {
      const data = await response.json();
      message = data.message || message;
    } catch {}

    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return await response.blob();
}


// =====================================================
// DELETE TEST - CHỈ ADMIN
// =====================================================

export async function deleteGoogleDriveTestFile(fileId) {
  if (!fileId) {
    throw new Error("Thiếu mã tệp kiểm thử cần xóa.");
  }

  const headers = await getAuthHeaders({
    "Content-Type": "application/json"
  });

  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/delete-test`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ fileId })
    }
  );

  return await readJsonResponse(response);
}

// =====================================================
// LIST + PAGINATION
// =====================================================

export async function listGoogleDriveFiles({
  role,
  category,
  pageToken = ""
} = {}) {
  validateTarget(role, category);

  const params = new URLSearchParams({ role, category });
  if (pageToken) params.set("pageToken", pageToken);

  const headers = await getAuthHeaders();
  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/list?${params}`,
    { headers }
  );

  return await readJsonResponse(response);
}

// =====================================================
// DOWNLOAD / READ AS BLOB
// =====================================================

export async function getGoogleDriveFileBlob({
  role,
  category,
  fileId,
  disposition = "inline"
} = {}) {
  validateTarget(role, category);

  if (!fileId) throw new Error("Thiếu mã tệp Google Drive.");

  const params = new URLSearchParams({
    role,
    category,
    fileId,
    disposition: disposition === "attachment" ? "attachment" : "inline"
  });

  const headers = await getAuthHeaders();
  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/download?${params}`,
    { headers }
  );

  if (!response.ok) {
    let message = `Không thể đọc tệp Google Drive (HTTP ${response.status}).`;
    try {
      const errorData = await response.json();
      message = errorData.message || message;
    } catch {}
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return await response.blob();
}

// =====================================================
// RENAME / REPLACE CONTENT
// =====================================================

export async function updateGoogleDriveFile({
  role,
  category,
  fileId,
  name = "",
  file = null
} = {}) {
  validateTarget(role, category);

  if (!fileId) throw new Error("Thiếu mã tệp cần cập nhật.");
  if (!String(name || "").trim() && !(file instanceof File)) {
    throw new Error("Chưa có nội dung cập nhật.");
  }

  const headers = await getAuthHeaders();
  const formData = new FormData();

  formData.append("role", role);
  formData.append("category", category);
  formData.append("fileId", fileId);

  if (String(name || "").trim()) {
    formData.append("name", String(name).trim());
  }

  if (file instanceof File) {
    formData.append("file", file, file.name);
  }

  const response = await fetch(`${GOOGLE_DRIVE_API}/google-drive/update`, {
    method: "POST",
    headers,
    body: formData
  });

  return await readJsonResponse(response);
}

// =====================================================
// DELETE
// =====================================================

export async function deleteGoogleDriveFile({
  role,
  category,
  fileId
} = {}) {
  validateTarget(role, category);

  if (!fileId) throw new Error("Thiếu mã tệp cần xóa.");

  const headers = await getAuthHeaders({
    "Content-Type": "application/json"
  });

  const response = await fetch(`${GOOGLE_DRIVE_API}/google-drive/delete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ role, category, fileId })
  });

  return await readJsonResponse(response);
}

// Xóa media thuộc đề thi: Worker kiểm tra quyền sở hữu và tham chiếu ở đề khác.
export async function deleteTeacherExamMedia({ examId = "", fileId } = {}) {
  if (!fileId) throw new Error("Thiếu mã media cần xóa.");

  const headers = await getAuthHeaders({
    "Content-Type": "application/json"
  });

  const response = await fetch(`${GOOGLE_DRIVE_API}/teacher-exam-media-delete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ examId, fileId })
  });

  return await readJsonResponse(response);
}

// =====================================================
// CHAT ATTACHMENTS
// Tệp Chat được lưu trong thư mục Chat/UID_<uid> của chủ sở hữu.
// Media Worker và Chat Worker kiểm tra thành viên trước khi cấp tải.
// =====================================================

export async function uploadChatAttachment(file) {
  if (!(file instanceof File) || file.size <= 0) {
    throw new Error("Tệp đính kèm không hợp lệ.");
  }

  const headers = await getAuthHeaders();
  const formData = new FormData();
  formData.append("file", file, file.name);

  const response = await fetch(`${GOOGLE_DRIVE_API}/google-drive/chat-upload`, {
    method: "POST",
    headers,
    body: formData
  });

  const result = await readJsonResponse(response);
  if (!result.file?.id) {
    throw new Error("Google Drive không trả về mã tệp Chat.");
  }
  return result.file;
}

export async function getChatAttachmentBlob({
  mode,
  messageId,
  classId = "",
  conversationId = "",
  disposition = "inline"
} = {}) {
  if (!['group', 'private'].includes(mode)) {
    throw new Error("Loại phòng Chat không hợp lệ.");
  }
  if (!/^[a-f0-9]{32}$/i.test(String(messageId || ""))) {
    throw new Error("Mã tin nhắn đính kèm không hợp lệ.");
  }
  if (mode === "private" && !conversationId) {
    throw new Error("Thiếu mã hội thoại riêng.");
  }

  const params = new URLSearchParams({
    mode,
    messageId,
    disposition: disposition === "attachment" ? "attachment" : "inline"
  });
  if (classId) params.set("classId", classId);
  if (conversationId) params.set("conversationId", conversationId);

  const headers = await getAuthHeaders();
  const response = await fetch(
    `${GOOGLE_DRIVE_API}/google-drive/chat-download?${params.toString()}`,
    { headers, cache: "no-store" }
  );

  if (!response.ok) {
    let message = `Không thể tải tệp Chat (HTTP ${response.status}).`;
    try {
      const errorData = await response.json();
      message = errorData.message || message;
    } catch {}
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return await response.blob();
}


// Chỉ chủ sở hữu được đưa tệp Chat của chính mình vào thùng rác Drive.
export async function deleteChatAttachmentFile(fileId) {
  if (typeof fileId !== "string" || !fileId.trim() || fileId.length > 200) {
    throw new Error("File ID Chat không hợp lệ.");
  }
  const headers = await getAuthHeaders({
    "Content-Type": "application/json"
  });
  const response = await fetch(`${GOOGLE_DRIVE_API}/google-drive/chat-delete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ fileId })
  });
  return await readJsonResponse(response);
}
