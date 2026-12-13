'use strict';
// Every 15 minutes: pull new eBay orders (sale alerts, auto-mark sold) and check for "hot" items.
const { schedule } = require('@netlify/functions');
const jobs = require('../../lib/jobs');

exports.handler = schedule('*/15 * * * *', async () => {
  const result = await jobs.runSync();
  console.log('cron-sync', JSON.stringify(result));
  return { statusCode: 200 };
});
