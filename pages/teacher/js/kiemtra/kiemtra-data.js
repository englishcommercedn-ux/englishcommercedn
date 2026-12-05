import { auth, db } from "../../../../scripts/firebaseConfig.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const EXAM_WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

async function callExamWorker(endpoint, payload) {
  const user = auth.currentUser;
  if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
  const token = await user.getIdToken();
  const response = await fetch(`${EXAM_WORKER_API}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error("Worker trả về dữ liệu không hợp lệ."); }
  if (!response.ok || !result?.success) {
    const error = new Error(result?.message || `Yêu cầu thất bại (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

const teacherPath = uid => `teacher/${uid}/kiemtra`;
const keyPath = (uid, id) => `examKeys/${uid}/${id}`;
const publicPath = (uid, id) => `examPublic/${uid}/${id}`;
const indexPath = (uid, id) => `examOpenIndex/${uid}/${id}`;


// CHẾ ĐỘ KIỂM THỬ: tạm mở khóa ngân hàng đề.
// Sau khi kiểm thử hoàn tất, đổi thành false để khôi phục quy tắc.
export const EXAM_TEST_MODE = true;

// Giữ nguyên các mốc khóa chính thức.
export const EXAM_LOCK_BEFORE_MS = 6 * 60 * 60 * 1000;
export const EXAM_LOCK_AFTER_MS = 6 * 60 * 60 * 1000;

export function getExamStartTime(exam) {
  const raw = exam?.ngayThi || exam?.ngay || exam?.startAt || "";
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return NaN;

  const value = raw.trim();
  const localDateTime =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value);

  const normalized = localDateTime
    ? `${value.length === 16 ? `${value}:00` : value}+07:00`
    : value;

  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : NaN;
}

export function getExamLockTime(exam) {
  const start = getExamStartTime(exam);
  return Number.isFinite(start) ? start - EXAM_LOCK_BEFORE_MS : NaN;
}

export function getExamUnlockTime(exam) {
  const start = getExamStartTime(exam);
  return Number.isFinite(start) ? start + EXAM_LOCK_AFTER_MS : NaN;
}

export function isExamLocked(exam, now = Date.now()) {
  if (EXAM_TEST_MODE) return false;

  const start = getExamStartTime(exam);
  if (!Number.isFinite(start)) return true;

  return now >= start - EXAM_LOCK_BEFORE_MS &&
         now < start + EXAM_LOCK_AFTER_MS;
}

function formatExamTime(timestamp) {
  if (!Number.isFinite(timestamp)) return "Chưa xác định";

  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(timestamp));
}

export function formatExamLockTime(exam) {
  return formatExamTime(getExamLockTime(exam));
}

export function formatExamUnlockTime(exam) {
  return formatExamTime(getExamUnlockTime(exam));
}

export function assertExamNotLocked(exam, action = "thao tác") {
  if (EXAM_TEST_MODE) return;
  if (!isExamLocked(exam)) return;

  throw new Error(
    `Ngân hàng đề đang khóa từ ${formatExamLockTime(exam)} đến ${formatExamUnlockTime(exam)} (6 tiếng trước và 6 tiếng sau giờ thi). Không thể ${action}.`
  );
}

function assertExamHasPreparationTime(exam, now = Date.now()) {
  if (EXAM_TEST_MODE) return;

  if (!Number.isFinite(getExamStartTime(exam))) {
    throw new Error("Đề thi chưa có ngày/giờ thi hợp lệ.");
  }

  if (isExamLocked(exam, now)) {
    throw new Error(
      `Ngân hàng đề đang trong thời gian khóa (${formatExamLockTime(exam)} – ${formatExamUnlockTime(exam)}).`
    );
  }
}



export async function loadTeacherExams(uid) {
  const snap = await get(ref(db, teacherPath(uid)));
  return snap.exists() ? snap.val() || {} : {};
}

export async function loadTeacherExam(uid, id) {
  const snap = await get(ref(db, `${teacherPath(uid)}/${id}`));
  return snap.exists() ? snap.val() : null;
}

export async function loadTeacherAnswerKey(uid, id) {
  const snap = await get(ref(db, keyPath(uid, id)));
  return snap.exists() ? (snap.val()?.answerKey || {}) : {};
}

export async function saveTeacherExam(uid, id, exam, answerKey) {
  if (auth.currentUser?.uid !== uid) throw new Error("Không khớp tài khoản giáo viên đang đăng nhập.");
  const result = await callExamWorker("/teacher-exam-save", {
    examId: id || null,
    exam,
    answerKey: answerKey || {}
  });
  return { id: result.examId, record: result.record };
}

function makeStudentRecord(uid, id, exam) {
  return {
    teacherUid: uid,
    examId: id,
    monhoc: exam.monhoc,
    monhoc_name: exam.monhoc_name,
    lop: exam.lop,
    lop_name: exam.lop_name,
    kythi: exam.kythi || "",
    kythi_name: exam.kythi_name || "",
    maDe: exam.maDe,
    ngayRaDe: exam.ngayRaDe || "",
    ngayThi: exam.ngayThi || exam.ngay || "",
    ngayKetThuc: exam.ngayKetThuc || "",
    examType: exam.examType,
    diemTN: Number(exam.diemTN || 0),
    soCauTN: Number(exam.soCauTN || 0),
    diemMoiCauTN: Number(exam.diemMoiCauTN || 0),
    diemTL: Number(exam.diemTL || 0),
    thoiLuong: exam.thoiLuong,
    media: exam.media || { mp3: [], mp4: [], youtube: [] },
    noidung: exam.noidung || "",
    essays: (exam.essays || []).map((item, index) => typeof item === "string"
      ? ({ id: `legacy_essay_${index + 1}`, content: item, score: 0 })
      : ({ id: item.id, content: item.content, score: Number(item.score || 0) })),
    openedAt: Date.now(),
    updated_at: Date.now()
  };
}

export async function setExamOpen(uid, id, opened) {
  if (auth.currentUser?.uid !== uid) throw new Error("Không khớp tài khoản giáo viên đang đăng nhập.");
  return callExamWorker("/teacher-exam-open", { examId: id, opened: Boolean(opened) });
}

export async function deleteTeacherExam(uid, id) {
  if (auth.currentUser?.uid !== uid) throw new Error("Không khớp tài khoản giáo viên đang đăng nhập.");
  return callExamWorker("/teacher-exam-delete", { examId: id });
}

export async function setAllExamsOpen(uid, exams, opened) {
  if (auth.currentUser?.uid !== uid) throw new Error("Không khớp tài khoản giáo viên đang đăng nhập.");
  const examIds = Object.keys(exams || {});
  if (!examIds.length) return { success: true, updated: 0 };
  return callExamWorker("/teacher-exam-open-all", { examIds, opened: Boolean(opened) });
}
