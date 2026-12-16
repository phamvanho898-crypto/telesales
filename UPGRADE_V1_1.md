# CAMTECH TELESALES V1.1
**Ngày bàn giao:** 16/12/2026  
**Repo mới:** https://github.com/phamvanho898-crypto/telesales  
**Website mới:** https://phamvanho898-crypto.github.io/telesales/  
**Mã nguồn gốc:** main, commit `c7de59b72a480d310ce7ef55d4041892da3eda21` (Add in-browser direct call voice recording with floating bar and playback).

## 1. Tính năng mới

- Nút **Xóa ghi âm** trong từng bản ghi ở Lịch sử; phải xác nhận trước khi xóa.
- File được xóa qua Supabase Storage API, không xóa hàng nhật ký, trạng thái, ghi chú, thời gian hay người thực hiện. Nhật ký có dòng “Đã xóa ghi âm” và thời gian xóa.
- Nhân viên đang hoạt động chỉ xóa bản ghi do chính mình tạo thuộc khách mà mình còn được xem; quản trị đang hoạt động xóa bản ghi của mọi khách. RLS và RPC kiểm tra quyền ở máy chủ, không chỉ ẩn nút ở trình duyệt.
- Giữ ghi âm tự động khi bấm Gọi ngay như V1. Nút **Hủy ghi âm** rõ hơn và không tải file lên nếu hủy khi đang thu. Không cho mở cuộc gọi khách B khi còn ghi âm khách A.
- Giao diện lịch sử không còn dùng chung biến mã khách với trình ghi âm, tránh lưu sai khách khi mở lịch sử khách khác.
- Mặc định sắp xếp khách đã có sự kiện cuộc gọi hôm nay trước, gần nhất trước. Nhãn xanh, tổng số khách duy nhất và bộ lọc **Tất cả khách / Đã gọi hôm nay / Chưa gọi hôm nay**.
- Giữ nguyên các kiểu sắp xếp, bộ lọc, phân trang, phân công cũ. Chọn cả trang sử dụng đúng thứ tự đang hiển thị.
- Thời gian tính theo Asia/Ho_Chi_Minh. Tự làm mới khoảng 20 giây và khi quay lại tab.

> Định nghĩa “Đã gọi hôm nay”: có ít nhất một sự kiện `event_type = 'call'` được lưu hôm nay trong `ts_activities`, trong phạm vi khách tài khoản được xem. App V1 ghi một sự kiện khi bấm Gọi ngay hoặc đổi trạng thái liên quan; đây KHÔNG phải bằng chứng cuộc gọi SIM đã kết nối thành công. Hủy/xóa ghi âm không xóa sự kiện cuộc gọi đã lưu.

## 2. Cài đặt theo đúng thứ tự

**Nhánh `upgrade/v1.1` đã chứa mã nguồn cập nhật; chưa gộp vào `main`.** Khi SQL đã áp dụng và kiểm tra thành công trên đúng dự án Telesales, có thể gộp nhánh này vào `main` thay cho việc chép file thủ công. Website cũ không bị thay đổi.

### Bước 1 — Sao lưu và kiểm tra phiên bản
- Sao lưu database/ghi chú và các file âm thanh quan trọng bằng các công cụ quản trị của Supabase; xuất CSV khách và lịch sử nếu cần.
- Kiểm tra đúng dự án Supabase **Telesales** (không phải dự án kho/CRM).
- Tải bản ZIP, giải nén. Không chạy lại `schema.sql` của V1.
- Nên triển khai ngoài giờ cao điểm.

### Bước 2 — Chạy SQL bổ sung
1. Mở Dashboard Supabase của dự án Telesales.
2. Vào SQL Editor → New query.
3. Mở file `supabase/UPGRADE_V1_1.sql`, chép toàn bộ vào SQL Editor, bấm Run.
4. Đợi báo thực hiện thành công. Script dùng transaction; không xóa bản ghi âm nào khi cài đặt, không tạo lại bảng và có thể chạy lại.
5. Chạy `supabase/VERIFY_V1_1.sql` để kiểm tra:
   - Có hai cột `attachment_deleted_at` và `attachment_deleted_by`.
   - Có policy `ts_audio_delete_v11` lệnh DELETE, chỉ authenticated.
   - Có ba hàm được liệt kê; authenticated execute = true, anon execute = false. Hai hàm public security_definer = false; hàm private security_definer = true.
6. Nếu bất kỳ bước nào lỗi, **dừng**, không cập nhật giao diện trước khi xử lý lỗi. Gửi thông báo lỗi cho Hân.

### Bước 3 — Cập nhật GitHub
Chỉ thay các file sau (các file khác, đặc biệt `config.js`, giữ nguyên):

| File trong ZIP | Đường dẫn trong repo |
|---|---|
| `index.html` | `index.html` |
| `assets/app.js` | `assets/app.js` |
| `supabase/UPGRADE_V1_1.sql` | `supabase/UPGRADE_V1_1.sql` (lưu lịch sử thay đổi) |
| `supabase/VERIFY_V1_1.sql` | `supabase/VERIFY_V1_1.sql` (lưu cách kiểm tra) |

**Cách A: GitHub trên trình duyệt** — mở repo, kiểm tra nhánh main, lần lượt tải các file trên vào đúng thư mục tương ứng, ghi commit “Telesales V1.1 - delete audio and today's call priority”. Không tải toàn bộ thư mục ZIP lên lồng vào repo.

