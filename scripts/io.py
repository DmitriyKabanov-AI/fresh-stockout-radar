import json, os, tempfile
from pathlib import Path
import numpy as np

def atomic_json(path, obj):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    def default(v):
        if isinstance(v,np.ndarray): return v.tolist()
        if isinstance(v,np.generic): return v.item()
        raise TypeError(type(v).__name__)
    fd, name=tempfile.mkstemp(dir=path.parent,suffix='.tmp')
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f: json.dump(obj,f,default=default,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        os.replace(name,path)
    finally:
        if os.path.exists(name): os.unlink(name)

def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))
