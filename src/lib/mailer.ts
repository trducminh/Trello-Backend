import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const transport = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null;

const TEMPLATES = {
  verifyEmail: {
    path: '/verify-email',
    subject: 'Xác thực email TaskBoard',
    intro: 'Nhấn vào liên kết dưới đây để xác thực email của bạn. Liên kết có hiệu lực trong 24 giờ.',
    button: 'Xác thực email',
  },
  resetPassword: {
    path: '/reset-password',
    subject: 'Đặt lại mật khẩu TaskBoard',
    intro: 'Nhấn vào liên kết dưới đây để đặt lại mật khẩu. Liên kết có hiệu lực trong 30 phút.',
    button: 'Đặt lại mật khẩu',
  },
} as const;

const FOOTER = 'Nếu bạn không yêu cầu email này, hãy bỏ qua nó.';

/**
 * Fire and forget: waiting for SMTP (or surfacing its errors) would reveal whether an account exists.
 * Without SMTP_HOST the link is only logged, for local development.
 */
export function sendTokenLink(kind: keyof typeof TEMPLATES, to: string, token: string): void {
  const t = TEMPLATES[kind];
  const link = `${env.APP_URL}${t.path}?token=${token}`;
  if (!transport) {
    logger.info({ link }, `${kind} link (SMTP_HOST not set, email not sent)`);
    return;
  }
  transport
    .sendMail({
      from: env.MAIL_FROM,
      to,
      subject: t.subject,
      text: `${t.intro}\n\n${link}\n\n${FOOTER}`,
      html: `<p>${t.intro}</p><p><a href="${link}">${t.button}</a></p><p>${FOOTER}</p>`,
    })
    .catch((err) => logger.error({ err, kind }, 'email send failed'));
}
