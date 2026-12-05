
import { cleanHTML } from "./kiemtra-utils.js";

const MAMMOTH_URL = "https://cdn.jsdelivr.net/npm/mammoth@1.9.1/mammoth.browser.min.js";
const AI_WORKER_URL = "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";
const MAX_TEXT_LENGTH = 100000;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

let mammothPromise = null;

function loadMammoth() {
  if (globalThis.mammoth) return Promise.resolve(globalThis.mammoth);
  if (mammothPromise) return mammothPromise;

  mammothPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(
      'script[data-kiemtra-mammoth="1"]'
    );

    const script = existing || document.createElement("script");

    const finish = () => {
      if (globalThis.mammoth) {
        resolve(globalThis.mammoth);
      } else {
        reject(
          new Error("Không tải được thư viện đọc file Word (Mammoth).")
        );
      }
    };

    script.addEventListener("load", finish, { once: true });

    script.addEventListener(
      "error",
      () => reject(
        new Error(
          "Không thể tải thư viện đọc file Word. Vui lòng kiểm tra kết nối mạng."
        )
      ),
      { once: true }
    );

    if (!existing) {
      script.src = MAMMOTH_URL;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.kiemtraMammoth = "1";
      document.head.appendChild(script);
    } else if (globalThis.mammoth) {
      finish();
    }
  }).catch(error => {
    mammothPromise = null;
    throw error;
  });

  return mammothPromise;
}


// ============================================================
// 1. HÀM XỬ LÝ VĂN BẢN
// ============================================================

function normalizeText(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/[\t ]+/g, " ")
    .trim();
}

function isMetadataParagraph(text) {
  return /^(?:Quản lý đề thi|Nội dung đề thi|Môn học|Lớp|Lớp học|Kỳ thi|Mã đề|Mã đề thi|Ngày ra đề|Ngày\/Giờ thi|Ngày thi|Loại đề|Điểm trắc nghiệm|Tổng điểm trắc nghiệm|Thời lượng)\s*[:：]?\s*/i.test(text);
}


// ============================================================
// 2. BỎ NHÃN CÂU HỎI TỰ LUẬN
// Chỉ bỏ "Câu n :" ở đầu câu.
// Không sửa nội dung phía sau.
// ============================================================

function removeEssayQuestionLabel(node) {
  const clone = node.cloneNode(true);

  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_TEXT
  );

  let textNode;

  while ((textNode = walker.nextNode())) {
    if (!textNode.nodeValue.trim()) continue;

    const match = textNode.nodeValue.match(
  /^\s*Câu\s*\d+\s*[:：]?\s*/i
);

    if (match) {
      textNode.nodeValue = textNode.nodeValue.slice(
        match[0].length
      );
    }

    // Chỉ xử lý nhãn ở đầu khối đầu tiên.
    break;
  }

  const hasMedia = clone.querySelector(
    "img,table,video,audio,iframe,svg"
  );

  if (!clone.textContent.trim() && !hasMedia) {
    return "";
  }

  return clone.outerHTML;
}


// ============================================================
// 3. TÁCH NỘI DUNG TRẮC NGHIỆM VÀ TỰ LUẬN
// ============================================================

function splitExamHTML(sourceHTML) {
  const doc = new DOMParser().parseFromString(
    String(sourceHTML || ""),
    "text/html"
  );

  const blocks = [...doc.body.children];

  const texts = blocks.map(node =>
    normalizeText(node.innerText || node.textContent)
  );

  const essayMarker = texts.findIndex(
  text =>
    /^Tự luận$/i.test(text) ||
    /^Nội dung câu hỏi tự luận\s*[:：]?$/i.test(text)
);

const contentMarker = texts.findIndex(
  text =>
    /^Nội dung đề thi$/i.test(text) ||
    /^Nội dung câu hỏi tự luận\s*[:：]?$/i.test(text)
);

  let contentStart = contentMarker >= 0
    ? contentMarker + 1
    : 0;

  if (contentMarker < 0) {
    const metadataIndexes = texts
      .map((text, index) =>
        isMetadataParagraph(text) ? index : -1
      )
      .filter(index => index >= 0);

    if (metadataIndexes.length) {
      contentStart = Math.max(...metadataIndexes) + 1;
    }
  }

  const mcqEnd = essayMarker >= 0
    ? essayMarker
    : blocks.length;

  // Nội dung trắc nghiệm.
  const mcqHTML = blocks
    .slice(contentStart, mcqEnd)
    .filter((node, offset) => {
      const text = texts[contentStart + offset];

      return (
        !isMetadataParagraph(text) &&
        !/^Tự luận$/i.test(text)
      );
    })
    .map(node => node.outerHTML)
    .join("");

  // Không có phần tự luận.
  if (essayMarker < 0) {
    return {
      mcqHTML,
      essays: [],
      hasEssaySection: false,
      warnings: []
    };
  }

  // Các khối nội dung nằm sau nhãn Tự luận.
  const essayNodes = blocks.slice(essayMarker + 1);

  const essayTexts = essayNodes.map(node =>
    normalizeText(node.innerText || node.textContent)
  );

  // Tìm vị trí bắt đầu từng câu.
  const questionStarts = [];

  essayTexts.forEach((text, index) => {
    if (/^Câu\s*\d+\s*[:：]?\s*$/i.test(text)) {
  questionStarts.push(index);
}
  });

  // Không xác định được ranh giới câu.
  // Giữ nguyên toàn bộ nội dung trong một mục để giáo viên kiểm tra.
  if (!questionStarts.length) {
    const html = essayNodes
      .map(node => node.outerHTML)
      .join("");

    return {
      mcqHTML,

      essays: html.trim()
        ? [{
            content: html,
            score: 0,
            scoreKnown: false
          }]
        : [],

      hasEssaySection: true,

      warnings: html.trim()
        ? [
            "Có phần Tự luận nhưng không xác định được ranh giới từng câu. Nội dung được giữ nguyên trong một mục; giáo viên cần tự kiểm tra và chia câu, đồng thời nhập điểm."
          ]
        : [
            "Có nhãn Tự luận nhưng không đọc được nội dung phía sau nhãn."
          ]
    };
  }

  const essays = [];
  const warnings = [];

  // Tách từng câu tự luận.
  for (let q = 0; q < questionStarts.length; q++) {
    const start = questionStarts[q];

    const end = questionStarts[q + 1] ??
      essayNodes.length;

    const group = essayNodes.slice(start, end);

    let score = 0;
    let scoreKnown = false;

    const contentHTML = [];

    group.forEach((node, index) => {
      const text = normalizeText(
        node.innerText || node.textContent
      );

      // Nhận diện dòng điểm.
      const scoreMatch = text.match(
        /^Số điểm\s*[:：]\s*(\d+(?:[.,]\d+)?)\s*$/i
      );

      if (scoreMatch) {
        score = Number(
          scoreMatch[1].replace(",", ".")
        );

        scoreKnown = Number.isFinite(score);
        return;
      }

      // Có nhãn điểm nhưng không đọc được giá trị chắc chắn.
      if (/^Số điểm\s*[:：]/i.test(text)) {
        warnings.push(
          `Không đọc chắc chắn được điểm của câu tự luận ${q + 1}; vui lòng kiểm tra.`
        );
        return;
      }

      // Khối đầu tiên có nhãn "Câu n :" thì bỏ nhãn.
      // Các khối còn lại giữ nguyên HTML gốc.
      const html = index === 0
        ? removeEssayQuestionLabel(node)
        : node.outerHTML;

      if (html) {
        contentHTML.push(html);
      }
    });

    if (!scoreKnown) {
      warnings.push(
        `Chưa xác định được điểm của câu tự luận ${q + 1}; vui lòng nhập/kiểm tra điểm.`
      );
    }

    essays.push({
      content: contentHTML.join(""),
      score: scoreKnown ? score : 0,
      scoreKnown
    });
  }

  return {
    mcqHTML,
    essays,
    hasEssaySection: true,
    warnings
  };
}


