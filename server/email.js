const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

async function sendVerificationEmail(to, token, baseUrl) {
  const link = `${baseUrl}/api/auth/verify?token=${token}`;
  await getTransporter().sendMail({
    from: `"我的博客" <${process.env.SMTP_USER}>`,
    to,
    subject: '验证你的邮箱 — 博客注册',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:auto;background:#12141a;color:#c8d0f0;padding:36px;border-radius:12px;">
        <h2 style="color:#a78bfa;margin-top:0;">邮箱验证</h2>
        <p>感谢注册！点击下方按钮完成验证：</p>
        <a href="${link}" style="display:inline-block;background:#a78bfa;color:#0d0e12;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0;">验证邮箱</a>
        <p style="font-size:12px;color:#666;margin-top:24px;">链接24小时内有效。如非本人操作请忽略此邮件。</p>
      </div>
    `,
  });
}

async function sendResetEmail(to, token, baseUrl) {
  const link = `${baseUrl}/reset-password?token=${token}`;
  await getTransporter().sendMail({
    from: `"我的博客" <${process.env.SMTP_USER}>`,
    to,
    subject: '重置密码 — 博客',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:auto;background:#12141a;color:#c8d0f0;padding:36px;border-radius:12px;">
        <h2 style="color:#a78bfa;margin-top:0;">重置密码</h2>
        <p>点击下方按钮重置你的密码：</p>
        <a href="${link}" style="display:inline-block;background:#a78bfa;color:#0d0e12;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0;">重置密码</a>
        <p style="font-size:12px;color:#666;margin-top:24px;">链接1小时内有效。如非本人操作请忽略此邮件。</p>
      </div>
    `,
  });
}

module.exports = { sendVerificationEmail, sendResetEmail };
