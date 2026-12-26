import cv2, glob, numpy as np, imageio_ffmpeg,subprocess
from PIL import Image,ImageDraw,ImageFont
files=sorted(glob.glob('RoleFlip-clips/*.webm'))
w=subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(),'-loglevel','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','1440x810','-r','25','-i','-','-c:v','libx264','-crf','17','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','RoleFlip-Demo.mp4'],stdin=subprocess.PIPE)
def scene(n,title,src,segments,crop=None):
 im=Image.new('RGB',(1440,82),'#101d36');d=ImageDraw.Draw(im)
 for x,s,col in [(42,'ROLEFLIP   /   0'+str(n),'#76e0c4'),(310,title,'white')]:d.text((x,19),s,font=ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf',29),fill=col)
 frame=np.full((810,1440,3),246,np.uint8);frame[728:]=np.asarray(im)[:,:,::-1]
 def put(a):
  if crop:
   x,y,h=crop;a=a[y:y+h,x:x+round(h*16/9)]
  frame[:728,73:1367]=cv2.resize(a,(1294,728),interpolation=cv2.INTER_LINEAR)
  w.stdin.write(frame.tobytes())
 if type(src)==str:
  a=cv2.imread(glob.glob('docs/latex/figures/v2_'+src+'_*.jpg')[0])
  for i in range(100):put(a)
 else:
  v=cv2.VideoCapture(files[src])
  for start,end in segments:
   v.set(0,start*1000)
   for i in range(round((end-start)*25)):
    ok,a=v.read()
    if ok:put(a)
  v.release()
scene(1,'Trang chủ   ·   Mở hội thoại với Sâu Fein',0,[(33.5,36.7),(43.7,46)])
scene(1,'Hỏi cách bắt đầu học và nhận gợi ý khóa học',0,[(55.5,62.5)],(270,152,657))
scene(2,'Bài mẫu   ·   Kiểm tra nhận định “Trung vị là 28”',0,[(131,136.6)])
scene(2,'Chọn 6 vì đây là số ở giữa   ·   Phản hồi soạn sẵn',0,[(136.6,141)],(300,170,640))
scene(3,'Giảng viên   ·   Chọn đề cương PDF để tạo khóa học',1,[(43.4,47.8),(171,174)])
scene(3,'Chọn số bài và yêu cầu AI phân tích đề cương',1,[(178.8,181.7),(225,230.8)])
scene(3,'Ảnh từ báo cáo   ·   Một khóa khác đã hoàn tất 24 bài','09',[])
scene(4,'Giảng viên   ·   Mở hộp thư báo cáo của lớp mẫu',1,[(254.8,260.9)])
scene(4,'Ảnh từ báo cáo   ·   Hộp thư đã nhận 1 kết quả học tập','11',[])
w.stdin.close();print(w.wait())