function splitOralExamHTML(sourceHTML) {
  const doc = new DOMParser().parseFromString(
    String(sourceHTML || ""),
    "text/html"
  );

  const blocks = [...doc.body.children];

  const texts = blocks.map(node =>
    normalizeText(node.innerText || node.textContent)
  );

  const isSection = (text, name) => {
    const escaped = escapeRegExp(name);

    return new RegExp(
      `^(?:\\d+\\.\\s*)?${escaped}\\s*[:：]?\\s*$`,
      "i"
    ).test(text);
  };

  const contentStart = texts.findIndex(text =>
    isSection(text, "Nội dung câu hỏi vấn đáp")
  );

  const teacherStart = texts.findIndex(text =>
    isSection(text, "Nội dung câu hỏi giáo viên")
  );

  const warnings = [];

  let oralContentHTML = "";

  if (contentStart >= 0 && teacherStart > contentStart) {
    oralContentHTML = blocks
      .slice(contentStart + 1, teacherStart)
      .map(node => node.outerHTML)
      .join("");
  } else {
    warnings.push(
      "Không xác định được đầy đủ hai phần “Nội dung câu hỏi vấn đáp” và “Nội dung câu hỏi giáo viên”. Vui lòng kiểm tra nội dung chung."
    );
  }

  const questions = [];

  if (teacherStart >= 0) {
    const questionNodes = blocks.slice(teacherStart + 1);

    const questionTexts = questionNodes.map(node =>
      normalizeText(node.innerText || node.textContent)
    );

    const starts = [];

    questionTexts.forEach((text, index) => {
      const match = text.match(
        /^Câu hỏi\s*\d+\s*[:：]?\s*(.*)$/i
      );

      if (match) {
        starts.push({
          index,
          inlineContent: match[1] || ""
        });
      }
    });

    for (let q = 0; q < starts.length; q++) {
      const current = starts[q];
      const next = starts[q + 1];

      const end = next
        ? next.index
        : questionNodes.length;

      const group = questionNodes.slice(
        current.index,
        end
      );

      let score = 0;
      let scoreKnown = false;

      const contentHTML = [];

      group.forEach((node, index) => {
        const text = normalizeText(
          node.innerText || node.textContent
        );

        const scoreMatch = text.match(
          /^Số điểm\s*[:：]\s*(\d+(?:[.,]\d+)?)$/i
        );

        if (scoreMatch) {
          score = Number(
            scoreMatch[1].replace(",", ".")
          );

          scoreKnown = Number.isFinite(score);
          return;
        }

        if (/^Số điểm\s*[:：]/i.test(text)) {
          warnings.push(
            `Không đọc chắc chắn được điểm của câu hỏi ${q + 1}.`
          );
          return;
        }

        // Dòng "Câu hỏi n" chỉ là nhãn.
        if (index === 0) {
          if (current.inlineContent) {
            const clone = node.cloneNode(true);
            const walker = document.createTreeWalker(
              clone,
              NodeFilter.SHOW_TEXT
            );

            let textNode;

            while ((textNode = walker.nextNode())) {
              if (!textNode.nodeValue.trim()) continue;

              const match = textNode.nodeValue.match(
                /^\s*Câu hỏi\s*\d+\s*[:：]?\s*/i
              );

              if (match) {
                textNode.nodeValue =
                  textNode.nodeValue.slice(match[0].length);
              }

              break;
            }

            if (clone.textContent.trim()) {
              contentHTML.push(clone.outerHTML);
            }
          }

          return;
        }

        if (node.textContent.trim() ||
            node.querySelector("img,table,iframe,video,audio")) {
          contentHTML.push(node.outerHTML);
        }
      });

      if (!scoreKnown) {
        warnings.push(
          `Chưa xác định được số điểm của câu hỏi ${q + 1}.`
        );
      }

      questions.push({
        content: contentHTML.join(""),
        score: scoreKnown ? score : 0,
        scoreKnown
      });

      if (!contentHTML.length) {
        warnings.push(
          `Câu hỏi ${q + 1} chưa có nội dung nhận diện được.`
        );
      }
    }

    if (!starts.length) {
      warnings.push(
        "Không nhận diện được nhãn “Câu hỏi n” trong phần câu hỏi giáo viên. Không tự chia hoặc ghép câu hỏi."
      );
    }
  }

  return {
    oralContentHTML,
    essays: questions,
    hasEssaySection: teacherStart >= 0,
    warnings
  };
}



