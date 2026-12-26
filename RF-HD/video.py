import glob,subprocess,imageio_ffmpeg as ff,sys
F=ff.get_ffmpeg_exe()
scenes={
10:(1,'TRANG CHỦ',[
(16,21,'Chạm vào Sâu Fein ở góc phải trang chủ.'),
(24,28,'Mở khung hội thoại để nhập câu hỏi.'),
(34,38.8,'Hỏi Fein cách bắt đầu học trên RoleFlip.'),
(38.8,42,'Gửi câu hỏi và đợi Fein trả lời.'),
(42,47,'Đọc gợi ý của Fein và tìm liên kết đến danh mục khóa học.')]),
13:(2,'BÀI MẪU',[
(8,11.8,'Đọc nhận định của Fein. Trung vị có phải là 28?'),
(11.8,15.4,'Tính trung bình của năm số. Kết quả là 28.'),
(15.4,19.2,'Tìm số nằm giữa dãy đã sắp xếp.'),
(19.2,22.7,'Chọn 6 vì đây là số thứ ba trong dãy.'),
(22.7,28,'Bấm Kiểm tra để xem lời giải soạn sẵn của bài mẫu.')]),
15:(3,'TẠO KHÓA',[
(58,62,'Mở công cụ Tạo khóa học AI trong phòng giảng viên.'),
(67,71,'Chọn tạo khóa mới từ đề cương PDF.'),
(71,75.5,'Tải tệp LaTeX lên và kiểm tra tên tệp.'),
(75.5,80,'Đặt tên khóa là LaTeX cơ bản.'),
(82.8,87,'Tắt chế độ tự động để duyệt từng bước.'),
(63,67.5,'Sau khi phân tích, AI đề xuất 5 chương và 23 bài để duyệt.')]),
18:(4,'BÁO CÁO',[
(12,16,'Mở Thư viện bài giảng trong phòng giảng viên.'),
(19,23,'Chuyển sang Hộp thư báo cáo.'),
(24,28,'Làm mới để kiểm tra kết quả học viên vừa gửi.'),
(31,35.6,'Chọn Báo cáo bên cạnh bài giảng cần xem.'),
(35.6,39.7,'Bài mẫu chưa có bài nộp. Kết quả sẽ hiện ở đây khi học xong.')])}
for k in map(int,sys.argv[1:]):
 n,label,rows=scenes[k];cmd=[F,'-hide_banner','-loglevel','error','-y'];filters=[]
 ass="""[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Main,Segoe UI,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1
Style: Step,Segoe UI,34,&H00C6E97B,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
 L=len(rows);dur=32/L
 for i,(a,b,s) in enumerate(rows):
  cmd+=['-threads','2','-ss',str(a),'-t',str(b-a),'-i',f'{n}.webm']
  crop={1:'crop=1140:642:780:438,',2:'crop=1344:756:288:98,',3:'crop=1248:702:300:192,',4:'crop=1568:882:176:80,'}[n]
  if n==1 and i==0 or n==3 and i<2:crop=''
  filters.append(f'[{i}:v]setpts={dur/(b-a):.5f}*(PTS-STARTPTS),fps=25,{crop}scale=1712:964:flags=bicubic,setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=duration={dur},setpts=PTS-STARTPTS[p{i}]')
  for sty,x,txt in [('Step',48,f'{label}  {i+1}/{L}'),('Main',377,s)]:
   ass+=f'Dialogue: 0,0:00:{i*dur:05.2f},0:00:{(i+1)*dur:05.2f},{sty},,0,0,0,,{{\\pos({x},1020)}}{txt}\n'
 open(f'v{k}.ass','w',encoding='utf-8-sig').write(ass)
 filters.append(''.join(f'[p{i}]' for i in range(L))+f'concat=n={L}:v=1:a=0,pad=1920:1080:104:0:color=0xeaf2ff,drawbox=x=0:y=964:w=1920:h=116:color=0x132743:t=fill,ass=v{k}.ass[v]')
 cmd+=['-i',glob.glob('music*.wav')[0],'-filter_complex_threads','2','-filter_complex',';'.join(filters),'-map','[v]','-map',f'{L}:a','-af','loudnorm=I=-26:TP=-4:LRA=7,afade=t=in:d=1,afade=t=out:st=30:d=2','-ar','48000','-c:a','aac','-b:a','160k','-c:v','libx264','-threads','4','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','-t','32',f'v{k}.mp4']
 subprocess.run(cmd,check=True);print(k,flush=True)
