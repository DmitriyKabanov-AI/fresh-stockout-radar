import numpy as np
from sklearn import metrics as m

def div(a,b): return float(a/b) if b else 0.
def threshold(fp_cost,fn_cost):
    if fp_cost<0 or fn_cost<0 or fp_cost+fn_cost<=0: raise ValueError('Некорректная стоимость ошибок')
    return fp_cost/(fp_cost+fn_cost)
def counts(y,p,t):
    tn,fp,fn,tp=m.confusion_matrix(y,p>=t,labels=[0,1]).ravel(); return dict(tn=int(tn),fp=int(fp),fn=int(fn),tp=int(tp))
def calibration(y,p):
    bins=np.minimum((p*10).astype(int),9); out=[]
    for i in range(10):
        sel=bins==i
        if sel.any(): out.append(dict(bin=i,prob=float(p[sel].mean()),actual=float(y[sel].mean()),n=int(sel.sum())))
    return out

def classification(y,p,t,prior,c_fp=1,c_fn=5):
    y=np.asarray(y,dtype=int); p=np.asarray(p,dtype=float); pred=p>=t
    c=counts(y,p,t); tn,fp,fn,tp=[c[k] for k in ('tn','fp','fn','tp')]; sens=div(tp,tp+fn); spec=div(tn,tn+fp); prec=div(tp,tp+fp)
    cal=calibration(y,p); brier=m.brier_score_loss(y,p); base=np.mean((y-prior)**2)
    vals=dict(sensitivity=sens,lr_plus=sens/(1-spec) if spec<1 else None,lr_minus=(1-sens)/spec if spec else None,accuracy=m.accuracy_score(y,pred),balanced_accuracy=(sens+spec)/2,precision=prec,recall=sens,specificity=spec,npv=div(tn,tn+fn),f1=m.f1_score(y,pred,zero_division=0),f05=m.fbeta_score(y,pred,beta=.5,zero_division=0),f2=m.fbeta_score(y,pred,beta=2,zero_division=0),f1_macro=m.f1_score(y,pred,average='macro',zero_division=0),f1_weighted=m.f1_score(y,pred,average='weighted',zero_division=0),precision_macro=m.precision_score(y,pred,average='macro',zero_division=0),recall_macro=m.recall_score(y,pred,average='macro',zero_division=0),mcc=m.matthews_corrcoef(y,pred),kappa=m.cohen_kappa_score(y,pred) if len(np.unique(y))>1 else None, fpr=1-spec,fnr=1-sens,fdr=div(fp,tp+fp),forate=div(fn,tn+fn),g_mean=np.sqrt(sens*spec),youden_j=sens+spec-1,csi=div(tp,tp+fp+fn),log_loss=m.log_loss(y,p,labels=[0,1]),brier_score=brier,brier_skill_score=1-brier/base if base else None,ece=sum(abs(r['prob']-r['actual'])*r['n'] for r in cal)/len(y),mce=max(abs(r['prob']-r['actual']) for r in cal),cost_per_1000=(fp*c_fp+fn*c_fn)*1000/len(y),n_scored=len(y))
    roc=[]; pr=[]
    if len(np.unique(y))==2:
        fpr,tpr,_=m.roc_curve(y,p); precision,recall,_=m.precision_recall_curve(y,p)
        vals.update(roc_auc=m.roc_auc_score(y,p),average_precision=m.average_precision_score(y,p),pr_auc_trapezoid=m.auc(recall,precision),ks=float(max(tpr-fpr)))
        def thin(x,z):
            ix=np.unique(np.linspace(0,len(x)-1,min(300,len(x))).astype(int)); return [dict(x=float(x[i]),y=float(z[i])) for i in ix]
        roc=thin(fpr,tpr); pr=thin(recall,precision)
    return dict(metrics=vals,confusion=c,calibration=cal,roc=roc,pr=pr,prevalence=float(y.mean()),threshold=t)

def regression(y,p):
    y=np.asarray(y,float); p=np.asarray(p,float); e=p-y; nz=y!=0; denom=np.abs(y).sum(); s=np.abs(y)+np.abs(p)
    return dict(mae=float(np.abs(e).mean()),rmse=float(np.sqrt(np.mean(e**2))),r2=float(m.r2_score(y,p)) if len(y)>1 and np.var(y)>0 else None,wape=float(np.abs(e).sum()/denom) if denom else None,mape=float(np.mean(np.abs(e[nz]/y[nz]))) if nz.any() else None,smape=float(np.divide(2*np.abs(e),s,out=np.zeros_like(e),where=s!=0).mean()),bias=float(e.mean()),max_error=float(np.abs(e).max()),n_scored=len(y))

def sweep(y,p):
    return [dict(threshold=float(t),**counts(y,p,t)) for t in np.linspace(0,1,101)]

def psi(ref,cur):
    ref=np.asarray(ref,float); cur=np.asarray(cur,float); ref=ref[np.isfinite(ref)]; cur=cur[np.isfinite(cur)]
    if len(ref)<2 or not len(cur): return None
    edges=np.unique(np.quantile(ref,np.linspace(0,1,11)))[1:-1]
    edges=np.r_[-np.inf,edges,np.inf]; a=np.histogram(ref,edges)[0]/len(ref); b=np.histogram(cur,edges)[0]/len(cur)
    a=np.maximum(a,1e-6); b=np.maximum(b,1e-6); return float(np.sum((b-a)*np.log(b/a)))

def daily_quality(y, calibrated, uncalibrated, expected_hours, actual_hours,
                  baseline_hours, decision_threshold, c_fp, c_fn):
    """Метрики одного дня независимой тестовой выборки."""
    y=np.asarray(y,dtype=int)
    calibrated=np.asarray(calibrated,dtype=float)
    uncalibrated=np.asarray(uncalibrated,dtype=float)
    c=counts(y,calibrated,decision_threshold)
    tn,fp,fn,tp=(c[k] for k in ('tn','fp','fn','tp'))
    both_classes=len(np.unique(y))==2
    return dict(
        roc_auc=float(m.roc_auc_score(y,calibrated)) if both_classes else None,
        average_precision=float(m.average_precision_score(y,calibrated)) if both_classes else None,
        brier_score=float(m.brier_score_loss(y,calibrated)),
        brier_raw=float(m.brier_score_loss(y,uncalibrated)),
        precision=float(tp/(tp+fp)) if tp+fp else None,
        recall=float(tp/(tp+fn)) if tp+fn else None,
        f1=float(m.f1_score(y,calibrated>=decision_threshold,zero_division=0)),
        mae_hours=float(np.abs(np.asarray(expected_hours)-np.asarray(actual_hours)).mean()),
        mae_baseline=float(np.abs(np.asarray(baseline_hours)-np.asarray(actual_hours)).mean()),
        cost_per_1000=float((fp*c_fp+fn*c_fn)*1000/len(y)),**c)