function convertOralLinksToEmbeds(sourceHTML) {
  const doc = new DOMParser().parseFromString(
    String(sourceHTML || ""),
    "text/html"
  );

  function makeLinkContent(rawURL, linkText = "") {
    let url;

    try {
      url = new URL(String(rawURL || "").trim());
    } catch {
      return null;
    }

    if (url.protocol !== "https:") return null;

    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname;
    let embedURL = "";
    let title = "";

    // YouTube: watch, youtu.be, shorts, embed, live.
    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be" ||
      host === "youtube-nocookie.com"
    ) {
      let videoId = "";

      if (host === "youtu.be") {
        videoId = path.split("/").filter(Boolean)[0] || "";
      } else {
        videoId =
          url.searchParams.get("v") ||
          path.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1] ||
          "";
      }

      if (/^[\w-]{11}$/.test(videoId)) {
        embedURL = `https://www.youtube-nocookie.com/embed/${videoId}`;
        title = "Video YouTube";
      }
    }

    // Google Drive.
    if (!embedURL && host === "drive.google.com") {
      const fileId =
        path.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1] ||
        url.searchParams.get("id") ||
        "";

      if (/^[a-zA-Z0-9_-]+$/.test(fileId)) {
        embedURL = `https://drive.google.com/file/d/${fileId}/preview`;
        title = "Tài liệu Google Drive";
      }
    }

    // Google Docs, Sheets, Slides.
    if (!embedURL && host === "docs.google.com") {
      const docMatch = path.match(
        /^\/(document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/
      );

      if (docMatch) {
        const [, type, fileId] = docMatch;

        if (type === "presentation") {
          embedURL = `https://docs.google.com/presentation/d/${fileId}/embed`;
          title = "Google Slides";
        } else {
          embedURL = `https://docs.google.com/${type}/d/${fileId}/preview`;
          title = type === "document" ? "Google Docs" : "Google Sheets";
        }
      }
    }

    // FlipHTML5.
    if (
      !embedURL &&
      (host === "fliphtml5.com" || host.endsWith(".fliphtml5.com"))
    ) {
      embedURL = url.href;
      title = "FlipHTML5";
    }

    if (embedURL) {
      const iframe = doc.createElement("iframe");
      iframe.src = embedURL;
      iframe.title = title;
      iframe.width = "100%";
      iframe.height = "600";
      iframe.setAttribute("frameborder", "0");
      iframe.setAttribute("loading", "lazy");
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute(
        "allow",
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      );
      iframe.style.maxWidth = "100%";
      iframe.style.display = "block";

      const fragment = doc.createDocumentFragment();
      const label = String(linkText || "").trim();

      if (label && label !== rawURL && label !== url.href) {
        const caption = doc.createElement("p");
        caption.textContent = label;
        fragment.appendChild(caption);
      }

      fragment.appendChild(iframe);
      return fragment;
    }

    // Website HTTPS khác: giữ liên kết mở được.
    const anchor = doc.createElement("a");
    anchor.href = url.href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = linkText || url.href;

    return anchor;
  }

  // Xử lý hyperlink Word đã tạo thành thẻ <a>.
  [...doc.body.querySelectorAll("a[href]")].forEach(anchor => {
    const replacement = makeLinkContent(
      anchor.getAttribute("href"),
      anchor.textContent
    );

    if (replacement) {
      anchor.replaceWith(replacement);
    } else {
      try {
        const url = new URL(anchor.getAttribute("href"), doc.baseURI);

        if (url.protocol === "https:") {
          anchor.href = url.href;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
        } else {
          anchor.replaceWith(doc.createTextNode(anchor.textContent));
        }
      } catch {
        anchor.replaceWith(doc.createTextNode(anchor.textContent));
      }
    }
  });

  // Xử lý URL Word để dưới dạng văn bản thường.
  const walker = doc.createTreeWalker(
    doc.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (!node.nodeValue || !/https?:\/\//i.test(node.nodeValue)) {
          return NodeFilter.FILTER_REJECT;
        }

        if (
          node.parentElement?.closest(
            "a,iframe,script,style,code,pre,textarea"
          )
        ) {
          return NodeFilter.FILTER_REJECT;
        }

        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  const textNodes = [];
  let currentNode;

  while ((currentNode = walker.nextNode())) {
    textNodes.push(currentNode);
  }

  const urlPattern = /https?:\/\/[^\s<>"']+/gi;
  const trailingPunctuation = /[.,;:!?，。；：！？)\]}]+$/;

  textNodes.forEach(textNode => {
    const text = textNode.nodeValue;
    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;
    let match;
    let changed = false;

    urlPattern.lastIndex = 0;

    while ((match = urlPattern.exec(text))) {
      let rawURL = match[0];
      let punctuation = "";

      const punctuationMatch = rawURL.match(trailingPunctuation);

      if (punctuationMatch) {
        punctuation = punctuationMatch[0];
        rawURL = rawURL.slice(0, -punctuation.length);
      }

      if (!rawURL) continue;

      fragment.appendChild(
        doc.createTextNode(text.slice(lastIndex, match.index))
      );

      const replacement = makeLinkContent(rawURL);

      if (replacement) {
        fragment.appendChild(replacement);
        changed = true;
      } else {
        fragment.appendChild(doc.createTextNode(rawURL));
      }

      if (punctuation) {
        fragment.appendChild(doc.createTextNode(punctuation));
      }

      lastIndex = match.index + match[0].length;
    }

    if (changed) {
      fragment.appendChild(doc.createTextNode(text.slice(lastIndex)));
      textNode.replaceWith(fragment);
    }
  });

  return doc.body.innerHTML;
}



