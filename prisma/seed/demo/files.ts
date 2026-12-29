import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** Raiz do armazenamento de arquivos do banco de destino (definida pelo seed). */
export function demoStorageRoot() {
  return path.resolve(process.env.FILE_STORAGE_PATH?.trim() || "storage");
}

/** Grava o arquivo da chave se ainda não existir. Devolve true quando gravou. */
export async function ensureStoredFile(storageKey: string, buffer: Buffer) {
  const absolute = path.join(demoStorageRoot(), storageKey);
  const exists = await stat(absolute).then((info) => info.isFile()).catch(() => false);
  if (exists) return false;
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, buffer);
  return true;
}
