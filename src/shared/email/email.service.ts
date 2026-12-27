import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import nodemailer, { type Transporter } from "nodemailer";

import { env } from "../../config/env.js";
import { ApiError } from "../http/api-error.js";

/**
 * Serviço de e-mail da MEGA.
 *
 * - Com SMTP_HOST: envia por SMTP (Google Workspace, Microsoft 365, Amazon SES,
 *   Resend, Brevo…). Credenciais só no ambiente do servidor.
 * - Sem SMTP_HOST e fora de produção: grava a mensagem real como .eml em
 *   <FILE_STORAGE_PATH>/mail-outbox (pasta ignorada pelo Git), para testar
 *   o fluxo localmente sem provedor. O log mostra só o caminho do arquivo.
 * - Sem SMTP_HOST em produção: recusa o envio (EMAIL_NOT_CONFIGURED).
 *
 * Nenhum conteúdo de e-mail (links, tokens) é escrito nos logs.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; path: string; cid: string }[];
}

export type EmailDelivery = { mode: "smtp" } | { mode: "outbox"; file: string };

let transporter: Transporter | null = null;

export function emailMode(): "smtp" | "outbox" | "disabled" {
  if (env.smtp.host) return "smtp";
  return env.isProduction ? "disabled" : "outbox";
}

export function outboxDirectory() {
  return path.join(env.fileStoragePath, "mail-outbox");
}

function smtpTransport() {
  transporter ??= nodemailer.createTransport({
    host: env.smtp.host!,
    port: env.smtp.port,
    secure: env.smtp.secure,
    ...(env.smtp.user ? { auth: { user: env.smtp.user, pass: env.smtp.password ?? "" } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transporter;
}

function sender() {
  return env.mailFrom || "MEGA <no-reply@localhost>";
}

export async function sendEmail(message: EmailMessage): Promise<EmailDelivery> {
  const mode = emailMode();
  if (mode === "disabled") {
    throw new ApiError("Envio de e-mails não configurado.", 503, "EMAIL_NOT_CONFIGURED");
  }
  if (mode === "smtp" && !env.mailFrom) {
    throw new ApiError("Remetente de e-mails (MAIL_FROM) não configurado.", 503, "EMAIL_NOT_CONFIGURED");
  }

  const mail = { from: sender(), to: message.to, subject: message.subject, html: message.html, text: message.text, attachments: message.attachments };

  if (mode === "smtp") {
    await smtpTransport().sendMail(mail);
    return { mode: "smtp" };
  }

  // Caixa local: gera a mensagem MIME completa (com a logo embutida) e grava o .eml.
  const local = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await local.sendMail(mail);
  const directory = outboxDirectory();
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.eml`);
  await writeFile(file, info.message as Buffer, { flag: "wx" });
  console.info(`[email] SMTP não configurado: mensagem gravada em ${file}`);
  return { mode: "outbox", file };
}