// ============================================================
// 4. ĐỐI CHIẾU DANH MỤC FIREBASE
// ============================================================

function exactCatalogMatch(catalog, value) {
  if (
    typeof value !== "string" ||
    !value ||
    !catalog ||
    typeof catalog !== "object"
  ) {
    return null;
  }

  const matches = Object.entries(catalog).filter(
    ([, name]) => name === value
  );

  return matches.length === 1
    ? matches[0][0]
    : null;
}


// ============================================================
// 5. XỬ LÝ NGÀY THÁNG
// ============================================================

function parseDateValue(raw) {
  const value = normalizeText(raw);

  let match = value.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
  );

  if (match) {
    const [, d, m, y] = match;

    const day = Number(d);
    const month = Number(m);
    const year = Number(y);

    const date = new Date(
      year,
      month - 1,
      day
    );

    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return "";
    }

    return (
      `${year}-` +
      `${String(month).padStart(2, "0")}-` +
      `${String(day).padStart(2, "0")}`
    );
  }

  match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})$/
  );

  if (match) {
    const [, y, m, d] = match;

    const date = new Date(
      Number(y),
      Number(m) - 1,
      Number(d)
    );

    if (
      date.getFullYear() !== Number(y) ||
      date.getMonth() !== Number(m) - 1 ||
      date.getDate() !== Number(d)
    ) {
      return "";
    }

    return value;
  }

  return "";
}


function parseExamDateTime(raw) {
  const value = normalizeText(raw);

  const match = value.match(
    /^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i
  );

  if (!match) return "";

  const date = parseDateValue(match[1]);

  if (!date) return "";

  let hour = Number(match[2]);

  const minute = Number(match[3]);

  const meridiem = match[4].toUpperCase();

  if (hour < 1 || hour > 12 || minute > 59) {
    return "";
  }

  if (meridiem === "AM") {
    hour = hour === 12 ? 0 : hour;
  } else {
    hour = hour === 12 ? 12 : hour + 12;
  }

  return (
    `${date}T` +
    `${String(hour).padStart(2, "0")}:` +
    `${String(minute).padStart(2, "0")}`
  );
}


// ============================================================
// 6. TRÍCH XUẤT GIÁ TRỊ THEO NHÃN WORD
// ============================================================

function escapeRegExp(value) {
  return String(value).replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
}


/*
 * Chỉ lấy giá trị nằm ngay sau nhãn trong cùng dòng Word.
 * Không tự suy đoán hoặc tự tạo dữ liệu.
 */
function extractLabeledValue(documentText, labels) {
  const lines = String(documentText || "").split(/\r?\n/);

  for (const line of lines) {
    const sourceLine = String(line || "")
      .replace(/\u00a0/g, " ")
      .trim();

    if (!sourceLine) continue;

    for (const label of labels) {
      const pattern = new RegExp(
        `^${escapeRegExp(label)}\\s*[:：]\\s*(.*?)\\s*$`,
        "i"
      );

      const match = sourceLine.match(pattern);

      if (match && match[1] !== "") {
        return match[1];
      }
    }
  }

  return null;
}


/*
 * Metadata chỉ lấy từ nhãn và giá trị thực có trong Word.
 * Không lấy dữ liệu AI để tự điền trường bị thiếu.
 */
function extractExamMetadataFromWord(documentText) {
  return {
    subject: extractLabeledValue(
      documentText,
      ["Môn học"]
    ),

    className: extractLabeledValue(
      documentText,
      ["Lớp học", "Lớp"]
    ),

    term: extractLabeledValue(
      documentText,
      ["Kỳ thi"]
    ),

    examCode: extractLabeledValue(
      documentText,
      ["Mã đề thi", "Mã đề"]
    ),

    creationDate: extractLabeledValue(
      documentText,
      ["Ngày ra đề"]
    ),

    examDateTime: extractLabeledValue(
      documentText,
      ["Ngày/Giờ thi", "Ngày thi"]
    ),

    examType: extractLabeledValue(
      documentText,
      ["Loại đề"]
    ),

    mcqPoints: extractLabeledValue(
      documentText,
      ["Điểm trắc nghiệm", "Tổng điểm trắc nghiệm"]
    ),

    duration: extractLabeledValue(
  documentText,
  ["Thời lượng (phút)", "Thời lượng"]
)
  };
}


// ============================================================
// 7. HIỂN THỊ TRẠNG THÁI VÀ CẢNH BÁO
// ============================================================

function setStatus(node, message, type = "info") {
  if (!node) return;

  node.textContent = message;
  node.dataset.state = type;

  node.style.color =
    type === "error" || type === "warning"
      ? "#b91c1c"
      : type === "success"
        ? "#166534"
        : "#334155";
}


function renderWarnings(node, warnings) {
  if (!node) return;

  node.replaceChildren();

  if (!warnings.length) {
    node.hidden = true;
    return;
  }

  const heading = document.createElement("strong");

  heading.textContent =
    "Cần giáo viên kiểm tra các trường được đánh dấu đỏ:";

  const list = document.createElement("ul");

  list.style.margin = "6px 0 0";
  list.style.paddingLeft = "20px";

  warnings.forEach(message => {
    const item = document.createElement("li");

    item.textContent = message;

    list.appendChild(item);
  });

  node.append(heading, list);
  node.hidden = false;
}


