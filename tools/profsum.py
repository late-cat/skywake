import json,sys,collections
p=json.load(open(sys.argv[1]))['profile']; nodes={n['id']:n for n in p['nodes']}
dt=collections.Counter()
for s,d in zip(p['samples'],p['timeDeltas']): dt[s]+=d
selfs=collections.Counter(); 
for i,t in dt.items():
    cf=nodes[i]['callFrame']; selfs[(cf['functionName'] or '(anon)')+' '+cf['url'].split('/')[-1].split('?')[0]+':'+str(cf['lineNumber'])]+=t
tot=sum(dt.values())
for k,v in selfs.most_common(28): print(f"{v/tot*100:5.1f}%  {k}")
