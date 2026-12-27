import { BRAND, emailLayout, escapeHtml, logoAttachment } from "./layout.js";
import type { EmailMessage } from "../email.service.js";

function greeting(name: string | null) {
  const first = name?.trim().split(/\s+/)[0];
  return first ? `Olá, ${first}!` : "Olá!";
}

function validity(minutes: number) {
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? "hora" : "horas"}`;
  }
  return `${minutes} minutos`;
}

/** E-mail de redefinição de senha. Nunca contém a senha atual. */
export function passwordResetEmail(input: { to: string; name: string | null; resetUrl: string; validMinutes: number }): EmailMessage {
  const url = escapeHtml(input.resetUrl);
  const valid = validity(input.validMinutes);
  const body = `
<p style="margin:0 0 16px;font-size:18px;font-weight:600;color:${BRAND.text};">${escapeHtml(greeting(input.name))}</p>
<p style="margin:0 0 16px;">Recebemos uma solicitação para redefinir a senha da sua conta na MEGA. Para criar uma nova senha, clique no botão abaixo.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;">
<tr><td style="border-radius:8px;background:${BRAND.primary};">
<a href="${url}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Redefinir senha</a>
</td></tr>
</table>
<p style="margin:0 0 8px;font-size:13px;color:${BRAND.muted};">Se o botão não funcionar, copie e cole este endereço no navegador:</p>
<p style="margin:0 0 20px;font-size:13px;word-break:break-all;"><a href="${url}" style="color:${BRAND.primary};">${url}</a></p>
<p style="margin:0 0 16px;padding:12px 14px;background:#f0f7f3;border-radius:8px;font-size:14px;">O link vale por <strong>${valid}</strong> e só pode ser usado uma vez.</p>
<p style="margin:0 0 8px;font-size:14px;color:${BRAND.muted};">Não pediu a redefinição? Ignore este e-mail: sua senha continua a mesma. Se receber pedidos que não fez, avise o administrador da MEGA.</p>`;
  return {
    to: input.to,
    subject: "Redefinição de senha da MEGA",
    html: emailLayout({ preheader: `Crie uma nova senha. O link vale por ${valid}.`, body }),
    text: [
      greeting(input.name),
      "",
      "Recebemos uma solicitação para redefinir a senha da sua conta na MEGA.",
      `Para criar uma nova senha, acesse: ${input.resetUrl}`,
      "",
      `O link vale por ${valid} e só pode ser usado uma vez.`,
      "Não pediu a redefinição? Ignore este e-mail: sua senha continua a mesma.",
    ].join("\n"),
    attachments: logoAttachment(),
  };
}

/** Aviso de que a senha foi alterada (segurança: o dono percebe uma troca indevida). */
export function passwordChangedEmail(input: { to: string; name: string | null; loginUrl: string }): EmailMessage {
  const url = escapeHtml(input.loginUrl);
  const body = `
<p style="margin:0 0 16px;font-size:18px;font-weight:600;">${escapeHtml(greeting(input.name))}</p>
<p style="margin:0 0 16px;">A senha da sua conta na MEGA foi alterada agora há pouco. Por segurança, as sessões abertas foram encerradas e será preciso entrar novamente.</p>
<p style="margin:0 0 20px;"><a href="${url}" style="color:${BRAND.primary};font-weight:600;">Acessar a MEGA</a></p>
<p style="margin:0 0 8px;font-size:14px;color:${BRAND.muted};">Não foi você? Solicite uma nova redefinição de senha e avise o administrador da MEGA imediatamente.</p>`;
  return {
    to: input.to,
    subject: "Sua senha da MEGA foi alterada",
    html: emailLayout({ preheader: "A senha da sua conta foi alterada.", body }),
    text: [greeting(input.name), "", "A senha da sua conta na MEGA foi alterada. As sessões abertas foram encerradas.", `Acesse: ${input.loginUrl}`, "", "Não foi você? Solicite uma nova redefinição e avise o administrador."].join("\n"),
    attachments: logoAttachment(),
  };
}
