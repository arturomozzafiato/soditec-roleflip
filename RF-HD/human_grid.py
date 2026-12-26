from PIL import Image
import cv2
from pathlib import Path
for k in [10,13,15,18]:
 v=cv2.VideoCapture(f'h{k}.mp4');print(k,v.get(7)/v.get(5))
 for i in range(4):
  v.set(0,(2+i*4.5)*1000);ok,a=v.read();assert ok;cv2.imwrite(f'take{k}-{i}.jpg',a)
 v.release()
for j in range(3):
 im=Image.new('RGB',(1200,1360),'#dedede')
 for i in range(8):
  k=8*j+i+1
  p=next(f for f in [Path(f'h{k}.png'),Path(f'take{k}-2.jpg'),Path(f'can{k}.png'),Path(f'p{k:02}.png')] if f.exists())
  im.paste(Image.open(p).resize((598,338)),(600*(i%2),340*(i//2)))
 im.save(f'human{j}.jpg',quality=94)
