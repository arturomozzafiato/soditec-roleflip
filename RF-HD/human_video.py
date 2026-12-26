import glob,subprocess,imageio_ffmpeg as ff,sys
F=ff.get_ffmpeg_exe()
scenes={
10:(1,'TRANG CHỦ',[(17,21,'Mở Sâu Fein ở góc phải màn hình.'),(25,29,'Chọn Hội thoại để nhập câu hỏi.'),(35,39.2,'“Mình nên bắt đầu học với RoleFlip thế nào?”'),(41,45.3,'Fein gợi ý mở danh mục khóa học.')]),
13:(2,'BÀI MẪU',[(8,12,'Fein bảo trung vị là 28. Bạn có đồng ý không?'),(12,16,'Cộng năm số rồi chia cho 5, ta được 28.'),(17.5,21.9,'Số ở giữa là 6. Ta chọn câu trả lời thứ hai.'),(23,27.4,'Bấm Kiểm tra để xem lời giải có sẵn.')]),
15:(3,'TẠO KHÓA',[(67,71,'Chọn tạo khóa học mới từ PDF.'),(71.5,75.7,'Tải lên đề cương LaTeX.'),(78,82,'Đặt tên cho khóa học.'),(63,67.4,'Kết quả phân tích đề cương mẫu • 5 chương, 23 bài chờ duyệt.')]),
18:(4,'BÁO CÁO',[(12,16,'Vào phòng giảng viên để xem bài nộp.'),(20,24.4,'Mở hộp thư báo cáo của lớp.'),(31.3,35.6,'Chọn Báo cáo ở bài cần xem.'),(35.6,39.8,'Lớp mẫu chưa có bài nộp nào.')])}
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
 L=len(rows);dur=18/L
 for i,(a,b,s) in enumerate(rows):
  cmd+=['-threads','2','-ss',str(a),'-t',str(b-a),'-i',f'{n}.webm']
  crop={1:'crop=1140:642:780:438,',2:'crop=1344:756:288:98,',3:'crop=1248:702:300:192,',4:'crop=1664:936:128:76,'}[n]
  if n==1 and i==0 or n==3 and i<2:crop=''
  filters.append(f'[{i}:v]setpts={dur/(b-a):.5f}*(PTS-STARTPTS),fps=25,{crop}scale=1712:964:flags=bicubic,setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=duration={dur},setpts=PTS-STARTPTS[p{i}]')
  for sty,x,txt in [('Step',48,f'{label}  {i+1}/{L}'),('Main',377,s)]:
   ass+=f'Dialogue: 0,0:00:{i*dur:05.2f},0:00:{(i+1)*dur:05.2f},{sty},,0,0,0,,{{\\pos({x},1020)}}{txt}\n'
 open(f'h{k}.ass','w',encoding='utf-8-sig').write(ass)
 filters.append(''.join(f'[p{i}]' for i in range(L))+f'concat=n={L}:v=1:a=0,pad=1920:1080:104:0:color=0xeaf2ff,drawbox=x=0:y=964:w=1920:h=116:color=0x132743:t=fill,ass=h{k}.ass[v]')
 cmd+=['-i',glob.glob('music*.wav')[0],'-filter_complex_threads','2','-filter_complex',';'.join(filters),'-map','[v]','-map',f'{L}:a','-af','loudnorm=I=-26:TP=-4:LRA=7,afade=t=in:d=1,afade=t=out:st=16:d=2','-ar','48000','-c:a','aac','-b:a','160k','-c:v','libx264','-threads','4','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart','-t','18',f'h{k}.mp4']
 subprocess.run(cmd,check=True);print(k,flush=True)
