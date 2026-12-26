import { createTransport } from "nodemailer";

export const mailIsConfigured = () => Boolean(process.env.SMTP_URL);

export async function sendMail(to: string, subject: string, text: string) {
  await createTransport(process.env.SMTP_URL).sendMail({
    from: process.env.MAIL_FROM,
    to,
    subject,
    text,
  });
}