// ============================================================
// 8. ĐỌC FILE WORD DOCX
// ============================================================

async function readDocx(file) {
  if (!file || !/\.docx$/i.test(file.name)) {
    throw new Error("Vui lòng chọn file Word .docx.");
  }

  if (!file.size) {
    throw new Error("File Word đang trống.");
  }

  if (file.size > MAX_FILE_SIZE) {
    throw new Error(
      "File Word vượt quá giới hạn 20 MB."
    );
  }

  const mammoth = await loadMammoth();

  const arrayBuffer = await file.arrayBuffer();

  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer }),
    mammoth.extractRawText({ arrayBuffer })
  ]);

  const sourceText = String(
    textResult?.value || ""
  );

  if (!sourceText.trim()) {
    throw new Error(
      "Không đọc được văn bản trong file Word."
    );
  }

  if (sourceText.length > MAX_TEXT_LENGTH) {
    throw new Error(
      "Văn bản Word vượt giới hạn 100.000 ký tự của API AI."
    );
  }

  const sourceHTML = cleanHTML(
    htmlResult?.value || ""
  );

  if (!sourceHTML.trim()) {
    throw new Error(
      "Không chuyển đổi được nội dung Word sang HTML."
    );
  }

  return {
    sourceText,
    sourceHTML,
    conversionMessages: htmlResult?.messages || []
  };
}


// ============================================================
// 9. KHỞI TẠO BỘ NHẬP ĐỀ THI TỪ WORD
// ============================================================

