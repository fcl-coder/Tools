import fs from 'fs/promises';
import path from 'path';
import type { OfficePreviewResult } from '../src/types/ipc';

const MAX_OFFICE_SIZE = 30 * 1024 * 1024; // 30MB safety cap
const MAX_EXCEL_ROWS = 1000;

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function extractPptxParagraphs(xml: string): string[] {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [];
  for (const p of pMatches) {
    const tMatches = p.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || [];
    if (tMatches.length === 0) continue;
    const line = tMatches
      .map((t) => decodeXmlEntities(t.replace(/<a:t\b[^>]*>|<\/a:t>/g, '')))
      .join('')
      .trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs;
}

export async function readOfficePreview(filePath: string): Promise<OfficePreviewResult> {
  const ext = path.extname(filePath).toLowerCase();

  try {
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_OFFICE_SIZE) {
      return {
        kind: 'unsupported',
        error: `文件过大（${(stat.size / 1024 / 1024).toFixed(1)} MB），请点击「用系统软件打开」查看。`,
      };
    }

    // 1. Word (.docx)
    if (ext === '.docx') {
      // Lazy-require so mammoth is never loaded into RAM unless a .docx is opened
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mammoth = require('mammoth');
      const res = await mammoth.convertToHtml({ path: filePath });
      return {
        kind: 'docx',
        html: res.value || '<p style="color:#8c919a">（空白文档）</p>',
      };
    }

    // 2. Excel (.xlsx / .xls / .xlsm)
    if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const XLSX = require('xlsx');
      const wb = XLSX.readFile(filePath, { sheetRows: MAX_EXCEL_ROWS + 1 });
      const sheets = wb.SheetNames.map((name: string) => {
        const ws = wb.Sheets[name];
        const rawRows: unknown[][] = XLSX.utils.sheet_to_json(ws, {
          header: 1,
          defval: '',
          blankrows: false,
        });
        const truncated = rawRows.length > MAX_EXCEL_ROWS;
        const rows = (truncated ? rawRows.slice(0, MAX_EXCEL_ROWS) : rawRows).map((r) =>
          (Array.isArray(r) ? r : []).map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
        );
        return { name, rows, truncated };
      });
      return { kind: 'excel', sheets };
    }

    // 3. PowerPoint (.pptx)
    if (ext === '.pptx') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const JSZip = require('jszip');
      const buf = await fs.readFile(filePath);
      const zip = await JSZip.loadAsync(buf);

      const slideFiles = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => {
          const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
          const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
          return na - nb;
        });

      const slides: { index: number; texts: string[]; notes?: string }[] = [];
      for (let i = 0; i < slideFiles.length; i++) {
        const xml = await zip.files[slideFiles[i]].async('string');
        const texts = extractPptxParagraphs(xml);

        // Optional speaker notes
        const slideNum = slideFiles[i].match(/slide(\d+)\.xml/i)?.[1];
        let notes: string | undefined;
        if (slideNum && zip.files[`ppt/notesSlides/notesSlide${slideNum}.xml`]) {
          const notesXml = await zip.files[`ppt/notesSlides/notesSlide${slideNum}.xml`].async('string');
          const notesLines = extractPptxParagraphs(notesXml);
          if (notesLines.length > 0) notes = notesLines.join('\n');
        }

        slides.push({ index: i + 1, texts, notes });
      }

      return { kind: 'pptx', slides };
    }

    return {
      kind: 'unsupported',
      error: `暂不支持直接内嵌预览 ${ext} 格式（旧版 .doc / .ppt 二进制格式请点击「用系统软件打开」查看）。`,
    };
  } catch (err: any) {
    return {
      kind: 'unsupported',
      error: `解析失败: ${err?.message || String(err)}`,
    };
  }
}
