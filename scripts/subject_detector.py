#!/usr/bin/env python
"""Local A-Scale detector. Detects faces first (good for wedding portraits/couples/groups),
then estimates each person's visible frame using face proportions; full-body HOG and
upper-body cascades supplement it. Output coordinates are normalized to [0,1]."""
import json, sys

def clamp(v, lo, hi): return max(lo, min(hi, v))

def detect_one(path):
    try:
        import cv2
        import numpy as np
    except Exception:
        return None
    image = cv2.imread(path)
    if image is None: return None
    h, w = image.shape[:2]
    if w < 2 or h < 2: return None
    max_side = 1400
    scale = min(1.0, max_side / float(max(w, h)))
    work = cv2.resize(image, (max(64, int(w*scale)), max(64, int(h*scale)))) if scale < 1 else image
    wh, ww = work.shape[:2]
    boxes = []
    # Haar frontal/profile faces are fast, bundled with OpenCV, and work on close wedding portraits.
    try:
        base = cv2.data.haarcascades
        face_cascade = cv2.CascadeClassifier(base + 'haarcascade_frontalface_default.xml')
        gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
        faces = face_cascade.detectMultiScale(gray,
                    scaleFactor=1.08, minNeighbors=4, minSize=(max(18, ww//90), max(18, wh//90)))
        if len(faces) == 0:
            # Profile cascade fallback for side-facing wedding portraits.
            profile = cv2.CascadeClassifier(base + 'haarcascade_profileface.xml')
            faces = profile.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=4,
                    minSize=(max(18, ww//90), max(18, wh//90)))
            if len(faces) == 0:
                flipped = cv2.flip(gray, 1)
                rev = profile.detectMultiScale(flipped, scaleFactor=1.08, minNeighbors=4,
                    minSize=(max(18, ww//90), max(18, wh//90)))
                faces = [(ww - x - fw, y, fw, fh) for x, y, fw, fh in rev]
        for fx, fy, fw, fh in faces:
            # A face is a reliable anchor. Estimate the full visible person around it;
            # clamp at image edges so a near-edge person is never assigned invalid coords.
            left = fx - 1.15*fw
            right = fx + 2.15*fw
            top = fy - 0.35*fh
            bottom = fy + 7.2*fh
            boxes.append((clamp(left,0,ww), clamp(top,0,wh), clamp(right,0,ww), clamp(bottom,0,wh)))
    except Exception:
        pass
    # Upper-body cascade adds better torso extents where face inference is too narrow.
    try:
        upper = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_upperbody.xml')
        found = upper.detectMultiScale(cv2.cvtColor(work, cv2.COLOR_BGR2GRAY),
                    scaleFactor=1.08, minNeighbors=4, minSize=(max(28,ww//18), max(40,wh//12)))
        for x,y,bw,bh in found:
            boxes.append((x, y, min(ww,x+bw), min(wh,y+int(bh*1.9))))
    except Exception:
        pass
    # HOG catches distant full-body people. Do not use its result when face/upper-body
    # evidence exists: duplicate detections otherwise inflate the group bounding box.
    if not boxes:
        try:
            hog=cv2.HOGDescriptor(); hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
            rects, weights=hog.detectMultiScale(work, winStride=(8,8), padding=(8,8), scale=1.05)
            for (x,y,bw,bh), weight in zip(rects, weights):
                if float(weight) >= 0:
                    boxes.append((x,y,x+bw,y+bh))
        except Exception:
            pass
    if not boxes: return None
    # Merge overlapping/nearby estimates for one combined group subject.
    left=max(0,min(b[0] for b in boxes)); top=max(0,min(b[1] for b in boxes))
    right=min(ww,max(b[2] for b in boxes)); bottom=min(wh,max(b[3] for b in boxes))
    if right<=left or bottom<=top: return None
    inv=1.0/scale
    left=clamp(left*inv,0,w); right=clamp(right*inv,0,w)
    top=clamp(top*inv,0,h); bottom=clamp(bottom*inv,0,h)
    return {"x":left/w,"y":top/h,"w":(right-left)/w,"h":(bottom-top)/h,"count":max(1,len(faces) if 'faces' in locals() else len(boxes)),"method":"face-group" if 'faces' in locals() and len(faces) else "body"}

def main():
    try: payload=json.load(sys.stdin)
    except Exception: print('{}'); return
    out={}
    for item in payload.get('images',[]):
        p=item.get('path')
        if p:
            box=detect_one(p)
            if box: out[p]=box
    print(json.dumps(out,separators=(',',':')))
if __name__=='__main__': main()
