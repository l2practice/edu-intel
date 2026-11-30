/**
 * Gemini relay via Google Apps Script.
 *
 * Cloudflare runs the Worker in the data centre nearest the visitor; for Vietnam that is often
 * Hong Kong, where the Gemini API answers "User location is not supported". An Apps Script web
 * app runs on Google's own servers, so the Worker sends the Gemini request there and the script
 * forwards it unchanged. The script accepts only Gemini model paths and only requests carrying
 * its secret; it stores nothing. The API key stays in the Worker and travels Worker → Google only.
 */

export const RELAY_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;
/** Paths the relay may forward (generateContent on a model, or listing models). */
export const RELAY_PATH_RE = /^models(\/[A-Za-z0-9._-]+:generateContent|\?pageSize=\d{1,3})$/;

/** Apps Script source with the secret filled in (shown to the owner once, to paste and deploy). */
export function geminiRelayScript(secret: string): string {
  return `// EduIntel — Gemini relay (Google Apps Script).
// Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone.
// Chỉ chuyển tiếp yêu cầu Gemini có đúng mật khẩu dưới đây; không lưu gì.
const RELAY_SECRET = '${secret.replace(/[^A-Za-z0-9_-]/g, "")}';
const PATH_RE = ${RELAY_PATH_RE.toString()};

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out_(400, 'relay: bad json'); }
  if (!req || req.secret !== RELAY_SECRET) return out_(403, 'relay: secret mismatch');
  if (typeof req.path !== 'string' || !PATH_RE.test(req.path)) return out_(400, 'relay: path not allowed');
  const opt = { method: req.body ? 'post' : 'get', muteHttpExceptions: true, headers: { 'x-goog-api-key': String(req.key || '') } };
  if (req.body) { opt.contentType = 'application/json'; opt.payload = String(req.body); }
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/' + req.path, opt);
  return ContentService.createTextOutput(JSON.stringify({ status: r.getResponseCode(), body: r.getContentText() })).setMimeType(ContentService.MimeType.JSON);
}

function doGet() { return out_(200, 'EduIntel Gemini relay đang chạy.'); }

function out_(status, message) {
  return ContentService.createTextOutput(JSON.stringify({ status: status, body: JSON.stringify({ error: { message: message } }) })).setMimeType(ContentService.MimeType.JSON);
}
`;
}
