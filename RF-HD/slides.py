from PIL import Image,ImageDraw,ImageFont,ImageOps
from pathlib import Path
import glob
S=1.5
navy='#172436';blue='#2563eb';green='#047857';gray='#475569';mint='#dcf7ec';ice='#e5eeff';bg='#f8fafc'
def font(sz,b=True):return ImageFont.truetype('C:/Windows/Fonts/segoeui'+('b' if b else '')+'.ttf',round(sz*S))
def pos(*a):return tuple(round(z*S) for z in a)
def txt(x,y,s,size,color=navy,b=True):
 f=font(size,b);d.text(pos(x,y),s,font=f,fill=color,anchor='lt')
 if x+d.textlength(s,font=f)/S>1880:print('OVER',s)
def box(x,y,w,h,c='white',r=26):d.rounded_rectangle(pos(x,y,x+w,y+h),r*S,c,outline='#dbe4ee',width=2)
def start(k,tag,title):
 global a,d
 a=Image.new('RGB',pos(1920,1080),bg);d=ImageDraw.Draw(a)
 txt(94,62,tag.upper(),26,blue);txt(92,124,title,60)
 d.line(pos(94,980,1826,980),fill='#dce4ef',width=2);txt(94,1007,'RoleFlip    /    Thái tử SoDiTEC                                       Hackathon 2026',23,gray,False);txt(1780,1007,f'{k:02}',23,gray)
def save(k):a.save('s%d.png'%k)
def photo(f,x,y,w,h):
 im=Image.open(glob.glob('../docs/latex/figures/v2_%02d_*.png'%f)[0]).convert('RGB')
 im=im.crop((26,0,im.width-26,im.height));im=ImageOps.contain(im,pos(w,h),Image.Resampling.LANCZOS)
 a.paste(im,pos(x+(w-im.width/S)/2,y+(h-im.height/S)/2))
start(8,'Hội thoại tiếng Việt','Người học chờ bao lâu để nghe Fein trả lời?')
box(94,250,1060,377,ice);txt(145,304,'0,55–0,85 giây',112,blue);txt(148,480,'Thời gian chờ nghe câu mở đầu',43);txt(148,552,'Khi máy chủ giọng nói đã sẵn sàng',33,gray,False)
for y,v,s in [(250,'0,38 giây','Khi người học dứt câu trọn ý'),(449,'1,45–2,10 giây','Chờ thêm nếu câu còn bỏ lửng')]:
 box(1190,y,636,178);txt(1226,y+26,v,52,green);txt(1226,y+109,s,32,gray,False)
for i,(h,j) in enumerate([('Nghe','Nhận biết lượt nói'),('Hiểu','Đối chiếu bài giảng'),('Nói','Phát câu đầu dạng WAV')]):
 x=94+i*588;box(x,672,556,185);txt(x+32,705,'0'+str(i+1),32,blue);txt(x+113,701,h,39);txt(x+32,784,j,33,gray,False)
txt(95,911,'Các mốc đo từng bước riêng biệt. Mục tiêu trung vị hội thoại đầu–cuối khi ổn định là dưới 2,5 giây.',28,gray,False);save(8)
data=[
(11,3,'Người học','Chọn khóa học phù hợp với mục tiêu','Tìm theo tên môn hoặc mã học phần.','Lọc theo đơn vị và hình thức học.','Mở khóa học để xem lộ trình.'),
(12,5,'Phòng học','Biết trước lúc nào mình sẽ phải giảng lại','Xem các điểm dừng trước khi học.','Theo dõi từng nét vẽ trên bảng trắng.','Chuẩn bị giải thích bằng lời của mình.'),
(14,6,'Hội thoại trong bài','Fein hỏi tiếp khi người học chỉ nhắc lại lời giảng','Đối chiếu câu trả lời với phần đã học.','Mời người học đưa ra ví dụ cụ thể.','Quay về đúng đoạn cần ôn.'),
(16,9,'Tạo học liệu','Từ đề cương đến một khóa học gồm 24 bài','AI đề xuất cấu trúc chương và bài.','Giảng viên duyệt lời giảng và điểm dừng.','Khóa minh họa đã hoàn tất 24 bài.'),
(17,10,'Biên tập học liệu','Giảng viên quyết định nội dung trước khi xuất bản','Kiểm tra tên và mục tiêu của bài.','Đọc lại lời giảng ở từng mốc thời gian.','Chỉnh bản nháp rồi mới xuất bản.'),
(19,12,'Quản lý lớp','Từ kết quả từng người đến theo dõi cả lớp','Quản lý danh sách ghi danh theo lớp.','Theo dõi điểm và tiến độ học tập.','Chọn nội dung cần ôn ở buổi tới.'),
(20,13,'Hạ tầng giọng nói','Một giọng đọc cho tiếng Việt và thuật ngữ tiếng Anh','Thu mẫu trong phòng thu cá nhân.','F5-TTS chạy trên GPU L4 khi cần.','Đồng bộ lời đọc với bảng trắng.')]
for k,f,tag,title,*steps in data:
 start(k,tag,title)
 if k in (11,14,17,20):
  box(94,250,1200,653);photo(f,105,270,1178,610)
  for i,s in enumerate(steps):
   y=250+i*223;box(1320,y,505,205,[ice,'white',mint][i]);txt(1350,y+24,'0'+str(i+1),29,blue)
   import textwrap
   for j,line in enumerate(textwrap.wrap(s,24)):txt(1350,y+76+42*j,line,33)
  save(k);continue
 box(94,235,1732,530)
 im=Image.open(glob.glob('../docs/latex/figures/v2_%02d_*.png'%f)[0]).convert('RGB')
 im=im.crop((38,int(im.height*0.265),im.width-38,im.height-6))
 a.paste(ImageOps.fit(im,pos(1700,502),centering=(0.5,0.65)),pos(110,249))
 for i,s in enumerate(steps):
  x=94+588*i;box(x,786,556,157,[ice,'white',mint][i]);txt(x+25,806,'0'+str(i+1),26,green if i==2 else blue)
  words=s.split();line=''
  for w in words:
   if d.textlength(line+' '+w,font=font(30))/S>496:break
   line=(line+' '+w).strip()
  txt(x+25,853,line,30);txt(x+25,893,s[len(line):].strip(),30)
 save(k)
start(22,'Khảo sát trải nghiệm   /   30 người','Điều gì còn làm gián đoạn việc học?')
for i,(v,h) in enumerate([(10,'Học lâu hơn so với xem video'),(5,'Điểm dừng đôi lúc chưa đúng nhịp'),(4,'Có lúc bị ngắt mạch suy nghĩ')]):
 y=260+188*i;txt(94,y,h,36);box(94,y+72,999,41,'#e4ebf5',20);box(94,y+72,v*94,41,[blue,'#f59e0b','#0e9488'][i],20);txt(1124,y+59,str(v),45)
box(1250,242,576,547,mint);txt(1298,300,'20/30',105,green);txt(1298,467,'người không gặp',43);txt(1298,528,'trở ngại đáng kể',43);txt(1298,685,'Phản hồi từ câu hỏi mở',31,gray,False)
txt(94,861,'Ưu tiên thí điểm',32,blue);txt(425,861,'Điều chỉnh vị trí điểm dừng và đo khả năng ghi nhớ sau 48 giờ.',34)
txt(95,927,'Một người có thể nêu nhiều khó khăn. Nguồn dữ liệu từ khảo sát trong báo cáo sản phẩm, mục 3.1.',25,gray,False);save(22)
