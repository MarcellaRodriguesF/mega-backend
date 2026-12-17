/**
 * Gera um PDF 1.4 real e válido (uma página, fontes padrão Helvetica,
 * WinAnsiEncoding), com tabela xref correta. Usado só para documentos de
 * demonstração, que trazem a marca "DOCUMENTO FICTÍCIO".
 */

function toLatin1(text: string) {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\xff]/g, "?");
}

function escapePdfText(text: string) {
  return toLatin1(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrap(text: string, width: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > width) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = (current + " " + word).trim();
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export function buildDemoPdf(input: { title: string; subtitle: string; paragraphs: string[] }) {
  const commands: string[] = ["BT", "/F1 16 Tf", "56 780 Td", `(${escapePdfText(input.title)}) Tj`, "ET"];
  commands.push("BT", "/F2 10 Tf", "56 760 Td", `(${escapePdfText(input.subtitle)}) Tj`, "ET");
  commands.push("BT", "/F1 11 Tf", "56 735 Td", `(${escapePdfText("DOCUMENTO FICTÍCIO - AMBIENTE DE DEMONSTRAÇÃO MEGA")}) Tj`, "ET");

  let y = 705;
  commands.push("BT", "/F2 11 Tf", "14 TL", `56 ${y} Td`);
  for (const paragraph of input.paragraphs) {
    for (const line of wrap(paragraph, 92)) {
      commands.push(`(${escapePdfText(line)}) Tj`, "T*");
      y -= 14;
    }
    commands.push("T*");
    y -= 14;
    if (y < 80) break;
  }
  commands.push("ET");

  const content = Buffer.from(commands.join("\n"), "latin1");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0]!.length;
  const push = (buffer: Buffer) => {
    chunks.push(buffer);
    length += buffer.length;
  };

  objects.forEach((body, index) => {
    offsets.push(length);
    push(Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, "latin1"));
  });
  offsets.push(length);
  push(Buffer.from(`6 0 obj\n<< /Length ${content.length} >>\nstream\n`, "latin1"));
  push(content);
  push(Buffer.from("\nendstream\nendobj\n", "latin1"));

  const xrefOffset = length;
  const xref = [
    "xref",
    `0 ${offsets.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${offsets.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefOffset),
    "%%EOF",
    "",
  ].join("\n");
  push(Buffer.from(xref, "latin1"));

  return Buffer.concat(chunks);
}
