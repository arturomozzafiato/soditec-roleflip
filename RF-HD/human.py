from pathlib import Path
exec(Path('slides.py').read_text().split("start(8,")[0])
def center(y,s,size,col=navy,x=960):
 w=d.textlength(s,font=font(size))/S
 assert w<1780,(w,s)
 txt(x-w/2,y,s,size,col)
def top(n,t):
 global a,d
 a=Image.new('RGB',pos(1920,1080),bg);d=ImageDraw.Draw(a)
 if t:center(100,t,68)
 txt(1758,995,str(n),25,gray)
def end(n):
 a.save(f'h{n}.png')
top(2,'Điểm luyện tập tăng. Tự làm bài thì sao?')
for x,v,l,c,bg1 in [(510,'+48%','Khi luyện tập với AI',green,mint),(1410,'−17%','Khi tự làm bài',blue,ice)]:
 box(x-414,284,828,498,bg1,40);center(384,v,158,c,x);center(626,l,46,navy,x)
center(868,'So với nhóm học theo cách thông thường',36,gray)
center(990,'Bastani và cộng sự, PNAS (2025) · Thí nghiệm dạy toán',25,gray);end(2)
top(3,'Nếu thầy cô hỏi từng người thì sao?')
center(305,'100 sinh viên  ×  10 phút',74);center(504,'16 giờ 40 phút',158,blue);center(825,'Chỉ để nghe mỗi bạn giải thích một lần.',44,gray);end(3)
top(5,'Học với Fein có gì khác?')
for i,(num,h,l) in enumerate([('01','Xem bài','Biết trước điểm dừng'),('02','Giảng lại','Dùng lời của mình'),('03','Ôn lại','Nghe đúng đoạn còn vướng')]):
 x=90+i*590;box(x,310,551,490,[ice,'white',mint][i],36);txt(x+40,366,num,52,blue);txt(x+40,512,h,72);txt(x+40,682,l,33,gray,False)
end(5)
top(8,'Bao lâu thì nghe thấy Fein trả lời?')
center(339,'0,55–0,85 giây',176,blue);center(650,'Để nghe câu đầu tiên khi máy chủ đã sẵn sàng',51);center(993,'Báo cáo RoleFlip · Mục 2.4',25,gray);end(8)
top(9,'');center(293,'“Mình nên bắt đầu học',99);center(443,'với RoleFlip thế nào?”',99,blue);center(754,'roleflip.trinhnhatminh.id.vn',40,gray);end(9)
for n,f,h,crop in [(11,3,'Từ gợi ý của Fein, bạn chọn môn nào?',(0.04,.15,.96,.99)),(12,5,'Bạn biết trước lúc nào sẽ phải giảng lại',(.025,.105,.975,.985)),(16,9,'Còn đây là khóa Điện tử đã hoàn tất 24 bài',(.055,.31,.94,.99)),(17,10,'Thầy cô có thể sửa từng lời giảng',(.06,.12,.92,.92)),(19,12,'Ai đã ghi danh vào lớp?',(.07,.15,.94,.95)),(20,13,'Nhóm em luyện giọng cho Fein như thế nào?',(.08,.22,.9,.97))]:
 top(n,h);im=Image.open(glob.glob('../docs/latex/figures/v2_%02d_*.png'%f)[0]).convert('RGB')
 im=im.crop(tuple(int(v*[im.width,im.height][i%2]) for i,v in enumerate(crop)));im=ImageOps.contain(im,pos(1670,704),Image.Resampling.LANCZOS)
 w=im.width/S;hh=im.height/S;x=(1920-w)/2;y=588-hh/2
 box(x-15,y-15,w+30,hh+30,'white',19);a.paste(im,pos(x,y));end(n)
top(14,'Nếu bạn chỉ nhắc lại định nghĩa thì sao?')
box(525,284,1250,210,ice,48);txt(579,325,'Người học',30,blue);txt(579,399,'“Trung vị là giá trị ở giữa.”',51)
box(145,563,1480,258,mint,48);txt(202,605,'Fein',32,green);txt(202,685,'“Nếu dãy số bị xáo trộn, bạn làm gì trước?”',49)
center(972,'Hội thoại minh họa',26,gray);end(14)
top(21,'Sau khi học thử, các bạn thấy thế nào?')
for i in range(30):
 x=225+i%10*156;y=264+i//10*123;d.ellipse(pos(x,y,x+78,y+78),fill=green if i<28 else '#d4dce8')
center(683,'28/30',121,green);center(868,'đánh giá trải nghiệm tốt hoặc rất tốt',45);end(21)
top(22,'Điều gì khiến người học ngần ngại?')
center(341,'10/30',170,blue);center(629,'thấy học lâu hơn so với xem video',58);center(995,'Khảo sát trải nghiệm · Câu hỏi mở',25,gray);end(22)
top(23,'Một tháng vận hành RoleFlip tốn bao nhiêu?')
center(311,'1.222.000 đồng',145,blue);center(569,'Dự toán cho 50 người, mỗi người học 3 bài mỗi ngày',49)
center(838,'Khoảng 272 đồng mỗi lượt, tính cả hạ tầng',38,green);end(23)

top(6,'Fein bảo trung vị là 28. Bạn đồng ý không?')
for i,v in enumerate([2,4,6,28,100]):
 x=149+334*i;box(x,373,282,276,ice,38);center(457,str(v),96,blue,x+141)
center(832,'Bạn sẽ giải thích thế nào cho Fein?',49);end(6)
