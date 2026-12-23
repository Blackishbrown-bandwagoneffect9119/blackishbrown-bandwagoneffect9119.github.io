# FilesHelper — Pro File Manager PWA for iPhone

Website: **`https://fileshelper.github.io`**

Ứng dụng web tiến bộ (**PWA**) giao diện sáng chuyên nghiệp, tối ưu riêng cho **iOS / iPhone Safari** nhằm khắc phục các hạn chế của ứng dụng *Tệp (Files)* mặc định trên iPhone.

## Tính năng nổi bật

- **Giao diện sáng chuẩn Apple HIG cho iPhone**: Thanh điều hướng kính mờ (`backdrop-filter`), hỗ trợ vùng an toàn (`viewport-fit=cover`, Dynamic Island, thanh Home bar), kích thước chạm thân thiện ngón tay, không tự phóng to khi nhập liệu.
- **100% cục bộ & chạy ngoại tuyến (Offline PWA)**: Lưu tệp trực tiếp trên iPhone bằng **OPFS / IndexedDB** kết hợp **Service Worker**, hoàn toàn không tải dữ liệu lên bất kỳ máy chủ nào.
- **Đổi tên hàng loạt (Batch Rename)**: Thêm tiền tố, hậu tố, tìm & thay thế, đánh số thứ tự `_001`, gắn ngày tự động, chuyển dạng `slug-khong-dau` kèm xem trước trực tiếp.
- **Xem trước & Giải nén `.ZIP` thông minh**: Mở xem danh sách bên trong tệp `.zip` mà không cần giải nén toàn bộ; giải nén lẻ từng tệp hoặc giải nén nguyên cấu trúc thư mục; nén nhiều tệp/thư mục thành `.zip` ngay trên iPhone.
- **Trình soạn thảo Code / Markdown / JSON tích hợp**: Tạo mới & chỉnh sửa `.md`, `.txt`, `.json`, `.csv`, `.html`, `.js`, `.css` ngay trên điện thoại kèm xem trước Markdown & định dạng JSON 1 chạm.
- **Tìm tệp trùng lặp bằng SHA-256**: Quét chính xác mã băm nội dung để dọn bản sao dư thừa.
- **Nén & chuyển đổi định dạng ảnh**: Chuyển sang JPEG / WebP / PNG, thu gọn độ phân giải và tự động xóa siêu dữ liệu EXIF.
- **Tổ chức thông minh**: Thư mục lồng nhau, 6 thẻ màu (Color Tags), gắn sao (Starred), tìm kiếm tức thì, chế độ Danh sách / Lưới, Thùng rác khôi phục, xuất trực tiếp qua **iOS Share Sheet** (Lưu vào Tệp, AirDrop, Ảnh, Zalo...).
- **Song ngữ Việt / Anh**: Chuyển đổi tức thì trong ứng dụng.
- **Giao diện Media tự động (v1.2)**: Thư mục có ảnh + video chiếm hơn 50% tự chuyển sang bố cục kiểu YouTube (video thẻ 16:9 có thời lượng, ảnh dạng lưới kiểu Ảnh iOS). Có thể đổi bố cục riêng cho từng thư mục trong menu •••.
- **Mở tệp thành trang riêng (v1.2)**: Ảnh toàn màn hình (chụm/chạm đúp để phóng to, vuốt ngang để chuyển ảnh, vuốt xuống để đóng), trang video kiểu YouTube có danh sách "Tiếp theo", PDF cuộn nhiều trang, văn bản xem/sửa tại chỗ. Nút Back của hệ thống hoạt động bình thường.

## Triển khai lên GitHub Pages (`fileshelper.github.io`)

Dự án là 100% static HTML/CSS/JS chuẩn ES Modules — không cần bước build phức tạp:

```bash
cd fileshelper.github.io
git init
git add .
git commit -m "Initial release of FilesHelper iPhone PWA"
git branch -M main
git remote add origin https://github.com/fileshelper/fileshelper.github.io.git
git push -u origin main
```

Sau khi push lên repository `fileshelper/fileshelper.github.io`, vào **Settings → Pages** kiểm tra Branch là `main / (root)` — trang web sẽ tự động hoạt động tại `https://fileshelper.github.io/` với HTTPS đầy đủ để cài PWA lên Màn hình chính iPhone.
