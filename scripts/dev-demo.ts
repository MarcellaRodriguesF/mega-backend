/**
 * Sobe a API apontando para o banco de DEMONSTRAÇÃO isolado
 * (DEMO_DATABASE_URL) e para o diretório de arquivos de demonstração.
 * O banco de desenvolvimento (DATABASE_URL do .env) não é usado.
 */
import dotenv from "dotenv";

import { assertDisposableDatabase, describeDatabaseUrl } from "../src/shared/database/database-target.js";

const fileEnv: Record<string, string> = {};
dotenv.config({ quiet: true, processEnv: fileEnv });

const demoUrl = (process.env.DEMO_DATABASE_URL ?? fileEnv.DEMO_DATABASE_URL)?.trim();
if (!demoUrl) throw new Error("DEMO_DATABASE_URL não definida.");
assertDisposableDatabase(demoUrl, "demo", { developmentUrl: fileEnv.DATABASE_URL, variableName: "DEMO_DATABASE_URL" });

process.env.DATABASE_URL = demoUrl;
process.env.FILE_STORAGE_PATH = (process.env.DEMO_FILE_STORAGE_PATH ?? fileEnv.DEMO_FILE_STORAGE_PATH)?.trim() || "storage-demo";
console.info(`[demo] API usando ${describeDatabaseUrl(demoUrl)} e arquivos em ${process.env.FILE_STORAGE_PATH}`);

await import("../src/server.js");
