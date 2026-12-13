'use strict';
// Mondays at 15:00 UTC (8am Mountain Standard / 9am Daylight): send the weekly report, then clean up old rows.
const { schedule } = require('@netlify/functions');
const jobs = require('../../lib/jobs');

exports.handler = schedule('0 15 * * 1', async () => {
  const result = await jobs.runWeekly();
  console.log('cron-weekly', JSON.stringify(result));
  return { statusCode: 200 };
});
