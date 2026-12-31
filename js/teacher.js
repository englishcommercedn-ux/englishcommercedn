import { auth, db } from "../scripts/firebaseConfig.js";
import { onAuthStateChanged, signOut} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get, onValue} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { resolveMediaUrl } from "../scripts/mediaService.js";

const DEFAULT_AVATAR = "GV";
const DEFAULT_HEADER = {
    tieuDe: "CHƯƠNG TRÌNH MÔN HỌC TIẾNG ANH",
    tenNganh: "LOGISTICS & SUPPLY CHAIN",
    slogan: "Program Editor: Nguyễn Huỳnh Ngọc Thanh – Trần Thị Ngọc Dư"
};

export function initTeacher() {
    const panel = document.querySelector(".teacher-panel");

    if (!panel) return;

    const avatar = document.getElementById("teacher-avatar");
    const placeholder = document.getElementById("teacher-avatar-placeholder");
    const nameElement = document.getElementById("teacher-display-name");
    const authActions = document.getElementById("teacher-auth-actions");
    const logoutButton = document.getElementById("teacher-logout");
let currentUserUid = null;
const ratingElement = document.getElementById("teacher-rating");
const ratingStars = document.getElementById("teacher-rating-stars");
const ratingSummary = document.getElementById("teacher-rating-summary");

let unsubscribeTeacherRating = null;

function stopTeacherRatingListener() {
    if (unsubscribeTeacherRating) {
        unsubscribeTeacherRating();
        unsubscribeTeacherRating = null;
    }
}

function renderTeacherRating(totalScore, totalVotes, message = "") {
    if (!ratingElement) return;

    ratingElement.hidden = false;

    if (!totalVotes) {
        ratingStars.textContent = "☆☆☆☆☆";
        ratingSummary.textContent = message || "Chưa có bình chọn";
        return;
    }

    const average = totalScore / totalVotes;
    const roundedStars = Math.max(0, Math.min(5, Math.round(average)));

    ratingStars.textContent =
        "★".repeat(roundedStars) +
        "☆".repeat(5 - roundedStars);

    ratingSummary.textContent =
        `${average.toFixed(1)}/5 · ${totalVotes} lượt bình chọn`;
}

function listenTeacherRating(uid) {
    stopTeacherRatingListener();

    if (!ratingElement) return;

    renderTeacherRating(0, 0, "Đang tải đánh giá...");

    const votesRef = ref(
        db,
        `Hanhchinhsv/binhchongv/${uid}/votes`
    );

    unsubscribeTeacherRating = onValue(
        votesRef,
        (snapshot) => {
            if (
                auth.currentUser?.uid !== uid ||
                currentUserUid !== uid
            ) return;

            const votesByStudent = snapshot.exists()
                ? snapshot.val()
                : {};

            let totalScore = 0;
            let totalVotes = 0;

            for (const [studentUid, periodRecords] of Object.entries(votesByStudent)) {
                if (
                    !periodRecords ||
                    typeof periodRecords !== "object"
                ) continue;

                for (const record of Object.values(periodRecords)) {
                    if (
                        !record ||
                        record.studentId !== studentUid ||
                        record.teacherUid !== uid
                    ) continue;

                    const star = Number(record.star);

                    if (
                        Number.isFinite(star) &&
                        star >= 1 &&
                        star <= 5
                    ) {
                        totalScore += star;
                        totalVotes++;
                    }
                }
            }

            renderTeacherRating(totalScore, totalVotes);
        },
        (error) => {
            console.error("Lỗi tải đánh giá giáo viên:", error);

            if (
                auth.currentUser?.uid === uid &&
                currentUserUid === uid
            ) {
                renderTeacherRating(0, 0, "Không tải được đánh giá");
            }
        }
    );
}
const headerTitle = document.querySelector("[data-site-header-title]");
const headerName = document.querySelector("[data-site-header-name]");
const headerSlogan = document.querySelector("[data-site-header-slogan]");

function showHeader(data = DEFAULT_HEADER) {
    if (headerTitle) {
        headerTitle.textContent = data.tieuDe || DEFAULT_HEADER.tieuDe;
    }

    if (headerName) {
        headerName.textContent = data.tenNganh || DEFAULT_HEADER.tenNganh;
    }

    if (headerSlogan) {
        headerSlogan.textContent = data.slogan || DEFAULT_HEADER.slogan;
    }
}

async function loadTeacherHeader(uid) {
    const snapshot = await get(ref(db, `hanhchinh/doihead/${uid}`));

    // Không áp dụng dữ liệu nếu tài khoản đã chuyển trong lúc tải.
    if (auth.currentUser?.uid !== uid || currentUserUid !== uid) return;

    if (snapshot.exists()) {
        showHeader(snapshot.val() || DEFAULT_HEADER);
    } else {
        showHeader(DEFAULT_HEADER);
    }
}

// Nhận cập nhật tức thì từ tab Đổi thông tin tiêu đề web.
function handleHeaderUpdated(event) {
    const data = event.detail;

    if (!data || data.uid !== currentUserUid) return;
    if (auth.currentUser?.uid !== currentUserUid) return;

    showHeader(data);
}

window.addEventListener("site-header-updated", handleHeaderUpdated);

    function showDefault() {
	showHeader(DEFAULT_HEADER);
	    stopTeacherRatingListener();

    if (ratingElement) {
        ratingElement.hidden = true;
    }
        if (avatar) {
            avatar.removeAttribute("src");
            avatar.style.display = "none";
        }

        if (placeholder) {
            placeholder.textContent = DEFAULT_AVATAR;
            placeholder.style.display = "block";
        }

        if (nameElement) {
            nameElement.textContent = "Khu vực giáo viên";
        }

        if (authActions) authActions.hidden = false;
        if (logoutButton) logoutButton.hidden = true;
    }

    
async function showProfile(profile, username = "") {
    const fullName = profile?.fullName?.trim() || username || "Giáo viên";
const avatarReference =
    profile?.avatar?.secureUrl ||
    profile?.avatar?.url ||
    profile?.avatarUrl ||
    "";

    if (nameElement) {
        nameElement.textContent = fullName;
    }

    if (avatar) {
        avatar.style.display = "none";
        avatar.removeAttribute("src");
        avatar.onerror = null;
    }

    if (placeholder) {
        placeholder.textContent =
            fullName.charAt(0).toUpperCase() || DEFAULT_AVATAR;
        placeholder.style.display = "block";
    }

    if (avatarReference && avatar) {
        try {
            const avatarUrl = await resolveMediaUrl(avatarReference);

            // Tránh hiển thị avatar cũ nếu tài khoản đã chuyển trong lúc tải ảnh.
            if (auth.currentUser?.uid !== currentUserUid) return;

            if (avatarUrl) {
                avatar.onload = () => {
                    avatar.style.display = "block";
                    if (placeholder) placeholder.style.display = "none";
                };

                avatar.onerror = () => {
                    avatar.style.display = "none";
                    if (placeholder) placeholder.style.display = "block";
                };

                avatar.src = avatarUrl;
            }
        } catch (error) {
            console.error("Không thể tải avatar giáo viên:", error);
        }
    }

    if (authActions) authActions.hidden = true;
    if (logoutButton) logoutButton.hidden = false;
}


    showDefault();

    onAuthStateChanged(auth, async (user) => {
        if (!user) {
    currentUserUid = null;
    showDefault();
    return;
}

	currentUserUid = user.uid;
	showHeader(DEFAULT_HEADER);

	try {
            const accountRef = ref(db, `users/teacher/${user.uid}`);
            const accountSnapshot = await get(accountRef);

            if (!accountSnapshot.exists()) {
                showDefault();
                return;
            }

            const account = accountSnapshot.val();

            if (
                account.role !== "teacher" ||
                account.status !== "active"
            ) {
                showDefault();
                return;
            }

		listenTeacherRating(user.uid);
		await loadTeacherHeader(user.uid);
		if (auth.currentUser?.uid !== user.uid) return;

            const profileRef = ref(db, `teacher/${user.uid}/profile`);
            const profileSnapshot = await get(profileRef);

            const profile = profileSnapshot.exists()
                ? profileSnapshot.val()
                : {};

            await showProfile(profile, account.username || "");
        } catch (error) {
            console.error("Lỗi tải thông tin giáo viên:", error);
            showDefault();
        }
    });

    logoutButton?.addEventListener("click", async () => {
        try {
            await signOut(auth);
            window.location.reload();
        } catch (error) {
            console.error("Lỗi đăng xuất giáo viên:", error);
            alert("Không thể đăng xuất. Vui lòng thử lại.");
        }
    });
}