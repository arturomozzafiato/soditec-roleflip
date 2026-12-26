from pathlib import Path
s=Path('human.py').read_text().replace('Điểm luyện tập tăng. Tự làm bài thì sao?','Có AI lúc luyện tập, tự làm bài thì sao?').replace("('02','Giảng lại','Dùng lời của mình')","('02','Giảng lại','Fein hỏi thêm khi cần')").replace("center(832,'Bạn sẽ giải thích thế nào cho Fein?',49)","").replace("Fein bảo trung vị là 28. Bạn đồng ý không?","Fein bảo trung vị là 28. Bạn đồng ý không?").replace('Từ gợi ý của Fein, bạn chọn môn nào?','Mình thử học Giải tích I nhé').replace('Còn đây là khóa Điện tử đã hoàn tất 24 bài','RoleFlip đã dựng 24 bài cho môn Điện tử').replace('Thầy cô có thể sửa từng lời giảng','Thầy cô duyệt bản nháp trước khi mở lớp').replace('Điều gì khiến người học ngần ngại?','Học với Fein có mất thêm thời gian?').replace(' save_placeholder','').replace('x=(1920-w)/2;y=588-hh/2','x=(1920-w)/2;y=588-hh/2').replace('a.paste(im,pos(x,y));end(n)','''a.paste(im,pos(x,y))
 if n==11:d.rounded_rectangle(pos(x+0.01*w,y+0.07*hh,x+0.46*w,y+0.99*hh),26,outline=blue,width=8)
 if n==12:
  top(12,'Khi nào mình cần giảng lại?')
  z=Image.open(glob.glob('../docs/latex/figures/v2_05_*.png')[0]);w,h=z.size
  z=z.crop((int(w*.659),int(h*.235),int(w*.974),int(h*.92)));z=ImageOps.contain(z,pos(850,660),Image.Resampling.LANCZOS)
  a.paste(z,pos(924,267));txt(128,419,'01:12',145,blue);txt(136,614,'Điểm dừng đầu tiên',49)
 end(n)''')
s=s.replace('a.save(f\'h{n}.png\')','if n in [2,5,6,11,12,16,17,22]:a.save(f\'h{n}.png\')')
exec(s.replace(';end(6)','end(6)'))
top(4,'')
center(304,'“Lát nữa, bạn giảng lại',95)
center(447,'cho mình nhé!”',102,blue)
center(792,'Biết trước điều đó, bạn sẽ nghe khác đi thế nào?',41,gray);a.save('h4.png')
import qrcode,cv2
url='https://roleflip.trinhnhatminh.id.vn'
qrcode.make(url,box_size=24,border=4).save('qr.png')
assert cv2.QRCodeDetector().detectAndDecode(cv2.imread('qr.png'))[0]==url
for i in [11,12]:
 Image.open(f'h{i}.png').resize((600,338)).save(f'check{i}.jpg')

