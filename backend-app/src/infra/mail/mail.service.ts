import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import configuration from '../../config/configuration';
import { renderEmailHtml, renderEmailText, type EmailContent } from './mail.template';

/** Nội dung hiển thị lấy từ `EmailContent` (xem mail.template.ts) + người nhận và tiêu đề thư. */
interface EmailMessage extends EmailContent {
  to: string;
  subject: string;
}

/**
 * Sends account emails. Business code only calls `sendVerificationEmail` /
 * `sendPasswordResetEmail`, so switching driver never touches the auth module.
 *
 * Drivers:
 *  - console: prints the link to the backend log (dev default);
 *  - smtp: real delivery via nodemailer, configured with SMTP_* variables.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly config = configuration();
  private transporter?: Transporter;

  constructor() {
    // Fail fast: MAIL_DRIVER=smtp without a host would otherwise break every registration silently.
    if (this.config.mail.driver === 'smtp' && !this.config.mail.smtp.host) {
      throw new Error(
        'MAIL_DRIVER=smtp requires SMTP_HOST (plus SMTP_PORT/SMTP_USER/SMTP_PASS); see .env.example.',
      );
    }
  }

  async sendVerificationEmail(params: {
    to: string;
    fullName: string;
    token: string;
  }): Promise<void> {
    await this.deliver({
      to: params.to,
      fullName: params.fullName,
      subject: 'Xác thực email Learning Hub',
      heading: 'Xác thực email của bạn',
      preheader: 'Nhấn để kích hoạt tài khoản Learning Hub.',
      intro: 'Cảm ơn bạn đã đăng ký Learning Hub. Nhấn vào nút bên dưới để xác thực email và kích hoạt tài khoản.',
      cta: 'Xác thực email',
      link: `${this.config.appUrl}/auth/verify-email?token=${params.token}`,
      validity: 'Liên kết có hiệu lực trong 24 giờ',
      notice: 'Nếu bạn không đăng ký tài khoản này, hãy bỏ qua email',
    });
  }

  async sendPasswordResetEmail(params: {
    to: string;
    fullName: string;
    token: string;
  }): Promise<void> {
    await this.deliver({
      to: params.to,
      fullName: params.fullName,
      subject: 'Đặt lại mật khẩu Learning Hub',
      heading: 'Đặt lại mật khẩu',
      preheader: 'Nhấn để chọn mật khẩu mới cho tài khoản Learning Hub.',
      intro:
        'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Learning Hub của bạn. Nhấn vào nút bên dưới để chọn mật khẩu mới.',
      cta: 'Đặt lại mật khẩu',
      link: `${this.config.appUrl}/auth/reset-password?token=${params.token}`,
      validity: 'Liên kết có hiệu lực trong 1 giờ và chỉ dùng được một lần.',
      notice:
        'Nếu không phải bạn yêu cầu, hãy bỏ qua email — mật khẩu hiện tại vẫn giữ nguyên.',
    });
  }

  /** One transporter per process: nodemailer pools SMTP connections. */
  private getTransporter(): Transporter {
    if (!this.transporter) {
      const { host, port, user, pass, secure } = this.config.mail.smtp;

      this.transporter = createTransport({
        host,
        port,
        secure,
        // Empty SMTP_USER = server không cần đăng nhập (SMTP nội bộ, MailHog…).
        auth: user ? { user, pass } : undefined,
      });
    }

    return this.transporter;
  }

  private async deliver(message: EmailMessage): Promise<void> {
    if (this.config.mail.driver !== 'smtp') {
      this.logger.log(`${message.subject} for ${message.to} (${message.fullName})`);
      this.logger.log(`Link: ${message.link}`);
      return;
    }

    try {
      const info = await this.getTransporter().sendMail({
        from: this.config.mail.from,
        to: message.to,
        subject: message.subject,
        text: renderEmailText(message),
        html: renderEmailHtml(message),
      });

      this.logger.log(`${message.subject} sent to ${message.to} (${info.messageId})`);
    } catch (error) {
      // Không ném lỗi: dữ liệu đã lưu, người dùng vẫn yêu cầu lại được (xác thực / quên mật khẩu).
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send "${message.subject}" to ${message.to}: ${reason}`);
    }
  }
}