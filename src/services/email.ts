const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:3000";
const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim();
const EMAIL_FROM =
  process.env.EMAIL_FROM?.trim() ?? "Musafir-Go <onboarding@resend.dev>";
const EMAIL_REPLY_TO =
  process.env.EMAIL_REPLY_TO?.trim() ?? "support@musafirgo.app";

if (!RESEND_API_KEY) {
  console.warn("Email delivery disabled: set RESEND_API_KEY");
} else if (EMAIL_FROM.includes("resend.dev")) {
  console.warn(
    "EMAIL_FROM is using the Resend sandbox sender; set a verified domain sender before launch.",
  );
}

export function frontendUrl(path: string): string {
  return `${FRONTEND_URL.replace(/\/$/, "")}${path}`;
}

export function verificationUrl(token: string): string {
  return frontendUrl(`/verify-email?token=${encodeURIComponent(token)}`);
}

export function passwordResetUrl(token: string): string {
  return frontendUrl(`/reset-password?token=${encodeURIComponent(token)}`);
}

export const emailConfigured = Boolean(RESEND_API_KEY);

interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

async function deliver({ to, subject, text, html }: EmailMessage) {
  if (!RESEND_API_KEY) {
    console.info(
      `[email:dev] To: ${to}\n[email:dev] Subject: ${subject}\n[email:dev] ${text}`,
    );
    return false;
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to,
        subject,
        text,
        html,
        reply_to: EMAIL_REPLY_TO,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("Email delivery failed:", response.status, detail);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Email delivery error:", error);
    return false;
  }
}

function layout(title: string, body: string) {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
    <div style="max-width:560px;margin:0 auto;padding:32px 16px">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden">
        <div style="background:linear-gradient(135deg,#2563eb,#059669);padding:22px 24px;color:#ffffff">
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em">Musafir-Go</div>
          <div style="font-size:12px;opacity:.85;margin-top:2px">Muslim-friendly travel planning</div>
        </div>
        <div style="padding:24px">
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${title}</h1>
          ${body}
        </div>
      </div>
      <p style="text-align:center;font-size:11px;color:#94a3b8;margin:16px 0 0">
        Musafir-Go · If you did not request this email, you can ignore it.
      </p>
    </div>
  </body>
</html>`;
}

function button(href: string, label: string) {
  return `<a href="${href}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 18px;border-radius:10px">${label}</a>`;
}

export async function sendVerificationEmail({
  to,
  name,
  url,
}: {
  to: string;
  name: string | null;
  url: string;
}) {
  const greeting = name?.trim() ? `Hi ${name.trim()},` : "Hi,";
  return deliver({
    to,
    subject: "Verify your Musafir-Go email",
    text: `${greeting}\n\nConfirm your email address to finish setting up Musafir-Go:\n${url}\n\nThis link expires in 24 hours.`,
    html: layout(
      "Verify your email",
      `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155">${greeting}</p>
       <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155">
         Confirm your email address to finish setting up Musafir-Go.
       </p>
       ${button(url, "Verify email")}
       <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#64748b">
         This link expires in 24 hours. If the button does not work, paste this URL into your browser:<br/>
         <span style="word-break:break-all">${url}</span>
       </p>`,
    ),
  });
}

export async function sendPasswordResetEmail({
  to,
  name,
  url,
}: {
  to: string;
  name: string | null;
  url: string;
}) {
  const greeting = name?.trim() ? `Hi ${name.trim()},` : "Hi,";
  return deliver({
    to,
    subject: "Reset your Musafir-Go password",
    text: `${greeting}\n\nUse this link to choose a new password:\n${url}\n\nThis link expires in 1 hour. If you did not request it, ignore this email.`,
    html: layout(
      "Reset your password",
      `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155">${greeting}</p>
       <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155">
         Use the button below to choose a new password for your Musafir-Go account.
       </p>
       ${button(url, "Choose a new password")}
       <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#64748b">
         This link expires in 1 hour. If you did not request a reset, you can ignore this email.
       </p>`,
    ),
  });
}
