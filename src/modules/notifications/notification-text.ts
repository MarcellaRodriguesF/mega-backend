/**
 * Reparo de texto com mojibake (UTF-8 lido como Latin-1/Windows-1252, ex.:
 * "atribuÃ­da", "â€œ"). Aplicado só na LEITURA, para notificações antigas que
 * possam existir em algum ambiente; nada é regravado no banco. Textos novos
 * já são gravados em UTF-8.
 */
const CP1252_TO_BYTE: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88,
  "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93,
  "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b,
  "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

// Sequências típicas: "Ã" ou "Â" seguidos de byte de continuação, ou "â€" (aspas/travessão).
const MOJIBAKE = /[ÃÂ][\u0080-¿ŒœŠšŸŽžƒˆ˜–-›€™]|â€/;

export function repairMojibake(text: string) {
  if (!MOJIBAKE.test(text)) return text;
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code <= 0xff) bytes.push(code);
    else if (char in CP1252_TO_BYTE) bytes.push(CP1252_TO_BYTE[char]!);
    else return text; // não é mojibake reversível: mantém como está
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return text;
  }
}
