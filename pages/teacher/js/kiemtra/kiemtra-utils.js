
export const esc = (value = "") =>
  String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

// =====================================================
// CSS SANITIZER
// =====================================================

const STYLE_ALLOW = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-decoration-line",
  "color",
  "background-color",
  "text-align",
  "vertical-align",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "margin",
  "margin-left",
  "margin-right",
  "margin-top",
  "margin-bottom",
  "padding",
  "padding-left",
  "padding-right",
  "padding-top",
  "padding-bottom",
  "text-indent",
  "width",
  "height",
  "max-width",
  "border",
  "border-collapse",
  "border-width",
  "border-style",
  "border-color",
  "background",
  "white-space"
]);

function safeStyle(styleText) {
  const out = [];

  for (const declaration of String(styleText || "").split(";")) {
    const i = declaration.indexOf(":");

    if (i < 1) continue;

    const name = declaration.slice(0, i).trim().toLowerCase();
    const value = declaration.slice(i + 1).trim();

    if (
      !STYLE_ALLOW.has(name) ||
      !value ||
      /url\s*\(|expression\s*\(|javascript:|behavior\s*:/i.test(value)
    ) {
      continue;
    }

    const numericProperties =
      /^(font-size|width|height|max-width|line-height|margin(?:-left|-right|-top|-bottom)?|padding(?:-left|-right|-top|-bottom)?|text-indent|letter-spacing|word-spacing)$/;

    if (
      numericProperties.test(name) &&
      !/^[\w.%#(),\s+-]+$/.test(value)
    ) {
      continue;
    }

    out.push(`${name}:${value}`);
  }

  return out.join(";");
}

// =====================================================
// APPLY MICROSOFT WORD CLASS STYLES
// =====================================================

function applyWordClassStyles(doc) {
  const rules = [];

  doc.querySelectorAll("style").forEach((styleEl) => {
    const css = styleEl.textContent || "";
    const re = /([^{}]+)\{([^{}]+)\}/g;

    let match;

    while ((match = re.exec(css))) {
      const declarations = safeStyle(match[2]);

      if (!declarations) continue;

      for (const selector of match[1].split(",")) {
        const classes = [
          ...selector.matchAll(/\.([\w-]+)/g)
        ].map(x => x[1]);

        if (classes.length) {
          rules.push({
            classes,
            declarations
          });
        }
      }
    }
  });

  for (const el of doc.body.querySelectorAll("*")) {
    const classes = new Set([...el.classList]);

    const inherited = rules
      .filter(rule =>
        rule.classes.every(c => classes.has(c))
      )
      .map(rule => rule.declarations);

    const own = safeStyle(el.getAttribute("style"));

    const merged = [
      ...inherited,
      own
    ].filter(Boolean).join(";");

    if (merged) {
      el.setAttribute("style", merged);
    }
  }
}

// =====================================================
// HTML SANITIZER
// =====================================================

export function cleanHTML(html, options = {}) {
  const preserveDriveMedia = options.preserveDriveMedia === true;
  const doc = new DOMParser().parseFromString(
    String(html || ""),
    "text/html"
  );

  applyWordClassStyles(doc);

  // Xóa các thành phần không được phép.
  doc.querySelectorAll(
    "script,object,embed,form,meta,link,xml,style,head"
  ).forEach(el => el.remove());

  const allowed = new Set([
    "P",
    "BR",
    "DIV",
    "SPAN",
    "B",
    "STRONG",
    "I",
    "EM",
    "U",
    "S",
    "STRIKE",
    "UL",
    "OL",
    "LI",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "BLOCKQUOTE",
    "TABLE",
    "THEAD",
    "TBODY",
    "TFOOT",
    "TR",
    "TH",
    "TD",
    "IMG",
    "A",
    "IFRAME",
    "SUB",
    "SUP",
    "FONT",
    "HR",
    "PRE",
    "CODE",
    "SECTION",
    "AUDIO",
    "VIDEO",
    "SOURCE"
  ]);

  const allowedDriveAttributes = new Set([
    "data-drive-file-id",
    "data-drive-role",
    "data-drive-category",
    "data-drive-name",
    "data-drive-mime",
    "data-drive-kind"
  ]);

  const allowedMediaAttributes = new Set([
  "controls",
  "loop",
  "muted",
  "autoplay",
  "playsinline",
  "preload"
]);

  const allowedNormalAttributes = new Set([
    "alt",
    "title",
    "width",
    "height",
    "colspan",
    "rowspan",
    "target",
    "rel",
    "align",
    "valign",
    "border",
    "cellpadding",
    "cellspacing",
    "color",
    "face",
    "size",
    "dir",
    "lang",
    "allow",
    "allowfullscreen",
    "frameborder"
  ]);

  for (const el of [...doc.body.querySelectorAll("*")]) {
    // Loại bỏ thẻ không nằm trong danh sách cho phép.
    // Giữ lại nội dung văn bản bên trong.
    if (!allowed.has(el.tagName)) {
      el.replaceWith(...el.childNodes);
      continue;
    }

    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();

      // Không cho phép sự kiện JavaScript.
      if (
        name.startsWith("on") ||
        [
          "srcdoc",
          "class",
          "id",
          "contenteditable"
        ].includes(name)
      ) {
        el.removeAttribute(attr.name);
        continue;
      }

      	// Giữ metadata Google Drive khi được yêu cầu.
	// Các module khác vẫn sử dụng cleanHTML mặc định.
	if (name.startsWith("data-drive-")) {
  	if (
    	!preserveDriveMedia ||
    	!allowedDriveAttributes.has(name)
  	) {
    	el.removeAttribute(attr.name);
  	}
  	continue;
	}

      // Thuộc tính điều khiển audio/video.
      if (allowedMediaAttributes.has(name)) {
        if (
          el.tagName === "AUDIO" ||
          el.tagName === "VIDEO"
        ) {
          continue;
        }

        el.removeAttribute(attr.name);
        continue;
      }

      // Lọc CSS inline.
      if (name === "style") {
        const safe = safeStyle(attr.value);

        if (safe) {
          el.setAttribute("style", safe);
        } else {
          el.removeAttribute("style");
        }

        continue;
      }

      // Kiểm tra URL.
      if (name === "src" || name === "href") {
        const value = attr.value.trim();

        const safe = name === "src"
          ? /^(https:\/\/|blob:|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i.test(value)
          : /^(https:\/\/|mailto:|#)/i.test(value);

        if (!safe) {
          el.removeAttribute(attr.name);
        }

        continue;
      }

      // Các thuộc tính HTML thông thường được phép.
      if (!allowedNormalAttributes.has(name)) {
        el.removeAttribute(attr.name);
      }
    }

    // Thiết lập an toàn cho liên kết.
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }

    // Thiết lập hiển thị hình ảnh.
    if (el.tagName === "IMG") {
      el.setAttribute("loading", "lazy");
      el.style.maxWidth ||= "100%";
    }

    // Chỉ cho phép iframe từ các nguồn tin cậy.
    if (el.tagName === "IFRAME") {
      const src = el.getAttribute("src") || "";

      let host = "";

      try {
        const url = new URL(src);

        if (url.protocol === "https:") {
          host = url.hostname.toLowerCase();
        }
      } catch {
        host = "";
      }

      const allowedHosts = new Set([
  	"www.youtube-nocookie.com",
  	"www.youtube.com",
  	"drive.google.com",
  	"fliphtml5.com",
  	"www.fliphtml5.com"
	]);

      if (!allowedHosts.has(host)) {
        el.remove();
      } else {
        el.setAttribute("loading", "lazy");
        el.setAttribute("allowfullscreen", "");
      }
    }
  }

  // Word thường tạo các đoạn P rỗng.
  doc.body.querySelectorAll("p").forEach((p) => {
    if (
      !p.textContent.trim() &&
      !p.querySelector("img,table,br")
    ) {
      p.remove();
    }
  });

  return doc.body.innerHTML;
}

// =====================================================
// CONVERT HTML TO PLAIN TEXT
// =====================================================

export function plainText(html) {
  const doc = new DOMParser().parseFromString(
    String(html || ""),
    "text/html"
  );

  return (
    doc.body.innerText ||
    doc.body.textContent ||
    ""
  )
    .replace(/\u00a0/g, " ")
    .trim();
}

// =====================================================
// FORMAT DATE TIME
// =====================================================

export function formatDateTime(value) {
  if (!value) return "—";

  const [date, time = ""] = String(value).split("T");

  const [y, m, d] = date.split("-");

  return `${d || ""}/${m || ""}/${y || ""}${time ? ` ${time}` : ""}`;
}

// =====================================================
// GENERATE ID
// =====================================================

export function makeId(prefix = "item") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

// =====================================================
// VALIDATE HTTPS URL LIST
// =====================================================

export function validHttpsList(value, label) {
  return String(value || "")
    .split(/\r?\n/)
    .map(x => x.trim())
    .filter(Boolean)
    .map(raw => {
      let url;

      try {
        url = new URL(raw);
      } catch {
        throw new Error(
          `${label}: liên kết không hợp lệ (${raw}).`
        );
      }

      if (url.protocol !== "https:") {
        throw new Error(
          `${label}: chỉ chấp nhận liên kết HTTPS.`
        );
      }

      return url.href;
    });
}
