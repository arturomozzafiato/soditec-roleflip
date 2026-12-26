from PIL import Image
import glob,cv2
for n in [10,13,15,18]:
 v=cv2.VideoCapture('v%d.mp4'%n);v.set(0,3000);cv2.imwrite('poster%d.png'%n,v.read()[1]);v.release()
for i in [0,12]:
 im=Image.new('RGB',(1200,908),'white')
 for j in range(12):
  n=i+j+1;f=('poster%d.png'%n if n in [10,13,15,18] else 'p%02d.png'%n)
  im.paste(Image.open(f).resize((398,224)),(400*(j%3),227*(j//3)))
 im.save('grid%d.jpg'%i,quality=95)
