const { handler } = require('../netlify/functions/newsroom.js');

// Newsroom (admins only). The request body is passed through (the AI editor POST needs it).
function toNetlifyEvent(request) {
  const body = request.body == null
    ? null
    : (typeof request.body === 'string' ? request.body : JSON.stringify(request.body));
  return {
    httpMethod: request.method,
    headers: request.headers || {},
    queryStringParameters: request.query || {},
    body,
    isBase64Encoded: false,
  };
}

module.exports = async function newsroom(request, response) {
  try {
    const result = await handler(toNetlifyEvent(request));
    Object.entries(result.headers || {}).forEach(([name, value]) => response.setHeader(name, value));
    response.status(result.statusCode || 200).send(result.body || '');
  } catch (error) {
    console.error(error);
    response.status(500).json({
      ok: false,
      error: 'Newsroom is unavailable right now.',
    });
  }
};
