// IELTS Full Test data layer – one test contains all four Cambridge skills.
import { auth, firestoreDb } from "../../../scripts/firebaseConfig.js";
import {
  collection, doc, getDocs, getDoc, query, orderBy, limit,
  writeBatch, serverTimestamp, updateDoc, deleteDoc, deleteField
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { ADMIN_UID } from "../../../scripts/authService.js";

const TESTS = "ielts_tests";
export const IELTS_REVIEW_STATUSES = {
  pending_review: "Chờ đánh giá",
  passed: "Đạt",
  failed: "Không đạt",
  approved: "Đã phê duyệt"
};
export const IELTS_SKILLS = ["listening", "reading", "writing", "speaking"];

function requireAdmin() {
  const user = auth.currentUser;
  if (!user || user.uid !== ADMIN_UID) throw new Error("Chỉ tài khoản Admin được phép quản lý ngân hàng đề IELTS.");
  return user;
}
function cleanText(value, max = 3000) { return String(value ?? "").trim().slice(0, max); }

export async function listIeltsTests() {
  requireAdmin();
  const q = query(collection(firestoreDb, TESTS), orderBy("updatedAt", "desc"), limit(300));
  const snap = await getDocs(q);
  // Dọn trường trạng thái cũ của kiến trúc trước (draft/active/archived).
  const legacy = snap.docs.filter(item => Object.prototype.hasOwnProperty.call(item.data(), "status"));
  await Promise.all(legacy.map(item => updateDoc(item.ref, { status: deleteField() })));
  return snap.docs.map(item => { const data = { ...item.data() }; delete data.status; return { id: item.id, ...data }; });
}

export async function createIeltsFullTest(input) {
  const user = requireAdmin();
  const title = cleanText(input.title, 180);
  if (!title) throw new Error("Vui lòng nhập tên đề thi.");
  const testType = ["academic", "general_training"].includes(input.testType) ? input.testType : null;
  if (!testType) throw new Error("Vui lòng chọn IELTS Academic hoặc General Training.");

  const parentRef = doc(collection(firestoreDb, TESTS));
  const versionRef = doc(collection(parentRef, "versions"));
  const batch = writeBatch(firestoreDb);
  batch.set(parentRef, {
    schemaVersion: 2, title, testType,
    targetBand: cleanText(input.targetBand, 40),
    description: cleanText(input.description, 2000),
    sourceReference: cleanText(input.sourceReference, 500),
    isOpen: false, hasBeenUsed: false, reviewStatus: "pending_review",
    activeVersionId: versionRef.id, versionCount: 1,
    createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp()
  });
  batch.set(versionRef, {
    versionNumber: 1, label: "Phiên bản 1", source: "admin",
    createdBy: user.uid, createdAt: serverTimestamp(), note: "Khởi tạo đề IELTS Full Test"
  });
  for (const skill of IELTS_SKILLS) {
    batch.set(doc(versionRef, "skills", skill), {
      skill, title: skill.toUpperCase(), status: "empty", content: defaultSkillContent(skill, testType), updatedAt: serverTimestamp()
    });
  }
  await batch.commit();
  return { id: parentRef.id, versionId: versionRef.id };
}

function defaultSkillContent(skill, testType) {
  const counts = skill === "listening" ? 4 : skill === "reading" ? 3 : skill === "writing" ? 2 : 3;
  const names = skill === "listening" ? ["Part 1", "Part 2", "Part 3", "Part 4"]
    : skill === "reading" ? ["Section 1", "Section 2", "Section 3"]
    : skill === "writing" ? ["Task 1", "Task 2"] : ["Part 1 – Introduction and Interview", "Part 2 – Individual Long Turn", "Part 3 – Two-way Discussion"];
  return {
    skill, testType,
    durationMinutes: skill === "listening" ? 30 : skill === "reading" ? 60 : skill === "writing" ? 60 : 14,
    totalQuestions: skill === "listening" || skill === "reading" ? 40 : null,
    units: Array.from({ length: counts }, (_, i) => ({
      title: names[i], instructions: "", stimulus: "", mediaUrl: "", questionType: "",
      questionRange: "", minWords: null, questions: "", answerKey: "", examinerPrompts: "", assessmentCriteria: ""
    }))
  };
}

export async function getIeltsTest(testId) {
  requireAdmin();
  const ref = doc(firestoreDb, TESTS, testId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Không tìm thấy đề IELTS.");
  const test = { id: snap.id, ...snap.data() };
  const versionId = test.activeVersionId;
  if (!versionId) throw new Error("Đề IELTS chưa có phiên bản nội dung.");
  const versionRef = doc(firestoreDb, TESTS, testId, "versions", versionId);
  const versionSnap = await getDoc(versionRef);
  if (!versionSnap.exists()) throw new Error("Không tìm thấy phiên bản nội dung.");
  const skillsSnap = await getDocs(collection(versionRef, "skills"));
  const skills = {};
  skillsSnap.forEach(item => { skills[item.id] = item.data(); });
  return { ...test, version: { id: versionSnap.id, ...versionSnap.data() }, skills };
}

export async function updateIeltsTest(testId, input) {
  requireAdmin();
  const title = cleanText(input.title, 180);
  if (!title) throw new Error("Vui lòng nhập tên đề thi.");
  if (!["academic", "general_training"].includes(input.testType)) throw new Error("Loại IELTS không hợp lệ.");
  await updateDoc(doc(firestoreDb, TESTS, testId), {
    title, testType: input.testType, targetBand: cleanText(input.targetBand, 40),
    description: cleanText(input.description, 2000),
    sourceReference: cleanText(input.sourceReference, 500),
    reviewStatus: "pending_review", isOpen: false,
    status: deleteField(), updatedAt: serverTimestamp()
  });
}

export async function updateIeltsReviewStatus(testId, reviewStatus) {
  requireAdmin();
  if (!Object.prototype.hasOwnProperty.call(IELTS_REVIEW_STATUSES, reviewStatus)) {
    throw new Error("Trạng thái đánh giá IELTS không hợp lệ.");
  }
  const ref = doc(firestoreDb, TESTS, testId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Không tìm thấy đề IELTS.");
  if (snap.data().hasBeenUsed && reviewStatus !== "approved") {
    throw new Error("Đề đã được sử dụng; không thể thay đổi trạng thái đánh giá.");
  }
  await updateDoc(ref, {
    reviewStatus,
    isOpen: reviewStatus === "approved" ? Boolean(snap.data().isOpen) : false,
    reviewedAt: serverTimestamp(),
    reviewedBy: auth.currentUser.uid,
    updatedAt: serverTimestamp()
  });
}

export async function setIeltsTestOpen(testId, isOpen) {
  requireAdmin();
  const ref = doc(firestoreDb, TESTS, testId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Không tìm thấy đề IELTS.");
  if (isOpen && snap.data().reviewStatus !== "approved") throw new Error("Chỉ đề đã được phê duyệt mới có thể mở để tổ chức thi.");
  if (isOpen && snap.data().hasBeenUsed) throw new Error("Đề này đã thi, không thể mở lại để chọn cho đợt thi sau.");
  await updateDoc(ref, { isOpen: Boolean(isOpen), status: deleteField(), updatedAt: serverTimestamp() });
}

// Được gọi từ quy trình tổ chức thi khi đề đã thực sự được sử dụng.
export async function markIeltsTestUsed(testId) {
  requireAdmin();
  await updateDoc(doc(firestoreDb, TESTS, testId), {
    hasBeenUsed: true, isOpen: false, usedAt: serverTimestamp(), updatedAt: serverTimestamp()
  });
}

export async function saveIeltsSkill(testId, skill, content) {
  requireAdmin();
  if (!IELTS_SKILLS.includes(skill)) throw new Error("Kỹ năng IELTS không hợp lệ.");
  const testRef = doc(firestoreDb, TESTS, testId);
  const testSnap = await getDoc(testRef);
  if (!testSnap.exists()) throw new Error("Không tìm thấy đề IELTS.");
  if (testSnap.data().hasBeenUsed) throw new Error("Đề đã thi, không thể chỉnh sửa nội dung.");
  const versionId = testSnap.data().activeVersionId;
  if (!versionId) throw new Error("Đề chưa có phiên bản nội dung.");
  const skillRef = doc(firestoreDb, TESTS, testId, "versions", versionId, "skills", skill);
  await updateDoc(skillRef, { content, status: "ready", updatedAt: serverTimestamp() });
  await updateDoc(testRef, { updatedAt: serverTimestamp() });
}

export async function deleteIeltsFullTest(testId) {
  requireAdmin();
  const parentRef = doc(firestoreDb, TESTS, testId);
  const parentSnap = await getDoc(parentRef);
  if (!parentSnap.exists()) throw new Error("Đề IELTS không còn tồn tại.");
  const versionsSnap = await getDocs(collection(parentRef, "versions"));
  // Firestore không tự xóa subcollection; xóa từng tầng đã biết trước khi xóa hồ sơ cha.
  for (const versionDoc of versionsSnap.docs) {
    const skillsSnap = await getDocs(collection(versionDoc.ref, "skills"));
    let batch = writeBatch(firestoreDb), count = 0;
    for (const skillDoc of skillsSnap.docs) {
      batch.delete(skillDoc.ref); count++;
      if (count === 450) { await batch.commit(); batch = writeBatch(firestoreDb); count = 0; }
    }
    if (count) await batch.commit();
    await deleteDoc(versionDoc.ref);
  }
  await deleteDoc(parentRef);
}
