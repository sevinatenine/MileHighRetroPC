'use strict';
// The whole website (public pages + admin) runs as one Express app inside this function.
const serverless = require('serverless-http');
const { createApp } = require('../../lib/app');

const handle = serverless(createApp(), { binary: false });

exports.handler = async (event, context) => {
  // Netlify rewrites every URL to this function; make sure Express sees the original path.
  try {
    if (event.rawUrl) event.path = new URL(event.rawUrl).pathname;
  } catch { /* keep event.path */ }
  event.path = String(event.path || '/').replace(/^\/\.netlify\/functions\/server/, '') || '/';
  return handle(event, context);
};
