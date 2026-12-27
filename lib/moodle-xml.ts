export type MoodleQuestion = {
  title: string;
  prompt: string;
  choices: string[];
  correctIndex: number;
  explanation: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const HTML_TAG =
  /<\/?(?:p|br|div|span|b|i|strong|em|u|sub|sup|code|pre|ul|ol|li|h[1-6]|img|a|table|tr|td|th|tbody|thead)\b[^>]*>/gi;

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

/** Moodle keeps HTML inside XML, either in CDATA or escaped once more. The result is plain text. */
function plainText(raw: string, format: string): string {
  const cdata = raw.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
  const content = cdata ? cdata[1] : decodeEntities(raw);
  // Plain-text answers such as `<br>` are the answer itself, not formatting.
  const isHtml = Boolean(cdata) || format === 'html';
  return (isHtml ? decodeEntities(content.replace(HTML_TAG, ' ')) : content).replace(/\s+/g, ' ').trim();
}

const formatOf = (attributes: string) => attributes.match(/\bformat=["']([^"']+)["']/i)?.[1].toLowerCase() ?? '';

/** Reads the multiple-choice questions with one right answer. Everything else is counted as skipped. */
export function parseMoodleXml(xml: string): { questions: MoodleQuestion[]; skipped: number } {
  const questions: MoodleQuestion[] = [];
  let skipped = 0;
  for (const [, type, block] of xml.matchAll(
    /<question\b[^>]*\btype=["']([^"']+)["'][^>]*>([\s\S]*?)<\/question>/gi,
  )) {
    if (type === 'category') continue;
    const textOf = (tag: string) => {
      const found = block.match(new RegExp(`<${tag}\\b([^>]*)>\\s*<text>([\\s\\S]*?)</text>`, 'i'));
      return found ? plainText(found[2], formatOf(found[1])) : '';
    };
    const answers = [...block.matchAll(/<answer\b([^>]*)>\s*<text>([\s\S]*?)<\/text>/gi)].map((m) => ({
      fraction: Number(m[1].match(/\bfraction=["']([^"']+)["']/i)?.[1] ?? 0),
      text: plainText(m[2], formatOf(m[1])),
    }));
    const prompt = textOf('questiontext');
    const right = answers.filter((a) => a.fraction > 0);
    // Several partly correct answers cannot become a question with one key.
    if (type !== 'multichoice' || !prompt || answers.length < 2 || answers.some((a) => !a.text) || right.length !== 1) {
      skipped++;
      continue;
    }
    questions.push({
      title: textOf('name') || prompt.slice(0, 80),
      prompt,
      choices: answers.map((a) => a.text),
      correctIndex: answers.indexOf(right[0]),
      explanation: textOf('generalfeedback'),
    });
  }
  return { questions, skipped };
}
