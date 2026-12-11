import type { Score } from "./types";

export const SCORE_FORMAT_LINE = 'SCORE: <0-3>/3 · thiếu: <ý còn thiếu hoặc "không">';

const TASK_LINE = "Hãy chấm câu trả lời của người học trên thang 0–3 dựa trên rubric bên dưới.";

/**
 * Copy-paste prompt for grading a free-text answer in Claude (FR5). With `domainName` the grader role
 * is a strict examiner of that domain (e.g. "Backend", "Tiếng Nhật thương mại"); without it, the
 * original senior backend reviewer.
 */
export function buildGradingPrompt(
  q: { prompt: string; modelAnswer: string; rubric: string[] },
  userAnswer: string,
  opts: { domainName?: string } = {},
): string {
  const role = opts.domainName
    ? `Bạn là giám khảo nghiêm khắc về ${opts.domainName}.`
    : "Bạn là một senior backend engineer đang review rất nghiêm khắc.";
  return [
    `${role} ${TASK_LINE}`,
    "",
    "Thang điểm: 0 = sai hoặc không trả lời được; 1 = chỉ đúng một phần nhỏ; 2 = đúng ý chính nhưng thiếu ý quan trọng; 3 = đúng và đủ các ý theo rubric.",
    "",
    "## Câu hỏi",
    q.prompt,
    "",
    "## Đáp án mẫu",
    q.modelAnswer,
    "",
    "## Rubric",
    ...q.rubric.map((r) => `- ${r}`),
    "",
    "## Câu trả lời của người học",
    userAnswer,
    "",
    "## Yêu cầu",
    "Nêu ngắn gọn các ý sai và các ý còn thiếu so với rubric. Không khen thừa, không bịa thêm ý ngoài rubric.",
    "Dòng cuối cùng của câu trả lời PHẢI đúng định dạng sau (một dòng duy nhất):",
    SCORE_FORMAT_LINE,
  ].join("\n");
}

export function parseScoreLine(text: string): { score: Score; note: string } | null {
  const cleaned = text
    .replace(/[*`]/g, "")
    .replace(/：/g, ":")
    .replace(/／/g, "/");
  const re = /SCORE\s*:\s*(\d)\s*\/\s*(\d)(?!\d)(?:[ \t]*[·・|\-—–,:][ \t]*(?:thiếu[ \t]*:[ \t]*)?(.*))?/gi;
  let last: RegExpExecArray | null = null;
  for (const m of cleaned.matchAll(re)) last = m;
  if (!last) return null;
  const score = Number(last[1]);
  if (Number(last[2]) !== 3 || score < 0 || score > 3) return null;
  return { score: score as Score, note: (last[3] ?? "").trim() };
}
