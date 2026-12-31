
import { ref, get, push, set, update, remove} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";

export function initChungChi(container) {
    const $ = selector => container.querySelector(selector);

    const form = $('[data-role="form"]');
    const recordIdInput = $('[data-role="record-id"]');
    const classSelect = $('[data-role="class"]');
    const studentSelect = $('[data-role="student"]');
    const subjectSelect = $('[data-role="subject"]');
    const dateInput = $('[data-role="date"]');
    const achievementInput = $('[data-role="achievement"]');
    const avatar = $('[data-role="avatar"]');
    const avatarEmpty = $('[data-role="avatar-empty"]');
    const submitBtn = $('[data-role="submit"]');
    const cancelBtn = $('[data-role="cancel"]');
    const message = $('[data-role="message"]');
    const tbody = $('[data-role="tbody"]');

    let classes = {};
    let subjects = {};
    let students = {};
    let records = {};
    let editingId = null;
    let busy = false;
    let disposed = false;

    const today = () => {
        const now = new Date();
        const offset = now.getTimezoneOffset();
        return new Date(now.getTime() - offset * 60000)
            .toISOString().slice(0, 10);
    };

    function showMessage(text, type = "") {
        message.textContent = text;
        message.className = `chungchi-message ${type}`;
    }

    function addOptions(select, data, placeholder) {
        select.replaceChildren(new Option(placeholder, ""));

        Object.entries(data || {})
            .sort((a, b) =>
                String(a[1]?.name || "").localeCompare(
                    String(b[1]?.name || ""), "vi"
                )
            )
            .forEach(([id, item]) => {
                const name = String(item?.name || item?.ten || "").trim();
                if (name) select.add(new Option(name, id));
            });
    }

    function getStudentProfile(uid) {
        return students[uid]?.profile || {};
    }

    function updateAvatar() {
        const uid = studentSelect.value;
        const profile = uid ? getStudentProfile(uid) : {};
        const url = profile.avatar?.secureUrl || "";

        if (url) {
            avatar.src = url;
            avatar.hidden = false;
            avatarEmpty.hidden = true;
        } else {
            avatar.removeAttribute("src");
            avatar.hidden = true;
            avatarEmpty.hidden = false;
            avatarEmpty.textContent = uid
                ? "Sinh viên chưa có ảnh đại diện"
                : "Chưa chọn sinh viên";
        }
    }

    function updateStudentOptions(selectedUid = "") {
        const classId = classSelect.value;

        studentSelect.replaceChildren(
            new Option("-- Chọn sinh viên --", "")
        );

        const list = Object.entries(students)
            .filter(([uid, item]) => {
                const profile = item?.profile || {};
                return profile.classId === classId &&
                    profile.fullName;
            })
            .sort((a, b) =>
                String(a[1].profile.fullName).localeCompare(
                    String(b[1].profile.fullName), "vi"
                )
            );

        list.forEach(([uid, item]) => {
            const profile = item.profile;
            studentSelect.add(
                new Option(profile.fullName, uid)
            );
        });

        studentSelect.disabled = !classId || list.length === 0;

        if (selectedUid && list.some(([uid]) => uid === selectedUid)) {
            studentSelect.value = selectedUid;
        }

        updateAvatar();
    }

    function resetForm() {
        editingId = null;
        recordIdInput.value = "";
        form.reset();

        classSelect.value = "";
        studentSelect.replaceChildren(
            new Option("-- Chọn sinh viên --", "")
        );
        studentSelect.disabled = true;

        dateInput.value = today();
        updateAvatar();

        submitBtn.textContent = "Thêm";
        cancelBtn.hidden = true;
        showMessage("");
    }

    function renderRecords() {
        tbody.replaceChildren();

        const list = Object.entries(records || {})
            .map(([id, item]) => ({ id, ...item }))
            .sort((a, b) =>
                String(b.date || "").localeCompare(String(a.date || "")) ||
                Number(b.updatedAt || b.createdAt || 0) -
                Number(a.updatedAt || a.createdAt || 0)
            );

        if (!list.length) {
            const tr = document.createElement("tr");
            const td = document.createElement("td");
            td.colSpan = 7;
            td.textContent = "Chưa có chứng nhận nào.";
            tr.append(td);
            tbody.append(tr);
            return;
        }

        list.forEach((item, index) => {
            const tr = document.createElement("tr");

            const values = [
                index + 1,
                item.studentName || "—",
                item.className || "—",
                item.subjectName || "—",
                item.date || "—",
                item.achievement || "—"
            ];

            values.forEach((value, i) => {
                const td = document.createElement("td");
                td.textContent = String(value);

                if (i === 5) td.className = "chungchi-achievement";
                tr.append(td);
            });

            const actionTd = document.createElement("td");
            actionTd.className = "chungchi-actions";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "chungchi-btn chungchi-edit";
            editBtn.textContent = "Sửa";
            editBtn.addEventListener("click", () => editRecord(item));

            const deleteBtn = document.createElement("button");
            deleteBtn.type = "button";
            deleteBtn.className = "chungchi-btn chungchi-delete";
            deleteBtn.textContent = "Xóa";
            deleteBtn.addEventListener("click", () => deleteRecord(item));

            actionTd.append(editBtn, deleteBtn);
            tr.append(actionTd);
            tbody.append(tr);
        });
    }

    function editRecord(item) {
        editingId = item.id;
        recordIdInput.value = item.id;

        classSelect.value = item.classId || "";
        updateStudentOptions(item.studentId || "");

        subjectSelect.value = item.subjectId || "";
        dateInput.value = item.date || today();
        achievementInput.value = item.achievement || "";

        submitBtn.textContent = "Lưu";
        cancelBtn.hidden = false;

        showMessage("Đang chỉnh sửa chứng nhận.");
        form.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    async function saveRecord(event) {
        event.preventDefault();
        if (busy) return;

        const classId = classSelect.value;
        const studentId = studentSelect.value;
        const subjectId = subjectSelect.value;
        const date = dateInput.value;
        const achievement = achievementInput.value.trim();

        if (!classId || !studentId || !subjectId || !date || !achievement) {
            showMessage("Vui lòng nhập đầy đủ thông tin.", "error");
            return;
        }

        const profile = getStudentProfile(studentId);
        const className = classes[classId]?.name || profile.className || "";
        const studentName = profile.fullName || "";
        const subjectName = subjects[subjectId]?.name || "";

        if (!studentName || !className || !subjectName) {
            showMessage(
                "Không tìm thấy thông tin lớp, sinh viên hoặc môn học.",
                "error"
            );
            return;
        }

        const now = Date.now();

        const data = {
            studentId,
            studentName,
            classId,
            className,
            subjectId,
            subjectName,
            date,
            achievement,
            updatedAt: now
        };

        busy = true;
        submitBtn.disabled = true;
        showMessage(
            editingId ? "Đang lưu thay đổi..." : "Đang thêm chứng nhận..."
        );

        try {
            if (editingId) {
                const id = editingId;

                await update(ref(db, `chungchi/${id}`), data);

                // Cập nhật danh sách tại chỗ sau khi Firebase ghi thành công
                records[id] = {
                    ...records[id],
                    ...data
                };

                renderRecords();
                showMessage("Đã cập nhật chứng nhận.", "success");

            } else {
                const newRef = push(ref(db, "chungchi"));

                const newRecord = {
                    ...data,
                    createdAt: now
                };

                await set(newRef, newRecord);

                // Bổ sung bản ghi mới vào danh sách tại chỗ
                records[newRef.key] = newRecord;

                renderRecords();
                showMessage("Đã thêm chứng nhận.", "success");
            }

            resetForm();
            showMessage("Đã lưu chứng nhận thành công.", "success");

        } catch (error) {
            console.error("Lỗi lưu chứng nhận:", error);
            showMessage(
                error.message || "Không thể lưu chứng nhận.",
                "error"
            );
        } finally {
            busy = false;
            submitBtn.disabled = false;
        }
    }

    async function deleteRecord(item) {
        if (busy) return;

        const ok = confirm(
            `Xóa chứng nhận của "${item.studentName || "sinh viên"}" - "${item.subjectName || "môn học"}"?`
        );

        if (!ok) return;

        busy = true;
        showMessage("Đang xóa chứng nhận...");

        try {
            await remove(ref(db, `chungchi/${item.id}`));

            // Chỉ xóa khỏi giao diện sau khi Firebase xóa thành công
            delete records[item.id];

            if (editingId === item.id) resetForm();

            renderRecords();
            showMessage("Đã xóa chứng nhận.", "success");

        } catch (error) {
            console.error("Lỗi xóa chứng nhận:", error);
            showMessage(
                error.message || "Không thể xóa chứng nhận.",
                "error"
            );
        } finally {
            busy = false;
        }
    }

    function onClassChange() {
        updateStudentOptions();
    }

    function onStudentChange() {
        updateAvatar();
    }

    function onCancel() {
        resetForm();
    }

    form.addEventListener("submit", saveRecord);
    classSelect.addEventListener("change", onClassChange);
    studentSelect.addEventListener("change", onStudentChange);
    cancelBtn.addEventListener("click", onCancel);

    async function init() {
        try {
            showMessage("Đang tải danh mục và sinh viên...");

            const [
                classSnap,
                subjectSnap,
                studentSnap,
                recordsSnap
            ] = await Promise.all([
                get(ref(db, "catalog/lop")),
                get(ref(db, "catalog/monhoc")),
                get(ref(db, "student")),
                get(ref(db, "chungchi"))
            ]);

            if (disposed) return;

            classes = classSnap.val() || {};
            subjects = subjectSnap.val() || {};
            students = studentSnap.val() || {};
            records = recordsSnap.val() || {};

            addOptions(classSelect, classes, "-- Chọn lớp --");
            addOptions(subjectSelect, subjects, "-- Chọn môn học --");

            dateInput.value = today();

            renderRecords();
            showMessage("Đã tải danh mục và sinh viên.", "success");

        } catch (error) {
            console.error("Lỗi khởi tạo chứng chỉ:", error);

            if (!disposed) {
                showMessage(
                    error.message || "Không thể tải dữ liệu.",
                    "error"
                );
            }
        }
    }

    init();

    return () => {
        disposed = true;

        form.removeEventListener("submit", saveRecord);
        classSelect.removeEventListener("change", onClassChange);
        studentSelect.removeEventListener("change", onStudentChange);
        cancelBtn.removeEventListener("click", onCancel);
    };
}
