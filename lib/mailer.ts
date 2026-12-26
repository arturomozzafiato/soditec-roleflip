/** Email needs a provider key, a sender and a fixed origin (links must never follow a forged Host header). */
export function mailConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() &&
      process.env.ROLEFLIP_MAIL_FROM?.trim() &&
      process.env.PUBLIC_ORIGIN?.trim(),
  );
}

export async function sendMail(message: { to: string; subject: string; text: string }): Promise<void> {
  const res = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`,
    },
    body: JSON.stringify({
      from: process.env.ROLEFLIP_MAIL_FROM?.trim(),
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Mail provider returned HTTP ${res.status}`);
}
