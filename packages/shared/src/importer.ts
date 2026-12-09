/**
 * "Quét link Drive" via the owner's Google Apps Script.
 *
 * Công văn arrive as Google Drive links (sent over Zalo). Such links are usually restricted to the
 * people they were shared with, so the Worker cannot open them; a script running as the owner can.
 * The owner pastes a link in the app → the Worker asks the owner's Apps Script web app to read it →
 * the script copies each file into the owner's folder and sends it to the Worker, which classifies
 * it (DNU groups) behind the privacy gate → the script files the copy into a sub-folder per group.
 */

export const DRIVE_FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;

/** Accept a folder link or a bare ID. */
export function driveFolderIdFrom(input: string): string | null {
  const s = input.trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,100})/.exec(s) ?? /[?&]id=([A-Za-z0-9_-]{10,100})/.exec(s);
  const id = m ? m[1]! : s;
  return DRIVE_FOLDER_ID_RE.test(id) ? id : null;
}

/** A Drive/Docs link pasted by the owner → what to scan. */
export function driveLinkFrom(input: string): { kind: "folder" | "file"; id: string } | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/^(drive|docs)\.google\.com$/.test(u.hostname)) return null;
  const folder = /\/folders\/([A-Za-z0-9_-]{10,100})/.exec(u.pathname);
  if (folder) return { kind: "folder", id: folder[1]! };
  const file = /\/(?:file|document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,100})/.exec(u.pathname) ?? /\/d\/([A-Za-z0-9_-]{10,100})/.exec(u.pathname);
  if (file) return { kind: "file", id: file[1]! };
  const id = u.searchParams.get("id");
  if (id && DRIVE_FOLDER_ID_RE.test(id)) return { kind: u.pathname.includes("folder") ? "folder" : "file", id };
  return null;
}

/** Files whose name says MẬT are treated as confidential (never sent to AI). */
export const CONFIDENTIAL_NAME_RE = /(^|[^\p{L}])(TUYỆT\s+MẬT|TỐI\s+MẬT|MẬT)([^\p{L}]|$)/u;

export interface ImporterScriptOptions {
  apiBase: string;
  secret: string;
  destFolderId: string;
}

const q = (s: string) => `'${s.replace(/[^A-Za-z0-9_.:/@-]/g, "")}'`;

