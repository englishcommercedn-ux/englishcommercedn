
import { auth } from "../scripts/firebaseConfig.js";

const TRANSLATE_API =
    "https://englishcommercedn-ai-api.englishcommercedn.workers.dev/translate";

export function initFooterTranslate() {
    const link = document.querySelector("[data-footer-translate]");
    if (!link) return;

    // Tránh khởi tạo trùng
    if (link.dataset.translateInitialized === "true") return;
    link.dataset.translateInitialized = "true";

    // Tạo vùng chứa riêng cho Translate
    const wrapper = document.createElement("div");
    wrapper.className = "footer-translate-wrap";
    wrapper.dataset.footerTranslateWrap = "";

    link.parentNode.insertBefore(wrapper, link);
    wrapper.appendChild(link);

    // Giao diện Translate
    const panel = document.createElement("section");
    panel.className = "footer-translate-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", "Dịch tiếng Anh và phân tích ngữ pháp");

    panel.innerHTML = `
        <div class="footer-translate-heading">
            <div>
                <strong>ENGLISH TRANSLATE</strong>
                <p>Dịch song ngữ và phân tích ngữ pháp</p>
            </div>
            <button type="button" class="footer-translate-close"
                    aria-label="Đóng">×</button>
        </div>

        <label class="footer-translate-label" for="footer-translate-direction">
    Chọn hướng dịch
</label>

<select id="footer-translate-direction" class="footer-translate-input"
        style="min-height:auto; margin-bottom:14px;">
    <option value="en-vi">English → Vietnamese</option>
    <option value="vi-en">Vietnamese → English</option>
</select>

<label class="footer-translate-label" for="footer-translate-input">
    Nội dung cần dịch
</label>

        <textarea
            id="footer-translate-input"
            class="footer-translate-input"
            rows="6"
            maxlength="15000"
            placeholder="Nhập hoặc dán nội dung tiếng Anh cần dịch..."
        ></textarea>

        <div class="footer-translate-tools">
            <span class="footer-translate-counter">0 / 15.000</span>
            <button type="button" class="footer-translate-submit">
                Dịch và phân tích
            </button>
        </div>

        <p class="footer-translate-message" aria-live="polite"></p>

        <div class="footer-translate-result" hidden>
            <div class="footer-translate-section">
                <h3 class="footer-translate-result-title">Bản dịch</h3>
                <div class="footer-translate-translation"></div>
            </div>

            <div class="footer-translate-section">
                <h3>Phân tích ngữ pháp</h3>
                <div class="footer-translate-grammar"></div>
            </div>
        </div>
    `;

    wrapper.appendChild(panel);

    const style = document.createElement("style");
    style.id = "footer-translate-styles";
    style.textContent = `
        .footer-translate-wrap {
            position: relative;
            display: inline-flex;
            align-items: center;
        }

        .footer-translate-panel {
            position: absolute;
            z-index: 1000;
            top: calc(100% + 12px);
            right: 0;
            width: min(540px, calc(100vw - 32px));
            max-height: min(75vh, 720px);
            overflow-y: auto;
            padding: 20px;
            border: 1px solid #dbe5f0;
            border-radius: 14px;
            background: #fff;
            color: #172033;
            box-shadow: 0 12px 36px rgba(0, 30, 70, .2);
            text-align: left;
        }

        .footer-translate-panel[hidden] {
            display: none;
        }

        .footer-translate-heading {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 18px;
        }

        .footer-translate-heading strong {
            color: #0756a5;
            font-size: 16px;
        }

        .footer-translate-heading p {
            margin: 5px 0 0;
            color: #64748b;
            font-size: 13px;
            line-height: 1.5;
        }

        .footer-translate-close {
            border: 0;
            background: transparent;
            color: #64748b;
            font-size: 25px;
            line-height: 1;
            cursor: pointer;
        }

        .footer-translate-label {
            display: block;
            margin-bottom: 7px;
            font-size: 13px;
            font-weight: 700;
        }

        .footer-translate-input {
            display: block;
            box-sizing: border-box;
            width: 100%;
            min-height: 130px;
            resize: vertical;
            padding: 12px;
            border: 1px solid #cbd5e1;
            border-radius: 9px;
            outline: none;
            font: inherit;
            font-size: 14px;
            line-height: 1.6;
        }

        .footer-translate-input:focus {
            border-color: #0756a5;
            box-shadow: 0 0 0 3px rgba(7, 86, 165, .1);
        }

        .footer-translate-tools {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-top: 10px;
        }

        .footer-translate-counter {
            color: #64748b;
            font-size: 12px;
        }

        .footer-translate-submit {
            padding: 10px 16px;
            border: 0;
            border-radius: 8px;
            background: #0756a5;
            color: #fff;
            font-weight: 700;
            cursor: pointer;
        }

        .footer-translate-submit:disabled {
            opacity: .6;
            cursor: wait;
        }

        .footer-translate-message {
            margin: 12px 0 0;
            color: #b45309;
            font-size: 13px;
            line-height: 1.5;
        }

        .footer-translate-result {
            margin-top: 18px;
            border-top: 1px solid #e2e8f0;
            padding-top: 16px;
        }

        .footer-translate-section {
            margin-bottom: 20px;
        }

        .footer-translate-section h3 {
            margin: 0 0 10px;
            color: #0756a5;
            font-size: 15px;
        }

        .footer-translate-translation {
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            padding: 13px;
            border-radius: 8px;
            background: #f1f6fb;
            font-size: 14px;
            line-height: 1.7;
        }

        .footer-translate-grammar-card {
            margin-top: 10px;
            padding: 13px;
            border: 1px solid #e2e8f0;
            border-radius: 9px;
            background: #fff;
        }

        .footer-translate-grammar-card h4 {
            margin: 0 0 10px;
            color: #172033;
            font-size: 14px;
            line-height: 1.6;
            overflow-wrap: anywhere;
        }

        .footer-translate-grammar-card p {
            margin: 6px 0;
            color: #475569;
            font-size: 13px;
            line-height: 1.6;
            overflow-wrap: anywhere;
        }

        .footer-translate-grammar-card b {
            color: #172033;
        }

        @media (max-width: 600px) {
            .footer-translate-panel {
                position: fixed;
                top: auto;
                right: 12px;
                bottom: 12px;
                left: 12px;
                width: auto;
                max-height: 80vh;
            }
        }
    `;
    document.head.appendChild(style);

    const directionSelect = panel.querySelector("#footer-translate-direction");
    const input = panel.querySelector("#footer-translate-input");

    const counter = panel.querySelector(".footer-translate-counter");
    const submit = panel.querySelector(".footer-translate-submit");
    const closeButton = panel.querySelector(".footer-translate-close");
    const message = panel.querySelector(".footer-translate-message");
    const resultBox = panel.querySelector(".footer-translate-result");
    const translationBox = panel.querySelector(".footer-translate-translation");
    const translationTitle =
    panel.querySelector(".footer-translate-result-title");
    const grammarBox = panel.querySelector(".footer-translate-grammar");

    function openPanel() {
        panel.hidden = false;
        link.setAttribute("aria-expanded", "true");
    }

    function closePanel() {
        panel.hidden = true;
        link.setAttribute("aria-expanded", "false");
    }

    link.setAttribute("aria-expanded", "false");

    link.addEventListener("click", (event) => {
        event.preventDefault();

        if (panel.hidden) {
            openPanel();
        } else {
            closePanel();
        }
    });

