import glob,cv2,numpy as np
for j,f in enumerate(sorted(glob.glob('RoleFlip-clips/*.webm'))):
 v=cv2.VideoCapture(f);n=int(v.get(7)/25);print(n)
 if n<1:continue
 out=[]
 for i in range(0,n,max(1,n//40)):
  v.set(0,i*1000);ok,a=v.read()
  if ok:out.append(cv2.putText(cv2.resize(a,(155,88)),str(i),(1,20),0,.55,(0,0,255),2))
 while len(out)%6:out.append(out[-1])
 cv2.imwrite('shots%d.jpg'%j,np.vstack([np.hstack(out[i:i+6]) for i in range(0,len(out),6)]))
