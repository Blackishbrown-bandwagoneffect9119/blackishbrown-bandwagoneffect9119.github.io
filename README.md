# FilesHelper — Pro File Manager PWA for iPhone

Website: **`https://fileshelper.github.io`**

Ứng dụng web tiến bộ (**PWA**) giao diện chuyên nghiệp (sáng & tối), tối ưu riêng cho **iOS / iPhone Safari** nhằm khắc phục các hạn chế của ứng dụng *Tệp (Files)* mặc định trên iPhone.

## Tính năng nổi bật

- **Giao diện sáng chuẩn Apple HIG cho iPhone**: Thanh điều hướng kính mờ (`backdrop-filter`), hỗ trợ vùng an toàn (`viewport-fit=cover`, Dynamic Island, thanh Home bar), kích thước chạm thân thiện ngón tay, không tự phóng to khi nhập liệu.
- **100% cục bộ & chạy ngoại tuyến (Offline PWA)**: Lưu tệp trực tiếp trên iPhone bằng **OPFS / IndexedDB** kết hợp **Service Worker** (Workbox), hoàn toàn không tải dữ liệu lên bất kỳ máy chủ nào.
- **Đổi tên hàng loạt (Batch Rename)**: Thêm tiền tố, hậu tố, tìm & thay thế, đánh số thứ tự `_001`, gắn ngày tự động, chuyển dạng `slug-khong-dau` kèm xem trước trực tiếp.
- **Xem trước & Giải nén `.ZIP` thông minh**: Mở xem danh sách bên trong tệp `.zip` mà không cần giải nén toàn bộ; giải nén lẻ từng tệp hoặc giải nén nguyên cấu trúc thư mục; nén nhiều tệp/thư mục thành `.zip` ngay trên iPhone.
- **Trình soạn thảo Code / Markdown / JSON tích hợp**: Tạo mới & chỉnh sửa `.md`, `.txt`, `.json`, `.csv`, `.html`, `.js`, `.css` ngay trên điện thoại kèm xem trước Markdown & định dạng JSON 1 chạm.
- **Tìm tệp trùng lặp bằng SHA-256**: Quét chính xác mã băm nội dung để dọn bản sao dư thừa.
- **Nén & chuyển đổi định dạng ảnh**: Chuyển sang JPEG / WebP / PNG, thu gọn độ phân giải và tự động xóa siêu dữ liệu EXIF.
- **Tổ chức thông minh**: Thư mục lồng nhau, 6 thẻ màu (Color Tags), gắn sao (Starred), tìm kiếm tức thì, chế độ Danh sách / Lưới, Thùng rác khôi phục, xuất trực tiếp qua **iOS Share Sheet** (Lưu vào Tệp, AirDrop, Ảnh, Zalo...).
- **Song ngữ Việt / Anh**: Chuyển đổi tức thì trong ứng dụng.
- **Giao diện Media tự động (v1.2)**: Thư mục có ảnh + video chiếm hơn 50% tự chuyển sang bố cục kiểu YouTube (video thẻ 16:9 có thời lượng, ảnh dạng lưới kiểu Ảnh iOS). Có thể đổi bố cục riêng cho từng thư mục trong menu •••.
- **Khóa ứng dụng (v1.3)**: Mã 6 số và mở khóa bằng Face ID / Touch ID / Windows Hello (WebAuthn, không cần máy chủ), tự khóa khi rời ứng dụng. Cấu hình trong **Quản lý → Bảo mật** hoặc **Công cụ → Khóa ứng dụng**. Đây là khóa giao diện, dữ liệu trong trình duyệt không được mã hóa.
- **Giao diện desktop (v1.3)**: Từ 1024px trở lên, thanh tab chuyển thành sidebar bên trái, nội dung dùng toàn bộ chiều rộng với lưới co giãn theo màn hình. Ctrl/Cmd/Shift + click để chọn nhiều.
- **Nhập thư mục lớn có báo cáo (v1.3)**: Thanh tiến trình, giữ màn hình sáng khi nhập, thử lại khi bộ nhớ trình duyệt bị gián đoạn, kéo thả cả thư mục (kể cả thư mục trống) trên máy tính, và bảng kết quả liệt kê từng tệp lỗi kèm lý do.
- **Back / Forward như ứng dụng gốc (v1.3)**: Mỗi lần vào thư mục, đổi tab hay mở tệp là một mục lịch sử, nên nút Back của trình duyệt, cử chỉ vuốt của Safari và Android đều dùng được, kèm khôi phục vị trí cuộn. Khi mở từ Màn hình chính iOS (không có cử chỉ hệ thống), vuốt từ mép trái để quay lại, mép phải để tiến tới.
- **Mở tệp thành trang riêng (v1.2)**: Ảnh toàn màn hình (chụm/chạm đúp để phóng to, vuốt ngang để chuyển ảnh, vuốt xuống để đóng), trang video kiểu YouTube có danh sách "Tiếp theo", PDF cuộn nhiều trang, văn bản xem/sửa tại chỗ. Nút Back của hệ thống hoạt động bình thường.
- **Chế độ tối (Dark Mode) (v1.4)**: Hỗ trợ Sáng / Tối / Theo hệ thống. Tự động theo `prefers-color-scheme`, chuyển đổi tức thì trong **Quản lý → Giao diện**. Theme-color & status bar iOS đồng bộ.
- **Micro-interactions mượt hơn (v1.4)**: Hiệu ứng xuất hiện staggered cho thẻ tệp, skeleton shimmer khi đang tạo thumbnail, focus ring rõ ràng hơn, haptic nhẹ khi đổi cài đặt, action sheet hiển thị dấu ✓ cho lựa chọn hiện tại.
- **Mở / Vuốt / Đóng mượt hơn (v1.4.1)**: Viewer ảnh fade+scale kiểu Photos, vuốt ngang commit nhạy hơn + rubber-band ở mép, flick theo vận tốc, vuốt xuống đóng có scale/radius, animation đóng trang, chuyển thư mục có content-enter nhẹ.

