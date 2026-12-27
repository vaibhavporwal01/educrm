import random,json,math
from datetime import datetime,timedelta
from collections import Counter,defaultdict
from statistics import median
def build(seed=26,n=480,end=datetime(2026,12,27,20)):
    r=random.Random(seed); S=[]
    src=dict(zip(['Enquiry form','WhatsApp','Walk-in','Call','Email','Web chat','SMS'],[28,24,15,14,9,8,2])); lift={'Walk-in':.55,'WhatsApp':.2,'Call':.1,'Enquiry form':0,'Web chat':-.1,'Email':-.2,'SMS':-.4}
    crs=dict(zip(['MBA Finance','B.Tech CSE','BBA','MBA Marketing','BCA','MCA','MBA HR','B.Tech ECE'],[24,20,15,12,11,8,6,4])); reas=dict(zip(['Fee too high','Chose another college','No response','Not eligible','Location','Not interested'],[30,24,20,10,9,7]))
    hr={9:5,10:9,11:12,12:10,13:6,14:7,15:9,16:10,17:12,18:13,19:11,20:9,21:6,22:3}
    pick=lambda d:r.choices(list(d),list(d.values()))[0]
    for i in range(n):
        while 1:
            d=int(90*(1-r.random()**1.0)); day=(end-timedelta(days=d)).replace(hour=0,minute=0)
            if day.weekday()<6 or r.random()<.35: break
        at=day+timedelta(hours=pick(hr),minutes=r.randrange(60))
        if at>end: at-=timedelta(days=1)
        s=pick(src); office=at.weekday()<6 and 570<=at.hour*60+at.minute<1110
        m=2 if s=='Walk-in' else (r.lognormvariate(2.6,.9) if office else r.lognormvariate(5.6,.7))
        sp=.55 if m<=15 else .2 if m<=60 else -.15 if m<=240 else -.5
        age=(end-at).days; z=lift[s]+sp; sig=lambda x:1/(1+math.exp(-x)); reach=1; t=0; w=[0]
        for base,g in ((1.45,1),(.55,6),(-.05,9),(.35,8)):
            t+=r.expovariate(1/g) if base!=1.45 else m/1440
            if r.random()<sig(base+z) and t<=age: reach+=1; w.append(t)
            else: break
        lost=reach<5 and r.random()<min(.9,age/45)
        S.append(dict(at=at,src=s,course=pick(crs),first=m,reach=reach,lost=lost,reason=pick(reas) if lost else None,days=w))
    return S
def an(S):
    N=['New','Contacted','Counselling','Applied','Enrolled']; o={}
    o['n']=len(S); o['fun']=[(N[k],sum(s['reach']>k for s in S)) for k in range(5)]
    o['stagedays']=[(N[k-1]+' to '+N[k].lower(),round(median(s['days'][k]-s['days'][k-1] for s in S if len(s['days'])>k),1)) for k in range(1,5)]
    b=[('Under 15 min',0,15),('15 to 60 min',15,60),('1 to 4 hours',60,240),('Over 4 hours',240,9e9)]
    old=[s for s in S if s['at']<datetime(2026,11,27,20)]
    o['old']=len(old)
    o['speed']=[(l,len(q),sum(s['reach']>=4 for s in q)) for l,x,y in b for q in [[s for s in old if x<=s['first']<y]]]
    o['heat']=[[sum(s['at'].weekday()==d and s['at'].hour in(h,h+1) for s in S) for h in range(9,23,2)] for d in range(7)]
    wk=Counter((datetime(2026,12,27,20)-s['at']).days//7 for s in S); we=Counter((datetime(2026,12,27,20)-s['at']).days//7 for s in S if s['reach']==5); o['wk']=[(12-i,wk[12-i-0]) for i in range(1,13)]
    o['src']=sorted([(k,len(q),sum(s['reach']>=4 for s in q)) for k in {s['src'] for s in old} for q in [[s for s in old if s['src']==k]]],key=lambda a:-a[1])
    o['course']=[(k,v,sum(s['course']==k and s['reach']==5 for s in S)) for k,v in Counter(s['course'] for s in S).most_common()]
    o['lost']=Counter(s['reason'] for s in S if s['lost']).most_common(); o['after']=sum(not(s['at'].weekday()<6 and 570<=s['at'].hour*60+s['at'].minute<1110) for s in S)
    o['open']=sum(not s['lost'] and s['reach']<5 for s in S)
    return o
if __name__=='__main__': print(json.dumps(an(build()),indent=None,default=str))
