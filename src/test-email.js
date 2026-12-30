import nodemailer from 'nodemailer';
import { pcConfig, validatePcMailConfig } from './pc-config.js';

const missing = validatePcMailConfig();
if (missing.length) {
  console.error('Не заданы секреты: ' + missing.join(', '));
  process.exit(1);
}
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: pcConfig.gmailUser, pass: pcConfig.gmailAppPassword.replace(/\s/g, '') },
});
try {
  await transporter.verify();
  console.log('SMTP verify: OK — логин и app-пароль приняты Gmail.');
  const info = await transporter.sendMail({
    from: `"Finn PC Radar Test" <${pcConfig.gmailUser}>`,
    to: pcConfig.targetEmail,
    subject: `[FINN-PC-RADAR] Тестовое письмо — ${new Date().toISOString()}`,
    text: [
      'Это тестовое письмо FINN-PC-RADAR.',
      '',
      'Если ты его читаешь — почтовый канал (Gmail SMTP) работает.',
      'Обычные письма приходят при находках; вечером без находок отправляется дневной дайджест.',
    ].join('\n'),
  });
  console.log('Тестовое письмо отправлено. messageId: ' + info.messageId + ' accepted: ' + JSON.stringify(info.accepted));
} catch (e) {
  console.error('SMTP ОШИБКА: ' + e.message);
  process.exit(1);
}
