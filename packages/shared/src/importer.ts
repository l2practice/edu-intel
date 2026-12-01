/**
 * Drive importer via the owner's Google Apps Script.
 *
 * Công văn usually arrive as files (or folders) shared with the owner by colleagues; the app's own
 * Drive permission (drive.file) cannot see those. A script running as the owner can: every 30
 * minutes it lists new items in "Shared with me", copies each into the owner's folder, and sends
 * the copy's metadata (and, for files ≤ 8 MB, the content for AI) to the Worker. The Worker
 * classifies, extracts deadlines and proposes tasks, behind the usual privacy gate.
 */

export const DRIVE_FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;

/** Accept a folder link or a bare ID. */
export function driveFolderIdFrom(input: string): string | null {
  const s = input.trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,100})/.exec(s) ?? /[?&]id=([A-Za-z0-9_-]{10,100})/.exec(s);
  const id = m ? m[1]! : s;
  return DRIVE_FOLDER_ID_RE.test(id) ? id : null;
}

/** Files whose name says MẬT are treated as confidential (never sent to AI). */
export const CONFIDENTIAL_NAME_RE = /(^|[^\p{L}])(TUYỆT\s+MẬT|TỐI\s+MẬT|MẬT)([^\p{L}]|$)/u;

export interface ImporterScriptOptions {
  apiBase: string;
  secret: string;
  destFolderId: string;
  domains: string[];
}

const q = (s: string) => `'${s.replace(/[^A-Za-z0-9_.:/@-]/g, "")}'`;

export function driveImporterScript(o: ImporterScriptOptions): string {
  return `// EduIntel — tự động nhập công văn được chia sẻ trên Google Drive (Google Apps Script).
// 1) Dán mã, bấm Lưu. 2) Chọn hàm "setup" ở thanh trên, bấm Run (Chạy), cấp quyền.
// Sau đó script tự chạy mỗi 30 phút. Không cần Deploy.
const API = ${q(o.apiBase.replace(/\/$/, ""))};
const SECRET = ${q(o.secret)};
const DEST_FOLDER_ID = ${q(o.destFolderId)};
// Chỉ nhận tệp do người có email thuộc các tên miền này chia sẻ. Để [] để nhận từ mọi người.
const ONLY_FROM_DOMAINS = [${o.domains.map(q).join(", ")}];
const LOOKBACK_DAYS = 14;              // lần đầu: lấy công văn được chia sẻ trong 14 ngày gần đây
const MAX_AI_BYTES = 8 * 1024 * 1024;  // tệp lớn hơn vẫn được chép, nhưng không gửi nội dung cho AI
const TYPES = {
  'application/pdf': 1,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 1,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 1,
  'image/png': 1, 'image/jpeg': 1,
  'application/vnd.google-apps.document': 'pdf', // Google Docs → xuất PDF
};

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'importShared') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('importShared').timeBased().everyMinutes(30).create();
  DriveApp.getFolderById(DEST_FOLDER_ID); // kiểm tra quyền vào thư mục đích
  importShared();
}

function importShared() {
  const props = PropertiesService.getScriptProperties();
  const since = props.getProperty('SINCE') || new Date(Date.now() - LOOKBACK_DAYS * 864e5).toISOString();
  const started = new Date().toISOString();
  const dest = DriveApp.getFolderById(DEST_FOLDER_ID);
  const after = " and modifiedDate > '" + since.slice(0, 19) + "'";
  const found = [];
  collect_(DriveApp.searchFiles('sharedWithMe = true and trashed = false' + after), found);
  // Tệp nằm trong các thư mục được chia sẻ cho bạn.
  const folders = DriveApp.searchFolders('sharedWithMe = true and trashed = false');
  while (folders.hasNext() && found.length < 60) {
    const fo = folders.next();
    if (allowed_(fo)) collect_(fo.searchFiles('trashed = false' + after), found);
  }
  const known = found.length ? api_('/api/import/check', { sourceFileIds: found.map(function (f) { return f.getId(); }) }).known : [];
  let n = 0, complete = true;
  for (let i = 0; i < found.length; i++) {
    const f = found[i];
    if (known.indexOf(f.getId()) >= 0) continue;
    if (n >= 15) { complete = false; break; } // giới hạn mỗi lượt để không quá 6 phút
    try { importOne_(f, dest); n++; } catch (e) { complete = false; console.error(f.getName() + ': ' + e); }
  }
  resendPending_();
  if (complete) props.setProperty('SINCE', started);
  console.log('EduIntel: đã nhập ' + n + ' tệp mới');
}

function allowed_(f) {
  if (!ONLY_FROM_DOMAINS.length) return true;
  let email = '';
  try { const o = f.getOwner(); email = o ? o.getEmail().toLowerCase() : ''; } catch (e) {}
  return ONLY_FROM_DOMAINS.some(function (d) { return email.endsWith('@' + d.toLowerCase()); });
}

function collect_(it, out) {
  while (it.hasNext() && out.length < 60) {
    const f = it.next();
    if (TYPES[f.getMimeType()] && allowed_(f)) out.push(f);
  }
}

function importOne_(f, dest) {
  let mime = f.getMimeType(), name = f.getName(), blob;
  if (TYPES[mime] === 'pdf') { blob = f.getAs('application/pdf'); mime = 'application/pdf'; name = name + '.pdf'; }
  else blob = f.getBlob();
  let sharedBy = '';
  try { const o = f.getOwner(); sharedBy = o ? o.getEmail() : ''; } catch (e) {}
  const copy = dest.createFile(blob).setName(name);
  copy.setDescription('EduIntel · nhập từ ' + sharedBy + ' · ' + f.getUrl());
  const bytes = blob.getBytes();
  api_('/api/import/file', {
    sourceFileId: f.getId(), driveFileId: copy.getId(), driveUrl: copy.getUrl(), fileName: name, mimeType: mime,
    sizeBytes: bytes.length, sha256: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)),
    sharedBy: sharedBy, contentB64: bytes.length <= MAX_AI_BYTES ? Utilities.base64Encode(bytes) : null,
  });
}

// Tệp bạn bấm "AI trích xuất" sau khi đã nhập: gửi lại nội dung từ bản sao trong thư mục của bạn.
function resendPending_() {
  const pend = api_('/api/import/pending', {}).items || [];
  pend.forEach(function (p) {
    try {
      const bytes = DriveApp.getFileById(p.driveFileId).getBlob().getBytes();
      if (bytes.length <= MAX_AI_BYTES) api_('/api/import/content', { id: p.id, contentB64: Utilities.base64Encode(bytes) });
    } catch (e) { console.error(p.id + ': ' + e); }
  });
}

function api_(path, body) {
  const r = UrlFetchApp.fetch(API + path, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), headers: { Authorization: 'Bearer ' + SECRET }, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(path + ' HTTP ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
`;
}