## Cấu trúc dự án

Dự án dùng **Vite** + **vite-plugin-pwa** (Workbox). Tên tệp JS/CSS khi build có mã hash theo nội dung, danh sách precache của service worker được sinh tự động.

```
index.html               # Trang chính (Vite entry)
src/js/*.js              # Mã ứng dụng (ES modules)
src/css/*.css            # Giao diện
src/sw.js                # Service worker (Workbox injectManifest)
public/                  # Copy nguyên trạng: icons/, manifest.webmanifest, 404.html
vite.config.js
.github/workflows/deploy.yml
```

## Chạy trên máy

```bash
npm install
npm run dev        # máy chủ phát triển (service worker tắt trong dev)
npm run build      # xuất ra dist/
npm run preview    # chạy thử bản build, có service worker
```

Lưu ý: OPFS và service worker cần kết nối an toàn (HTTPS hoặc `localhost`). Khi thử trên iPhone qua mạng LAN bằng địa chỉ IP, hai tính năng này sẽ không chạy. Hãy thử trên bản đã deploy.

## Triển khai lên GitHub Pages (`fileshelper.github.io`)

GitHub Actions tự build và deploy mỗi khi push lên nhánh `main` (hoặc `master`), thư mục `dist/` không được commit.

1. Push mã nguồn lên repository `fileshelper/fileshelper.github.io`.
2. Vào **Settings → Pages → Build and deployment → Source**, chọn **GitHub Actions**.
3. Theo dõi tab **Actions**. Khi workflow "Build & deploy to GitHub Pages" xanh, trang chạy tại `https://fileshelper.github.io/`.

Người dùng đang dùng bản cũ sẽ tự chuyển sang service worker mới ở lần mở app kế tiếp. Các lần cập nhật sau, app hiện thông báo **"Đã có phiên bản mới"** và chỉ tải lại khi người dùng bấm **Cập nhật**. Dữ liệu tệp (IndexedDB/OPFS) không bị ảnh hưởng vì domain không đổi.

Hiện chưa commit `package-lock.json`, nên workflow dùng `npm install --no-package-lock`. Khi đã tạo lockfile từ registry npm công khai (`https://registry.npmjs.org/`), hãy commit nó và đổi bước cài đặt sang `npm ci`. Không commit lockfile được tạo từ registry nội bộ, vì GitHub Actions không truy cập được các địa chỉ đó.
