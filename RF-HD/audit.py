import cv2,sys,numpy as np
for k in sys.argv[1:]:
 v=cv2.VideoCapture('v'+k+'.mp4');print(k,v.get(7)/v.get(5),v.get(3),v.get(4));out=[]
 for t in [3,9,15,21,25,30]:
  v.set(0,t*1000);ok,a=v.read()
  if ok:out.append(cv2.resize(a,(480,270),interpolation=cv2.INTER_AREA))
 cv2.imwrite('q'+k+'.jpg',np.vstack([np.hstack(out[i:i+2]) for i in range(0,6,2)]))