directionSelect.addEventListener("change", () => {
    if (directionSelect.value === "vi-en") {
        input.placeholder =
            "Nhập hoặc dán nội dung tiếng Việt cần dịch sang tiếng Anh...";
    } else {
        input.placeholder =
            "Nhập hoặc dán nội dung tiếng Anh cần dịch sang tiếng Việt...";
    }

    resultBox.hidden = true;
    message.textContent = "";
});

    closeButton.addEventListener("click", closePanel);

    // Đóng khi nhấn bên ngoài vùng Translate
    function handleOutsideClick(event) {
        if (!wrapper.contains(event.target)) {
            closePanel();
        }
    }

    document.addEventListener("click", handleOutsideClick);

    // Đóng bằng phím Escape
    function handleEscape(event) {
        if (event.key === "Escape" && !panel.hidden) {
            closePanel();
        }
    }

    document.addEventListener("keydown", handleEscape);

    input.addEventListener("input", () => {
        counter.textContent =
            `${input.value.length.toLocaleString("vi-VN")} / 15.000`;
    });

    function showMessage(text, isError = true) {
        message.textContent = text;
        message.style.color = isError ? "#b45309" : "#15803d";
    }

    function addGrammarField(card, label, value) {
        if (value === undefined || value === null || value === "") return;

        const p = document.createElement("p");
        const b = document.createElement("b");
        b.textContent = `${label}: `;

        p.appendChild(b);
        p.appendChild(document.createTextNode(String(value)));
        card.appendChild(p);
    }

    function renderGrammar(grammar) {
        grammarBox.replaceChildren();

        if (!Array.isArray(grammar) || grammar.length === 0) {
            const empty = document.createElement("p");
            empty.textContent = "Chưa có dữ liệu phân tích ngữ pháp.";
            grammarBox.appendChild(empty);
            return;
        }

        grammar.forEach((item, index) => {
            const card = document.createElement("article");
            card.className = "footer-translate-grammar-card";

            const heading = document.createElement("h4");
            heading.textContent =
                `Câu ${index + 1}: ${item.sentence || ""}`;
            card.appendChild(heading);

            addGrammarField(card, "Cấu trúc", item.structure);
            addGrammarField(card, "Thì", item.tense);
            addGrammarField(card, "Chủ ngữ", item.subject);
            addGrammarField(card, "Động từ", item.verb);
            addGrammarField(card, "Tân ngữ", item.object);
            addGrammarField(card, "Thành phần khác", item.other);

            grammarBox.appendChild(card);
        });
    }

    submit.addEventListener("click", async () => {
        const text = input.value.trim();

        resultBox.hidden = true;
        translationBox.textContent = "";
        grammarBox.replaceChildren();

        if (!text) {
            showMessage("Anh vui lòng nhập nội dung tiếng Anh cần dịch.");
            input.focus();
            return;
        }

        if (text.length > 15000) {
            showMessage("Nội dung vượt giới hạn 15.000 ký tự.");
            return;
        }

        const currentUser = auth.currentUser;

        if (!currentUser) {
            showMessage(
                "Anh cần đăng nhập tài khoản Giáo viên hoặc Sinh viên để sử dụng Translate."
            );
            return;
        }

        submit.disabled = true;
        submit.textContent = "Đang xử lý...";
        showMessage("Đang dịch và phân tích ngữ pháp...", false);

        try {
            const token = await currentUser.getIdToken();

            const response = await fetch(TRANSLATE_API, {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
    		text,
   		direction: directionSelect.value
		})
            });

            let data;

            try {
                data = await response.json();
            } catch {
                throw new Error("Máy chủ trả về dữ liệu không hợp lệ.");
            }

            if (!response.ok || !data.success) {
                throw new Error(
                    data.error ||
                    "Không thể thực hiện dịch và phân tích."
                );
            }
	translationTitle.textContent =
   	directionSelect.value === "vi-en"
        ? "Bản dịch tiếng Anh"
        : "Bản dịch tiếng Việt";

	translationBox.textContent = data.translation || "";
	renderGrammar(data.grammar);

            resultBox.hidden = false;
            showMessage("Đã dịch và phân tích ngữ pháp thành công.", false);

        } catch (error) {
            console.error("FOOTER_TRANSLATE_ERROR:", error);
            showMessage(error.message || "Đã xảy ra lỗi khi dịch.");
        } finally {
            submit.disabled = false;
            submit.textContent = "Dịch và phân tích";
        }
    });
}
