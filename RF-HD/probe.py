import cv2,numpy as np,glob
out=[]
for k,ts in [(1,[10,15,18,21,26,30,33,36]),(4,[12,16,20,23,27,30,32,34])]:
 v=cv2.VideoCapture(str(k)+'.webm');print(k,v.get(7)/25)
 for i in ts:
  v.set(0,i*1000);ok,a=v.read()
  if ok:out.append(cv2.putText(cv2.resize(a,(265,150)),str(i),(2,18),0,.5,(0,0,255),2))
while len(out)%4:out.append(out[-1])
cv2.imwrite('vid.jpg',np.vstack([np.hstack(out[i:i+4]) for i in range(0,len(out),4)]))