**Cách B: PowerShell** — giả sử anh đã có bản clone repo đang sạch và đã giải nén ZIP. Sửa hai đường dẫn đầu cho đúng máy:

```powershell
$patch = "C:\Users\YOUR_NAME\Downloads\Telesales_CAMTECH_V1_1"
$repo  = "C:\duong-dan\telesales"

Set-Location $repo
git status --short
git pull --ff-only origin main
git rev-parse HEAD
# Nếu HEAD không phải c7de59b72a480d310ce7ef55d4041892da3eda21,
# dừng để kiểm tra xung đột trước khi thay file.
Copy-Item "$patch\index.html" "$repo\index.html" -Force
Copy-Item "$patch\assets\app.js" "$repo\assets\app.js" -Force
Copy-Item "$patch\supabase\UPGRADE_V1_1.sql" "$repo\supabase\UPGRADE_V1_1.sql" -Force
Copy-Item "$patch\supabase\VERIFY_V1_1.sql" "$repo\supabase\VERIFY_V1_1.sql" -Force
git diff --check
git add index.html assets/app.js supabase/UPGRADE_V1_1.sql supabase/VERIFY_V1_1.sql
git commit -m "Telesales V1.1 - audio deletion and daily call priority"
git push origin main
```

Nếu có sửa đổi khác trong repo, dừng trước khi ghi đè. Kiểm tra GitHub Pages đã triển khai xong, mở lại website, bấm Ctrl+F5.

## 3. Kiểm thử trực tiếp sau khi triển khai

Dùng **khách thử nghiệm** và đoạn âm thanh thử, không xóa bản ghi thật:

- [ ] Đăng nhập quản trị, chọn ít nhất 3 khách thử, thực hiện ghi nhận gọi 2 khách. Khách gọi mới nhất đứng đầu, tổng đếm đúng 2 khách (gọi lại cùng 1 khách không cộng thêm khách duy nhất).
- [ ] Kiểm tra cả 3 lựa chọn bộ lọc và đổi sắp xếp về STT; phân trang vẫn chính xác.
- [ ] Bấm Gọi ngay, thu âm thử rồi Hủy ghi âm. Không có file đính kèm mới. Nhật ký gọi đã ghi không tự biến mất.
- [ ] Thu thử và lưu, mở lịch sử, bấm Xóa ghi âm → chọn Hủy: file vẫn còn.
- [ ] Bấm Xóa ghi âm → xác nhận: không còn audio/tải về; dòng lịch sử, kết quả, ghi chú vẫn còn, xuất hiện nhãn Đã xóa ghi âm.
- [ ] Đăng nhập tài khoản nhân viên, kiểm tra bản ghi của nhân viên khác không có nút xóa. Đổi sang admin kiểm tra có thể xóa file thử.
- [ ] Khi đang thu khách A, mở lịch sử khách B: lưu ghi âm vẫn gắn đúng A; gọi B bị chặn cho tới khi lưu hoặc hủy A.
- [ ] Kiểm tra trên điện thoại; xóa thử một file trên máy tính rồi mở lại lịch sử trên điện thoại để thấy kết quả.
- [ ] Đến ngày mới, bộ lọc hôm qua tự làm mới.

## 4. Nếu cần quay lại phiên bản cũ
Quay lại commit giao diện cũ bằng Git revert commit V1.1 hoặc khôi phục hai file `index.html` + `assets/app.js` từ nhánh/commit sao lưu. **Không chạy lại V1 schema.** Các cột/hàm bổ sung có thể để nguyên. Nếu cần gỡ quyền xóa, admin chạy:
```sql
drop policy if exists ts_audio_delete_v11 on storage.objects;
revoke execute on function public.ts_finalize_audio_delete(uuid,text) from authenticated;
revoke execute on function telesales_private.finalize_audio_delete_v11(uuid,text) from authenticated;
```
File đã được xóa thật qua Storage API không được khôi phục bằng Git hay SQL; chỉ khôi phục nếu có bản sao lưu riêng.

## 5. Tình trạng kiểm thử và giới hạn
- Đã kiểm tra cú pháp JavaScript và 22 kiểm thử logic/UI giả lập với Supabase mock (xem `tests/TEST_RESULTS.txt`).
- SQL đã đối chiếu schema V1 trong GitHub và tài liệu chính thức Supabase Storage. Không cấp quyền sửa/xóa chung cho nhật ký, không xóa trực tiếp `storage.objects`.
- Chưa chạy SQL trên dự án thật và chưa đăng nhập thử tài khoản thật: kết nối hiện không nhìn thấy dự án Supabase và GitHub chỉ có quyền đọc. Chưa kiểm thử trực quan bằng trình duyệt thực trong phiên này.
- Chưa thay đổi website đang chạy. Chỉ cập nhật sau khi người có quyền chạy SQL và đẩy hai file giao diện.
- Để kiểm tra lại mã nguồn tại chỗ, chạy Node.js: `node tests/test-v11.cjs` trong thư mục gói với cấu trúc như khi giải nén.
- Tài liệu Supabase tham chiếu: https://supabase.com/docs/guides/storage/management/delete-objects và https://supabase.com/docs/guides/storage/schema/design.
