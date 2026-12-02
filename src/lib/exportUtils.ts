import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from 'docx';
import type { HandwrittenNote } from '../types';

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'handwritten-note'
  );
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportNoteAsTxt(note: HandwrittenNote): void {
  const lines = [
    note.title,
    `Date: ${new Date(note.updatedAt).toLocaleString()}`,
    note.tags.length ? `Tags: ${note.tags.map((t) => `#${t}`).join(' ')}` : '',
    '',
    note.summary ? `Summary:\n${note.summary}\n` : '',
    '---',
    '',
    note.correctedTranscript,
  ].filter((line) => line !== undefined);

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, `${slugify(note.title)}.txt`);
}

export function buildMarkdownContent(note: HandwrittenNote): string {
  const frontmatter = [
    '---',
    `title: "${note.title.replace(/"/g, '\\"')}"`,
    `date: ${note.updatedAt}`,
    `tags: [${note.tags.map((t) => `"${t}"`).join(', ')}]`,
    `confidence: ${Math.round(note.confidenceScore)}%`,
    '---',
    '',
  ].join('\n');

  const body = [
    `# ${note.title}`,
    '',
    note.summary ? `> ${note.summary}\n` : '',
    note.correctedTranscript,
  ]
    .filter(Boolean)
    .join('\n');

  return `${frontmatter}${body}\n`;
}

export function exportNoteAsMarkdown(note: HandwrittenNote): void {
  const md = buildMarkdownContent(note);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `${slugify(note.title)}.md`);
}

export function exportNoteAsPdf(note: HandwrittenNote): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let y = 56;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  const titleLines = doc.splitTextToSize(note.title, maxWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 22 + 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  const meta = `${new Date(note.updatedAt).toLocaleDateString()} · Confidence ${Math.round(
    note.confidenceScore
  )}%${note.tags.length ? ' · ' + note.tags.map((t) => `#${t}`).join(' ') : ''}`;
  const metaLines = doc.splitTextToSize(meta, maxWidth);
  doc.text(metaLines, margin, y);
  y += metaLines.length * 14 + 10;

  doc.setDrawColor(220, 220, 220);
  doc.line(margin, y, pageWidth - margin, y);
  y += 18;

  if (note.summary) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(11);
    doc.setTextColor(65, 65, 65);
    const sumLines = doc.splitTextToSize(note.summary, maxWidth);
    doc.text(sumLines, margin, y);
    y += sumLines.length * 15 + 14;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.5);
  doc.setTextColor(25, 25, 25);

  const paragraphs = note.correctedTranscript.split('\n');
  for (const para of paragraphs) {
    const wrapped = doc.splitTextToSize(para || ' ', maxWidth);
    for (const line of wrapped) {
      if (y > pageHeight - margin) {
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin, y);
      y += 16;
    }
  }

  doc.save(`${slugify(note.title)}.pdf`);
}

export async function exportNoteAsDocx(note: HandwrittenNote): Promise<void> {
  const paragraphs: Paragraph[] = [
    new Paragraph({
      text: note.title,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `${new Date(note.updatedAt).toLocaleDateString()}  ·  Confidence ${Math.round(
            note.confidenceScore
          )}%${note.tags.length ? '  ·  ' + note.tags.map((t) => `#${t}`).join(' ') : ''}`,
          color: '666666',
          size: 20,
        }),
      ],
      spacing: { after: 200 },
    }),
  ];

  if (note.summary) {
    paragraphs.push(
      new Paragraph({
        children: [
          new TextRun({
            text: note.summary,
            italics: true,
            color: '444444',
          }),
        ],
        spacing: { after: 220 },
      })
    );
  }

  for (const line of note.correctedTranscript.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('### ')) {
      paragraphs.push(
        new Paragraph({
          text: trimmed.replace(/^###\s+/, ''),
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 140, after: 80 },
        })
      );
    } else if (trimmed.startsWith('## ')) {
      paragraphs.push(
        new Paragraph({
          text: trimmed.replace(/^##\s+/, ''),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 180, after: 100 },
        })
      );
    } else if (trimmed.startsWith('# ')) {
      paragraphs.push(
        new Paragraph({
          text: trimmed.replace(/^#\s+/, ''),
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 200, after: 120 },
        })
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      paragraphs.push(
        new Paragraph({
          text: trimmed.slice(2),
          bullet: { level: 0 },
          spacing: { after: 60 },
        })
      );
    } else {
      paragraphs.push(
        new Paragraph({
          text: line,
          spacing: { after: 100 },
        })
      );
    }
  }

  const doc = new Document({
    sections: [{ children: paragraphs }],
  });

  const blob = await Packer.toBlob(doc);
  triggerDownload(blob, `${slugify(note.title)}.docx`);
}

export function exportNoteAsEvernoteEnex(note: HandwrittenNote): void {
  const escapeXml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const htmlLines = note.correctedTranscript
    .split('\n')
    .map((l) => `<div>${escapeXml(l) || '<br/>'}</div>`)
    .join('');

  const tagsXml = note.tags.map((t) => `<tag>${escapeXml(t)}</tag>`).join('');
  const enex = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export3.dtd">
<en-export application="ScriptaAtelier">
  <note>
    <title>${escapeXml(note.title)}</title>
    <content><![CDATA[<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">
<en-note>${htmlLines}</en-note>]]></content>
    ${tagsXml}
  </note>
</en-export>`;

  const blob = new Blob([enex], { type: 'application/xml;charset=utf-8' });
  triggerDownload(blob, `${slugify(note.title)}.enex`);
}

export function buildObsidianUri(note: HandwrittenNote): string {
  const name = encodeURIComponent(note.title);
  const content = encodeURIComponent(buildMarkdownContent(note));
  return `obsidian://new?name=${name}&content=${content}`;
}

export function exportAllNotesArchive(notes: HandwrittenNote[]): void {
  const payload = {
    format: 'scripta-atelier-backup-v1',
    exportedAt: new Date().toISOString(),
    notes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, `scripta-backup-${new Date().toISOString().slice(0, 10)}.json`);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildNoteHtmlSnippet(note: HandwrittenNote): string {
  const paragraphs = note.correctedTranscript
    .split('\n')
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<br />'))
    .join('\n  ');
  const tagsHtml = note.tags.length
    ? `<p><strong>Tags:</strong> ${note.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</p>`
    : '';

  return `<article class="scripta-note">
  <h1>${escapeHtml(note.title)}</h1>
  <p><small>${escapeHtml(new Date(note.updatedAt).toLocaleDateString())}</small></p>
  ${note.summary ? `<blockquote>${escapeHtml(note.summary)}</blockquote>` : ''}
  ${paragraphs}
  ${tagsHtml}
</article>`;
}

export function exportNoteAsHtml(note: HandwrittenNote): void {
  const snippet = buildNoteHtmlSnippet(note);
  const fullDoc = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(note.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 720px; margin: 3rem auto; padding: 0 1.25rem; line-height: 1.65; color: #1c1917; background: #faf8f5; }
    h1 { font-size: 2rem; margin-bottom: 0.25rem; }
    blockquote { margin: 1.25rem 0; padding: 0.75rem 1rem; background: #f2efe9; border-radius: 8px; color: #57534e; }
    p { margin: 0.65rem 0; }
  </style>
</head>
<body>
${snippet}
</body>
</html>`;
  const blob = new Blob([fullDoc], { type: 'text/html;charset=utf-8' });
  triggerDownload(blob, `${slugify(note.title)}.html`);
}

