# Fein, linh vật sâu xanh của RoleFlip

Mở preview.html sau khi giải nén toàn bộ thư mục. Có thể dùng Edge hoặc Chrome. Chọn tệp giọng thu sẵn rồi nhấn phát. Trang xử lý tệp âm thanh trên thiết bị. Bạn cũng có thể nghe bản TTS sử dụng giọng Fein khi đã xuất thành tệp âm thanh.

## Sử dụng bộ ảnh

- frames/ chứa 144 ảnh PNG RGBA toàn thân, mỗi ảnh 512 × 512 px. 12 nhóm khẩu hình × 12 mức biến đổi. Mức 01 gần dáng nghỉ. Mức 12 thể hiện rõ nhất đặc điểm của nhóm, ví dụ khép môi ở m/b/p hoặc chu môi ở u.
- idle.png là hình nghỉ. Fein-SoDiTEC.png là hình đại diện 1.350 × 1.350 px. chuyen-dong.webp là vòng xem thử chuyển động không tiếng.
- Để phát nhẹ trên web, dùng layers/base.png và các ảnh trong mouths/. Lấy left, top, width, height từ manifest.json để vẽ chồng miệng lên đúng vị trí. Tọa độ được tính trên khung 512 × 512. Khi thay đổi kích thước hiển thị, nhân cùng một tỷ lệ cho cả hai lớp. Các ảnh trong frames/ đã ghép hoàn chỉnh.
- manifest.json ghi tên, ví dụ âm tiếng Việt, quy tắc điều khiển và tọa độ. manifest.js cung cấp cùng dữ liệu cho trình xem khi mở trực tiếp trên máy.
- Có thể dùng ảnh đại diện riêng lẻ và chọn khung theo mốc âm thanh. 144 ảnh là thư viện tư thế. Với một câu nói, chọn nhóm âm đang phát rồi thay đổi mức trong nhóm đó.

## Đồng bộ với giọng thật

Chế độ âm thanh tự động ước lượng khẩu hình từ tín hiệu đang phát. Các từ gần nhau về phổ âm hoặc các phụ âm rất ngắn có thể trông giống nhau. Với câu chào cố định hoặc clip cần nhép khít, chuẩn bị tệp JSON gồm các mốc giây của chính bản thu. Dùng key của nhóm và level từ 0 đến 12. Ví dụ minh họa định dạng cho âm đầu “ba”:

```json
[
  {"time":0.00,"key":"rest","level":0},
  {"time":0.10,"key":"mbp","level":11},
  {"time":0.17,"key":"a","level":4},
  {"time":0.21,"key":"a","level":11},
  {"time":0.35,"key":"a","level":5},
  {"time":0.43,"key":"rest","level":0}
]
```

Điều chỉnh mốc theo bản ghi cụ thể. Đặt mức nghỉ khi hết câu và hủy khung cũ ngay khi sinh viên chen lời. Kiểm trên các câu có “ba”, “mình”, “phở”, “môi”, “tu” để nhìn rõ khi môi khép, chạm răng và chu tròn.

## Hình và logo

Hình gốc Fein được vẽ bằng ImageGen. Huy hiệu sử dụng đúng tệp LOGO@3x.png của SoDiTEC trong thư mục nhận diện do bạn cung cấp. Khẩu hình được dựng trên cùng các đường cong để vị trí đầu, mắt và logo cố định qua mọi khung.

Logo gốc: https://drive.google.com/file/d/1BKtSeicx2JiqhAZkRHsWLWQ1GCY0VDih/view

### Chỉ dẫn dùng để tạo hình gốc bằng ImageGen

A single production master character art for the Vietnamese university technology club's speaking avatar Fein. Square transparent PNG, isolated full body, zero ground plane or cast shadow. Beautiful polished hand-sculpted matte vinyl collectible / tactile 3D animated movie portrait, precisely designed silhouette. A charming ocean-blue caterpillar in a three-quarter seated pose, oversized front-facing rounded face looking straight at viewer, big soulful cream and midnight eyes with tiny catchlights, friendly raised eyebrows, very subtle peach freckles at cheeks, two playful short curved antennae, the cream-golden antenna tips create recognizable character. An unmistakable soft, elongated segmented caterpillar body (five overlapping short rounded sapphire and cyan body segments curling off to the viewer's RIGHT), multiple tiny rounded feet, two expressive little hands, one giving a subtle wave on the left; appealing intelligent student companion, no costume covering segmented body except a small cream-colored kerchief/bib at front of upper torso. Centered on chest below chin a SIMPLE FLAT LARGE UNMARKED IVORY CIRCULAR MEDALLION perfectly frontal for adding the actual club logo later. Face lower center must be smooth clean blue unmarked skin, COMPLETELY MOUTHLESS BASE for an animation rig: NO mouth or line or dimple or nose in the empty lower central face, give plenty of room between the eyes and chin for a large animated mouth. Soft indigo outlines defined by shadows not heavy black strokes. Warm soft studio lighting upper left, textured velvety material, blue has depth and saturation. Premium, whimsical, memorable design appealing to college students. Composition fills square with 7 percent margin. No text, no lettering, no logo, no background, no accessories other than the little bib.


