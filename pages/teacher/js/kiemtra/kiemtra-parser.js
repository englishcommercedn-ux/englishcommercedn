import { cleanHTML } from "./kiemtra-utils.js";

const BLOCK_SELECTOR = "p,div,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre";
const QUESTION_RE = /^\s*(?:Câu\s*)?(\d{1,3})\s*[.:)\-]/i;
const OPTION_RE = /^\s*([A-D])\s*[.)\-:]\s*/i;

function blocksIn(doc) {
  const all = [...doc.body.querySelectorAll(BLOCK_SELECTOR)];
  const leaves = all.filter(el => ![...el.children].some(child => child.matches(BLOCK_SELECTOR)));
  return leaves.length ? leaves : [doc.body];
}

function textAndStar(block) {
  const clone = block.cloneNode(true);
  const text = (clone.innerText || clone.textContent || "").replace(/\u00a0/g, " ").trim();
  return { text, marked: /\*\s*$/.test(text) };
}

export function parseExamHTML(inputHTML) {
  const html = cleanHTML(inputHTML, {
    preserveDriveMedia: true
  });
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = blocksIn(doc);
  const answerKey = {};
  const errors = [];
  let activeQuestion = null;
  let optionCount = 0;
  let questionCount = 0;

  const finishQuestion = () => {
    if (!activeQuestion) return;
    if (activeQuestion.options.length) {
      optionCount += activeQuestion.options.length;
      const correct = activeQuestion.options.filter(x => x.correct);
      if (correct.length !== 1) errors.push(`Câu ${activeQuestion.number}: Sót đáp án dấu * hoặc nhiều hơn 2 đáp án.`);
      else answerKey[String(activeQuestion.number)] = correct[0].label;
    }
    activeQuestion = null;
  };

  for (const block of blocks) {
  const blockText = (block.innerText || block.textContent || "").replace(/\u00a0/g, " ");
  const lines = [blockText.replace(/\s+/g, " ").trim()].filter(Boolean);
  for (const line of lines) {
      const q = line.match(QUESTION_RE);
      if (q) {
        finishQuestion();
        activeQuestion = { number: Number(q[1]), options: [] };
        questionCount++;
      }
      const optionMatches = [...line.matchAll(/(?:^|\s)([A-D])\s*[.)\-:]\s*/gi)];
      if (!optionMatches.length) continue;
      if (!activeQuestion) {
        activeQuestion = { number: questionCount + 1, options: [] };
        questionCount++;
      }
      optionMatches.forEach((match, index) => {
        const start = match.index + match[0].length;
        const end = index + 1 < optionMatches.length ? optionMatches[index + 1].index : line.length;
        const optionText = line.slice(start, end).trim();
        activeQuestion.options.push({ label: match[1].toUpperCase(), correct: /\*\s*$/.test(optionText) });
      });
    }
  }
  finishQuestion();

  // Gỡ dấu * chỉ ở cuối lựa chọn; không xóa dấu sao ở phần nội dung khác.
  for (const block of blocks) {
    const txt = (block.innerText || block.textContent || "").replace(/\u00a0/g, " ").trim();
    if (!OPTION_RE.test(txt) && !/(?:^|\s)[A-D]\s*[.)\-:]\s*/i.test(txt)) continue;
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      node.nodeValue = node.nodeValue
        .replace(/\*(?=\s+[A-D]\s*[.)\-:]|\s*$)/gi, "");
    }
  }

  const studentHTML = doc.body.innerHTML;
  return { sourceHTML: html, studentHTML, answerKey, questionCount, errors };
}

export function validateParsedExam(parsed, totalTN) {
  if (Number(totalTN) > 0 && parsed.questionCount === 0) throw new Error("Chưa nhận diện được câu trắc nghiệm. Mỗi câu cần có tiêu đề dạng ‘Câu 1:’ và lựa chọn A–D.");
  if (Number(totalTN) > 0 && parsed.errors.length) throw new Error(parsed.errors.join("\n"));
  if (Number(totalTN) > 0 && Object.keys(parsed.answerKey).length !== parsed.questionCount) throw new Error("Số đáp án đúng chưa khớp số câu trắc nghiệm. Anh kiểm tra lại dấu * ở cuối lựa chọn đúng.");
  return parsed;
}

export function restoreAnswerMarks(inputHTML, answerKey = {}) {
  const doc = new DOMParser().parseFromString(
    cleanHTML(inputHTML, { preserveDriveMedia: true }),
    "text/html"
  );
  const blocks = blocksIn(doc);
  let currentQuestion = null;
  for (const block of blocks) {
    const text = (block.innerText || block.textContent || "").replace(/\u00a0/g, " ").trim();
    const q = text.match(QUESTION_RE);
    if (q) { currentQuestion = q[1]; continue; }
    const option = text.match(OPTION_RE);
    if (!option || !currentQuestion || answerKey[String(currentQuestion)] !== option[1].toUpperCase()) continue;
    if (/\*\s*$/.test(text)) continue;
    block.appendChild(doc.createTextNode(" *"));
  }
  return doc.body.innerHTML;
}
