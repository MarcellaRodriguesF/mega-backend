import { resolveLogoPath } from "../../../modules/daily-reports/daily-reports.branding.js";

/**
 * Layout dos e-mails da MEGA: tabela centralizada (compatível com clientes de
 * e-mail), verde MEGA, logo embutida (cid), tipografia do sistema.
 */
export const BRAND = {
  primary: "#046939",
  dark: "#053229",
  text: "#1f2937",
  muted: "#6b7280",
  border: "#e5e7eb",
  background: "#f4f6f5",
};

export const LOGO_CID = "logo-mega";

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

export function logoAttachment() {
  const logo = resolveLogoPath();
  return logo ? [{ filename: "logo-mega.png", path: logo, cid: LOGO_CID }] : [];
}

export function emailLayout({ preheader, body }: { preheader: string; body: string }) {
  const hasLogo = logoAttachment().length > 0;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>MEGA</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.background};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${BRAND.text};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.background};padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${BRAND.border};border-radius:12px;overflow:hidden;">
<tr><td style="padding:28px 32px 20px;border-bottom:4px solid ${BRAND.primary};">
${hasLogo ? `<img src="cid:${LOGO_CID}" alt="MEGA" width="132" style="display:block;width:132px;height:auto;border:0;">` : `<strong style="font-size:22px;color:${BRAND.primary};letter-spacing:.04em;">MEGA</strong>`}
</td></tr>
<tr><td style="padding:28px 32px 8px;font-size:15px;line-height:1.6;">
${body}
</td></tr>
<tr><td style="padding:20px 32px 28px;font-size:12px;line-height:1.5;color:${BRAND.muted};border-top:1px solid ${BRAND.border};">
MEGA Soluções · Mensagem automática, não responda este e-mail.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
