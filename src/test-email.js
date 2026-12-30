import nodemailer from 'nodemailer';
import { config, validateMailConfig } from './config.js';

const missing = validateMailConfig();
if (missing.length) {
  console.error('Не заданы секреты: ' + missing.join(', '));
  process.exit(1);
}
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: config.gmailUser, pass: config.gmailAppPassword.replace(/\s/g, '') },
});
try {
  await transporter.verify();
  console.log('SMTP verify: OK — логин и app-пароль приняты Gmail.');
  const info = await transporter.sendMail({
    from: `"Finn Radar Test" <${config.gmailUser}>`,
    to: config.targetEmail,
    subject: `[FINN-RADAR] Тестовое письмо — ${new Date().toISOString()}`,
    text: [
      'Это тестовое письмо радаров FINN-PC-RADAR / FINN-CHAIR-RADAR.',
      '',
      'Если ты его читаешь — почтовый канал (Gmail SMTP) работает.',
      'Обычные письма приходят только когда радар находит подходящий лот:',
      '0 кандидатов = письмо не отправляется (это штатно, а не сбой).',
    ].join('\n'),
  });
  console.log('Тестовое письмо отправлено. messageId: ' + info.messageId + ' accepted: ' + JSON.stringify(info.accepted));
} catch (e) {
  console.error('SMTP ОШИБКА: ' + e.message);
  process.exit(1);
}