export function createExamAIImporter({
  root,
  auth,
  mode = "standard",
  catalogs = {},
  getCatalogs,
  getExams = () => ({}),
  editor,
  apiBaseUrl = "",
  toast = () => {}
}) {
  if (!root) {
    throw new Error(
      "Thiếu vùng giao diện quản lý đề thi."
    );
  }

  const $ = selector => root.querySelector(selector);

  const formFields = [
    "#ktMonHoc",
    "#ktLop",
    "#ktKyThi",
    "#ktMaDe",
    "#ktNgayRaDe",
    "#ktNgayThi",
    "#ktExamType",
    "#ktDiemTN",
    "#ktThoiLuong"
  ];

  const fieldLabels = {
    "#ktMonHoc": "Môn học",
    "#ktLop": "Lớp",
    "#ktKyThi": "Kỳ thi",
    "#ktMaDe": "Mã đề",
    "#ktNgayRaDe": "Ngày ra đề",
    "#ktNgayThi": "Ngày/giờ thi",
    "#ktExamType": "Loại đề",
    "#ktDiemTN": "Điểm trắc nghiệm",
    "#ktThoiLuong": "Thời lượng"
  };


  // ----------------------------------------------------------
  // Tạo giao diện nhập Word
  // ----------------------------------------------------------

  const panel = document.createElement("section");

  panel.className =
    "bg-ai-import-panel kt-ai-import-panel";

  panel.style.cssText =
    "margin:0 0 16px;padding:16px;border:1px solid #bfdbfe;border-radius:12px;background:#f8fbff";

  panel.innerHTML = `
    <div style="font-size:15px;font-weight:700;color:#1e40af;margin-bottom:8px">
      ✨ Tải file Word (DOCX) để AI nhập dữ liệu vào biểu mẫu
    </div>

    <div style="font-size:13px;color:#475569;line-height:1.6;margin-bottom:12px">
      Chọn một hoặc nhiều file. Mỗi file được xử lý riêng.
      AI chỉ trích xuất dữ liệu có trong Word và đưa vào đúng trường;
      không tự sửa, thêm, diễn giải hoặc lưu đề thi.
    </div>

    <input
      type="file"
      class="kt-ai-file-input"
      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      multiple
      style="display:block;width:100%;max-width:520px;padding:10px;border:1px dashed #93c5fd;border-radius:8px;background:#fff;box-sizing:border-box"
    >

    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">
      <button type="button" class="bg-btn bg-btn-primary kt-ai-process">
        ✨ AI xử lý
      </button>

      <button type="button" class="bg-btn kt-ai-next" hidden>
        Nạp file tiếp theo →
      </button>
    </div>

    <div
      class="kt-ai-status"
      role="status"
      aria-live="polite"
      style="margin-top:12px;font-size:13px;color:#475569;line-height:1.6;white-space:pre-line"
    >
      Chưa chọn file Word.
    </div>

    <div
      class="kt-ai-warnings"
      hidden
      style="margin-top:10px;padding:10px 12px;border:1px solid #dc2626;border-left:4px solid #b91c1c;border-radius:8px;background:#fff1f2;color:#991b1b;font-size:13px;line-height:1.5"
    ></div>
  `;

  const fileInput = panel.querySelector(
    ".kt-ai-file-input"
  );

  const processButton = panel.querySelector(
    ".kt-ai-process"
  );

  const nextButton = panel.querySelector(
    ".kt-ai-next"
  );

  const statusNode = panel.querySelector(
    ".kt-ai-status"
  );

  const warningsNode = panel.querySelector(
    ".kt-ai-warnings"
  );

  const editorPanel = root.querySelector(
    ".bg-editor-panel"
  );

  if (editorPanel) {
    editorPanel.insertAdjacentElement(
      "beforebegin",
      panel
    );
  } else {
    root.prepend(panel);
  }

  let fileQueue = [];
  let fileIndex = -1;
  let processing = false;
  let destroyed = false;


  // ----------------------------------------------------------
  // API AI
  // ----------------------------------------------------------

  const getApiBase = () => {
    return String(
      apiBaseUrl || AI_WORKER_URL
    ).replace(/\/$/, "");
  };


  async function requestAIExtraction(documentText) {
    const user = auth?.currentUser;

    if (!user) {
      throw new Error(
        "Phiên đăng nhập giáo viên đã hết hạn. Vui lòng đăng nhập lại."
      );
    }

    const base = getApiBase();

    if (!base) {
      throw new Error(
        "Chưa cấu hình URL Cloudflare Worker."
      );
    }

    const token = await user.getIdToken();

    const response = await fetch(
      `${base}/extract-exam`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },

        body: JSON.stringify({
          text: documentText
        })
      }
    );

    let result;

    try {
      result = await response.json();
    } catch {
      throw new Error(
        `Worker trả về dữ liệu không hợp lệ. HTTP ${response.status}.`
      );
    }

    if (!response.ok || result?.success !== true) {
      throw new Error(
        result?.error ||
        `Không thể trích xuất thông tin. HTTP ${response.status}.`
      );
    }

    return result.data || {};
  }


  // ----------------------------------------------------------
  // Đánh dấu trường dữ liệu cần kiểm tra
  // ----------------------------------------------------------

  function markField(selector, invalid) {
    const field = $(selector);

    if (!field) return;

    field.classList.toggle(
      "kt-ai-invalid",
      Boolean(invalid)
    );

    field.setAttribute(
      "aria-invalid",
      invalid ? "true" : "false"
    );
  }


  function addWarning(warnings, selector, message) {
    markField(selector, true);

    warnings.push(
      `${fieldLabels[selector]}: ${message}`
    );
  }


  // ----------------------------------------------------------
  // Điền metadata vào biểu mẫu
  // ----------------------------------------------------------

  function applyMetadata(data, warnings) {
    const currentCatalogs =
      typeof getCatalogs === "function"
        ? getCatalogs()
        : catalogs;

    // Xóa trạng thái cảnh báo cũ và dữ liệu metadata cũ.
    formFields.forEach(selector => {
      markField(selector, false);

      const field = $(selector);

      if (field) {
        field.value = "";
      }
    });


    // Đối chiếu chính xác với danh mục Firebase.
    const catalogFields = [
      ["subject", "subjects", "#ktMonHoc"],
      ["className", "classes", "#ktLop"],
      ["term", "terms", "#ktKyThi"]
    ];

    for (const [
      dataKey,
      catalogKey,
      selector
    ] of catalogFields) {
      const value = data[dataKey];

      const id = exactCatalogMatch(
        currentCatalogs?.[catalogKey],
        value
      );

      if (id) {
        $(selector).value = id;

        $(selector).dispatchEvent(
          new Event("change", {
            bubbles: true
          })
        );
      } else {
        addWarning(
          warnings,
          selector,
          value
            ? `giá trị “${value}” không khớp với dữ liệu. giáo viên có thể chọn thủ công.`
            : "không có hoặc không xác định chắc chắn trong Word. Vui lòng chọn thủ công."
        );
      }
    }


    // Mã đề: giữ nguyên chuỗi 3 chữ số, kể cả số 0 đầu.
    const code = typeof data.examCode === "string"
      ? data.examCode
      : "";

    if (!/^\d{3}$/.test(code)) {
      addWarning(
        warnings,
        "#ktMaDe",
        code
          ? `“${code}” không đúng định dạng 3 chữ số.`
          : "không có hoặc không xác định chắc chắn trong Word."
      );
    } else {
      $("#ktMaDe").value = code;

      // Kiểm tra mã đề trùng trong ngân hàng đề đang tải.
      const duplicate = Object.entries(
        getExams() || {}
      ).some(([id, exam]) => {
        return (
          String(exam?.maDe ?? "") === code &&
          id !== $("#ktId")?.value
        );
      });

      if (duplicate) {
        addWarning(
          warnings,
          "#ktMaDe",
          `mã ${code} đã tồn tại trong ngân hàng đề thi đang tải. Vui lòng kiểm tra và đổi mã nếu cần.`
        );
      }
    }


    // Ngày ra đề.
    const creationDate = parseDateValue(
      data.creationDate
    );

    if (creationDate) {
      $("#ktNgayRaDe").value = creationDate;
    } else {
      addWarning(
        warnings,
        "#ktNgayRaDe",
        data.creationDate
          ? `không đọc được định dạng ngày “${data.creationDate}”.`
          : "không có hoặc không xác định chắc chắn trong Word."
      );
    }


    // Ngày và giờ thi.
    const examDateTime = parseExamDateTime(
      data.examDateTime
    );

    if (examDateTime) {
      $("#ktNgayThi").value = examDateTime;
    } else {
      addWarning(
        warnings,
        "#ktNgayThi",
        data.examDateTime
          ? `không đọc được ngày/giờ “${data.examDateTime}”.`
          : "không có hoặc không xác định chắc chắn trong Word."
      );
    }


    // Loại đề.
const examType = normalizeText(data.examType);

const isEssayForm = root.hasAttribute(
  "data-teacher-kiemtratuluan"
);

if (mode === "oral") {
  if (/^Vấn đáp$/i.test(examType)) {
    $("#ktExamType").value = "mixed";
  } else {
    addWarning(
      warnings,
      "#ktExamType",
      examType
        ? `loại đề “${examType}” không khớp với biểu mẫu vấn đáp.`
        : "không tìm thấy nhãn Loại đề trong Word."
    );

    $("#ktExamType").value = "mixed";
  }

  $("#ktDiemTN").value = "0";

} else if (isEssayForm && /^Tự luận$/i.test(examType)) {
  $("#ktExamType").value = "mixed";
  $("#ktDiemTN").value = "0";

} else if (
  /^Tổng hợp\s*\(trắc nghiệm\s*\+\s*tự luận\)$/i.test(examType)
) {
  $("#ktExamType").value = "mixed";

} else if (/^Trắc nghiệm$/i.test(examType)) {
  $("#ktExamType").value = "multiple_choice";

} else {
  addWarning(
    warnings,
    "#ktExamType",
    examType
      ? `không nhận diện được loại đề “${examType}”.`
      : "không có hoặc không xác định chắc chắn trong Word."
  );
}

$("#ktExamType").dispatchEvent(
  new Event("change", { bubbles: true })
);

// Điểm trắc nghiệm.
if (mode === "oral" || isEssayForm) {
  $("#ktDiemTN").value = "0";

} else {
  const points = typeof data.mcqPoints === "string"
    ? data.mcqPoints
    : "";

  if (/^\d+(?:[.,]\d+)?$/.test(points)) {
    $("#ktDiemTN").value = points.replace(",", ".");
  } else {
    addWarning(
      warnings,
      "#ktDiemTN",
      points
        ? `giá trị “${points}” không phải số điểm rõ ràng.`
        : "không có hoặc không xác định chắc chắn trong Word."
    );
  }
}


    // Thời lượng.
    const duration = typeof data.duration === "string"
      ? data.duration
      : "";

    if (/^\d+$/.test(duration)) {
      $("#ktThoiLuong").value = duration;
    } else {
      addWarning(
        warnings,
        "#ktThoiLuong",
        duration
          ? `giá trị “${duration}” không phải số phút rõ ràng.`
          : "không có hoặc không xác định chắc chắn trong Word."
      );
    }


    $("#ktNgayThi").dispatchEvent(
      new Event("input", {
        bubbles: true
      })
    );

    $("#ktThoiLuong").dispatchEvent(
      new Event("input", {
        bubbles: true
      })
    );
  }


  // ----------------------------------------------------------
  // Kiểm tra biểu mẫu hiện tại có dữ liệu hay không
  // ----------------------------------------------------------

  function hasCurrentFormData() {
  const meaningfulFields = [
    "#ktMonHoc",
    "#ktLop",
    "#ktKyThi",
    "#ktMaDe",
    "#ktNgayRaDe",
    "#ktNgayThi",
    "#ktThoiLuong"
  ];

  return Boolean(
    $("#ktId")?.value ||

    meaningfulFields.some(selector =>
      String($(selector)?.value || "").trim()
    ) ||

    (mode === "oral"
  ? $("#ktOralContent")?.innerHTML.trim()
  : $("#ktNoiDung")?.innerHTML.trim()) ||

    (editor?.getEssays?.() || []).some(item =>
      String(item.content || "").trim() ||
      Number(item.score || 0) > 0
    ) ||

    $("#ktMp3List")?.value.trim() ||

    $("#ktMp4List")?.value.trim() ||

    $("#ktYoutubeList")?.value.trim()
  );
}


  // ----------------------------------------------------------
  // XỬ LÝ MỘT FILE WORD
  // ----------------------------------------------------------

  async function processOneFile(file) {
    setStatus(
      statusNode,
      `Đang đọc file Word: ${file.name}...`
    );

    const converted = await readDocx(file);

    setStatus(
      statusNode,
      `Đã đọc ${file.name}. Đang trích xuất các trường thông tin...`
    );


    // Gọi dịch vụ AI theo quy trình hiện tại.
    // Dữ liệu điền biểu mẫu vẫn phải lấy từ nội dung thực có trong Word.
    await requestAIExtraction(converted.sourceText);

    if (destroyed) return;


    // Metadata chỉ lấy từ nhãn và giá trị có trong Word.
    const data = extractExamMetadataFromWord(
      converted.sourceText
    );


    // Tách nội dung Word.
    const sections = mode === "oral"
  ? splitOralExamHTML(converted.sourceHTML)
  : splitExamHTML(converted.sourceHTML);


    // Danh sách cảnh báo của riêng lần nhập file hiện tại.
    const warnings = [];


    // Lấy đúng ô nội dung theo loại biểu mẫu.
const contentEditor = mode === "oral"
  ? $("#ktOralContent")
  : $("#ktNoiDung");

if (!contentEditor) {
  throw new Error(
    mode === "oral"
      ? "Không tìm thấy ô nội dung vấn đáp #ktOralContent."
      : "Không tìm thấy ô nội dung trắc nghiệm #ktNoiDung."
  );
}


    // Điền metadata và đánh dấu đỏ trường thiếu hoặc không khớp.
    applyMetadata(data, warnings);


    // Đưa nội dung vào đúng vùng của biểu mẫu.
contentEditor.innerHTML = mode === "oral"
  ? convertOralLinksToEmbeds(sections.oralContentHTML)
  : sections.mcqHTML;

    contentEditor.dispatchEvent(
      new Event("input", {
        bubbles: true
      })
    );


    // Mỗi nhãn "Câu n :" tạo một mục tự luận riêng.
    // Nội dung phía sau nhãn được giữ nguyên.
    if (editor?.setEssays) {
      editor.setEssays(
        sections.essays.map(item => ({
          content: item.content,
          score: item.score
        }))
      );
    } else if (sections.essays.length) {
      warnings.push(
        "Không tìm thấy bộ soạn thảo tự luận; nội dung tự luận chưa được đưa vào biểu mẫu."
      );
    }


    // Chỉ điều khiển vùng tự luận ở biểu mẫu thông thường.
if (mode !== "oral") {
  const essayPanel = $("#ktTuLuanPanel");

  if (essayPanel) {
    essayPanel.hidden =
      sections.essays.length === 0;
  }
}

    editor?.updateEssayTotal?.();


    // Cảnh báo nếu không nhận diện được câu tự luận.
    if (
      sections.hasEssaySection &&
      !sections.essays.length
    ) {
      warnings.push(
        "Word có nhãn Tự luận nhưng không trích được câu hỏi. Vui lòng kiểm tra và nhập thủ công."
      );
    }

    warnings.push(
      ...sections.warnings
    );


    // Loại đề tổng hợp nhưng không tìm thấy phần tự luận.
    if (
      !sections.hasEssaySection &&
      data.examType &&
      /Tổng hợp/i.test(data.examType)
    ) {
      warnings.push(
        "Loại đề trong Word là Tổng hợp nhưng không tìm thấy ranh giới phần Tự luận. Không tự suy đoán; vui lòng kiểm tra nội dung."
      );
    }


    // Kiểm tra cảnh báo chuyển đổi từ Mammoth.
    // Không báo lỗi với kiểu đoạn văn Normal (Web).
    const meaningfulConversionMessages =
      converted.conversionMessages.filter(item => {
        return !/Unrecognised paragraph style/i.test(
          String(item?.message || "")
        );
      });

    if (meaningfulConversionMessages.length) {
      warnings.push(
        "Mammoth thông báo có thành phần Word cần kiểm tra. Vui lòng rà soát bảng, hình ảnh, bố cục và định dạng sau khi nhập."
      );
    }


    // Hiển thị danh sách cảnh báo.
    renderWarnings(
      warningsNode,
      warnings
    );


    // Thông báo kết quả.
    const remaining =
      fileQueue.length - fileIndex - 1;

    let message =
      `Đã xử lý: ${file.name}\n` +
      "Nội dung gốc đã được chuyển vào biểu mẫu; AI không viết lại nội dung.\n" +
      `Số câu tự luận nhận diện được: ${sections.essays.length}.\n` +
      "Chưa lưu Firebase.";

    if (warnings.length) {
      message +=
        `\n\nCó ${warnings.length} mục cần giáo viên kiểm tra (đã đánh dấu đỏ).`;
    } else {
      message +=
        "\nCác trường nhận diện được đã được điền. Vui lòng kiểm tra trước khi tạo đề.";
    }

    if (remaining > 0) {
      message +=
        `\n\nCòn ${remaining} file đang chờ xử lý.`;
    }

    setStatus(
      statusNode,
      message,
      warnings.length ? "warning" : "success"
    );

    nextButton.hidden = remaining <= 0;

    (mode === "oral"
  ? $("#ktOralContent")
  : $("#ktNoiDung")
)?.scrollIntoView({
  behavior: "smooth",
  block: "center"
});
  }


  // ----------------------------------------------------------
  // XỬ LÝ FILE HIỆN TẠI
  // ----------------------------------------------------------

  async function processCurrentFile() {
    if (processing || destroyed) return;

    const file = fileQueue[fileIndex];

    if (!file) return;


    // Không ghi đè dữ liệu đang có nếu giáo viên chưa xác nhận.
    if (
      hasCurrentFormData() &&
      !window.confirm(
        "Biểu mẫu hiện tại đang có dữ liệu. Nếu tiếp tục, các trường thông tin, nội dung trắc nghiệm và tự luận sẽ được thay bằng dữ liệu từ file Word. Bạn có muốn tiếp tục không?"
      )
    ) {
      return;
    }

    processing = true;

    processButton.disabled = true;
    nextButton.disabled = true;

    processButton.textContent = "Đang xử lý...";
    nextButton.hidden = true;

    renderWarnings(
      warningsNode,
      []
    );

    try {
      await processOneFile(file);
    } catch (error) {
      console.error(
        "KIEMTRA_AI_IMPORT_ERROR:",
        error
      );

      setStatus(
        statusNode,
        `Không xử lý được file: ${file.name}\n${error.message}\nBạn có thể thử lại hoặc chuyển sang file tiếp theo.`,
        "error"
      );

      nextButton.hidden =
        fileIndex >= fileQueue.length - 1;

      toast(
        error.message || "Không thể xử lý file Word.",
        true
      );
    } finally {
      processing = false;

      processButton.disabled = false;
      nextButton.disabled = false;

      processButton.textContent =
        "✨ Xử lý lại file hiện tại";
    }
  }


  // ----------------------------------------------------------
  // NÚT AI XỬ LÝ
  // ----------------------------------------------------------

  const onProcess = async () => {
    const files = [
      ...(fileInput.files || [])
    ];

    if (!files.length) {
      setStatus(
        statusNode,
        "Vui lòng chọn ít nhất một file Word (.docx).",
        "warning"
      );

      return;
    }

    fileQueue = files;
    fileIndex = 0;

    await processCurrentFile();
  };


  // ----------------------------------------------------------
  // NÚT NẠP FILE TIẾP THEO
  // ----------------------------------------------------------

  const onNext = async () => {
    if (
      processing ||
      fileIndex >= fileQueue.length - 1
    ) {
      return;
    }

    fileIndex++;

    await processCurrentFile();
  };


  // ----------------------------------------------------------
  // XÓA TRẠNG THÁI ĐỎ KHI GIÁO VIÊN TỰ SỬA TRƯỜNG
  // ----------------------------------------------------------

  const onFieldEdit = event => {
    const field = event.target;

    if (
      field?.classList?.contains("kt-ai-invalid")
    ) {
      field.classList.remove("kt-ai-invalid");

      field.setAttribute(
        "aria-invalid",
        "false"
      );
    }
  };


  // ----------------------------------------------------------
  // ĐĂNG KÝ SỰ KIỆN
  // ----------------------------------------------------------

  processButton.addEventListener(
    "click",
    onProcess
  );

  nextButton.addEventListener(
    "click",
    onNext
  );

  formFields.forEach(selector => {
    $(selector)?.addEventListener(
      "input",
      onFieldEdit
    );

    $(selector)?.addEventListener(
      "change",
      onFieldEdit
    );
  });


  // ----------------------------------------------------------
  // HỦY BỘ NHẬP KHI RỜI GIAO DIỆN
  // ----------------------------------------------------------

  return {
    destroy() {
      destroyed = true;

      processButton.removeEventListener(
        "click",
        onProcess
      );

      nextButton.removeEventListener(
        "click",
        onNext
      );

      formFields.forEach(selector => {
        $(selector)?.removeEventListener(
          "input",
          onFieldEdit
        );

        $(selector)?.removeEventListener(
          "change",
          onFieldEdit
        );
      });

      panel.remove();
    }
  };
}