export function driveImporterScript(o: ImporterScriptOptions): string {
  return `// EduIntel — quét link Google Drive (công văn nhận qua Zalo) và lưu vào thư mục của bạn.
// Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone → dán Web app URL vào EduIntel.
// Chỉ làm việc khi yêu cầu mang đúng mật khẩu dưới đây.
const API = ${q(o.apiBase.replace(/\/$/, ""))};
const SECRET = ${q(o.secret)};
const DEST_FOLDER_ID = ${q(o.destFolderId)};
const MAX_FILES = 25;                  // mỗi lần quét
const MAX_AI_BYTES = 8 * 1024 * 1024;  // tệp lớn hơn vẫn được chép, nhưng không gửi nội dung cho AI
const TYPES = {
  'application/pdf': 1,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 1,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 1,
  'image/png': 1, 'image/jpeg': 1,
  'application/vnd.google-apps.document': 'pdf', // Google Docs → xuất PDF
};

// Chạy hàm này một lần trong trình soạn thảo để cấp quyền. Google hỏi TẤT CẢ quyền script cần
// (Drive: đọc và tạo tệp; Sheets: ghi sổ; Docs: đọc chữ; gọi EduIntel). Hãy tick "Chọn tất cả" rồi Allow.
// "Đọc chữ" (OCR) cần bật dịch vụ Drive API: thanh bên trái → Services (+) → Drive API → Add.
function setup() {
  try { ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL); } catch (e) { /* bản Apps Script cũ: Google tự hỏi khi chạy */ }
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); }); // bỏ lịch quét cũ (nếu có)
  console.log('Thư mục đích: ' + DriveApp.getFolderById(DEST_FOLDER_ID).getName() + ' — sẵn sàng.');
}

function doGet() { return out_({ ok: true, message: 'EduIntel: trình quét Drive đang chạy.' }); }

const VERSION = 8;

// Thiếu quyền nào (người dùng bỏ tick ở màn hình cấp quyền)? Trả về null nếu đủ.
function missingScopes_() {
  try {
    const info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    if (info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED) return 'Apps Script chưa đủ quyền (cần sửa tệp Drive và Google Sheets). Mở dự án Apps Script → chọn hàm setup → Run → tick "Chọn tất cả" (Select all) → Allow; rồi Deploy → Manage deployments → ✏️ → New version → Deploy.';
  } catch (e) {}
  return null;
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, message: 'bad json' }); }
  if (!req || req.secret !== SECRET) return out_({ ok: false, message: 'secret mismatch' });
  try {
    const missing = missingScopes_();
    if (missing) return out_({ ok: false, message: missing });
    if (req.action === 'ping') return out_({ ok: true, version: VERSION, folder: DriveApp.getFolderById(DEST_FOLDER_ID).getName(), worker: api_('/api/import/check', { sourceFileIds: [] }) ? 'ok' : '?' });
    if (req.action === 'list') return out_(list_(req.kind === 'folder' ? 'folder' : 'file', String(req.id || '')));
    if (req.action === 'copy') return out_(copy_(String(req.id || '')));
    if (req.action === 'upload') return out_(upload_(String(req.name || ''), String(req.mime || ''), String(req.b64 || '')));
    if (req.action === 'file') return out_(file_(String(req.copyId || ''), String(req.group || ''), String(req.year || '')));
    if (req.action === 'ocr') return out_(ocr_(String(req.id || '')));
    if (req.action === 'resend') return out_(resend_(req.items || []));
    if (req.action === 'sheet') return out_(sheet_(req.columns || [], req.rows || [], String(req.tab || '')));
    if (req.action !== 'scan' || !/^[A-Za-z0-9_-]{10,100}$/.test(String(req.id))) return out_({ ok: false, message: 'bad request' });
    return out_(scan_(req.kind === 'folder' ? 'folder' : 'file', String(req.id)));
  } catch (err) {
    // Always answer JSON so EduIntel can show what went wrong (instead of Google's HTML error page).
    return out_({ ok: false, message: 'Lỗi trong Apps Script: ' + err });
  }
}

function scan_(kind, id) {
  const files = [], result = { ok: true, title: '', found: 0, imported: [], duplicates: 0, skipped: [], errors: [] };
  try {
    if (kind === 'folder') {
      const fo = DriveApp.getFolderById(id);
      result.title = fo.getName();
      collect_(fo, files, 0);
    } else {
      const f = DriveApp.getFileById(id);
      result.title = f.getName();
      files.push(f);
    }
  } catch (err) {
    return { ok: false, message: 'Không mở được link bằng tài khoản Google của bạn (chưa được chia sẻ, hoặc link sai): ' + err };
  }
  result.found = files.length;
  const usable = files.filter(function (f) { if (TYPES[f.getMimeType()]) return true; result.skipped.push(f.getName()); return false; }).slice(0, MAX_FILES);
  const known = usable.length ? api_('/api/import/check', { sourceFileIds: usable.map(function (f) { return f.getId(); }) }).known : [];
  const dest = DriveApp.getFolderById(DEST_FOLDER_ID);
  usable.forEach(function (f) {
    if (known.indexOf(f.getId()) >= 0) { result.duplicates++; return; }
    try { const x = importOne_(f, dest); if (x.duplicate) result.duplicates++; else result.imported.push(x); } catch (err) { result.errors.push(f.getName() + ': ' + err); }
  });
  return result;
}

// ── Từng bước (EduIntel gọi lần lượt để hiện tiến trình, mỗi bước vài giây) ──
// 1) list: liệt kê tệp trong link (chưa chép gì).
function list_(kind, id) {
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return { ok: false, message: 'bad id' };
  const files = [];
  let title = '';
  try {
    if (kind === 'folder') { const fo = DriveApp.getFolderById(id); title = fo.getName(); collect_(fo, files, 0); }
    else { const f = DriveApp.getFileById(id); title = f.getName(); files.push(f); }
  } catch (err) {
    return { ok: false, message: 'Không mở được link bằng tài khoản Google của bạn (chưa được chia sẻ, hoặc link sai): ' + err };
  }
  const usable = [], skipped = [];
  files.forEach(function (f) { if (TYPES[f.getMimeType()]) usable.push({ id: f.getId(), name: f.getName(), size: f.getSize() }); else skipped.push(f.getName()); });
  const known = usable.length ? api_('/api/import/check', { sourceFileIds: usable.map(function (f) { return f.id; }) }).known : [];
  usable.forEach(function (f) { f.known = known.indexOf(f.id) >= 0; });
  return { ok: true, title: title, files: usable.slice(0, 40), skipped: skipped };
}

// 2) copy: chép một tệp vào thư mục của bạn và ghi nhận trong EduIntel (chưa gửi AI).
function copy_(id) {
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return { ok: false, message: 'bad id' };
  const f = DriveApp.getFileById(id);
  let mime = f.getMimeType(), name = f.getName(), blob;
  if (TYPES[mime] === 'pdf') { blob = f.getAs('application/pdf'); mime = 'application/pdf'; name = name + '.pdf'; }
  else if (TYPES[mime]) blob = f.getBlob();
  else return { ok: false, message: 'Định dạng không hỗ trợ: ' + name };
  let sharedBy = '';
  try { const o = f.getOwner(); sharedBy = o ? o.getEmail() : ''; } catch (e) {}
  const dest = DriveApp.getFolderById(DEST_FOLDER_ID);
  const copy = dest.createFile(blob).setName(name);
  copy.setDescription('EduIntel · từ ' + f.getUrl() + (sharedBy ? ' · ' + sharedBy : ''));
  const bytes = blob.getBytes();
  const r = api_('/api/import/file', {
    sourceFileId: f.getId(), driveFileId: copy.getId(), driveUrl: copy.getUrl(), fileName: name, mimeType: mime,
    sizeBytes: bytes.length, sha256: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)), sharedBy: sharedBy, contentB64: null,
  });
  if (r.duplicate) copy.setTrashed(true);
  return { ok: true, name: name, docId: r.id, copyId: r.duplicate ? null : copy.getId(), duplicate: !!r.duplicate, group: r.group || null };
}

// 2b) upload: tệp nhận qua Zalo (không có link Drive) mà bạn tải lên trong EduIntel: lưu vào thư mục
// của bạn và ghi nhận như một bản sao (chưa gửi AI).
function upload_(name, mime, b64) {
  if (!name || !TYPES[mime] || TYPES[mime] === 'pdf' || !b64) return { ok: false, message: 'Định dạng không hỗ trợ: ' + name };
  const bytes = Utilities.base64Decode(b64);
  const blob = Utilities.newBlob(bytes, mime, name);
  const copy = DriveApp.getFolderById(DEST_FOLDER_ID).createFile(blob).setName(name);
  copy.setDescription('EduIntel · tải lên thủ công');
  const sha = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  const r = api_('/api/import/file', {
    sourceFileId: 'upload_' + sha.slice(0, 32), driveFileId: copy.getId(), driveUrl: copy.getUrl(), fileName: name, mimeType: mime,
    sizeBytes: bytes.length, sha256: sha, sharedBy: '', contentB64: null,
  });
  if (r.duplicate) copy.setTrashed(true);
  return { ok: true, name: name, docId: r.id, copyId: r.duplicate ? null : copy.getId(), duplicate: !!r.duplicate, group: r.group || null };
}

// 4) file: xếp bản sao vào thư mục Năm học → nhóm.
function file_(copyId, group, year) {
  if (!copyId || !group) return { ok: true, moved: false };
  let parent = DriveApp.getFolderById(DEST_FOLDER_ID);
  if (/^Năm học \\d{4}-\\d{4}$/.test(year)) parent = subfolder_(parent, year);
  DriveApp.getFileById(copyId).moveTo(subfolder_(parent, group.slice(0, 100)));
  return { ok: true, moved: true };
}

// 5) ocr: Google Drive đọc chữ trong bản sao (PDF, ảnh, Word) — chuyển tạm sang Google Docs với OCR
// tiếng Việt, lấy chữ rồi xoá bản tạm. Không dùng AI; tệp không rời Drive của bạn.
function ocr_(id) {
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return { ok: false, message: 'bad id' };
  if (typeof Drive === 'undefined') return { ok: false, message: 'Chưa bật dịch vụ Drive API trong Apps Script (Services → + → Drive API → Add), rồi Deploy bản mới.' };
  const f = DriveApp.getFileById(id);
  const mime = f.getMimeType();
  if (!/^(application\\/pdf|image\\/|application\\/vnd\\.openxmlformats-officedocument\\.wordprocessingml)/.test(mime)) return { ok: false, message: 'Loại tệp này không đọc chữ được' };
  let tmp = null;
  try {
    const name = 'EduIntel – đọc chữ (tạm, tự xoá)';
    if (Drive.Files.create) tmp = Drive.Files.create({ name: name, mimeType: 'application/vnd.google-apps.document', parents: [DEST_FOLDER_ID] }, f.getBlob(), { ocrLanguage: 'vi', fields: 'id' }).id;
    else tmp = Drive.Files.insert({ title: name, mimeType: 'application/vnd.google-apps.document', parents: [{ id: DEST_FOLDER_ID }] }, f.getBlob(), { ocr: true, ocrLanguage: 'vi' }).id;
    const text = DocumentApp.openById(tmp).getBody().getText();
    return { ok: true, chars: text.length, head: text.slice(0, 10000), tail: text.length > 10000 ? text.slice(-3000) : '' };
  } catch (err) {
    return { ok: false, message: String(err).slice(0, 300) };
  } finally {
    if (tmp) try { DriveApp.getFileById(tmp).setTrashed(true); } catch (e) {}
  }
}

function collect_(folder, out, depth) {
  const it = folder.getFiles();
  while (it.hasNext() && out.length < 60) out.push(it.next());
  if (depth >= 2) return;
  const sub = folder.getFolders();
  while (sub.hasNext() && out.length < 60) collect_(sub.next(), out, depth + 1);
}

function importOne_(f, dest) {
  let mime = f.getMimeType(), name = f.getName(), blob;
  if (TYPES[mime] === 'pdf') { blob = f.getAs('application/pdf'); mime = 'application/pdf'; name = name + '.pdf'; }
  else blob = f.getBlob();
  let sharedBy = '';
  try { const o = f.getOwner(); sharedBy = o ? o.getEmail() : ''; } catch (e) {}
  const copy = dest.createFile(blob).setName(name);
  copy.setDescription('EduIntel · từ ' + f.getUrl() + (sharedBy ? ' · ' + sharedBy : ''));
  const bytes = blob.getBytes();
  const r = api_('/api/import/file', {
    sourceFileId: f.getId(), driveFileId: copy.getId(), driveUrl: copy.getUrl(), fileName: name, mimeType: mime,
    sizeBytes: bytes.length, sha256: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)),
    sharedBy: sharedBy, contentB64: bytes.length <= MAX_AI_BYTES ? Utilities.base64Encode(bytes) : null,
  });
  if (r.duplicate) copy.setTrashed(true); // cùng nội dung đã có trong EduIntel
  else if (r.group) copy.moveTo(subfolder_(dest, r.group)); // xếp bản sao vào thư mục con theo nhóm
  return { name: name, group: r.group || null, topic: r.topic || null, duplicate: !!r.duplicate, ai: r.ai ? r.ai.message : '' };
}

function subfolder_(dest, name) {
  const it = dest.getFoldersByName(name);
  return it.hasNext() ? it.next() : dest.createFolder(name);
}

// Sổ công văn: một Google Sheet trong thư mục của bạn, mỗi công văn một dòng (không ghi trùng Loại + Số).
const SHEET_NAME = 'EduIntel – Sổ công văn';
function sheet_(columns, rows, tab) {
  const dest = DriveApp.getFolderById(DEST_FOLDER_ID);
  const found = dest.getFilesByName(SHEET_NAME);
  let ss;
  if (found.hasNext()) ss = SpreadsheetApp.openById(found.next().getId());
  else {
    ss = SpreadsheetApp.create(SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(dest);
    const sh0 = ss.getSheets()[0];
    sh0.setName('Sổ công văn');
    sh0.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold').setBackground('#e8eefc');
    sh0.setFrozenRows(1);
  }
  // Mỗi năm học một trang tính ("Sổ 2026-2027"); bản cũ ghi vào trang đầu tiên.
  let sh = ss.getSheets()[0];
  if (/^Sổ \\d{4}-\\d{4}$/.test(tab)) {
    sh = ss.getSheetByName(tab);
    if (!sh) {
      sh = ss.insertSheet(tab, 0);
      sh.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold').setBackground('#e8eefc');
      sh.setFrozenRows(1);
    }
  }
  const last = sh.getLastRow();
  const keys = {}; // Loại|Số → số dòng trong Sheet
  const old = last > 1 ? sh.getRange(2, 1, last - 1, columns.length).getValues() : [];
  old.forEach(function (r, i) { if (r[2] !== '') keys[String(r[1]) + '|' + String(r[2])] = i + 2; });
  let added = 0, skipped = 0, updated = 0;
  rows.forEach(function (r) {
    const safe = r.map(function (v) {
      if (v && typeof v === 'object' && v.url) return '=HYPERLINK("' + String(v.url).replace(/"/g, '') + '","' + String(v.label || 'Mở').replace(/"/g, '') + '")';
      const s = v == null ? '' : String(v);
      return /^[=+@-]/.test(s) ? "'" + s : s; // chặn công thức lạ trong dữ liệu
    });
    const key = String(r[1]) + '|' + String(r[2]);
    const at = r[2] ? keys[key] : 0;
    if (at) {
      // Đã có dòng này: chỉ điền các ô còn trống (ví dụ link tệp lấy về sau), không ghi đè.
      const cur = old[at - 2] || [];
      let n = 0;
      safe.forEach(function (v, i) { if (v !== '' && (cur[i] === '' || cur[i] == null)) { sh.getRange(at, i + 1).setValue(v); n++; } });
      if (n) updated++; else skipped++;
      return;
    }
    sh.appendRow(safe);
    added++;
    if (r[2]) keys[key] = sh.getLastRow();
  });
  if (!sh.getFilter() && sh.getLastRow() > 1) sh.getRange(1, 1, sh.getLastRow(), columns.length).createFilter();
  sh.autoResizeColumns(1, 3);
  return { ok: true, sheetUrl: ss.getUrl(), added: added, updated: updated, skipped: skipped };
}

// Tệp bạn bấm "AI trích xuất" sau khi đã nhập: gửi lại nội dung từ bản sao trong thư mục của bạn.
function resend_(items) {
  let n = 0;
  const messages = [];
  items.forEach(function (p) {
    try {
      const bytes = DriveApp.getFileById(p.driveFileId).getBlob().getBytes();
      if (bytes.length > MAX_AI_BYTES) { messages.push('Tệp quá lớn để gửi AI (' + Math.round(bytes.length / 1048576) + ' MB)'); return; }
      const r = api_('/api/import/content', { id: p.id, contentB64: Utilities.base64Encode(bytes) });
      n++;
      if (r && r.ok === false && r.message) messages.push(r.message);
    } catch (e) { messages.push(String(e)); }
  });
  return { ok: true, resent: n, messages: messages };
}

function api_(path, body) {
  const r = UrlFetchApp.fetch(API + path, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), headers: { Authorization: 'Bearer ' + SECRET }, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(path + ' HTTP ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
`;
}
