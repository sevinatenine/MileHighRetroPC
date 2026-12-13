'use strict';
const nodemailer = require('nodemailer');

let transport;
const configured = () => Boolean(process.env.SMTP_HOST && process.env.CONTACT_TO);

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000, // stay inside the function time limit
    });
  }
  return transport;
}

// Resolves to { status: 'sent' | 'failed' | 'not_configured', error? }. Never throws.
async function send({ subject, text, replyTo }) {
  if (!configured()) return { status: 'not_configured' };
  try {
    await getTransport().sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: process.env.CONTACT_TO, replyTo, subject, text });
    return { status: 'sent' };
  } catch (e) {
    return { status: 'failed', error: String(e.message || e).slice(0, 300) };
  }
}

const sendContactEmail = (msg, topicLabel) => send({
  subject: `[Mile High Retro + PC] ${topicLabel}: ${msg.name}`,
  replyTo: { name: msg.name, address: msg.email }, // hit Reply to answer the customer
  text: `From: ${msg.name} <${msg.email}>\nTopic: ${topicLabel}\n\n${msg.message}\n`,
});

module.exports = { send, sendContactEmail, configured };
