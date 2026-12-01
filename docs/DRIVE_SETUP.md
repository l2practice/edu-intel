# Cấu hình Google Drive cho “Tải lên” (Công văn DNU)

Chỉ cần nếu bạn muốn **tải tệp từ máy lên** trong app. Công văn **được chia sẻ qua Drive**
thì dùng “Tự động nhập” (Apps Script) trên trang Công văn DNU — không cần phần này.

Làm bằng tài khoản quản trị dự án Firebase/Google Cloud `edu-intel`.

1. **Bật Drive API**: https://console.cloud.google.com/apis/library/drive.googleapis.com?project=edu-intel → **Enable**.
2. **Màn hình đồng ý (Google Auth Platform)**: https://console.cloud.google.com/auth/overview?project=edu-intel
   - *Branding*: App name `EduIntel`, email hỗ trợ và email nhà phát triển = email của bạn → Save.
   - *Audience*: User type **External**. Bấm **Publish app** để chuyển sang **In production**
     (nếu để *Testing*, quyền Drive hết hạn sau ~7 ngày). Quyền `drive.file` là quyền thường, không cần Google duyệt.
   - *Data Access* → **Add or remove scopes** → tick `.../auth/drive.file` → Update → Save.
3. **Tạo OAuth client**: *Clients* → **Create client** → Application type **Web application**, tên `EduIntel Worker`.
   - *Authorized redirect URIs* → **Add URI**: `https://eduintel-api.edragoncloud.workers.dev/api/drive/callback`
   - **Create** → copy **Client ID** và **Client secret** (không gửi cho ai).
4. **Nạp vào Worker** (Terminal trên Mac):
   ```bash
   cd ~/edu-intel && git pull
   cd apps/worker
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID      # dán Client ID, Enter
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET  # dán Client secret, Enter
   npx wrangler deploy
   ```
5. Mở app → **Công văn DNU** → **Kết nối Google Drive** → chọn tài khoản Google muốn lưu tệp → Allow.
   (Màn hình “Google hasn’t verified this app” → **Advanced → Go to EduIntel**: đây là app của chính bạn.)

App chỉ thấy các tệp do chính app tạo (quyền `drive.file`), trong thư mục riêng “EduIntel – Công văn DNU”, không tạo liên kết chia sẻ.
