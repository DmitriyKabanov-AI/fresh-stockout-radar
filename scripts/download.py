from .config import DATA

def run():
    from huggingface_hub import snapshot_download
    path=snapshot_download(repo_id='Dingdong-Inc/FreshRetailNet-50K',repo_type='dataset',allow_patterns=['data/*.parquet','README.md'],local_dir=DATA/'raw',revision='c374e85')
    print('Downloaded:',path)
