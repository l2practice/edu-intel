/**
 * EduIntel — bản tin email hằng ngày (Google Apps Script).
 *
 * Cài đặt (một lần):
 *  1. script.google.com → Dự án mới → dán file này; File appsscript.json: dán file kèm theo.
 *  2. Project Settings → Script Properties:
 *       EDUINTEL_API   = https://eduintel-api.<tài-khoản>.workers.dev   (không có dấu / cuối)
 *       DIGEST_SECRET  = giá trị giống secret DIGEST_SECRET đã đặt trên Worker
 *  3. Chạy hàm testDigest() một lần (cấp quyền) → kiểm tra hộp thư.
 *  4. Chạy installDailyTrigger() → mỗi sáng ~06:30 giờ Việt Nam sẽ nhận bản tin.
 *
 * Email gửi bằng chính Gmail của bạn (MailApp), tới chính bạn. Không dùng dịch vụ trả phí.
 * Hạn mức MailApp tài khoản cá nhân ~100 email/ngày — dư cho 1 email/ngày.
 */

function sendDailyDigest() {
  var props = PropertiesService.getScriptProperties();
  var api = props.getProperty('EDUINTEL_API');
  var secret = props.getProperty('DIGEST_SECRET');
  var me = Session.getEffectiveUser().getEmail();
  if (!api || !secret) throw new Error('Thiếu EDUINTEL_API hoặc DIGEST_SECRET trong Script Properties');

  var res = UrlFetchApp.fetch(api + '/api/digest/daily', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + secret },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  if (code !== 200) {
    // Báo lỗi trung thực thay vì im lặng — không đưa secret vào email.
    MailApp.sendEmail(me, '[EduIntel] Không tạo được bản tin hôm nay',
      'Worker trả về HTTP ' + code + '. Kiểm tra trang Sức khỏe nguồn hoặc wrangler tail.\n\n' + res.getContentText().slice(0, 500));
    return;
  }
  var d = JSON.parse(res.getContentText());
  MailApp.sendEmail({ to: me, subject: d.subject, htmlBody: d.html, body: d.text, name: 'EduIntel' });
}

/** Gửi thử ngay. */
function testDigest() {
  sendDailyDigest();
}

/** Tạo lịch chạy hằng ngày (chỉ chạy một lần; tự xoá lịch cũ để không gửi trùng). */
function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendDailyDigest') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sendDailyDigest').timeBased().everyDays(1).atHour(6).nearMinute(30).inTimezone('Asia/Ho_Chi_Minh').create();
}
