import { deflateSync } from "node:zlib";

/**
 * Imagens PNG ILUSTRATIVAS para a demonstração (fotos de diário de obra e
 * evidências de chamados). São cenas desenhadas por código, com a faixa
 * "FOTO ILUSTRATIVA - DEMONSTRACAO MEGA": nunca se passam por foto real.
 * Sem dependências: codificador PNG mínimo (RGB 8 bits) com zlib.
 */

export type SceneKind = "pole" | "mast" | "rack" | "camera" | "cable" | "concrete";
export type Sky = "clear" | "cloudy" | "rain";

export interface Scene {
  kind: SceneKind;
  sky: Sky;
  /** Varia tons e posições entre fotos da mesma cena. */
  variant?: number;
}

export const ILLUSTRATIVE_WIDTH = 800;
export const ILLUSTRATIVE_HEIGHT = 600;

type Rgb = [number, number, number];

const GLYPHS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10011", "10001", "10001", "01111"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

class Canvas {
  readonly data: Buffer;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = Buffer.alloc(width * height * 3);
  }

  set(x: number, y: number, [r, g, b]: Rgb) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (Math.floor(y) * this.width + Math.floor(x)) * 3;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
  }

  rect(x: number, y: number, w: number, h: number, color: Rgb) {
    for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(this.height, y + h); yy++) {
      for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(this.width, x + w); xx++) this.set(xx, yy, color);
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, thickness: number, color: Rgb) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      this.rect(x0 + (x1 - x0) * t - thickness / 2, y0 + (y1 - y0) * t - thickness / 2, thickness, thickness, color);
    }
  }

  circle(cx: number, cy: number, radius: number, color: Rgb) {
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) if (x * x + y * y <= radius * radius) this.set(cx + x, cy + y, color);
    }
  }

  text(value: string, x: number, y: number, scale: number, color: Rgb) {
    let cursor = x;
    for (const char of value.toUpperCase()) {
      const glyph = GLYPHS[char] ?? GLYPHS[" "]!;
      glyph.forEach((row, gy) => {
        [...row].forEach((bit, gx) => {
          if (bit === "1") this.rect(cursor + gx * scale, y + gy * scale, scale, scale, color);
        });
      });
      cursor += 6 * scale;
    }
    return cursor - x;
  }
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as Rgb;

const SKIES: Record<Sky, [Rgb, Rgb]> = {
  clear: [[86, 156, 222], [196, 224, 245]],
  cloudy: [[140, 150, 160], [205, 210, 214]],
  rain: [[88, 96, 106], [150, 156, 162]],
};

function drawScene(canvas: Canvas, scene: Scene) {
  const { width, height } = canvas;
  const v = scene.variant ?? 0;
  const horizon = Math.round(height * (0.58 + (v % 3) * 0.03));
  const [skyTop, skyBottom] = SKIES[scene.sky];
  for (let y = 0; y < horizon; y++) canvas.rect(0, y, width, 1, mix(skyTop, skyBottom, y / horizon));
  const ground: Rgb = scene.kind === "concrete" ? [150, 120, 90] : [92, 132, 74];
  for (let y = horizon; y < height; y++) canvas.rect(0, y, width, 1, mix(ground, mix(ground, [40, 50, 35], 0.5), (y - horizon) / (height - horizon)));

  if (scene.sky === "rain") {
    for (let i = 0; i < 140; i++) {
      const x = (i * 97 + v * 31) % width;
      const y = (i * 53 + v * 17) % horizon;
      canvas.line(x, y, x - 6, y + 18, 1, [205, 212, 220]);
    }
  }
  if (scene.sky === "cloudy") {
    for (let i = 0; i < 4; i++) canvas.circle(120 + i * 190 + (v % 2) * 40, 90 + (i % 2) * 30, 48, [222, 226, 230]);
  }

  const dark: Rgb = [55, 60, 66];
  const metal: Rgb = [168, 174, 180];
  switch (scene.kind) {
    case "pole": {
      for (let i = 0; i < 3; i++) {
        const x = 160 + i * 230 + (v % 2) * 25;
        canvas.rect(x, horizon - 300 + i * 40, 16, 300 - i * 40 + 30, [120, 110, 100]);
        canvas.rect(x - 40, horizon - 280 + i * 40, 96, 8, dark);
      }
      canvas.line(168, horizon - 276, 628, horizon - 196, 2, [30, 30, 30]);
      break;
    }
    case "mast": {
      const x = width / 2 - 20 + (v % 3) * 20;
      for (let y = 0; y < 330; y += 30) {
        canvas.line(x, horizon - y, x + 40, horizon - y - 30, 3, metal);
        canvas.line(x + 40, horizon - y, x, horizon - y - 30, 3, metal);
      }
      canvas.rect(x - 4, horizon - 340, 6, 340, metal);
      canvas.rect(x + 38, horizon - 340, 6, 340, metal);
      canvas.circle(x + 70, horizon - 300, 26, [235, 235, 235]);
      canvas.rect(x - 30, horizon, 100, 26, [150, 150, 150]);
      break;
    }
    case "rack": {
      canvas.rect(250, 120, 300, 360, [40, 44, 50]);
      for (let i = 0; i < 9; i++) {
        canvas.rect(270, 140 + i * 36, 260, 26, [70, 76, 84]);
        canvas.circle(510, 153 + i * 36, 4, i % 3 === 0 ? [80, 200, 120] : [230, 170, 60]);
      }
      break;
    }
    case "camera": {
      canvas.rect(380, horizon - 280, 14, 290, metal);
      canvas.rect(300, horizon - 300, 130, 56, [228, 230, 232]);
      canvas.circle(300, horizon - 272, 24, dark);
      canvas.circle(300, horizon - 272, 12, [30, 60, 90]);
      break;
    }
    case "cable": {
      for (let i = 0; i < 4; i++) canvas.line(80, 200 + i * 40, 720, 260 + i * 30 + (v % 2) * 20, 6, [[20, 90, 170], [230, 120, 40], [40, 40, 40], [200, 200, 200]][i] as Rgb);
      canvas.rect(560, 160, 140, 220, [210, 212, 214]);
      break;
    }
    case "concrete": {
      canvas.rect(260, horizon - 40, 280, 90, [175, 175, 170]);
      canvas.rect(380, horizon - 160, 40, 120, metal);
      canvas.rect(250, horizon + 50, 300, 10, [120, 100, 80]);
      break;
    }
  }

  canvas.rect(0, height - 56, width, 56, [5, 50, 41]);
  const label = "FOTO ILUSTRATIVA - DEMONSTRACAO MEGA";
  canvas.text(label, (width - label.length * 18) / 2, height - 42, 3, [255, 255, 255]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer: Buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function illustrativePng(scene: Scene): Buffer {
  const canvas = new Canvas(ILLUSTRATIVE_WIDTH, ILLUSTRATIVE_HEIGHT);
  drawScene(canvas, scene);
  const rowLength = canvas.width * 3;
  const raw = Buffer.alloc((rowLength + 1) * canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    raw[y * (rowLength + 1)] = 0;
    canvas.data.copy(raw, y * (rowLength + 1) + 1, y * rowLength, (y + 1) * rowLength);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(canvas.width, 0);
  header.writeUInt32BE(canvas.height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
