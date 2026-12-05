import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, update, remove } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {
  uploadGoogleDriveTestFile,
  getGoogleDriveTestFileBlob,
  deleteGoogleDriveTestFile,
  listGoogleDriveFiles
} from "../../../scripts/googleDriveService.js";

export function initSystemTest(container) {
  const root = container.matches?.("[data-admin-system-test]") ? container : container.querySelector("[data-admin-system-test]");
  if (!root) return;
  const $ = s => root.querySelector(s);
  const message = $("[data-role='message']"), log = $("[data-role='log']");
  let busy = false, disposed = false;
  const say = (text, error = false) => { message.textContent = text; message.className = `admin-tool-message ${error ? "error" : "success"}`; };
  const writeLog = text => { log.textContent = `${new Date().toLocaleString("vi-VN")} · ${text}\n` + log.textContent; };
  const operationId = () => `op_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  async function recordStep(runIdValue, opId, action, status, detail, extra = {}) {
    const entry = {
      action, status, detail: String(detail || ""), at: Date.now(),
      ...extra
    };
    // Nhật ký được lưu ngay trong phiên test để vẫn còn sau khi tải lại trang.
    await update(ref(db, `systemTestRuns/${safeKey(runIdValue)}/operations/${safeKey(opId)}`), {
      action, status, updatedAt: entry.at,
      [`steps/${String(entry.at)}_${safeKey(status)}_${Math.random().toString(36).slice(2, 6)}`]: entry
    });
    writeLog(`[${status.toUpperCase()}] ${action} · ${detail}`);
    return entry;
  }
  async function recordLocalStep(action, status, detail) {
    writeLog(`[${status.toUpperCase()}] ${action} · ${detail}`);
  }
  const admin = () => { if (!auth.currentUser) throw new Error("Phiên Admin đã hết hạn. Vui lòng đăng nhập lại."); };
  const safeKey = value => String(value || "").replace(/[.#$\[\]/]/g, "_");
  const runId = () => `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const readCatalog = async path => {
    const snap = await get(ref(db, path));
    const data = snap.exists() ? snap.val() || {} : {};
    return Object.entries(data).map(([id, item]) => ({ id, name: typeof item === "string" ? item : (item?.name || item?.ten || item?.title || id) }));
  };
  const fill = (select, items, placeholder) => {
    select.replaceChildren(new Option(placeholder, ""));
    items.forEach(item => select.add(new Option(item.name, item.id)));
  };
  async function loadCatalogs() {
    const [classes, subjects, terms] = await Promise.all([
      readCatalog("catalog/lop"), readCatalog("catalog/monhoc"), readCatalog("catalog/kythi")
    ]);
    if (disposed) return;
    fill($("[data-role='class']"), classes, "-- Chọn lớp --");
    fill($("[data-role='subject']"), subjects, "-- Chọn môn --");
    fill($("[data-role='term']"), terms, "-- Không bắt buộc --");
  }
  async function createStudents() {
    admin();
    const count = Number($("[data-role='student-count']").value);
    const classId = $("[data-role='class']").value, subjectId = $("[data-role='subject']").value;
    const teacherUid = $("[data-role='teacher-uid']").value.trim();
    const termId = $("[data-role='term']").value;
    if (![100, 500].includes(count)) throw new Error("Số lượng học viên không hợp lệ.");
    if (!classId || !subjectId || !teacherUid) throw new Error("Cần chọn lớp, môn và nhập UID giáo viên.");
    const teacherSnap = await get(ref(db, `users/teacher/${safeKey(teacherUid)}`));
    if (!teacherSnap.exists()) throw new Error("Không tìm thấy UID giáo viên trong users/teacher. Anh kiểm tra lại UID nhé.");
    const className = $("[data-role='class']").selectedOptions[0]?.textContent || classId;
    const subjectName = $("[data-role='subject']").selectedOptions[0]?.textContent || subjectId;
    const termName = $("[data-role='term']").selectedOptions[0]?.textContent || "Kiểm thử hệ thống";
    const id = runId(), examId = `test_exam_${id}`;
    const now = Date.now(), patch = {}, uids = [];
    await recordLocalStep("Tạo học viên giả", "started", `Chuẩn bị tạo ${count} hồ sơ; phiên ${id}`);
    for (let i = 1; i <= count; i++) {
      const uid = `test_${id}_${String(i).padStart(3, "0")}`;
      uids.push(uid);
      patch[`users/student/${uid}`] = {
        uid, role: "student", status: "active", username: `test_${id}_${i}`,
        createdAt: now, testMeta: { isTest: true, runId: id, createdBy: auth.currentUser.uid }
      };
      patch[`student/${uid}/profile`] = {
        fullName: `Học viên kiểm thử ${String(i).padStart(3, "0")}`,
        gender: i % 2 ? "Nam" : "Nữ", birthDate: "2005-01-01",
        phone: `09${String(10000000 + i).slice(-8)}`,
        gmail: `test.${id}.${i}@example.invalid`, school: "DỮ LIỆU KIỂM THỬ",
        classId, className, testMeta: { isTest: true, runId: id }
      };
    }
    patch[`systemTestRuns/${id}`] = {
      isTest: true, runId: id, createdAt: now, createdBy: auth.currentUser.uid,
      type: "student-load", count, classId, className, subjectId, subjectName,
      termId, termName: termId ? termName : "Kiểm thử hệ thống", teacherUid,
      examId, studentUids: uids, submitted: false, graded: false,
      creationStatus: "started"
    };
    await recordLocalStep("Tạo học viên giả", "progress", `Đã chuẩn bị ${count} hồ sơ và 1 phiên; đang ghi RTDB`);
    say(`Đang tạo ${count} hồ sơ giả trong RTDB...`);
    await update(ref(db), patch);
    await recordLocalStep("Tạo học viên giả", "progress", "Ghi RTDB hoàn tất; đang đọc lại users/student và student để xác minh");

    const [accountsSnap, profilesSnap, runSnap] = await Promise.all([
      get(ref(db, "users/student")),
      get(ref(db, "student")),
      get(ref(db, `systemTestRuns/${safeKey(id)}`))
    ]);
    const accounts = accountsSnap.exists() ? accountsSnap.val() || {} : {};
    const profiles = profilesSnap.exists() ? profilesSnap.val() || {} : {};
    const savedRun = runSnap.exists() ? runSnap.val() : null;
    let verifiedAccounts = 0, verifiedProfiles = 0;
    for (const uid of uids) {
      if (accounts[uid]?.testMeta?.isTest === true && accounts[uid]?.testMeta?.runId === id) verifiedAccounts++;
      if (profiles[uid]?.profile?.testMeta?.isTest === true && profiles[uid]?.profile?.testMeta?.runId === id) verifiedProfiles++;
    }
    if (!savedRun || savedRun.isTest !== true || savedRun.studentUids?.length !== count || verifiedAccounts !== count || verifiedProfiles !== count) {
      await update(ref(db, `systemTestRuns/${safeKey(id)}`), {
        creationStatus: "failed", creationVerifiedAt: Date.now(),
        creationVerifiedAccounts: verifiedAccounts, creationVerifiedProfiles: verifiedProfiles
      });
      throw new Error(`Tạo hồ sơ chưa đủ: users/student ${verifiedAccounts}/${count}; student/profile ${verifiedProfiles}/${count}. Phiên ${id} được giữ lại để kiểm tra và dọn dữ liệu.`);
    }
    await update(ref(db, `systemTestRuns/${safeKey(id)}`), {
      creationStatus: "completed", creationVerifiedAt: Date.now(),
      creationVerifiedAccounts: verifiedAccounts, creationVerifiedProfiles: verifiedProfiles
    });
    await recordLocalStep("Tạo học viên giả", "completed", `Đã xác minh ${verifiedAccounts}/${count} tài khoản và ${verifiedProfiles}/${count} hồ sơ; phiên ${id}`);
    say(`Đã tạo và xác minh ${count} học viên test. Mã phiên: ${id}`);
  }
  async function getRuns() {
    const snap = await get(ref(db, "systemTestRuns"));
    const data = snap.exists() ? snap.val() || {} : {};
    return Object.entries(data).filter(([, run]) => run?.isTest === true && Array.isArray(run.studentUids));
  }
  async function mutateSubmissions(mode) {
    admin();
    const runs = (await getRuns()).filter(([, r]) => r.type === "student-load");
    if (!runs.length) throw new Error("Chưa có phiên tạo học viên test.");
    const actionName = mode === "submit" ? "Giả lập nộp bài" : "Giả lập chấm bài";
    let totalExpected = 0, totalVerified = 0;
    say(`Bắt đầu ${actionName.toLowerCase()} cho ${runs.length} phiên...`);
    await recordLocalStep(actionName, "started", `Có ${runs.length} phiên cần xử lý`);

    for (const [id, run] of runs) {
      const opId = operationId();
      const teacherUid = safeKey(run.teacherUid), examId = safeKey(run.examId);
      const basePath = `examSubmissions/${teacherUid}/${examId}`;
      const expected = Array.isArray(run.studentUids) ? run.studentUids.length : 0;
      totalExpected += expected;
      let verified = 0;
      await recordStep(id, opId, actionName, "started", `Bắt đầu phiên ${id}; dự kiến ${expected} bản ghi`, { expected });
      try {
        await recordStep(id, opId, actionName, "progress", "Kiểm tra phiên test, UID giáo viên và danh sách học viên");
        if (!run.teacherUid || !run.examId || !expected) throw new Error("Thiếu teacherUid, examId hoặc danh sách studentUids.");
        if (mode === "grade" && run.submitted !== true) throw new Error("Phiên này chưa được xác minh nộp bài. Hãy chạy giả lập nộp bài trước.");
        const teacherSnap = await get(ref(db, `users/teacher/${teacherUid}`));
        if (!teacherSnap.exists()) throw new Error(`Không tìm thấy giáo viên ${run.teacherUid}.`);
        const [accountsSnap, profilesSnap] = await Promise.all([
          get(ref(db, "users/student")), get(ref(db, "student"))
        ]);
        const accounts = accountsSnap.exists() ? accountsSnap.val() || {} : {};
        const profiles = profilesSnap.exists() ? profilesSnap.val() || {} : {};
        const validUids = run.studentUids.filter(uid =>
          accounts[safeKey(uid)]?.testMeta?.isTest === true &&
          accounts[safeKey(uid)]?.testMeta?.runId === id &&
          profiles[safeKey(uid)]?.profile?.testMeta?.runId === id
        );
        if (validUids.length !== expected) throw new Error(`Danh sách hồ sơ không khớp: ${validUids.length}/${expected} học viên còn đủ dấu test.`);
        await recordStep(id, opId, actionName, "progress", `Đã xác nhận ${validUids.length}/${expected} hồ sơ; chuẩn bị dữ liệu`);

        const patch = {}, now = Date.now();
        for (let i = 0; i < validUids.length; i++) {
          const uid = safeKey(validUids[i]);
          const path = `${basePath}/${uid}`;
          if (mode === "submit") {
            const termId = run.termId || `test_${id}`;
            const examSnapshot = {
              lop: run.classId, lop_name: run.className,
              monhoc: run.subjectId, monhoc_name: run.subjectName,
              kythi: termId, kythi_name: run.termName,
              examForm: "regular", examType: "multiple_choice"
            };
            patch[path] = {
              studentUid: uid, teacherUid: run.teacherUid, examId: run.examId,
              status: "submitted", submittedAt: now, updatedAt: now,
              gradingStatus: "pending", tongDiem: null,
              examSnapshot, answers: { testAnswer: "A" },
              testMeta: { isTest: true, runId: id }
            };
          } else {
            const score = Number(((i % 10) + 1).toFixed(1));
            patch[`${path}/gradingStatus`] = "completed";
            patch[`${path}/tongDiem`] = score;
            patch[`${path}/gradedAt`] = now;
            patch[`${path}/updatedAt`] = now;
            patch[`${path}/gradedBy`] = auth.currentUser.uid;
          }
        }
        if (mode === "submit") {
          patch[`examPublic/${teacherUid}/${examId}`] = {
            teacherUid: run.teacherUid, examId: run.examId,
            lop: run.classId, lop_name: run.className,
            monhoc: run.subjectId, monhoc_name: run.subjectName,
            kythi: run.termId || `test_${id}`, kythi_name: run.termName,
            maDe: `TEST-${id}`, examType: "multiple_choice", examForm: "regular",
            diemTN: 10, diemTL: 0, soCauTN: 10, diemMoiCauTN: 1,
            thoiLuong: 15, noidung: "Đề thi giả lập dùng riêng cho kiểm thử tải hệ thống.",
            essays: [], openedAt: now, updated_at: now,
            testMeta: { isTest: true, runId: id }
          };
        }

        await recordStep(id, opId, actionName, "progress", `Đang ghi ${expected} ${mode === "submit" ? "bài nộp" : "kết quả chấm"} vào ${basePath}`);
        await update(ref(db), patch);
        await recordStep(id, opId, actionName, "progress", "Firebase xác nhận lệnh ghi; đang đọc lại nhánh bài nộp để đối chiếu");

        const verifySnap = await get(ref(db, basePath));
        const stored = verifySnap.exists() ? verifySnap.val() || {} : {};
        for (const rawUid of validUids) {
          const item = stored[safeKey(rawUid)];
          if (item?.testMeta?.isTest !== true || item?.testMeta?.runId !== id || item.studentUid !== safeKey(rawUid) || item.teacherUid !== run.teacherUid || item.examId !== run.examId) continue;
          if (mode === "submit" && item.status === "submitted" && item.gradingStatus === "pending") verified++;
          if (mode === "grade" && item.status === "submitted" && item.gradingStatus === "completed" && Number.isFinite(Number(item.tongDiem))) verified++;
        }
        await recordStep(id, opId, actionName, "progress", `Đã đọc lại và xác minh ${verified}/${expected} bản ghi`, { expected, verified });
        if (verified !== expected) throw new Error(`Xác minh không đủ: tìm thấy ${verified}/${expected} bản ghi tại ${basePath}. Không đánh dấu hoàn tất.`);

        const finalField = mode === "submit" ? "submitted" : "graded";
        const timeField = mode === "submit" ? "submittedAt" : "gradedAt";
        await update(ref(db, `systemTestRuns/${safeKey(id)}`), { [finalField]: true, [timeField]: Date.now() });
        await recordStep(id, opId, actionName, "completed", `Thành công ${verified}/${expected} bản ghi`, { expected, verified });
        totalVerified += verified;
      } catch (error) {
        try {
          await recordStep(id, opId, actionName, "failed", error.message || "Không xác định", { expected, verified, error: error.message || String(error) });
        } catch (logError) { writeLog(`[LỖI GHI NHẬT KÝ] ${logError.message}`); }
        throw new Error(`Phiên ${id} thất bại: ${error.message || error}`);
      }
    }
    const result = `${actionName} hoàn tất: ${totalVerified}/${totalExpected} bản ghi đã được đọc lại và xác minh.`;
    await recordLocalStep(actionName, "completed", result);
    say(result);
  }
  async function driveTest() {
    admin();
    const sizeMb = Number($("[data-role='file-size']").value), concurrency = Number($("[data-role='file-loops']").value);
    const bytes = sizeMb * 1000 * 1000;
    let totalUpload = 0, totalDownload = 0, completed = 0, cleanupFailed = 0;
    await recordLocalStep("Google Drive/Worker", "progress", `Chuẩn bị ${concurrency} lượt đồng thời, mỗi tệp ${sizeMb} MB`);
    say(`Đang chạy ${concurrency} lượt đồng thời, mỗi tệp ${sizeMb} MB...`);
    const results = await Promise.all(Array.from({ length: concurrency }, async (_, index) => {
      let uploaded = null, stage = "chuẩn bị tệp", cleanupError = "";
      const started = performance.now();
      const fileName = `ECDN_LOAD_TEST_${Date.now()}_${index + 1}.bin`;
      try {
        const file = new File([new Blob([new Uint8Array(bytes)])], fileName, { type: "application/octet-stream" });
        stage = "upload";
        writeLog(`[PROGRESS] Drive lượt ${index + 1}/${concurrency}: bắt đầu upload ${fileName} (${sizeMb} MB)`);
        const t1 = performance.now();
	uploaded = await uploadGoogleDriveTestFile(file);
        const uploadMs = performance.now() - t1;
        if (!uploaded?.id) throw new Error("Worker không trả về fileId sau upload.");
        writeLog(`[PROGRESS] Drive lượt ${index + 1}: upload thành công · fileId ${uploaded.id} · ${(uploadMs / 1000).toFixed(2)} giây`);
        stage = "tải lại";
        writeLog(`[PROGRESS] Drive lượt ${index + 1}: bắt đầu tải lại fileId ${uploaded.id}`);
        const t2 = performance.now();
        const blob = await getGoogleDriveTestFileBlob(uploaded.id);
        const downloadMs = performance.now() - t2;
        if (blob.size !== bytes) throw new Error(`Kích thước tải về không khớp (${blob.size}/${bytes} bytes).`);
        writeLog(`[PROGRESS] Drive lượt ${index + 1}: tải thành công · ${blob.size} bytes · ${(downloadMs / 1000).toFixed(2)} giây`);
        return { index: index + 1, fileName, fileId: uploaded.id, uploadMs, downloadMs, elapsedMs: performance.now() - started, stage: "hoàn tất" };
      } catch (error) {
        writeLog(`[FAILED] Drive lượt ${index + 1}: lỗi tại bước ${stage} · ${error.message || error}`);
        return { index: index + 1, fileName, fileId: uploaded?.id || "", error: error.message || String(error), stage, elapsedMs: performance.now() - started };
      } finally {
        if (uploaded?.id) {
          try {
            stage = "xóa tệp tạm";
            writeLog(`[PROGRESS] Drive lượt ${index + 1}: bắt đầu xóa fileId ${uploaded.id}`);
            await deleteGoogleDriveTestFile(uploaded.id);
            writeLog(`[COMPLETED] Drive lượt ${index + 1}: đã xóa tệp tạm ${uploaded.id}`);
          } catch (e) {
            cleanupFailed++;
            cleanupError = e.message || String(e);
            writeLog(`[FAILED] Drive lượt ${index + 1}: không xóa được fileId ${uploaded.id} · ${cleanupError}`);
          }
        } else {
          writeLog(`[INFO] Drive lượt ${index + 1}: chưa nhận được fileId; không có mã tệp để yêu cầu xóa`);
        }
      }
    }));
    for (const result of results) {
      if (result.error) writeLog(`Drive lượt ${result.index}: THẤT BẠI tại ${result.stage} · ${result.error}`);
      else {
        completed++;
        totalUpload += result.uploadMs;
        totalDownload += result.downloadMs;
        writeLog(`Drive lượt ${result.index}: upload ${(result.uploadMs / 1000).toFixed(2)} giây · tải ${(result.downloadMs / 1000).toFixed(2)} giây · tổng ${(result.elapsedMs / 1000).toFixed(2)} giây`);
      }
    }
    const failed = concurrency - completed;
    const result = `Hoàn tất ${completed}/${concurrency} lượt${failed ? ` · lỗi ${failed} lượt` : ""} · upload TB ${(totalUpload / Math.max(completed, 1) / 1000).toFixed(2)} giây · tải TB ${(totalDownload / Math.max(completed, 1) / 1000).toFixed(2)} giây · lỗi dọn tệp ${cleanupFailed}.`;
    await recordLocalStep("Google Drive/Worker", failed || cleanupFailed ? "failed" : "completed", result);
    say(result, failed > 0 || cleanupFailed > 0);
  }
  async function stats() {
    admin();
    await recordLocalStep("Thống kê dữ liệu", "progress", "Đang đọc danh sách phiên test từ RTDB");
    const runs = await getRuns();
    let totalStudents = 0, totalAccounts = 0, totalProfiles = 0, totalSubmitted = 0, totalGraded = 0;
    const details = [];
    for (const [id, run] of runs) {
      const uids = Array.isArray(run.studentUids) ? run.studentUids : [];
      totalStudents += uids.length;
      const [accountsSnap, profilesSnap, submissionsSnap] = await Promise.all([
        get(ref(db, "users/student")), get(ref(db, "student")),
        run.teacherUid && run.examId ? get(ref(db, `examSubmissions/${safeKey(run.teacherUid)}/${safeKey(run.examId)}`)) : Promise.resolve(null)
      ]);
      const accounts = accountsSnap?.exists() ? accountsSnap.val() || {} : {};
      const profiles = profilesSnap?.exists() ? profilesSnap.val() || {} : {};
      const submissions = submissionsSnap?.exists() ? submissionsSnap.val() || {} : {};
      let accountCount = 0, profileCount = 0, submittedCount = 0, gradedCount = 0;
      for (const rawUid of uids) {
        const uid = safeKey(rawUid);
        if (accounts[uid]?.testMeta?.isTest === true && accounts[uid]?.testMeta?.runId === id) accountCount++;
        if (profiles[uid]?.profile?.testMeta?.isTest === true && profiles[uid]?.profile?.testMeta?.runId === id) profileCount++;
        const item = submissions[uid];
        if (item?.testMeta?.isTest === true && item?.testMeta?.runId === id && item.status === "submitted") {
          submittedCount++;
          if (item.gradingStatus === "completed" && item.tongDiem !== null && item.tongDiem !== undefined && item.tongDiem !== "" && Number.isFinite(Number(item.tongDiem))) gradedCount++;
        }
      }
      totalAccounts += accountCount; totalProfiles += profileCount;
      totalSubmitted += submittedCount; totalGraded += gradedCount;
      details.push(`${id} · yêu cầu ${uids.length} SV | tài khoản ${accountCount}/${uids.length} | hồ sơ ${profileCount}/${uids.length} | bài nộp ${submittedCount}/${uids.length} | đã chấm ${gradedCount}/${uids.length}`);
    }
    const summary = `THỐNG KÊ ĐỐI CHIẾU DỮ LIỆU THỰC
Phiên test: ${runs.length}
UID học viên trong phiên: ${totalStudents}
Tài khoản thực có dấu test: ${totalAccounts}
Hồ sơ thực có dấu test: ${totalProfiles}
Bài nộp thực trong examSubmissions: ${totalSubmitted}
Bài chấm thực đã có điểm: ${totalGraded}

${details.join("\n") || "Chưa có dữ liệu test."}`;
    log.textContent = summary;
    writeLog(`[COMPLETED] Thống kê đối chiếu · ${runs.length} phiên · ${totalSubmitted} bài nộp thực · ${totalGraded} bài đã chấm thực`);
    say(`Đã đối chiếu ${runs.length} phiên: ${totalSubmitted} bài nộp thực, ${totalGraded} bài chấm thực.`);
  }
  async function deleteTests() {
    admin();
    const runs = await getRuns();
    const studentCount = runs.reduce((sum, [, r]) => sum + r.studentUids.length, 0);
    if (!confirm(`Dọn ${runs.length} phiên test, ${studentCount} hồ sơ/bài nộp giả và các tệp có tiền tố ECDN_LOAD_TEST_ trong thư mục fileadmin? Dữ liệu thật không bị tác động.`)) return;
    await recordLocalStep("Xóa dữ liệu test", "progress", `Bắt đầu dọn ${runs.length} phiên và ${studentCount} học viên`);
    const patch = {};
    for (const [id, run] of runs) {
      for (const uid of run.studentUids) {
        patch[`users/student/${safeKey(uid)}`] = null;
        patch[`student/${safeKey(uid)}`] = null;
        if (run.teacherUid && run.examId) {
          patch[`examSubmissions/${safeKey(run.teacherUid)}/${safeKey(run.examId)}/${safeKey(uid)}`] = null;
        }
      }
      if (run.teacherUid && run.examId) patch[`examPublic/${safeKey(run.teacherUid)}/${safeKey(run.examId)}`] = null;
      patch[`systemTestRuns/${safeKey(id)}`] = null;
    }
    if (Object.keys(patch).length) {
      say(`Đang xóa ${studentCount} hồ sơ giả và các bài nộp tương ứng...`);
      await update(ref(db), patch);
    }
    let pageToken = "", removedFiles = 0, pages = 0;
    do {
      const result = await listGoogleDriveFiles({ role: "Admin", category: "fileadmin", pageToken });
      const testFiles = (result.files || []).filter(file => String(file.name || "").startsWith("ECDN_LOAD_TEST_"));
      for (const file of testFiles) {
        await deleteGoogleDriveFile({ role: "Admin", category: "fileadmin", fileId: file.id });
        removedFiles++;
      }
      pageToken = result.nextPageToken || "";
      pages++;
    } while (pageToken && pages < 100);
    await recordLocalStep("Xóa dữ liệu test", "completed", `Đã dọn ${runs.length} phiên, ${studentCount} học viên và ${removedFiles} tệp Drive`);
    say(`Hoàn tất dọn dữ liệu: ${studentCount} học viên giả, ${runs.length} phiên và ${removedFiles} tệp Drive test.`);
  }
  async function run(action, fn) {
    if (busy) return;
    busy = true;
    const labels = { create: "Tạo học viên giả", submit: "Giả lập nộp bài", grade: "Giả lập chấm bài", drive: "Kiểm tra Google Drive/Worker", stats: "Thống kê dữ liệu", delete: "Xóa dữ liệu test" };
    const label = labels[action] || action;
    try {
      admin();
      say(`Đang bắt đầu: ${label}...`);
      writeLog(`[BẮT ĐẦU] ${label}`);
      await fn();
    } catch (e) {
      console.error("System test error:", e);
      say(e.message || "Kiểm thử thất bại.", true);
      writeLog(`[THẤT BẠI] ${label} · ${e.message || "Lỗi không xác định"}`);
    } finally {
      writeLog(`[KẾT THÚC] ${label}`);
      busy = false;
    }
  }
  const actions = {
    create: () => run("create", createStudents),
    submit: () => run("submit", () => mutateSubmissions("submit")),
    grade: () => run("grade", () => mutateSubmissions("grade")),
    drive: () => run("drive", driveTest),
    stats: () => run("stats", stats),
    delete: () => run("delete", deleteTests)
  };
  Object.entries(actions).forEach(([name, fn]) => $(`[data-action='${name}']`).addEventListener("click", fn));
  loadCatalogs().catch(e => { console.error(e); say(`Không tải được danh mục RTDB: ${e.message}`, true); });
  return () => { disposed = true; Object.entries(actions).forEach(([name, fn]) => $(`[data-action='${name}']`).removeEventListener("click", fn)); };
}
