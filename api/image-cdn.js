// Vercel adapter for netlify/functions/image-cdn.js (GET /i/<path>, see vercel.json rewrites).
// Same toNetlifyEvent pattern as the other api/*.js files; the body is binary.
const { handler } = require('../netlify/functions/image-cdn.js');

function toNetlifyEvent(request) {
  return {
    httpMethod: request.method,
    headers: request.headers || {},
    queryStringParameters: request.query || {},
    body: null,
    isBase64Encoded: false,
  };
}

module.exports = async function imageCdn(request, response) {
  try {
    const result = await handler(toNetlifyEvent(request));
    Object.entries(result.headers || {}).forEach(([name, value]) => response.setHeader(name, value));
    const body = result.isBase64Encoded ? Buffer.from(result.body || '', 'base64') : (result.body || '');
    response.status(result.statusCode || 200).send(body);
  } catch (error) {
    console.error(error);
    response.setHeader('Cache-Control', 'no-store');
    response.status(502).send('Image temporarily unavailable');
  }
};
